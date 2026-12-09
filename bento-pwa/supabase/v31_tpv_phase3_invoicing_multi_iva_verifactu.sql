-- ============================================================================
-- v31: FASE 3 TPV — Facturación Completa (NIF/CIF), Multi-IVA Hostelería
--      y Base Inmutable Veri*Factu (Ley 11/2021 · RD 1007/2023)
-- ============================================================================
-- Cambios:
--  1. Datos fiscales en public.customers (tax_id, fiscal_name, fiscal_address, postal_code, city, province)
--  2. Clasificación Multi-IVA en public.menu_items (tax_category, tax_rate_pct) + helper resolve_item_tax_rate y compute_order_tax_breakdown
--  3. Series fiscales correlativas blindadas en public.invoice_sequences (FS, FC, FR) + RPC atómico next_invoice_number
--  4. Columnas fiscales en public.orders (invoice_type, invoice_series, tax_breakdown, customer_tax_id, customer_fiscal_name, customer_fiscal_address, rectified_order_id, fiscal_record_id, verifactu_hash, verifactu_qr_url)
--  5. Tablas append-only inmutables public.fiscal_records y public.fiscal_event_log con encadenamiento SHA-256 (pgcrypto) y triggers BEFORE UPDATE OR DELETE
--  6. Actualización de close_pos_order, split_pos_order, void_pos_order + nuevo RPC convert_order_to_full_invoice + verify_fiscal_chain + log_fiscal_event
--  7. Semilla de datos fiscales del emisor en app_settings.business_config + triggers de auditoría fiscal y outbox de Google Sheets
-- ============================================================================

-- ── 1. Ficha Fiscal de Clientes (public.customers) ───────────────────────────
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS tax_id         TEXT,
  ADD COLUMN IF NOT EXISTS fiscal_name    TEXT,
  ADD COLUMN IF NOT EXISTS fiscal_address TEXT,
  ADD COLUMN IF NOT EXISTS postal_code    TEXT,
  ADD COLUMN IF NOT EXISTS city           TEXT,
  ADD COLUMN IF NOT EXISTS province       TEXT;

CREATE INDEX IF NOT EXISTS idx_customers_tax_id
  ON public.customers (UPPER(tax_id))
  WHERE tax_id IS NOT NULL AND TRIM(tax_id) <> '';

-- ── 2. Clasificación Multi-IVA en Carta (public.menu_items) ──────────────────
ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS tax_category TEXT NOT NULL DEFAULT 'food_standard',
  ADD COLUMN IF NOT EXISTS tax_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 10.00;

ALTER TABLE public.menu_items
  DROP CONSTRAINT IF EXISTS chk_menu_items_tax_category;

ALTER TABLE public.menu_items
  ADD CONSTRAINT chk_menu_items_tax_category
  CHECK (tax_category IN ('food_standard', 'drink_sugary', 'alcohol', 'general_21'));

-- Función normativa española: Sala (local/bar) vs Take-Away/Delivery
CREATE OR REPLACE FUNCTION public.resolve_item_tax_rate(
  p_tax_category TEXT,
  p_channel      TEXT,
  p_default_rate NUMERIC DEFAULT 10.00
)
RETURNS NUMERIC
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_cat TEXT := LOWER(COALESCE(NULLIF(TRIM(p_tax_category), ''), 'food_standard'));
  v_ch  TEXT := LOWER(COALESCE(NULLIF(TRIM(p_channel), ''), 'local'));
BEGIN
  IF v_cat = 'general_21' THEN
    RETURN 21.00;
  END IF;

  IF v_ch IN ('takeaway', 'delivery') AND v_cat IN ('drink_sugary', 'alcohol') THEN
    RETURN 21.00;
  END IF;

  IF v_cat IN ('food_standard', 'drink_sugary', 'alcohol') THEN
    RETURN 10.00;
  END IF;

  RETURN COALESCE(p_default_rate, 10.00);
END;
$$;

