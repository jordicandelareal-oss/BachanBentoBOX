-- ============================================================================
-- BaChan ERP / PWA — v24: Control Financiero, Historial Auditable y Sync Sheets
-- Local c/ De Perú (M1 / M2 / M3 · Sin CapEx / Sin Payback)
-- ============================================================================

-- 1. Ampliar entity_type en sheets_sync_outbox para soportar 'financial'
ALTER TABLE public.sheets_sync_outbox
  DROP CONSTRAINT IF EXISTS sheets_sync_outbox_entity_type_check;

ALTER TABLE public.sheets_sync_outbox
  ADD CONSTRAINT sheets_sync_outbox_entity_type_check
  CHECK (entity_type = ANY (ARRAY['provider'::text, 'ingredient'::text, 'recipe'::text, 'financial'::text]));

-- 2. Tabla de configuración financiera activa (singleton id = 1)
CREATE TABLE IF NOT EXISTS public.financial_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active_model TEXT NOT NULL DEFAULT 'M1' CHECK (active_model IN ('M1', 'M2', 'M3')),
  active_scenario TEXT NOT NULL DEFAULT 'neutral' CHECK (active_scenario IN ('negativo', 'conservador', 'neutral', 'optimista')),
  monthly_fixed_costs NUMERIC(12,2) NOT NULL DEFAULT 3461.70,
  fixed_costs_breakdown JSONB NOT NULL DEFAULT '[
    {"key": "alquiler", "label": "Alquiler local", "amount": 700.00},
    {"key": "personal", "label": "Personal + Seguridad Social", "amount": 1016.38},
    {"key": "prestamo", "label": "Cuota préstamo", "amount": 510.03},
    {"key": "suministros", "label": "Suministros (luz, agua, gas, internet)", "amount": 340.00},
    {"key": "autonomo_colab", "label": "Autónomo colaborador", "amount": 224.00},
    {"key": "marketing", "label": "Marketing y publicidad", "amount": 120.00},
    {"key": "ibi_basura_comunidad", "label": "IBI / Basura / Comunidad", "amount": 106.29},
    {"key": "limpieza_appcc", "label": "Limpieza y APPCC", "amount": 100.00},
    {"key": "reta", "label": "Cuota RETA", "amount": 80.00},
    {"key": "mantenimiento", "label": "Mantenimiento", "amount": 80.00},
    {"key": "seguro", "label": "Seguro del local", "amount": 75.00},
    {"key": "gestoria", "label": "Gestoría", "amount": 50.00},
    {"key": "tpv", "label": "Software / TPV", "amount": 40.00},
    {"key": "otros", "label": "Otros / Imprevistos", "amount": 20.00}
  ]'::jsonb,
  owner_target_net_salary NUMERIC(12,2) NOT NULL DEFAULT 1200.00,
  irpf_provision_pct NUMERIC(5,2) NOT NULL DEFAULT 20.00,
  operational_days_month INTEGER NOT NULL DEFAULT 22,
  target_avg_ticket NUMERIC(10,2) NOT NULL DEFAULT 22.88,
  target_food_cost_pct NUMERIC(6,2) NOT NULL DEFAULT 28.65,
  extra_packaging_pct NUMERIC(6,2) NOT NULL DEFAULT 0.00,
  card_fee_pct NUMERIC(6,2) NOT NULL DEFAULT 1.00,
  delivery_commission_pct NUMERIC(6,2) NOT NULL DEFAULT 30.00,
  target_delivery_mix_pct NUMERIC(6,2) NOT NULL DEFAULT 0.00,
  last_change_note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.financial_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.financial_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all on financial_settings" ON public.financial_settings;
CREATE POLICY "Allow all on financial_settings"
  ON public.financial_settings
  FOR ALL
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON public.financial_settings TO anon, authenticated, service_role;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.financial_settings;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END;
$$;

-- 3. Tabla inmutable de historial de cambios del modelo financiero
CREATE TABLE IF NOT EXISTS public.financial_model_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  change_summary TEXT NOT NULL,
  previous_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_fields TEXT[] NOT NULL DEFAULT '{}',
  note TEXT
);

CREATE INDEX IF NOT EXISTS idx_financial_model_history_changed_at
  ON public.financial_model_history (changed_at DESC);

