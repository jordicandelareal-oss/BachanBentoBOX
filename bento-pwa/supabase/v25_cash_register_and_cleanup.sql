-- ============================================================================
-- BaChan ERP / PWA — v25: Caja Registradora (Arqueo Z), Saneamiento Test y Sync Sheets
-- ============================================================================

-- 1. Ampliar estados permitidos en public.orders para archivar tickets de prueba sin tocar stock
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_status_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'completed'::text, 'cancelled'::text, 'archived_test'::text]));

-- 2. RPC seguro para archivar tickets de prueba (NO toca stock ni invoca reduce_stock_recursive)
CREATE OR REPLACE FUNCTION public.archive_test_orders()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_archived_tickets TEXT[];
  v_count INT := 0;
BEGIN
  WITH updated AS (
    UPDATE public.orders
    SET status = 'archived_test'
    WHERE status = 'completed'
      AND (
        ticket_number IS NULL
        OR ticket_number ILIKE '%ERR%'
        OR ticket_number ILIKE '%null%'
        OR customer_name ILIKE '%mantenimiento%'
        OR customer_name ILIKE '%test%'
        OR customer_name ILIKE '%prueba%'
        OR customer_name LIKE '%お試し%'
      )
    RETURNING COALESCE(ticket_number, id::text) AS ref
  )
  SELECT COALESCE(array_agg(ref), '{}'), COUNT(*)::int
  INTO v_archived_tickets, v_count
  FROM updated;

  RETURN jsonb_build_object(
    'ok', true,
    'archived_count', v_count,
    'archived_tickets', to_jsonb(v_archived_tickets)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.archive_test_orders() TO anon, authenticated, service_role;

-- Limpieza inicial segura de los tickets de prueba existentes (sin alterar public.ingredients.stock)
SELECT public.archive_test_orders();

-- 3. Ampliar entity_type en sheets_sync_outbox con 'cash_session'
ALTER TABLE public.sheets_sync_outbox
  DROP CONSTRAINT IF EXISTS sheets_sync_outbox_entity_type_check;

ALTER TABLE public.sheets_sync_outbox
  ADD CONSTRAINT sheets_sync_outbox_entity_type_check
  CHECK (entity_type = ANY (ARRAY['provider'::text, 'ingredient'::text, 'recipe'::text, 'financial'::text, 'cash_session'::text]));

-- 4. Tabla de sesiones de caja (Apertura, Movimientos y Arqueo Cierre Z)
CREATE TABLE IF NOT EXISTS public.cash_register_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opening_float NUMERIC(12,2) NOT NULL DEFAULT 0,
  cash_sales NUMERIC(12,2) NOT NULL DEFAULT 0,
  bizum_sales NUMERIC(12,2) NOT NULL DEFAULT 0,
  card_sales NUMERIC(12,2) NOT NULL DEFAULT 0,
  cash_in NUMERIC(12,2) NOT NULL DEFAULT 0,
  cash_out NUMERIC(12,2) NOT NULL DEFAULT 0,
  movements JSONB NOT NULL DEFAULT '[]'::jsonb,
  expected_cash NUMERIC(12,2) NOT NULL DEFAULT 0,
  counted_cash NUMERIC(12,2) NOT NULL DEFAULT 0,
  discrepancy NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_sales NUMERIC(12,2) NOT NULL DEFAULT 0,
  tickets_count INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cash_register_sessions_status_opened
  ON public.cash_register_sessions (status, opened_at DESC);

ALTER TABLE public.cash_register_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all on cash_register_sessions" ON public.cash_register_sessions;
CREATE POLICY "Allow all on cash_register_sessions"
  ON public.cash_register_sessions
  FOR ALL
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cash_register_sessions TO anon, authenticated, service_role;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.cash_register_sessions;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END;
$$;

-- 5. Trigger Outbox: sincronizar automáticamente hacia Google Sheets (Arqueos_Caja) al cerrar caja
CREATE OR REPLACE FUNCTION public.trg_sheets_sync_cash_sessions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF NEW.status = 'closed' THEN
    PERFORM public.enqueue_sheets_sync('cash_session', NEW.id, 'UPSERT');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_sheets_sync_cash_sessions ON public.cash_register_sessions;
CREATE TRIGGER trigger_sheets_sync_cash_sessions
  AFTER INSERT OR UPDATE ON public.cash_register_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sheets_sync_cash_sessions();

-- 6. Ampliar whitelist en trigger_manual_sheets_sync con 'cash_sessions_sync'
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
    'financial_control_sync',
    'cash_sessions_sync',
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