-- Calcular desglose Multi-IVA [{rate, base, quota, gross}] a partir de items + canal + descuento + envío
CREATE OR REPLACE FUNCTION public.compute_order_tax_breakdown(
  p_items         JSONB,
  p_channel       TEXT DEFAULT 'local',
  p_discount      NUMERIC DEFAULT 0,
  p_delivery_cost NUMERIC DEFAULT 0,
  p_default_rate  NUMERIC DEFAULT 10.00
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item         JSONB;
  v_item_id      UUID;
  v_cat          TEXT;
  v_rate         NUMERIC;
  v_qty          NUMERIC;
  v_price        NUMERIC;
  v_line_gross   NUMERIC;
  v_buckets      JSONB := '{}'::jsonb;
  v_rate_key     TEXT;
  v_gross_sum    NUMERIC := 0;
  v_disc         NUMERIC := GREATEST(COALESCE(p_discount, 0), 0);
  v_delivery     NUMERIC := GREATEST(COALESCE(p_delivery_cost, 0), 0);
  v_ratio        NUMERIC := 1;
  v_rec          RECORD;
  v_adj_gross    NUMERIC;
  v_base         NUMERIC;
  v_quota        NUMERIC;
  v_result       JSONB := '[]'::jsonb;
BEGIN
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    v_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
    v_price := COALESCE((v_item->>'price')::numeric, 0);
    v_line_gross := ROUND(v_qty * v_price, 2);
    IF v_line_gross <= 0 THEN CONTINUE; END IF;

    v_cat := NULLIF(TRIM(v_item->>'tax_category'), '');
    IF v_cat IS NULL AND NULLIF(TRIM(v_item->>'id'), '') IS NOT NULL THEN
      BEGIN
        v_item_id := (v_item->>'id')::uuid;
        SELECT tax_category INTO v_cat FROM public.menu_items WHERE id = v_item_id;
      EXCEPTION WHEN others THEN
        v_cat := NULL;
      END;
    END IF;

    IF v_item ? 'applied_tax_rate' AND NULLIF(v_item->>'applied_tax_rate', '') IS NOT NULL THEN
      v_rate := ROUND((v_item->>'applied_tax_rate')::numeric, 2);
    ELSE
      v_rate := public.resolve_item_tax_rate(v_cat, p_channel, p_default_rate);
    END IF;

    v_rate_key := TRIM(TO_CHAR(v_rate, 'FM990.00'));
    v_buckets := jsonb_set(
      v_buckets,
      ARRAY[v_rate_key],
      to_jsonb(COALESCE((v_buckets->>v_rate_key)::numeric, 0) + v_line_gross),
      true
    );
    v_gross_sum := v_gross_sum + v_line_gross;
  END LOOP;

  -- Descuento proporcional entre tramos de IVA
  IF v_gross_sum > 0 AND v_disc > 0 THEN
    v_ratio := GREATEST(0, (v_gross_sum - LEAST(v_disc, v_gross_sum)) / v_gross_sum);
  ELSE
    v_ratio := 1;
  END IF;

  -- Envío delivery (servicio accesorio de restauración -> tipo por defecto 10%)
  IF v_delivery > 0 THEN
    v_rate_key := TRIM(TO_CHAR(COALESCE(p_default_rate, 10.00), 'FM990.00'));
    v_buckets := jsonb_set(
      v_buckets,
      ARRAY[v_rate_key],
      to_jsonb(COALESCE((v_buckets->>v_rate_key)::numeric, 0) * v_ratio + v_delivery),
      true
    );
    -- Ya aplicado ratio a esa clave -> recalcular directamente usando estructura temporal
    -- Para mantener exactitud total, primero aplicamos v_ratio a todos y luego sumamos delivery
  END IF;

  -- Rehacer con claridad: aplicar v_ratio sobre artículos y luego sumar delivery
  v_buckets := '{}'::jsonb;
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    v_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
    v_price := COALESCE((v_item->>'price')::numeric, 0);
    v_line_gross := v_qty * v_price * v_ratio;
    IF v_line_gross <= 0 THEN CONTINUE; END IF;

    v_cat := NULLIF(TRIM(v_item->>'tax_category'), '');
    IF v_cat IS NULL AND NULLIF(TRIM(v_item->>'id'), '') IS NOT NULL THEN
      BEGIN
        v_item_id := (v_item->>'id')::uuid;
        SELECT tax_category INTO v_cat FROM public.menu_items WHERE id = v_item_id;
      EXCEPTION WHEN others THEN
        v_cat := NULL;
      END;
    END IF;

    IF v_item ? 'applied_tax_rate' AND NULLIF(v_item->>'applied_tax_rate', '') IS NOT NULL THEN
      v_rate := ROUND((v_item->>'applied_tax_rate')::numeric, 2);
    ELSE
      v_rate := public.resolve_item_tax_rate(v_cat, p_channel, p_default_rate);
    END IF;

    v_rate_key := TRIM(TO_CHAR(v_rate, 'FM990.00'));
    v_buckets := jsonb_set(
      v_buckets,
      ARRAY[v_rate_key],
      to_jsonb(COALESCE((v_buckets->>v_rate_key)::numeric, 0) + v_line_gross),
      true
    );
  END LOOP;

  IF v_delivery > 0 THEN
    v_rate_key := TRIM(TO_CHAR(COALESCE(p_default_rate, 10.00), 'FM990.00'));
    v_buckets := jsonb_set(
      v_buckets,
      ARRAY[v_rate_key],
      to_jsonb(COALESCE((v_buckets->>v_rate_key)::numeric, 0) + v_delivery),
      true
    );
  END IF;

  FOR v_rec IN
    SELECT key::numeric AS rate_val, value::numeric AS gross_val
    FROM jsonb_each_text(v_buckets)
    ORDER BY key::numeric ASC
  LOOP
    v_adj_gross := ROUND(v_rec.gross_val, 2);
    IF v_adj_gross <= 0 THEN CONTINUE; END IF;
    IF v_rec.rate_val > 0 THEN
      v_base := ROUND(v_adj_gross / (1 + v_rec.rate_val / 100.0), 2);
      v_quota := ROUND(v_adj_gross - v_base, 2);
    ELSE
      v_base := v_adj_gross;
      v_quota := 0;
    END IF;
    v_result := v_result || jsonb_build_array(
      jsonb_build_object(
        'rate', v_rec.rate_val,
        'base', v_base,
        'quota', v_quota,
        'gross', v_adj_gross
      )
    );
  END LOOP;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.resolve_item_tax_rate(TEXT, TEXT, NUMERIC) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.compute_order_tax_breakdown(JSONB, TEXT, NUMERIC, NUMERIC, NUMERIC) TO anon, authenticated, service_role;

-- ── 3. Series Fiscales Correlativas (public.invoice_sequences) ───────────────
CREATE TABLE IF NOT EXISTS public.invoice_sequences (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fiscal_year  INTEGER NOT NULL,
  series_code  TEXT NOT NULL CHECK (series_code IN ('FS', 'FC', 'FR')),
  series_label TEXT NOT NULL,
  last_number  INTEGER NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (fiscal_year, series_code)
);

ALTER TABLE public.invoice_sequences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "invoice_sequences_read_all" ON public.invoice_sequences;
CREATE POLICY "invoice_sequences_read_all"
  ON public.invoice_sequences FOR SELECT
  TO anon, authenticated
  USING (true);

-- Sembrar series FS, FC y FR para el ejercicio en curso sincronizando FS con ticket_sequence
DO $$
DECLARE
  v_year INTEGER := EXTRACT(YEAR FROM NOW())::int;
  v_last_ticket INTEGER := 0;
BEGIN
  SELECT COALESCE((value->>'last_number')::int, 0)
  INTO v_last_ticket
  FROM public.pos_config
  WHERE key = 'ticket_sequence';

  INSERT INTO public.invoice_sequences (fiscal_year, series_code, series_label, last_number)
  VALUES
    (v_year, 'FS', format('FS-%s', v_year), GREATEST(COALESCE(v_last_ticket, 0), 0)),
    (v_year, 'FC', format('FC-%s', v_year), 0),
    (v_year, 'FR', format('FR-%s', v_year), 0)
  ON CONFLICT (fiscal_year, series_code) DO NOTHING;
END $$;

-- RPC atómico sin saltos para emitir el siguiente número correlativo de una serie fiscal
CREATE OR REPLACE FUNCTION public.next_invoice_number(
  p_series_code TEXT DEFAULT 'FS',
  p_year        INTEGER DEFAULT NULL
)
RETURNS TABLE (
  series_label   TEXT,
  seq_number     INTEGER,
  invoice_number TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code  TEXT := UPPER(COALESCE(NULLIF(TRIM(p_series_code), ''), 'FS'));
  v_year  INTEGER := COALESCE(p_year, EXTRACT(YEAR FROM NOW())::int);
  v_label TEXT;
  v_next  INTEGER;
BEGIN
  IF v_code NOT IN ('FS', 'FC', 'FR') THEN
    RAISE EXCEPTION 'Serie fiscal no válida: %', v_code;
  END IF;

  v_label := format('%s-%s', v_code, v_year);

  INSERT INTO public.invoice_sequences (fiscal_year, series_code, series_label, last_number, updated_at)
  VALUES (v_year, v_code, v_label, 1, NOW())
  ON CONFLICT (fiscal_year, series_code)
  DO UPDATE SET
    last_number = public.invoice_sequences.last_number + 1,
    updated_at  = NOW()
  RETURNING public.invoice_sequences.last_number INTO v_next;

  -- Mantener pos_config.ticket_sequence sincronizado con FS para retrocompatibilidad visual
  IF v_code = 'FS' THEN
    INSERT INTO public.pos_config (key, value, updated_at)
    VALUES ('ticket_sequence', jsonb_build_object('last_number', v_next), NOW())
    ON CONFLICT (key) DO UPDATE
    SET value = jsonb_build_object('last_number', GREATEST(COALESCE((public.pos_config.value->>'last_number')::int, 0), v_next)),
        updated_at = NOW();
  END IF;

  series_label := v_label;
  seq_number := v_next;
  invoice_number := format('%s-%s', v_label, LPAD(v_next::text, 4, '0'));
  RETURN NEXT;
END;
$$;

GRANT EXECUTE ON FUNCTION public.next_invoice_number(TEXT, INTEGER) TO anon, authenticated, service_role;

-- ── 4. Columnas Fiscales en public.orders ────────────────────────────────────
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS invoice_type            TEXT NOT NULL DEFAULT 'simplified',
  ADD COLUMN IF NOT EXISTS invoice_series          TEXT,
  ADD COLUMN IF NOT EXISTS tax_breakdown           JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS customer_tax_id         TEXT,
  ADD COLUMN IF NOT EXISTS customer_fiscal_name    TEXT,
  ADD COLUMN IF NOT EXISTS customer_fiscal_address TEXT,
  ADD COLUMN IF NOT EXISTS rectified_order_id      UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fiscal_record_id        UUID,
  ADD COLUMN IF NOT EXISTS verifactu_hash          TEXT,
  ADD COLUMN IF NOT EXISTS verifactu_qr_url        TEXT;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS chk_orders_invoice_type;

ALTER TABLE public.orders
  ADD CONSTRAINT chk_orders_invoice_type
  CHECK (invoice_type IN ('simplified', 'full', 'rectificative'));

-- ── 5. Base Inmutable Veri*Factu (fiscal_records + fiscal_event_log) ─────────
CREATE TABLE IF NOT EXISTS public.fiscal_records (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence_pos           BIGSERIAL UNIQUE NOT NULL,
  order_id               UUID REFERENCES public.orders(id) ON DELETE RESTRICT,
  record_type            TEXT NOT NULL CHECK (record_type IN ('alta', 'anulacion', 'rectificativa')),
  series                 TEXT NOT NULL,
  invoice_number         TEXT NOT NULL UNIQUE,
  issued_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  issuer_nif             TEXT NOT NULL,
  customer_nif           TEXT,
  tax_breakdown          JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_amount           NUMERIC(12,2) NOT NULL,
  prev_record_hash       TEXT,
  record_hash            TEXT NOT NULL,
  qr_payload_url         TEXT NOT NULL,
  aeat_submission_status TEXT NOT NULL DEFAULT 'ready_for_aeat',
  software_name          TEXT NOT NULL DEFAULT 'BaChan POS & ERP',
  software_version       TEXT NOT NULL DEFAULT '2.15.45',
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fiscal_records_order_id ON public.fiscal_records (order_id);
CREATE INDEX IF NOT EXISTS idx_fiscal_records_issued_at ON public.fiscal_records (issued_at DESC);

CREATE TABLE IF NOT EXISTS public.fiscal_event_log (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence_pos     BIGSERIAL UNIQUE NOT NULL,
  event_type       TEXT NOT NULL,
  order_id         UUID,
  fiscal_record_id UUID,
  staff_id         UUID,
  staff_name       TEXT,
  details          JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_event_hash  TEXT,
  event_hash       TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fiscal_event_log_created_at ON public.fiscal_event_log (created_at DESC);

ALTER TABLE public.fiscal_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_event_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fiscal_records_read_all" ON public.fiscal_records;
CREATE POLICY "fiscal_records_read_all"
  ON public.fiscal_records FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "fiscal_event_log_read_all" ON public.fiscal_event_log;
CREATE POLICY "fiscal_event_log_read_all"
  ON public.fiscal_event_log FOR SELECT
  TO anon, authenticated
  USING (true);

-- Triggers estrictos de INMUTABILIDAD (RD 1007/2023 · Ley 11/2021)
CREATE OR REPLACE FUNCTION public.prevent_fiscal_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Registro fiscal inmutable (RD 1007/2023): operación % prohibida en %.', TG_OP, TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_fiscal_records_immutable ON public.fiscal_records;
CREATE TRIGGER trg_fiscal_records_immutable
  BEFORE UPDATE OR DELETE ON public.fiscal_records
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_fiscal_mutation();

DROP TRIGGER IF EXISTS trg_fiscal_event_log_immutable ON public.fiscal_event_log;
CREATE TRIGGER trg_fiscal_event_log_immutable
  BEFORE UPDATE OR DELETE ON public.fiscal_event_log
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_fiscal_mutation();

-- Helper interno append-only para log de eventos fiscales encadenados SHA-256
CREATE OR REPLACE FUNCTION public.log_fiscal_event(
  p_event_type       TEXT,
  p_details          JSONB DEFAULT '{}'::jsonb,
  p_order_id         UUID DEFAULT NULL,
  p_fiscal_record_id UUID DEFAULT NULL,
  p_staff_id         UUID DEFAULT NULL,
  p_staff_name       TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_prev_hash  TEXT;
  v_now        TIMESTAMPTZ := NOW();
  v_canonical  TEXT;
  v_event_hash TEXT;
  v_id         UUID;
BEGIN
  PERFORM pg_advisory_xact_lock(9071008);

  SELECT event_hash
  INTO v_prev_hash
  FROM public.fiscal_event_log
  ORDER BY sequence_pos DESC
  LIMIT 1;

  v_canonical := format(
    'EVT=%s|ORD=%s|REC=%s|STAFF=%s|TS=%s|PREV=%s|DATA=%s',
    COALESCE(TRIM(p_event_type), 'system_event'),
    COALESCE(p_order_id::text, ''),
    COALESCE(p_fiscal_record_id::text, ''),
    COALESCE(p_staff_name, ''),
    to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    COALESCE(v_prev_hash, 'GENESIS'),
    COALESCE(p_details::text, '{}')
  );

  v_event_hash := UPPER(encode(extensions.digest(v_canonical, 'sha256'), 'hex'));

  INSERT INTO public.fiscal_event_log (
    event_type, order_id, fiscal_record_id, staff_id, staff_name,
    details, prev_event_hash, event_hash, created_at
  )
  VALUES (
    COALESCE(TRIM(p_event_type), 'system_event'),
    p_order_id,
    p_fiscal_record_id,
    p_staff_id,
    NULLIF(TRIM(p_staff_name), ''),
    COALESCE(p_details, '{}'::jsonb),
    v_prev_hash,
    v_event_hash,
    v_now
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.log_fiscal_event(TEXT, JSONB, UUID, UUID, UUID, TEXT) TO anon, authenticated, service_role;

-- Helper interno append-only para emitir registro Veri*Factu con encadenamiento SHA-256
CREATE OR REPLACE FUNCTION public._append_fiscal_record(
  p_order_id       UUID,
  p_record_type    TEXT,
  p_series         TEXT,
  p_invoice_number TEXT,
  p_issued_at      TIMESTAMPTZ,
  p_customer_nif   TEXT,
  p_tax_breakdown  JSONB,
  p_total_amount   NUMERIC,
  p_staff_id       UUID DEFAULT NULL,
  p_staff_name     TEXT DEFAULT NULL
)
RETURNS public.fiscal_records
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_biz_cfg       JSONB;
  v_issuer_nif    TEXT;
  v_vf_mode       TEXT;
  v_prev_hash     TEXT;
  v_issued        TIMESTAMPTZ := COALESCE(p_issued_at, NOW());
  v_date_es       TEXT;
  v_iso_ts        TEXT;
  v_quota_total   NUMERIC := 0;
  v_tipo_factura  TEXT;
  v_canonical     TEXT;
  v_record_hash   TEXT;
  v_qr_base       TEXT;
  v_qr_url        TEXT;
  v_row           public.fiscal_records%ROWTYPE;
BEGIN
  -- Lock transaccional para garantizar cadena SHA-256 lineal sin bifurcaciones
  PERFORM pg_advisory_xact_lock(9071007);

  SELECT value INTO v_biz_cfg FROM public.app_settings WHERE key = 'business_config';
  v_issuer_nif := UPPER(COALESCE(NULLIF(TRIM(v_biz_cfg->>'issuerNif'), ''), 'PENDIENTE-NIF'));
  v_vf_mode := LOWER(COALESCE(NULLIF(TRIM(v_biz_cfg->>'verifactuMode'), ''), 'prepared'));

  SELECT record_hash
  INTO v_prev_hash
  FROM public.fiscal_records
  ORDER BY sequence_pos DESC
  LIMIT 1;

  SELECT COALESCE(SUM(COALESCE((elem->>'quota')::numeric, 0)), 0)
  INTO v_quota_total
  FROM jsonb_array_elements(COALESCE(p_tax_breakdown, '[]'::jsonb)) AS elem;

  v_date_es := to_char(v_issued AT TIME ZONE 'Europe/Madrid', 'DD-MM-YYYY');
  v_iso_ts := to_char(v_issued AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD"T"HH24:MI:SS+01:00');

  v_tipo_factura := CASE
    WHEN p_record_type IN ('rectificativa', 'anulacion') THEN 'R1'
    WHEN p_series LIKE 'FC-%' THEN 'F1'
    ELSE 'F2'
  END;

  v_canonical := format(
    'IDEmisorFactura=%s&NumSerieFactura=%s&FechaExpedicionFactura=%s&TipoFactura=%s&CuotaTotal=%s&ImporteTotal=%s&Huella=%s&FechaHoraHusoGenRegistro=%s',
    v_issuer_nif,
    p_invoice_number,
    v_date_es,
    v_tipo_factura,
    TRIM(TO_CHAR(ROUND(v_quota_total, 2), 'FM999999990.00')),
    TRIM(TO_CHAR(ROUND(COALESCE(p_total_amount, 0), 2), 'FM999999990.00')),
    COALESCE(v_prev_hash, ''),
    v_iso_ts
  );

  v_record_hash := UPPER(encode(extensions.digest(v_canonical, 'sha256'), 'hex'));

  v_qr_base := CASE
    WHEN v_vf_mode = 'live_aeat' THEN 'https://www2.agenciatributaria.gob.es/wlpl/TIKE-CONT/ValidarQR'
    ELSE 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR'
  END;

  v_qr_url := format(
    '%s?nif=%s&numserie=%s&fecha=%s&importe=%s&huella=%s',
    v_qr_base,
    v_issuer_nif,
    p_invoice_number,
    v_date_es,
    TRIM(TO_CHAR(ROUND(COALESCE(p_total_amount, 0), 2), 'FM999999990.00')),
    SUBSTRING(v_record_hash, 1, 16)
  );

  INSERT INTO public.fiscal_records (
    order_id, record_type, series, invoice_number, issued_at,
    issuer_nif, customer_nif, tax_breakdown, total_amount,
    prev_record_hash, record_hash, qr_payload_url, aeat_submission_status
  )
  VALUES (
    p_order_id,
    p_record_type,
    p_series,
    p_invoice_number,
    v_issued,
    v_issuer_nif,
    NULLIF(UPPER(TRIM(COALESCE(p_customer_nif, ''))), ''),
    COALESCE(p_tax_breakdown, '[]'::jsonb),
    ROUND(COALESCE(p_total_amount, 0), 2),
    v_prev_hash,
    v_record_hash,
    v_qr_url,
    'ready_for_aeat'
  )
  RETURNING * INTO v_row;

  PERFORM public.log_fiscal_event(
    'invoice_' || p_record_type,
    jsonb_build_object(
      'series', p_series,
      'invoice_number', p_invoice_number,
      'total_amount', ROUND(COALESCE(p_total_amount, 0), 2),
      'customer_nif', NULLIF(UPPER(TRIM(COALESCE(p_customer_nif, ''))), ''),
      'hash_prefix', SUBSTRING(v_record_hash, 1, 16)
    ),
    p_order_id,
    v_row.id,
    p_staff_id,
    p_staff_name
  );

  -- Encolar sincronización de Ventas en Google Sheets (si existe sheets_sync_outbox)
  BEGIN
    IF to_regclass('public.sheets_sync_outbox') IS NOT NULL AND p_order_id IS NOT NULL THEN
      INSERT INTO public.sheets_sync_outbox (entity_type, entity_id, operation, payload_meta)
      VALUES ('order', p_order_id, 'UPSERT', jsonb_build_object('invoice_number', p_invoice_number, 'series', p_series));
    END IF;
  EXCEPTION WHEN others THEN
    -- Nunca bloquear la emisión fiscal si la cola auxiliar de Sheets falla
    NULL;
  END;

  RETURN v_row;
END;
$$;

-- RPC de verificación de integridad de toda la cadena SHA-256 Veri*Factu
CREATE OR REPLACE FUNCTION public.verify_fiscal_chain()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r              RECORD;
  v_expected     TEXT := NULL;
  v_total        INTEGER := 0;
  v_valid        INTEGER := 0;
  v_broken       INTEGER := 0;
  v_latest_hash  TEXT := NULL;
  v_latest_num   TEXT := NULL;
  v_latest_at    TIMESTAMPTZ := NULL;
  v_series_stats JSONB := '[]'::jsonb;
BEGIN
  FOR r IN
    SELECT sequence_pos, invoice_number, issued_at, prev_record_hash, record_hash
    FROM public.fiscal_records
    ORDER BY sequence_pos ASC
  LOOP
    v_total := v_total + 1;
    IF (v_total = 1 AND r.prev_record_hash IS NULL) OR (v_total > 1 AND r.prev_record_hash = v_expected) THEN
      v_valid := v_valid + 1;
    ELSE
      v_broken := v_broken + 1;
    END IF;
    v_expected := r.record_hash;
    v_latest_hash := r.record_hash;
    v_latest_num := r.invoice_number;
    v_latest_at := r.issued_at;
  END LOOP;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'fiscal_year', fiscal_year,
      'series_code', series_code,
      'series_label', series_label,
      'last_number', last_number
    ) ORDER BY fiscal_year DESC, series_code ASC
  ), '[]'::jsonb)
  INTO v_series_stats
  FROM public.invoice_sequences;

  RETURN jsonb_build_object(
    'ok', (v_broken = 0),
    'total_records', v_total,
    'valid_links', v_valid,
    'broken_links', v_broken,
    'latest_hash', v_latest_hash,
    'latest_invoice_number', v_latest_num,
    'latest_issued_at', v_latest_at,
    'sequences', v_series_stats
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_fiscal_chain() TO anon, authenticated, service_role;

-- ── 6. Actualizar close_pos_order (Firma exacta v30 + Multi-IVA + Series FS/FC + Veri*Factu) ──
DROP FUNCTION IF EXISTS public.close_pos_order(
  UUID, INTEGER, JSONB, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, UUID, TEXT, TEXT, UUID, TEXT, UUID, JSONB, UUID, TEXT, TEXT, TEXT, TEXT, JSONB
);
DROP FUNCTION IF EXISTS public.close_pos_order(
  UUID, INTEGER, UUID, TEXT, TEXT, INTEGER, TEXT, UUID, TEXT, JSONB, TEXT,
  NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, TEXT, UUID, TEXT, UUID, TIMESTAMPTZ, JSONB, UUID
);

CREATE OR REPLACE FUNCTION public.close_pos_order(
  p_order_id                UUID DEFAULT NULL,
  p_expected_version        INTEGER DEFAULT NULL,
  p_table_ref_id            UUID DEFAULT NULL,
  p_table_label             TEXT DEFAULT 'Barra',
  p_channel                 TEXT DEFAULT 'bar',
  p_diners_count            INTEGER DEFAULT 1,
  p_customer_name           TEXT DEFAULT 'Mostrador',
  p_customer_id             UUID DEFAULT NULL,
  p_customer_phone          TEXT DEFAULT NULL,
  p_items                   JSONB DEFAULT '[]'::jsonb,
  p_notes                   TEXT DEFAULT NULL,
  p_discount_amount         NUMERIC DEFAULT 0,
  p_discount_amount_input   NUMERIC DEFAULT 0,
  p_discount_type           TEXT DEFAULT 'percent',
  p_delivery_cost           NUMERIC DEFAULT 0,
  p_tax_rate_pct            NUMERIC DEFAULT 10,
  p_payment_method          TEXT DEFAULT 'cash',
  p_staff_id                UUID DEFAULT NULL,
  p_staff_name              TEXT DEFAULT NULL,
  p_client_tx_id            UUID DEFAULT NULL,
  p_sold_at                 TIMESTAMPTZ DEFAULT NULL,
  p_payments                JSONB DEFAULT NULL,
  p_cash_session_id         UUID DEFAULT NULL,
  p_invoice_type            TEXT DEFAULT 'simplified',
  p_customer_tax_id         TEXT DEFAULT NULL,
  p_customer_fiscal_name    TEXT DEFAULT NULL,
  p_customer_fiscal_address TEXT DEFAULT NULL,
  p_tax_breakdown           JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_order          public.orders%ROWTYPE;
  v_found_order    BOOLEAN := false;
  v_channel        TEXT;
  v_delivery_cost  NUMERIC;
  v_subtotal       NUMERIC := 0;
  v_total          NUMERIC := 0;
  v_tax            NUMERIC := 0;
  v_tax_breakdown  JSONB := '[]'::jsonb;
  v_item           JSONB;
  v_prev_item      JSONB;
  v_line_id        TEXT;
  v_qty            NUMERIC;
  v_prev_sent      NUMERIC;
  v_unsent_qty     NUMERIC;
  v_unsent_delta   JSONB := '[]'::jsonb;
  v_final_items    JSONB := '[]'::jsonb;
  v_inv_type       TEXT := CASE WHEN LOWER(COALESCE(p_invoice_type, 'simplified')) = 'full' THEN 'full' ELSE 'simplified' END;
  v_series_code    TEXT := CASE WHEN LOWER(COALESCE(p_invoice_type, 'simplified')) = 'full' THEN 'FC' ELSE 'FS' END;
  v_seq_row        RECORD;
  v_series_label   TEXT;
  v_ticket_number  TEXT;
  v_sold_at        TIMESTAMPTZ;
  v_round_num      INTEGER;
  v_closing_round  public.order_rounds%ROWTYPE;
  v_pay_meta       JSONB;
  v_fiscal_row     public.fiscal_records%ROWTYPE;
BEGIN
  IF p_client_tx_id IS NOT NULL THEN
    SELECT * INTO v_order
    FROM public.orders
    WHERE client_tx_id = p_client_tx_id
      AND status = 'completed';

    IF FOUND THEN
      RETURN jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'ticket_number', v_order.ticket_number,
        'order', to_jsonb(v_order),
        'unsent_delta', '[]'::jsonb
      );
    END IF;
  END IF;

  v_channel := CASE
    WHEN p_channel IN ('local', 'bar', 'takeaway', 'delivery') THEN p_channel
    ELSE 'bar'
  END;
  v_delivery_cost := CASE WHEN v_channel = 'delivery' THEN GREATEST(COALESCE(p_delivery_cost, 0), 0) ELSE 0 END;
  v_sold_at := COALESCE(p_sold_at, NOW());

  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    v_found_order := FOUND;
  ELSIF p_client_tx_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE client_tx_id = p_client_tx_id FOR UPDATE;
    v_found_order := FOUND;
  END IF;

  IF NOT v_found_order AND p_table_ref_id IS NOT NULL THEN
    SELECT * INTO v_order
    FROM public.orders
    WHERE table_ref_id = p_table_ref_id
      AND status IN ('open', 'pending')
    FOR UPDATE;
    v_found_order := FOUND;
  END IF;

  IF v_found_order THEN
    IF v_order.status = 'completed' THEN
      RETURN jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'ticket_number', v_order.ticket_number,
        'order', to_jsonb(v_order),
        'unsent_delta', '[]'::jsonb
      );
    END IF;

    IF p_expected_version IS NOT NULL AND v_order.version <> p_expected_version THEN
      RETURN jsonb_build_object(
        'ok', false,
        'conflict', true,
        'error', 'La mesa fue modificada en otro dispositivo. Se ha recargado antes de cobrar.',
        'current_order', to_jsonb(v_order)
      );
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    v_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
    IF v_qty <= 0 THEN CONTINUE; END IF;

    v_line_id := COALESCE(NULLIF(v_item->>'line_id', ''), NULLIF(v_item->>'cartId', ''), NULLIF(v_item->>'id', ''), gen_random_uuid()::text);
    v_prev_sent := GREATEST(COALESCE((v_item->>'sent_qty')::numeric, 0), 0);

    IF v_found_order AND jsonb_typeof(v_order.items) = 'array' THEN
      SELECT elem INTO v_prev_item
      FROM jsonb_array_elements(v_order.items) AS elem
      WHERE COALESCE(NULLIF(elem->>'line_id', ''), NULLIF(elem->>'cartId', ''), elem->>'id') = v_line_id
      LIMIT 1;

      IF v_prev_item IS NOT NULL THEN
        v_prev_sent := GREATEST(COALESCE((v_prev_item->>'sent_qty')::numeric, 0), 0);
      END IF;
    END IF;

    v_unsent_qty := GREATEST(v_qty - v_prev_sent, 0);
    v_subtotal := v_subtotal + (COALESCE((v_item->>'price')::numeric, 0) * v_qty);

    v_final_items := v_final_items || jsonb_build_array(
      v_item || jsonb_build_object(
        'line_id', v_line_id,
        'quantity', v_qty,
        'sent_qty', GREATEST(v_prev_sent, v_qty)
      )
    );

    IF v_unsent_qty > 0 THEN
      v_unsent_delta := v_unsent_delta || jsonb_build_array(
        jsonb_build_object(
          'line_id', v_line_id,
          'id', v_item->>'id',
          'name', v_item->>'name',
          'modifier', v_item->>'modifier',
          'quantity', v_unsent_qty,
          'price', COALESCE((v_item->>'price')::numeric, 0),
          'recipe_id', v_item->>'recipe_id',
          'ingredient_id', v_item->>'ingredient_id',
          'quantity_multiplier', COALESCE((v_item->>'quantity_multiplier')::numeric, 1)
        )
      );
    END IF;
  END LOOP;

  v_total := GREATEST(0, ROUND(v_subtotal - COALESCE(p_discount_amount, 0) + v_delivery_cost, 2));

  -- Desglose Multi-IVA automático
  IF p_tax_breakdown IS NOT NULL AND jsonb_typeof(p_tax_breakdown) = 'array' AND jsonb_array_length(p_tax_breakdown) > 0 THEN
    v_tax_breakdown := p_tax_breakdown;
  ELSE
    v_tax_breakdown := public.compute_order_tax_breakdown(
      v_final_items,
      v_channel,
      COALESCE(p_discount_amount, 0),
      v_delivery_cost,
      COALESCE(p_tax_rate_pct, 10)
    );
  END IF;

  SELECT COALESCE(SUM(COALESCE((elem->>'quota')::numeric, 0)), 0)
  INTO v_tax
  FROM jsonb_array_elements(v_tax_breakdown) AS elem;
  v_tax := ROUND(v_tax, 2);

  -- Serie fiscal correlativa FS-YYYY-NNNN o FC-YYYY-NNNN (exclusivamente al cobrar)
  SELECT * INTO v_seq_row FROM public.next_invoice_number(v_series_code, EXTRACT(YEAR FROM v_sold_at)::int);
  v_series_label := v_seq_row.series_label;
  v_ticket_number := v_seq_row.invoice_number;

  -- Descontar SOLO unidades no marchadas previamente
  IF jsonb_array_length(v_unsent_delta) > 0 THEN
    PERFORM public._deduct_stock_for_items_delta(v_unsent_delta);
  END IF;

  IF v_found_order THEN
    UPDATE public.orders
    SET customer_name           = COALESCE(NULLIF(TRIM(p_customer_name), ''), customer_name, 'Mostrador'),
        customer_id             = COALESCE(p_customer_id, customer_id),
        customer_phone          = COALESCE(NULLIF(TRIM(p_customer_phone), ''), customer_phone),
        customer_tax_id         = COALESCE(NULLIF(UPPER(TRIM(p_customer_tax_id)), ''), customer_tax_id),
        customer_fiscal_name    = COALESCE(NULLIF(TRIM(p_customer_fiscal_name), ''), customer_fiscal_name),
        customer_fiscal_address = COALESCE(NULLIF(TRIM(p_customer_fiscal_address), ''), customer_fiscal_address),
        table_id                = COALESCE(NULLIF(TRIM(p_table_label), ''), table_id, 'Barra'),
        channel                 = v_channel,
        diners_count            = GREATEST(COALESCE(p_diners_count, diners_count, 1), 1),
        invoice_type            = v_inv_type,
        invoice_series          = v_series_label,
        ticket_number           = v_ticket_number,
        total                   = v_total,
        paid_amount             = v_total,
        tax_amount              = v_tax,
        tax_breakdown           = v_tax_breakdown,
        discount_amount         = COALESCE(p_discount_amount, 0),
        discount_amount_input   = COALESCE(p_discount_amount_input, 0),
        discount_type           = COALESCE(p_discount_type, 'percent'),
        delivery_cost           = v_delivery_cost,
        items                   = v_final_items,
        notes                   = COALESCE(NULLIF(TRIM(p_notes), ''), notes),
        status                  = 'completed',
        payment_method          = COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
        sold_at                 = v_sold_at,
        stock_deducted_at       = NOW(),
        staff_id                = COALESCE(p_staff_id, staff_id),
        staff_name              = COALESCE(p_staff_name, staff_name),
        client_tx_id            = COALESCE(p_client_tx_id, client_tx_id),
        version                 = version + 1
    WHERE id = v_order.id
    RETURNING * INTO v_order;
  ELSE
    INSERT INTO public.orders (
      customer_name, customer_id, customer_phone,
      customer_tax_id, customer_fiscal_name, customer_fiscal_address,
      table_ref_id, table_id, channel, diners_count,
      invoice_type, invoice_series, ticket_number,
      total, paid_amount, tax_amount, tax_breakdown,
      discount_amount, discount_amount_input, discount_type, delivery_cost,
      items, notes, status, payment_method,
      opened_at, sold_at, last_round_at, stock_deducted_at,
      version, staff_id, staff_name, opened_by_staff_id, opened_by_staff_name, client_tx_id
    )
    VALUES (
      COALESCE(NULLIF(TRIM(p_customer_name), ''), 'Mostrador'),
      p_customer_id,
      NULLIF(TRIM(COALESCE(p_customer_phone, '')), ''),
      NULLIF(UPPER(TRIM(COALESCE(p_customer_tax_id, ''))), ''),
      NULLIF(TRIM(COALESCE(p_customer_fiscal_name, '')), ''),
      NULLIF(TRIM(COALESCE(p_customer_fiscal_address, '')), ''),
      p_table_ref_id,
      COALESCE(NULLIF(TRIM(p_table_label), ''), 'Barra'),
      v_channel,
      GREATEST(COALESCE(p_diners_count, 1), 1),
      v_inv_type,
      v_series_label,
      v_ticket_number,
      v_total,
      v_total,
      v_tax,
      v_tax_breakdown,
      COALESCE(p_discount_amount, 0),
      COALESCE(p_discount_amount_input, 0),
      COALESCE(p_discount_type, 'percent'),
      v_delivery_cost,
      v_final_items,
      NULLIF(TRIM(COALESCE(p_notes, '')), ''),
      'completed',
      COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
      v_sold_at,
      v_sold_at,
      v_sold_at,
      NOW(),
      1,
      p_staff_id,
      p_staff_name,
      p_staff_id,
      p_staff_name,
      p_client_tx_id
    )
    RETURNING * INTO v_order;
  END IF;

  IF jsonb_array_length(v_unsent_delta) > 0 THEN
    SELECT COALESCE(MAX(round_number), 0) + 1 INTO v_round_num
    FROM public.order_rounds
    WHERE order_id = v_order.id;

    INSERT INTO public.order_rounds (
      order_id, round_number, items_delta, notes,
      stock_deducted, staff_id, staff_name
    )
    VALUES (
      v_order.id, v_round_num, v_unsent_delta, NULLIF(TRIM(COALESCE(p_notes, '')), ''),
      true, p_staff_id, p_staff_name
    )
    RETURNING * INTO v_closing_round;
  END IF;

  -- Registrar pagos en order_payments y resumir en orders.payments_summary
  v_pay_meta := public._record_order_payments(
    v_order.id,
    p_cash_session_id,
    p_payments,
    p_payment_method,
    v_total,
    v_sold_at,
    p_staff_id,
    p_staff_name
  );

  -- Emitir registro fiscal inmutable Veri*Factu (SHA-256 + QR)
  v_fiscal_row := public._append_fiscal_record(
    v_order.id,
    'alta',
    v_series_label,
    v_ticket_number,
    v_sold_at,
    v_order.customer_tax_id,
    v_tax_breakdown,
    v_total,
    p_staff_id,
    p_staff_name
  );

  UPDATE public.orders
  SET payment_method   = v_pay_meta->>'payment_method',
      payments_summary = v_pay_meta->'payments_summary',
      cash_session_id  = CASE WHEN NULLIF(v_pay_meta->>'cash_session_id', '') IS NOT NULL THEN (v_pay_meta->>'cash_session_id')::uuid ELSE cash_session_id END,
      fiscal_record_id = v_fiscal_row.id,
      verifactu_hash   = v_fiscal_row.record_hash,
      verifactu_qr_url = v_fiscal_row.qr_payload_url
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  RETURN jsonb_build_object(
    'ok', true,
    'ticket_number', v_ticket_number,
    'invoice_series', v_series_label,
    'verifactu_hash', v_fiscal_row.record_hash,
    'verifactu_qr_url', v_fiscal_row.qr_payload_url,
    'order', to_jsonb(v_order),
    'unsent_delta', v_unsent_delta
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.close_pos_order(
  UUID, INTEGER, UUID, TEXT, TEXT, INTEGER, TEXT, UUID, TEXT, JSONB, TEXT,
  NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, TEXT, UUID, TEXT, UUID, TIMESTAMPTZ,
  JSONB, UUID, TEXT, TEXT, TEXT, TEXT, JSONB
) TO anon, authenticated, service_role;

-- ── 7. Actualizar split_pos_order para usar FS-YYYY-NNNN + Multi-IVA + Veri*Factu ──
CREATE OR REPLACE FUNCTION public.split_pos_order(
  p_source_order_id  UUID,
  p_expected_version INTEGER DEFAULT NULL,
  p_mode             TEXT DEFAULT 'items',
  p_split_items      JSONB DEFAULT '[]'::jsonb,
  p_split_parts      INTEGER DEFAULT 2,
  p_split_amount     NUMERIC DEFAULT NULL,
  p_payments         JSONB DEFAULT NULL,
  p_payment_method   TEXT DEFAULT 'cash',
  p_tax_rate_pct     NUMERIC DEFAULT 10,
  p_staff_id         UUID DEFAULT NULL,
  p_staff_name       TEXT DEFAULT NULL,
  p_client_tx_id     UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_src           public.orders%ROWTYPE;
  v_child         public.orders%ROWTYPE;
  v_item          JSONB;
  v_req           JSONB;
  v_line_id       TEXT;
  v_src_qty       NUMERIC;
  v_src_sent      NUMERIC;
  v_take_qty      NUMERIC;
  v_rem_qty       NUMERIC;
  v_take_sent     NUMERIC;
  v_rem_sent      NUMERIC;
  v_take_unsent   NUMERIC;
  v_child_items   JSONB := '[]'::jsonb;
  v_rem_items     JSONB := '[]'::jsonb;
  v_unsent_delta  JSONB := '[]'::jsonb;
  v_child_total   NUMERIC := 0;
  v_child_tax     NUMERIC := 0;
  v_child_tb      JSONB := '[]'::jsonb;
  v_rem_subtotal  NUMERIC := 0;
  v_rem_total     NUMERIC := 0;
  v_rem_tax       NUMERIC := 0;
  v_seq_row       RECORD;
  v_ticket_num    TEXT;
  v_series_label  TEXT;
  v_pay_meta      JSONB;
  v_fiscal_row    public.fiscal_records%ROWTYPE;
  v_now           TIMESTAMPTZ := NOW();
  v_remaining_due NUMERIC;
  v_new_paid      NUMERIC;
  v_source_closed BOOLEAN := false;
BEGIN
  IF p_client_tx_id IS NOT NULL THEN
    SELECT * INTO v_child FROM public.orders WHERE client_tx_id = p_client_tx_id AND status = 'completed';
    IF FOUND THEN
      SELECT * INTO v_src FROM public.orders WHERE id = p_source_order_id;
      RETURN jsonb_build_object('ok', true, 'idempotent_replay', true, 'child_order', to_jsonb(v_child), 'source_order', to_jsonb(v_src));
    END IF;
  END IF;

  SELECT * INTO v_src FROM public.orders WHERE id = p_source_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Cuenta abierta no encontrada.');
  END IF;

  IF v_src.status NOT IN ('open', 'pending') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo se pueden separar cuentas abiertas.');
  END IF;

  IF p_expected_version IS NOT NULL AND v_src.version <> p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'conflict', true, 'error', 'La mesa cambió en otro dispositivo.', 'current_order', to_jsonb(v_src));
  END IF;

  IF p_mode = 'equal' THEN
    v_remaining_due := GREATEST(0, ROUND(COALESCE(v_src.total, 0) - COALESCE(v_src.paid_amount, 0), 2));
    IF v_remaining_due <= 0.01 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Esta cuenta ya no tiene saldo pendiente.');
    END IF;

    v_child_total := CASE
      WHEN p_split_amount IS NOT NULL AND p_split_amount > 0 THEN LEAST(ROUND(p_split_amount, 2), v_remaining_due)
      ELSE LEAST(ROUND(COALESCE(v_src.total, 0) / GREATEST(COALESCE(p_split_parts, 2), 2), 2), v_remaining_due)
    END;

    v_child_items := jsonb_build_array(
      jsonb_build_object(
        'line_id', gen_random_uuid()::text,
        'id', 'split-equal',
        'name', format('Parte cuenta %s (÷%s)', COALESCE(v_src.table_id, 'Mesa'), GREATEST(COALESCE(p_split_parts, 2), 2)),
        'quantity', 1,
        'sent_qty', 1,
        'price', v_child_total,
        'cost', 0,
        'tax_category', 'food_standard'
      )
    );

    v_child_tb := public.compute_order_tax_breakdown(v_child_items, COALESCE(v_src.channel, 'local'), 0, 0, COALESCE(p_tax_rate_pct, 10));
    SELECT COALESCE(SUM(COALESCE((elem->>'quota')::numeric, 0)), 0) INTO v_child_tax FROM jsonb_array_elements(v_child_tb) AS elem;
    v_child_tax := ROUND(v_child_tax, 2);

    SELECT * INTO v_seq_row FROM public.next_invoice_number('FS', EXTRACT(YEAR FROM v_now)::int);
    v_series_label := v_seq_row.series_label;
    v_ticket_num := v_seq_row.invoice_number;

    INSERT INTO public.orders (
      parent_order_id, customer_name, table_ref_id, table_id, channel, diners_count,
      invoice_type, invoice_series, ticket_number, total, paid_amount, tax_amount, tax_breakdown,
      discount_amount, delivery_cost, items, notes, status, payment_method,
      opened_at, sold_at, stock_deducted_at, version, staff_id, staff_name, client_tx_id
    )
    VALUES (
      v_src.id, COALESCE(v_src.customer_name, v_src.table_id, 'Mesa') || ' (Parte)',
      NULL, v_src.table_id, v_src.channel, 1,
      'simplified', v_series_label, v_ticket_num, v_child_total, v_child_total, v_child_tax, v_child_tb,
      0, 0, v_child_items, format('Cobro dividido ÷%s de %s', GREATEST(COALESCE(p_split_parts, 2), 2), COALESCE(v_src.table_id, 'Mesa')),
      'completed', COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
      v_now, v_now, v_now, 1, p_staff_id, p_staff_name, p_client_tx_id
    )
    RETURNING * INTO v_child;

    v_pay_meta := public._record_order_payments(
      v_child.id, NULL, p_payments, p_payment_method, v_child_total, v_now, p_staff_id, p_staff_name
    );

    v_fiscal_row := public._append_fiscal_record(
      v_child.id, 'alta', v_series_label, v_ticket_num, v_now, NULL, v_child_tb, v_child_total, p_staff_id, p_staff_name
    );

    UPDATE public.orders
    SET payment_method   = v_pay_meta->>'payment_method',
        payments_summary = v_pay_meta->'payments_summary',
        cash_session_id  = CASE WHEN NULLIF(v_pay_meta->>'cash_session_id', '') IS NOT NULL THEN (v_pay_meta->>'cash_session_id')::uuid ELSE cash_session_id END,
        fiscal_record_id = v_fiscal_row.id,
        verifactu_hash   = v_fiscal_row.record_hash,
        verifactu_qr_url = v_fiscal_row.qr_payload_url
    WHERE id = v_child.id
    RETURNING * INTO v_child;

    v_new_paid := ROUND(COALESCE(v_src.paid_amount, 0) + v_child_total, 2);

    IF (COALESCE(v_src.total, 0) - v_new_paid) <= 0.01 THEN
      FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(v_src.items, '[]'::jsonb))
      LOOP
        v_take_unsent := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0) - COALESCE((v_item->>'sent_qty')::numeric, 0), 0);
        IF v_take_unsent > 0 THEN
          v_unsent_delta := v_unsent_delta || jsonb_build_array(v_item || jsonb_build_object('quantity', v_take_unsent));
        END IF;
      END LOOP;
      IF jsonb_array_length(v_unsent_delta) > 0 THEN
        PERFORM public._deduct_stock_for_items_delta(v_unsent_delta);
      END IF;

      UPDATE public.orders
      SET paid_amount       = v_src.total,
          status            = 'cancelled',
          void_reason       = 'Saldada mediante división en tickets parciales',
          table_ref_id      = NULL,
          stock_deducted_at = NOW(),
          version           = version + 1
      WHERE id = v_src.id
      RETURNING * INTO v_src;
      v_source_closed := true;
    ELSE
      UPDATE public.orders
      SET paid_amount = v_new_paid,
          version     = version + 1
      WHERE id = v_src.id
      RETURNING * INTO v_src;
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'mode', 'equal',
      'source_closed', v_source_closed,
      'child_order', to_jsonb(v_child),
      'source_order', to_jsonb(v_src)
    );
  END IF;

  -- Modo 'items'
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(v_src.items, '[]'::jsonb))
  LOOP
    v_line_id := COALESCE(NULLIF(v_item->>'line_id', ''), NULLIF(v_item->>'cartId', ''), v_item->>'id');
    v_src_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
    v_src_sent := GREATEST(COALESCE((v_item->>'sent_qty')::numeric, 0), 0);

    SELECT elem INTO v_req
    FROM jsonb_array_elements(COALESCE(p_split_items, '[]'::jsonb)) AS elem
    WHERE COALESCE(NULLIF(elem->>'line_id', ''), elem->>'id') = v_line_id
    LIMIT 1;

    v_take_qty := LEAST(v_src_qty, GREATEST(COALESCE((v_req->>'quantity')::numeric, 0), 0));
    v_rem_qty := v_src_qty - v_take_qty;

    IF v_take_qty > 0 THEN
      v_take_sent := LEAST(v_src_sent, v_take_qty);
      v_take_unsent := GREATEST(v_take_qty - v_take_sent, 0);
      v_child_total := v_child_total + (COALESCE((v_item->>'price')::numeric, 0) * v_take_qty);

      v_child_items := v_child_items || jsonb_build_array(
        v_item || jsonb_build_object('line_id', v_line_id, 'quantity', v_take_qty, 'sent_qty', v_take_qty)
      );

      IF v_take_unsent > 0 THEN
        v_unsent_delta := v_unsent_delta || jsonb_build_array(
          v_item || jsonb_build_object('line_id', v_line_id, 'quantity', v_take_unsent)
        );
      END IF;
    ELSE
      v_take_sent := 0;
    END IF;

    IF v_rem_qty > 0 THEN
      v_rem_sent := GREATEST(v_src_sent - v_take_sent, 0);
      v_rem_subtotal := v_rem_subtotal + (COALESCE((v_item->>'price')::numeric, 0) * v_rem_qty);
      v_rem_items := v_rem_items || jsonb_build_array(
        v_item || jsonb_build_object('line_id', v_line_id, 'quantity', v_rem_qty, 'sent_qty', v_rem_sent)
      );
    END IF;
  END LOOP;

  IF jsonb_array_length(v_child_items) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Selecciona al menos un artículo para separar.');
  END IF;

  v_child_total := ROUND(v_child_total, 2);
  v_child_tb := public.compute_order_tax_breakdown(v_child_items, COALESCE(v_src.channel, 'local'), 0, 0, COALESCE(p_tax_rate_pct, 10));
  SELECT COALESCE(SUM(COALESCE((elem->>'quota')::numeric, 0)), 0) INTO v_child_tax FROM jsonb_array_elements(v_child_tb) AS elem;
  v_child_tax := ROUND(v_child_tax, 2);

  IF jsonb_array_length(v_unsent_delta) > 0 THEN
    PERFORM public._deduct_stock_for_items_delta(v_unsent_delta);
  END IF;

  SELECT * INTO v_seq_row FROM public.next_invoice_number('FS', EXTRACT(YEAR FROM v_now)::int);
  v_series_label := v_seq_row.series_label;
  v_ticket_num := v_seq_row.invoice_number;

  INSERT INTO public.orders (
    parent_order_id, customer_name, table_ref_id, table_id, channel, diners_count,
    invoice_type, invoice_series, ticket_number, total, paid_amount, tax_amount, tax_breakdown,
    discount_amount, delivery_cost, items, notes, status, payment_method,
    opened_at, sold_at, stock_deducted_at, version, staff_id, staff_name, client_tx_id
  )
  VALUES (
    v_src.id, COALESCE(v_src.customer_name, v_src.table_id, 'Mesa') || ' (Separada)',
    NULL, v_src.table_id, v_src.channel, 1,
    'simplified', v_series_label, v_ticket_num, v_child_total, v_child_total, v_child_tax, v_child_tb,
    0, 0, v_child_items, format('Cuenta separada de %s', COALESCE(v_src.table_id, 'Mesa')),
    'completed', COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
    v_now, v_now, v_now, 1, p_staff_id, p_staff_name, p_client_tx_id
  )
  RETURNING * INTO v_child;

  v_pay_meta := public._record_order_payments(
    v_child.id, NULL, p_payments, p_payment_method, v_child_total, v_now, p_staff_id, p_staff_name
  );

  v_fiscal_row := public._append_fiscal_record(
    v_child.id, 'alta', v_series_label, v_ticket_num, v_now, NULL, v_child_tb, v_child_total, p_staff_id, p_staff_name
  );

  UPDATE public.orders
  SET payment_method   = v_pay_meta->>'payment_method',
      payments_summary = v_pay_meta->'payments_summary',
      cash_session_id  = CASE WHEN NULLIF(v_pay_meta->>'cash_session_id', '') IS NOT NULL THEN (v_pay_meta->>'cash_session_id')::uuid ELSE cash_session_id END,
      fiscal_record_id = v_fiscal_row.id,
      verifactu_hash   = v_fiscal_row.record_hash,
      verifactu_qr_url = v_fiscal_row.qr_payload_url
  WHERE id = v_child.id
  RETURNING * INTO v_child;

  IF jsonb_array_length(v_rem_items) = 0 THEN
    UPDATE public.orders
    SET items        = '[]'::jsonb,
        total        = 0,
        tax_amount   = 0,
        status       = 'cancelled',
        void_reason  = 'Saldada completamente mediante separación de cuenta',
        table_ref_id = NULL,
        version      = version + 1
    WHERE id = v_src.id
    RETURNING * INTO v_src;
    v_source_closed := true;
  ELSE
    v_rem_total := GREATEST(0, ROUND(v_rem_subtotal - COALESCE(v_src.discount_amount, 0) + COALESCE(v_src.delivery_cost, 0), 2));
    v_rem_tax := CASE
      WHEN COALESCE(p_tax_rate_pct, 0) > 0 THEN ROUND(v_rem_total - (v_rem_total / (1 + p_tax_rate_pct / 100.0)), 2)
      ELSE 0
    END;

    UPDATE public.orders
    SET items      = v_rem_items,
        total      = v_rem_total,
        tax_amount = v_rem_tax,
        version    = version + 1
    WHERE id = v_src.id
    RETURNING * INTO v_src;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'mode', 'items',
    'source_closed', v_source_closed,
    'child_order', to_jsonb(v_child),
    'source_order', to_jsonb(v_src)
  );
