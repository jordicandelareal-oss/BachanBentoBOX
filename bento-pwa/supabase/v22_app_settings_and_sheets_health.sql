-- ============================================================================
-- BaChan ERP / PWA — v22: Centro de Control Global (app_settings + Sheets Health)
-- ============================================================================

-- 1. Tabla global de configuración de la aplicación (sincronizada entre dispositivos)
CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.trg_app_settings_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_app_settings_updated_at ON public.app_settings;
CREATE TRIGGER trigger_app_settings_updated_at
  BEFORE UPDATE ON public.app_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_app_settings_updated_at();

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all on app_settings" ON public.app_settings;
CREATE POLICY "Allow all on app_settings"
  ON public.app_settings
  FOR ALL
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_settings TO anon, authenticated, service_role;

-- Publicar cambios en Realtime de forma idempotente
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.app_settings;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END;
$$;

-- 2. Semilla idempotente con valores actuales (sin alterar ningún escandallo ni operativa vigente)
INSERT INTO public.app_settings (key, value, description)
VALUES
  (
    'navigation_config',
    '{
      "syncHomeOrder": true,
      "items": [
        { "id": "home",           "visibleDesktop": true,  "visibleMobile": true  },
        { "id": "pos",            "visibleDesktop": true,  "visibleMobile": true  },
        { "id": "customers",      "visibleDesktop": true,  "visibleMobile": true  },
        { "id": "flyers",         "visibleDesktop": true,  "visibleMobile": true  },
        { "id": "bento-teishoku", "visibleDesktop": true,  "visibleMobile": true  },
        { "id": "preparations",   "visibleDesktop": true,  "visibleMobile": true  },
        { "id": "ingredients",    "visibleDesktop": true,  "visibleMobile": true  },
        { "id": "providers",      "visibleDesktop": true,  "visibleMobile": true  },
        { "id": "operations",     "visibleDesktop": false, "visibleMobile": false },
        { "id": "analytics",      "visibleDesktop": false, "visibleMobile": false },
        { "id": "settings",       "visibleDesktop": true,  "visibleMobile": true  }
      ]
    }'::jsonb,
    'Orden y visibilidad independiente PC/Móvil del menú superior y sincronización con Inicio'
  ),
  (
    'costing_config',
    '{
      "laborCostPerHour": 6.0,
      "targetMarginPct": 70,
      "defaultPrepTimeMin": 15,
      "timePresets": [5, 10, 15, 20, 25, 30, 45, 60],
      "servingWeightPresets": [100, 150, 200],
      "highCostWarningEur": 1000
    }'::jsonb,
    'Parámetros de escandallos, coste/hora cocina, margen objetivo y presets rápidos'
  ),
  (
    'business_config',
    '{
      "brandName": "BaChan",
      "brandSubtitle": "TRADICIÓN PRIVADA",
      "currencySymbol": "€",
      "tpvTaxRatePct": 10,
      "tpvDefaultChannel": "Delivery",
      "publicShowAllergens": true,
      "publicShowOutOfStock": false,
      "publicLunchStart": "13:00",
      "publicLunchEnd": "16:00",
      "publicDinnerStart": "20:00",
      "publicDinnerEnd": "23:30"
    }'::jsonb,
    'Identidad del restaurante, IVA TPV, moneda y opciones de Carta Pública'
  ),
  (
    'operations_ux_config',
    '{
      "requirePositiveMinStock": true,
      "providerKpiWindowDays": 30,
      "priceIncreaseAlertPct": 5,
      "savingsMinPct": 1,
      "defaultListView": "auto",
      "confirmBeforeDelete": true,
      "landingRoute": "/"
    }'::jsonb,
    'Reglas de stock mínimo, ventana/alertas KPI de proveedores y preferencias de interfaz'
  )
ON CONFLICT (key) DO NOTHING;

-- 3. Vista de solo lectura para salud de Google Sheets (NUNCA expone sync_secret)
CREATE OR REPLACE VIEW public.v_sheets_sync_health AS
WITH cfg AS (
  SELECT
    id,
    enabled,
    spreadsheet_id,
    last_wakeup_at,
    updated_at
  FROM public.sheets_sync_config
  WHERE id = 1
),
stats AS (
  SELECT
    COUNT(*)::int AS total_events,
    COUNT(*) FILTER (WHERE status = 'done')::int AS done_count,
    COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
    COUNT(*) FILTER (WHERE status = 'processing')::int AS processing_count,
    COUNT(*) FILTER (WHERE status = 'retry')::int AS retry_count,
    COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_count,
    MAX(processed_at) FILTER (WHERE status = 'done') AS last_processed_at,
    MAX(created_at) AS last_created_at
  FROM public.sheets_sync_outbox
),
errs AS (
  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', e.id,
          'entity_type', e.entity_type,
          'entity_id', e.entity_id,
          'operation', e.operation,
          'status', e.status,
          'retry_count', e.retry_count,
          'last_error', e.last_error,
          'updated_at', e.updated_at
        )
        ORDER BY e.updated_at DESC
      ),
      '[]'::jsonb
    ) AS recent_errors
  FROM (
    SELECT id, entity_type, entity_id, operation, status, retry_count, last_error, updated_at
    FROM public.sheets_sync_outbox
    WHERE status IN ('retry', 'failed') OR last_error IS NOT NULL
    ORDER BY updated_at DESC
    LIMIT 8
  ) e
)
SELECT
  c.enabled,
  c.spreadsheet_id,
  c.last_wakeup_at,
  c.updated_at AS config_updated_at,
  s.total_events,
  s.done_count,
  s.pending_count,
  s.processing_count,
  s.retry_count,
  s.failed_count,
  s.last_processed_at,
  s.last_created_at,
  er.recent_errors
FROM cfg c
CROSS JOIN stats s
CROSS JOIN errs er;

GRANT SELECT ON public.v_sheets_sync_health TO anon, authenticated, service_role;

-- 4. RPC SECURITY DEFINER seguro para disparar resincronización manual sin exponer sync_secret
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