ALTER TABLE public.financial_model_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow select on financial_model_history" ON public.financial_model_history;
CREATE POLICY "Allow select on financial_model_history"
  ON public.financial_model_history
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow insert on financial_model_history" ON public.financial_model_history;
CREATE POLICY "Allow insert on financial_model_history"
  ON public.financial_model_history
  FOR INSERT
  WITH CHECK (true);

GRANT SELECT, INSERT ON public.financial_model_history TO anon, authenticated, service_role;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.financial_model_history;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END;
$$;

-- Registro inicial en la bitácora si está vacía
INSERT INTO public.financial_model_history (change_summary, previous_values, new_values, changed_fields, note)
SELECT
  'Inicialización del Modelo Financiero c/ De Perú (M1 · Neutral · Gastos fijos 3.461,70 € · Sueldo Ako 1.200,00 € · 32 plazas)',
  '{}'::jsonb,
  jsonb_build_object(
    'active_model', fs.active_model,
    'active_scenario', fs.active_scenario,
    'monthly_fixed_costs', fs.monthly_fixed_costs,
    'owner_target_net_salary', fs.owner_target_net_salary,
    'irpf_provision_pct', fs.irpf_provision_pct,
    'operational_days_month', fs.operational_days_month,
    'target_avg_ticket', fs.target_avg_ticket,
    'target_food_cost_pct', fs.target_food_cost_pct,
    'seating_terrace', 12,
    'seating_interior', 20
  ),
  ARRAY['active_model', 'active_scenario', 'monthly_fixed_costs', 'owner_target_net_salary'],
  'Línea base inicial del modelo operativo'
FROM public.financial_settings fs
WHERE fs.id = 1
  AND NOT EXISTS (SELECT 1 FROM public.financial_model_history LIMIT 1);

-- 4. Incorporar aforo (12 terraza + 20 interior = 32 plazas) en app_settings.business_config
UPDATE public.app_settings
SET value = value || jsonb_build_object(
  'seating_terrace', COALESCE((value->>'seating_terrace')::int, 12),
  'seating_interior', COALESCE((value->>'seating_interior')::int, 20)
),
updated_at = NOW()
WHERE key = 'business_config';

-- 5. Trigger de auditoría automática e inmutable en public.financial_settings
CREATE OR REPLACE FUNCTION public.trg_audit_financial_settings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_fields TEXT[] := '{}';
  v_parts TEXT[] := '{}';
  v_prev JSONB := '{}'::jsonb;
  v_next JSONB := '{}'::jsonb;