END;
$$;

-- ── 8. Actualizar void_pos_order para emitir Rectificativa FR + registro Veri*Factu ──
CREATE OR REPLACE FUNCTION public.void_pos_order(
  p_order_id      UUID,
  p_reason        TEXT,
  p_restore_stock BOOLEAN DEFAULT false,
  p_staff_id      UUID DEFAULT NULL,
  p_staff_name    TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_order         public.orders%ROWTYPE;
  v_clean_reason  TEXT;
  v_item          JSONB;
  v_qty           NUMERIC;
  v_mult          NUMERIC;
  v_recipe_id     UUID;
  v_ingredient_id UUID;
  v_recipe        RECORD;
  v_fraction      NUMERIC;
  v_seq_row       RECORD;
  v_neg_tb        JSONB := '[]'::jsonb;
  v_tb_elem       JSONB;
  v_fiscal_row    public.fiscal_records%ROWTYPE;
  v_fr_number     TEXT := NULL;
BEGIN
  v_clean_reason := COALESCE(TRIM(p_reason), '');
  IF length(v_clean_reason) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Indica un motivo de anulación obligatorio.');
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ticket no encontrado.');
  END IF;

  IF v_order.status = 'cancelled' THEN
    RETURN jsonb_build_object('ok', true, 'already_cancelled', true, 'order', to_jsonb(v_order));
  END IF;

  IF COALESCE(p_restore_stock, false) = true AND COALESCE(v_order.stock_restored, false) = false THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(v_order.items, '[]'::jsonb))
    LOOP
      v_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
      IF v_qty <= 0 THEN CONTINUE; END IF;
      v_mult := GREATEST(COALESCE((v_item->>'quantity_multiplier')::numeric, 1), 0.0001);
      v_recipe_id := CASE WHEN NULLIF(v_item->>'recipe_id', '') IS NOT NULL THEN (v_item->>'recipe_id')::uuid ELSE NULL END;
      v_ingredient_id := CASE WHEN NULLIF(v_item->>'ingredient_id', '') IS NOT NULL THEN (v_item->>'ingredient_id')::uuid ELSE NULL END;

      IF v_ingredient_id IS NOT NULL AND v_recipe_id IS NULL THEN
        UPDATE public.ingredients
        SET stock = COALESCE(stock, 0) + (v_qty * v_mult)
        WHERE id = v_ingredient_id;
      ELSIF v_recipe_id IS NOT NULL THEN
        SELECT yield_scenario, net_yield, portions, serving_weight_g
        INTO v_recipe
        FROM public.recipes
        WHERE id = v_recipe_id;

        IF FOUND THEN
          IF v_recipe.yield_scenario = 'weight' AND COALESCE(v_recipe.serving_weight_g, 0) > 0 AND COALESCE(v_recipe.net_yield, 0) > 0 THEN
            v_fraction := (v_recipe.serving_weight_g / v_recipe.net_yield) * (v_qty * v_mult);
          ELSIF v_recipe.yield_scenario = 'weight' THEN
            v_fraction := v_qty * v_mult;
          ELSE
            v_fraction := (v_qty * v_mult) / GREATEST(COALESCE(v_recipe.portions, 1), 1);
          END IF;
          PERFORM public._restore_recipe_batch_fraction(v_recipe_id, v_fraction, 0);
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Si el ticket estaba emitido fiscalmente (status = 'completed'), registrar Rectificativa FR en fiscal_records
  IF v_order.status = 'completed' AND NULLIF(TRIM(COALESCE(v_order.ticket_number, '')), '') IS NOT NULL THEN
    FOR v_tb_elem IN SELECT * FROM jsonb_array_elements(COALESCE(v_order.tax_breakdown, '[]'::jsonb))
    LOOP
      v_neg_tb := v_neg_tb || jsonb_build_array(
        jsonb_build_object(
          'rate', COALESCE((v_tb_elem->>'rate')::numeric, 10),
          'base', -ABS(COALESCE((v_tb_elem->>'base')::numeric, 0)),
          'quota', -ABS(COALESCE((v_tb_elem->>'quota')::numeric, 0)),
          'gross', -ABS(COALESCE((v_tb_elem->>'gross')::numeric, 0))
        )
      );
    END LOOP;

    SELECT * INTO v_seq_row FROM public.next_invoice_number('FR', EXTRACT(YEAR FROM NOW())::int);
    v_fr_number := v_seq_row.invoice_number;

    v_fiscal_row := public._append_fiscal_record(
      v_order.id,
      'anulacion',
      v_seq_row.series_label,
      v_fr_number,
      NOW(),
      v_order.customer_tax_id,
      v_neg_tb,
      -ABS(COALESCE(v_order.total, 0)),
      p_staff_id,
      p_staff_name
    );
  END IF;

  UPDATE public.orders
  SET status                  = 'cancelled',
      cancelled_by_staff_id   = p_staff_id,
      cancelled_by_staff_name = COALESCE(NULLIF(TRIM(p_staff_name), ''), 'Operario'),
      cancelled_at            = NOW(),
      void_reason             = CASE WHEN v_fr_number IS NOT NULL THEN v_clean_reason || ' [' || v_fr_number || ']' ELSE v_clean_reason END,
      stock_restored          = COALESCE(p_restore_stock, false),
      table_ref_id            = NULL,
      version                 = version + 1
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  RETURN jsonb_build_object(
    'ok', true,
    'rectificative_number', v_fr_number,
    'order', to_jsonb(v_order)
  );
