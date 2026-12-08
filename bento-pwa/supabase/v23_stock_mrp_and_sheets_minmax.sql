-- ============================================================================
-- BaChan ERP / PWA — v23: Reposición Inteligente de Stock (MRP) & Sync Sheets
-- ============================================================================

-- 1. Columna stock_mode ('auto' | 'manual') en public.ingredients
ALTER TABLE public.ingredients
  ADD COLUMN IF NOT EXISTS stock_mode TEXT NOT NULL DEFAULT 'auto';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'ingredients_stock_mode_check'
      AND conrelid = 'public.ingredients'::regclass
  ) THEN
    ALTER TABLE public.ingredients
      ADD CONSTRAINT ingredients_stock_mode_check
      CHECK (stock_mode IN ('auto', 'manual'));
  END IF;
END;
$$;

-- 2. Semilla idempotente de configuración MRP en public.app_settings
INSERT INTO public.app_settings (key, value, description)
VALUES (
  'mrp_stock_config',
  '{
    "defaultMinDays": 3,
    "defaultMaxDays": 7,
    "roundToPurchaseFormat": true,
    "categoryOverrides": {},
    "providerOverrides": {}
  }'::jsonb,
  'Días de cobertura global, excepciones por categoría/proveedor y redondeo por formato de compra (MRP)'
)
ON CONFLICT (key) DO NOTHING;

-- 3. Actualizar trg_sheets_sync_ingredients para propagar cambios de min_stock y max_stock a Google Sheets
--    (manteniendo el filtro de stock exclusivo para no saturar durante cobros TPV)
CREATE OR REPLACE FUNCTION public.trg_sheets_sync_ingredients()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
    v_recipe_id UUID;
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.enqueue_sheets_sync(
            'ingredient', OLD.id, 'DELETE',
            jsonb_build_object('previous_name', btrim(OLD.name))
        );
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        -- Ignorar cambios exclusivos de stock en cobros TPV; SÍ sincronizar min_stock y max_stock
        IF (
            OLD.name IS NOT DISTINCT FROM NEW.name AND
            OLD.category_id IS NOT DISTINCT FROM NEW.category_id AND
            OLD.subcategory_id IS NOT DISTINCT FROM NEW.subcategory_id AND
            OLD.purchase_format IS NOT DISTINCT FROM NEW.purchase_format AND
            OLD.purchase_price IS NOT DISTINCT FROM NEW.purchase_price AND
            OLD.cost_per_unit IS NOT DISTINCT FROM NEW.cost_per_unit AND
            OLD.net_cost_per_unit IS NOT DISTINCT FROM NEW.net_cost_per_unit AND
            OLD.waste_percentage IS NOT DISTINCT FROM NEW.waste_percentage AND
            OLD.calculation_type IS NOT DISTINCT FROM NEW.calculation_type AND
            OLD.provider_id IS NOT DISTINCT FROM NEW.provider_id AND
            OLD.provider IS NOT DISTINCT FROM NEW.provider AND
            OLD.sale_price IS NOT DISTINCT FROM NEW.sale_price AND
            OLD.is_published IS NOT DISTINCT FROM NEW.is_published AND
            OLD.allergens IS NOT DISTINCT FROM NEW.allergens AND
            OLD.min_stock IS NOT DISTINCT FROM NEW.min_stock AND
            OLD.max_stock IS NOT DISTINCT FROM NEW.max_stock
        ) THEN
            RETURN NEW;
        END IF;

        PERFORM public.enqueue_sheets_sync(
            'ingredient', NEW.id, 'UPSERT',
            CASE WHEN OLD.name IS DISTINCT FROM NEW.name
                 THEN jsonb_build_object('previous_name', btrim(OLD.name))
                 ELSE '{}'::jsonb
            END
        );

        -- Si se renombró el ingrediente, reencolar recetas que lo usan para actualizar Recetas!E
        IF OLD.name IS DISTINCT FROM NEW.name THEN
            FOR v_recipe_id IN
                SELECT DISTINCT recipe_id FROM public.recipe_ingredients WHERE ingredient_id = NEW.id
            LOOP
                PERFORM public.enqueue_sheets_sync('recipe', v_recipe_id, 'UPSERT');
            END LOOP;
        END IF;

        RETURN NEW;
    ELSE
        PERFORM public.enqueue_sheets_sync('ingredient', NEW.id, 'UPSERT');
        RETURN NEW;
    END IF;
END;
$function$;

-- 4. Permitir modo 'stock_minmax_sync' en trigger_manual_sheets_sync
CREATE OR REPLACE FUNCTION public.trigger_manual_sheets_sync(p_mode TEXT DEFAULT 'drain')
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_cfg public.sheets_sync_config%ROWTYPE;
  v_effective_mode TEXT;
  v_requeued INT := 0;
  v_req_id BIGINT;
BEGIN
  IF p_mode NOT IN (
    'drain',
    'retry_failed',
    'provider_kpis_sync',
    'stock_minmax_sync',
    'allergens_sync',
    'serving_cost_sync',
    'tech_sheet_sync',
    'full_sync'
  ) THEN
    RAISE EXCEPTION 'Modo de sincronización no permitido: %', p_mode;
  END IF;

  SELECT * INTO v_cfg FROM public.sheets_sync_config WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Configuración de sheets_sync no encontrada');
  END IF;

  IF NOT v_cfg.enabled THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La sincronización con Google Sheets está deshabilitada');
  END IF;

  IF p_mode = 'retry_failed' THEN
    UPDATE public.sheets_sync_outbox
    SET
      status = 'pending',
      retry_count = 0,
      next_retry_at = NOW(),
      last_error = NULL,
      updated_at = NOW()
    WHERE status IN ('failed', 'retry');
    GET DIAGNOSTICS v_requeued = ROW_COUNT;
    v_effective_mode := 'drain';
  ELSE
    v_effective_mode := p_mode;
  END IF;

  UPDATE public.sheets_sync_config
  SET last_wakeup_at = NOW()
  WHERE id = 1;

  SELECT net.http_post(
    url := v_cfg.edge_function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', v_cfg.sync_secret
    ),
    body := jsonb_build_object(
      'mode', v_effective_mode,
      'triggered_by', 'admin_settings_ui',
      'triggered_at', NOW()
    ),
    timeout_milliseconds := 10000
  ) INTO v_req_id;

  RETURN jsonb_build_object(
    'ok', true,
    'mode', v_effective_mode,
    'requeued', v_requeued,
    'request_id', v_req_id,
    'triggered_at', NOW()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.trigger_manual_sheets_sync(TEXT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