BEGIN
  IF OLD.active_model IS DISTINCT FROM NEW.active_model THEN
    v_fields := array_append(v_fields, 'active_model');
    v_parts := array_append(v_parts, format('Modelo: %s → %s', OLD.active_model, NEW.active_model));
    v_prev := v_prev || jsonb_build_object('active_model', OLD.active_model);
    v_next := v_next || jsonb_build_object('active_model', NEW.active_model);
  END IF;

  IF OLD.active_scenario IS DISTINCT FROM NEW.active_scenario THEN
    v_fields := array_append(v_fields, 'active_scenario');
    v_parts := array_append(v_parts, format('Escenario: %s → %s', OLD.active_scenario, NEW.active_scenario));
    v_prev := v_prev || jsonb_build_object('active_scenario', OLD.active_scenario);
    v_next := v_next || jsonb_build_object('active_scenario', NEW.active_scenario);
  END IF;

  IF OLD.monthly_fixed_costs IS DISTINCT FROM NEW.monthly_fixed_costs THEN
    v_fields := array_append(v_fields, 'monthly_fixed_costs');
    v_parts := array_append(v_parts, format('Gastos fijos: %s € → %s €', to_char(OLD.monthly_fixed_costs, 'FM999G990D00'), to_char(NEW.monthly_fixed_costs, 'FM999G990D00')));
    v_prev := v_prev || jsonb_build_object('monthly_fixed_costs', OLD.monthly_fixed_costs);
    v_next := v_next || jsonb_build_object('monthly_fixed_costs', NEW.monthly_fixed_costs);
  END IF;

  IF OLD.owner_target_net_salary IS DISTINCT FROM NEW.owner_target_net_salary THEN
    v_fields := array_append(v_fields, 'owner_target_net_salary');
    v_parts := array_append(v_parts, format('Sueldo Ako: %s € → %s €', to_char(OLD.owner_target_net_salary, 'FM999G990D00'), to_char(NEW.owner_target_net_salary, 'FM999G990D00')));
    v_prev := v_prev || jsonb_build_object('owner_target_net_salary', OLD.owner_target_net_salary);
    v_next := v_next || jsonb_build_object('owner_target_net_salary', NEW.owner_target_net_salary);
  END IF;

  IF OLD.irpf_provision_pct IS DISTINCT FROM NEW.irpf_provision_pct THEN
    v_fields := array_append(v_fields, 'irpf_provision_pct');
    v_parts := array_append(v_parts, format('Provisión IRPF: %s%% → %s%%', OLD.irpf_provision_pct, NEW.irpf_provision_pct));
    v_prev := v_prev || jsonb_build_object('irpf_provision_pct', OLD.irpf_provision_pct);
    v_next := v_next || jsonb_build_object('irpf_provision_pct', NEW.irpf_provision_pct);
  END IF;

  IF OLD.operational_days_month IS DISTINCT FROM NEW.operational_days_month THEN
    v_fields := array_append(v_fields, 'operational_days_month');
    v_parts := array_append(v_parts, format('Días operativos/mes: %s → %s', OLD.operational_days_month, NEW.operational_days_month));
    v_prev := v_prev || jsonb_build_object('operational_days_month', OLD.operational_days_month);
    v_next := v_next || jsonb_build_object('operational_days_month', NEW.operational_days_month);
  END IF;

  IF OLD.target_avg_ticket IS DISTINCT FROM NEW.target_avg_ticket THEN
    v_fields := array_append(v_fields, 'target_avg_ticket');
    v_parts := array_append(v_parts, format('Ticket objetivo: %s € → %s €', OLD.target_avg_ticket, NEW.target_avg_ticket));
    v_prev := v_prev || jsonb_build_object('target_avg_ticket', OLD.target_avg_ticket);
    v_next := v_next || jsonb_build_object('target_avg_ticket', NEW.target_avg_ticket);
  END IF;

  IF OLD.target_food_cost_pct IS DISTINCT FROM NEW.target_food_cost_pct THEN
    v_fields := array_append(v_fields, 'target_food_cost_pct');
    v_parts := array_append(v_parts, format('Food Cost objetivo: %s%% → %s%%', OLD.target_food_cost_pct, NEW.target_food_cost_pct));
    v_prev := v_prev || jsonb_build_object('target_food_cost_pct', OLD.target_food_cost_pct);
    v_next := v_next || jsonb_build_object('target_food_cost_pct', NEW.target_food_cost_pct);
  END IF;

  IF OLD.extra_packaging_pct IS DISTINCT FROM NEW.extra_packaging_pct THEN
    v_fields := array_append(v_fields, 'extra_packaging_pct');
    v_parts := array_append(v_parts, format('Packaging extra: %s%% → %s%%', OLD.extra_packaging_pct, NEW.extra_packaging_pct));
    v_prev := v_prev || jsonb_build_object('extra_packaging_pct', OLD.extra_packaging_pct);
    v_next := v_next || jsonb_build_object('extra_packaging_pct', NEW.extra_packaging_pct);
  END IF;

  IF OLD.card_fee_pct IS DISTINCT FROM NEW.card_fee_pct THEN
    v_fields := array_append(v_fields, 'card_fee_pct');
    v_parts := array_append(v_parts, format('Comisión TPV: %s%% → %s%%', OLD.card_fee_pct, NEW.card_fee_pct));
    v_prev := v_prev || jsonb_build_object('card_fee_pct', OLD.card_fee_pct);
    v_next := v_next || jsonb_build_object('card_fee_pct', NEW.card_fee_pct);
  END IF;

  IF OLD.delivery_commission_pct IS DISTINCT FROM NEW.delivery_commission_pct THEN
    v_fields := array_append(v_fields, 'delivery_commission_pct');
    v_parts := array_append(v_parts, format('Comisión Delivery: %s%% → %s%%', OLD.delivery_commission_pct, NEW.delivery_commission_pct));
    v_prev := v_prev || jsonb_build_object('delivery_commission_pct', OLD.delivery_commission_pct);
    v_next := v_next || jsonb_build_object('delivery_commission_pct', NEW.delivery_commission_pct);
  END IF;

  IF OLD.target_delivery_mix_pct IS DISTINCT FROM NEW.target_delivery_mix_pct THEN
    v_fields := array_append(v_fields, 'target_delivery_mix_pct');
    v_parts := array_append(v_parts, format('Mix Delivery: %s%% → %s%%', OLD.target_delivery_mix_pct, NEW.target_delivery_mix_pct));
    v_prev := v_prev || jsonb_build_object('target_delivery_mix_pct', OLD.target_delivery_mix_pct);
    v_next := v_next || jsonb_build_object('target_delivery_mix_pct', NEW.target_delivery_mix_pct);
  END IF;

  IF OLD.fixed_costs_breakdown IS DISTINCT FROM NEW.fixed_costs_breakdown AND NOT ('monthly_fixed_costs' = ANY(v_fields)) THEN
    v_fields := array_append(v_fields, 'fixed_costs_breakdown');
    v_parts := array_append(v_parts, 'Desglose de gastos fijos actualizado');
    v_prev := v_prev || jsonb_build_object('fixed_costs_breakdown', OLD.fixed_costs_breakdown);
    v_next := v_next || jsonb_build_object('fixed_costs_breakdown', NEW.fixed_costs_breakdown);
  END IF;

  IF array_length(v_fields, 1) IS NOT NULL AND array_length(v_fields, 1) > 0 THEN
    INSERT INTO public.financial_model_history (
      change_summary,
      previous_values,
      new_values,
      changed_fields,
      note
    )
    VALUES (
      array_to_string(v_parts, ' · '),
      v_prev,
      v_next,
      v_fields,
      NULLIF(btrim(COALESCE(NEW.last_change_note, '')), '')
    );

    -- Encolar sincronización automática hacia la pestaña Control_Financiero en Google Sheets
    PERFORM public.enqueue_sheets_sync(
      'financial',
      '00000000-0000-0000-0000-000000000001'::uuid,
      'UPSERT'
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_audit_financial_settings ON public.financial_settings;
CREATE TRIGGER trigger_audit_financial_settings
  AFTER UPDATE ON public.financial_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_audit_financial_settings();

-- 6. Trigger de auditoría cuando cambia el aforo (seating_terrace / seating_interior) en app_settings
CREATE OR REPLACE FUNCTION public.trg_audit_seating_app_settings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_old_t INT;
  v_new_t INT;
  v_old_i INT;
  v_new_i INT;
  v_fields TEXT[] := '{}';
  v_parts TEXT[] := '{}';
  v_prev JSONB := '{}'::jsonb;
  v_next JSONB := '{}'::jsonb;
BEGIN
  IF NEW.key <> 'business_config' THEN
    RETURN NEW;
  END IF;

  v_old_t := COALESCE((OLD.value->>'seating_terrace')::int, 12);
  v_new_t := COALESCE((NEW.value->>'seating_terrace')::int, 12);
  v_old_i := COALESCE((OLD.value->>'seating_interior')::int, 20);
  v_new_i := COALESCE((NEW.value->>'seating_interior')::int, 20);

  IF v_old_t IS DISTINCT FROM v_new_t THEN
    v_fields := array_append(v_fields, 'seating_terrace');
    v_parts := array_append(v_parts, format('Aforo Terraza: %s → %s plazas', v_old_t, v_new_t));
    v_prev := v_prev || jsonb_build_object('seating_terrace', v_old_t);
    v_next := v_next || jsonb_build_object('seating_terrace', v_new_t);
  END IF;

  IF v_old_i IS DISTINCT FROM v_new_i THEN
    v_fields := array_append(v_fields, 'seating_interior');
    v_parts := array_append(v_parts, format('Aforo Interior: %s → %s plazas', v_old_i, v_new_i));
    v_prev := v_prev || jsonb_build_object('seating_interior', v_old_i);
    v_next := v_next || jsonb_build_object('seating_interior', v_new_i);
  END IF;

  IF array_length(v_fields, 1) IS NOT NULL AND array_length(v_fields, 1) > 0 THEN
    INSERT INTO public.financial_model_history (
      change_summary,
      previous_values,
      new_values,
      changed_fields,
      note
    )
    VALUES (
      array_to_string(v_parts, ' · ') || format(' (Total: %s plazas)', v_new_t + v_new_i),
      v_prev,
      v_next,
      v_fields,
      'Actualizado desde Ajustes → Negocio y TPV'
    );

    PERFORM public.enqueue_sheets_sync(
      'financial',
      '00000000-0000-0000-0000-000000000001'::uuid,
      'UPSERT'
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_audit_seating_app_settings ON public.app_settings;
CREATE TRIGGER trigger_audit_seating_app_settings
  AFTER UPDATE ON public.app_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_audit_seating_app_settings();

-- 7. Ampliar whitelist en trigger_manual_sheets_sync con 'financial_control_sync'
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