END;
$$;

-- ── 9. Nuevo RPC: Canje trazado de Ticket FS a Factura Completa FC ──────────
CREATE OR REPLACE FUNCTION public.convert_order_to_full_invoice(
  p_order_id                UUID,
  p_customer_tax_id         TEXT,
  p_customer_fiscal_name    TEXT,
  p_customer_fiscal_address TEXT DEFAULT NULL,
  p_customer_id             UUID DEFAULT NULL,
  p_staff_id                UUID DEFAULT NULL,
  p_staff_name              TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_orig          public.orders%ROWTYPE;
  v_fc            public.orders%ROWTYPE;
  v_clean_nif     TEXT := UPPER(TRIM(COALESCE(p_customer_tax_id, '')));
  v_clean_name    TEXT := TRIM(COALESCE(p_customer_fiscal_name, ''));
  v_clean_addr    TEXT := NULLIF(TRIM(COALESCE(p_customer_fiscal_address, '')), '');
  v_tb            JSONB;
  v_neg_tb        JSONB := '[]'::jsonb;
  v_tb_elem       JSONB;
  v_fr_seq        RECORD;
  v_fc_seq        RECORD;
  v_fr_rec        public.fiscal_records%ROWTYPE;
  v_fc_rec        public.fiscal_records%ROWTYPE;
  v_now           TIMESTAMPTZ := NOW();
BEGIN
  IF length(v_clean_nif) < 8 OR length(v_clean_name) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NIF/CIF y Razón Social son obligatorios para emitir Factura Completa.');
  END IF;

  SELECT * INTO v_orig FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ticket original no encontrado.');
  END IF;

  IF v_orig.status <> 'completed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo se pueden convertir a Factura Completa tickets cobrados.');
  END IF;

  -- Idempotencia: si ya es Factura Completa, devolverla sin duplicar
  IF v_orig.invoice_type = 'full' AND v_orig.invoice_series LIKE 'FC-%' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_full', true,
      'invoice_number', v_orig.ticket_number,
      'order', to_jsonb(v_orig)
    );
  END IF;

  -- Asegurar desglose Multi-IVA
  IF v_orig.tax_breakdown IS NOT NULL AND jsonb_typeof(v_orig.tax_breakdown) = 'array' AND jsonb_array_length(v_orig.tax_breakdown) > 0 THEN
    v_tb := v_orig.tax_breakdown;
  ELSE
    v_tb := public.compute_order_tax_breakdown(
      v_orig.items,
      COALESCE(v_orig.channel, 'local'),
      COALESCE(v_orig.discount_amount, 0),
      COALESCE(v_orig.delivery_cost, 0),
      10
    );
  END IF;

  FOR v_tb_elem IN SELECT * FROM jsonb_array_elements(v_tb)
  LOOP
    v_neg_tb := v_neg_tb || jsonb_build_array(
      jsonb_build_object(
        'rate', COALESCE((v_tb_elem->>'rate')::numeric, 10),
        'base', -ABS(COALESCE((v_tb_elem->>'base')::numeric, 0)),
        'quota', -ABS(COALESCE((v_tb_elem->>'quota')::numeric, 0)),
        'gross', -ABS(COALESCE((v_tb_elem->>'gross')::numeric, 0))
      )
    );
  END LOOP;

  -- 1. Emitir Rectificativa por sustitución (FR) del ticket FS original en fiscal_records
  SELECT * INTO v_fr_seq FROM public.next_invoice_number('FR', EXTRACT(YEAR FROM v_now)::int);
  v_fr_rec := public._append_fiscal_record(
    v_orig.id,
    'rectificativa',
    v_fr_seq.series_label,
    v_fr_seq.invoice_number,
    v_now,
    v_clean_nif,
    v_neg_tb,
    -ABS(COALESCE(v_orig.total, 0)),
    p_staff_id,
    p_staff_name
  );

  -- 2. Emitir nueva serie FC correlativa y crear orden completa sin duplicar stock ni descuadrar caja Z
  SELECT * INTO v_fc_seq FROM public.next_invoice_number('FC', EXTRACT(YEAR FROM v_now)::int);

  INSERT INTO public.orders (
    rectified_order_id, customer_id, customer_name, customer_phone,
    customer_tax_id, customer_fiscal_name, customer_fiscal_address,
    table_id, channel, diners_count,
    invoice_type, invoice_series, ticket_number,
    total, paid_amount, tax_amount, tax_breakdown, discount_amount, delivery_cost,
    items, notes, status, payment_method, payments_summary, cash_session_id,
    opened_at, sold_at, stock_deducted_at, version, staff_id, staff_name
  )
  VALUES (
    v_orig.id,
    COALESCE(p_customer_id, v_orig.customer_id),
    v_clean_name,
    v_orig.customer_phone,
    v_clean_nif,
    v_clean_name,
    v_clean_addr,
    v_orig.table_id,
    v_orig.channel,
    v_orig.diners_count,
    'full',
    v_fc_seq.series_label,
    v_fc_seq.invoice_number,
    v_orig.total,
    COALESCE(v_orig.paid_amount, v_orig.total),
    v_orig.tax_amount,
    v_tb,
    COALESCE(v_orig.discount_amount, 0),
    COALESCE(v_orig.delivery_cost, 0),
    v_orig.items,
    TRIM(COALESCE(v_orig.notes, '') || format(' [Canje de %s · Rectif. %s]', COALESCE(v_orig.ticket_number, 'FS'), v_fr_seq.invoice_number)),
    'completed',
    v_orig.payment_method,
    COALESCE(v_orig.payments_summary, '[]'::jsonb),
    v_orig.cash_session_id,
    v_orig.opened_at,
    COALESCE(v_orig.sold_at, v_orig.created_at),
    COALESCE(v_orig.stock_deducted_at, v_now),
    1,
    COALESCE(p_staff_id, v_orig.staff_id),
    COALESCE(p_staff_name, v_orig.staff_name)
  )
  RETURNING * INTO v_fc;

  v_fc_rec := public._append_fiscal_record(
    v_fc.id,
    'alta',
    v_fc_seq.series_label,
    v_fc_seq.invoice_number,
    v_now,
    v_clean_nif,
    v_tb,
    v_fc.total,
    p_staff_id,
    p_staff_name
  );

  UPDATE public.orders
  SET fiscal_record_id = v_fc_rec.id,
      verifactu_hash   = v_fc_rec.record_hash,
      verifactu_qr_url = v_fc_rec.qr_payload_url
  WHERE id = v_fc.id
  RETURNING * INTO v_fc;

  -- 3. Reasignar order_payments al documento FC activo y marcar el FS original como canjeado (cancelled) para evitar doble facturación
  UPDATE public.order_payments
  SET order_id = v_fc.id
  WHERE order_id = v_orig.id;

  UPDATE public.orders
  SET status                  = 'cancelled',
      cancelled_by_staff_id   = p_staff_id,
      cancelled_by_staff_name = COALESCE(NULLIF(TRIM(p_staff_name), ''), 'Operario'),
      cancelled_at            = v_now,
      void_reason             = format('Canjeado a Factura Completa %s (Rectif. %s)', v_fc_seq.invoice_number, v_fr_seq.invoice_number),
      version                 = version + 1
  WHERE id = v_orig.id;

  PERFORM public.log_fiscal_event(
    'invoice_exchange_fc',
    jsonb_build_object(
      'original_ticket', v_orig.ticket_number,
      'rectificative_number', v_fr_seq.invoice_number,
      'full_invoice_number', v_fc_seq.invoice_number,
      'customer_nif', v_clean_nif
    ),
    v_fc.id,
    v_fc_rec.id,
    p_staff_id,
    p_staff_name
  );

  RETURN jsonb_build_object(
    'ok', true,
    'rectificative_number', v_fr_seq.invoice_number,
    'invoice_number', v_fc_seq.invoice_number,
    'order', to_jsonb(v_fc)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.convert_order_to_full_invoice(UUID, TEXT, TEXT, TEXT, UUID, UUID, TEXT) TO anon, authenticated, service_role;

-- ── 10. Auditoría automática de aperturas/cierres de caja Z en fiscal_event_log ──
CREATE OR REPLACE FUNCTION public.trg_log_cash_session_fiscal_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_fiscal_event(
      'cash_open',
      jsonb_build_object(
        'session_id', NEW.id,
        'opening_float', COALESCE(NEW.opening_float, 0)
      ),
      NULL, NULL, NEW.opened_by_id, NEW.opened_by_name
    );
  ELSIF TG_OP = 'UPDATE' AND OLD.status <> 'closed' AND NEW.status = 'closed' THEN
    PERFORM public.log_fiscal_event(
      'cash_close_z',
      jsonb_build_object(
        'session_id', NEW.id,
        'total_sales', COALESCE(NEW.total_sales, 0),
        'cash_sales', COALESCE(NEW.cash_sales, 0),
        'card_sales', COALESCE(NEW.card_sales, 0),
        'bizum_sales', COALESCE(NEW.bizum_sales, 0),
        'discrepancy', COALESCE(NEW.discrepancy, 0),
        'tickets_count', COALESCE(NEW.tickets_count, 0)
      ),
      NULL, NULL, NEW.closed_by_id, NEW.closed_by_name
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cash_session_fiscal_audit ON public.cash_register_sessions;
CREATE TRIGGER trg_cash_session_fiscal_audit
  AFTER INSERT OR UPDATE ON public.cash_register_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_log_cash_session_fiscal_event();

-- ── 11. Sembrar datos fiscales por defecto en app_settings.business_config ───
UPDATE public.app_settings
SET value = jsonb_build_object(
      'issuerLegalName', '',
      'issuerTradeName', 'BaChan Teishoku & Izakaya',
      'issuerNif', '',
      'issuerFiscalAddress', 'Calle del Perú, San Gabriel',
      'issuerPostalCode', '03008',
      'issuerCity', 'Alicante',
      'issuerProvince', 'Alicante',
      'verifactuLegend', 'Factura verificable en la sede electrónica de la AEAT (VERI*FACTU · RD 1007/2023)',
      'verifactuMode', 'prepared'
    ) || COALESCE(value, '{}'::jsonb),
    updated_at = NOW()
WHERE key = 'business_config';

NOTIFY pgrst, 'reload schema';
