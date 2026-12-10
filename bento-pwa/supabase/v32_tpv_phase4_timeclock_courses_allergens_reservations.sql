-- ============================================================================
-- v32: FASE 4 TPV — Registro Horario (RD-ley 8/2019), Tiempos y Alérgenos en
--      Comanda 80 mm (UE 1169/2011), Salvaguardas Cierre Z y Módulo de Reservas
-- ============================================================================

-- ── 1. Registro Horario Obligatorio (public.staff_time_logs) ─────────────────
CREATE TABLE IF NOT EXISTS public.staff_time_logs (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id             UUID NOT NULL REFERENCES public.staff_members(id) ON DELETE RESTRICT,
  staff_name           TEXT NOT NULL,
  event_type           TEXT NOT NULL CHECK (event_type IN ('clock_in', 'break_start', 'break_end', 'clock_out')),
  recorded_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes                TEXT,
  edited_by_staff_name TEXT,
  edit_reason          TEXT,
  client_tx_id         UUID UNIQUE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_time_logs_staff_recorded
  ON public.staff_time_logs (staff_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_staff_time_logs_recorded
  ON public.staff_time_logs (recorded_at DESC);

ALTER TABLE public.staff_time_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_time_logs_read_all" ON public.staff_time_logs;
CREATE POLICY "staff_time_logs_read_all"
  ON public.staff_time_logs FOR SELECT
  TO anon, authenticated
  USING (true);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'staff_time_logs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_time_logs;
  END IF;
END $$;

-- RPC: Estado actual de jornada de todos los operarios activos
CREATE OR REPLACE FUNCTION public.get_staff_shift_statuses()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
BEGIN
  WITH latest_per_staff AS (
    SELECT DISTINCT ON (l.staff_id)
      l.staff_id,
      l.event_type,
      l.recorded_at
    FROM public.staff_time_logs l
    ORDER BY l.staff_id, l.recorded_at DESC, l.created_at DESC
  )
  SELECT COALESCE(jsonb_object_agg(
    m.id::text,
    jsonb_build_object(
      'staff_id', m.id,
      'staff_name', m.name,
      'last_event', ls.event_type,
      'last_at', ls.recorded_at,
      'shift_status', CASE
        WHEN ls.event_type = 'clock_in' OR ls.event_type = 'break_end' THEN 'working'
        WHEN ls.event_type = 'break_start' THEN 'on_break'
        ELSE 'off_duty'
      END
    )
  ), '{}'::jsonb)
  INTO v_result
  FROM public.staff_members m
  LEFT JOIN latest_per_staff ls ON ls.staff_id = m.id
  WHERE m.is_active = true;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_staff_shift_statuses() TO anon, authenticated, service_role;

-- RPC: Registrar fichaje validando PIN en servidor (sin afectar sesión TPV activa)
CREATE OR REPLACE FUNCTION public.record_staff_time_event(
  p_staff_id     UUID,
  p_pin          TEXT,
  p_event_type   TEXT,
  p_notes        TEXT DEFAULT NULL,
  p_client_tx_id UUID DEFAULT NULL,
  p_recorded_at  TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_existing    public.staff_time_logs%ROWTYPE;
  v_member      public.staff_members%ROWTYPE;
  v_clean_pin   TEXT := COALESCE(TRIM(p_pin), '');
  v_clean_ev    TEXT := LOWER(COALESCE(TRIM(p_event_type), ''));
  v_last_log    public.staff_time_logs%ROWTYPE;
  v_new_log     public.staff_time_logs%ROWTYPE;
  v_status      TEXT;
  v_ts          TIMESTAMPTZ := COALESCE(p_recorded_at, NOW());
BEGIN
  -- 1. Idempotencia offline por client_tx_id
  IF p_client_tx_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.staff_time_logs WHERE client_tx_id = p_client_tx_id;
    IF FOUND THEN
      v_status := CASE
        WHEN v_existing.event_type IN ('clock_in', 'break_end') THEN 'working'
        WHEN v_existing.event_type = 'break_start' THEN 'on_break'
        ELSE 'off_duty'
      END;
      RETURN jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'shift_status', v_status,
        'log', to_jsonb(v_existing)
      );
    END IF;
  END IF;

  IF v_clean_ev NOT IN ('clock_in', 'break_start', 'break_end', 'clock_out') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Tipo de fichaje no válido.');
  END IF;

  IF length(v_clean_pin) <> 4 OR v_clean_pin !~ '^[0-9]{4}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Introduce tu PIN de 4 dígitos para fichar.');
  END IF;

  SELECT * INTO v_member FROM public.staff_members WHERE id = p_staff_id AND is_active = true;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Operario no encontrado o inactivo.');
  END IF;

  IF extensions.crypt(v_clean_pin, v_member.pin_hash) <> v_member.pin_hash THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PIN incorrecto. Verifica tu código personal.');
  END IF;

  -- Validar transición lógica de jornada
  SELECT * INTO v_last_log
  FROM public.staff_time_logs
  WHERE staff_id = p_staff_id
  ORDER BY recorded_at DESC, created_at DESC
  LIMIT 1;

  IF v_clean_ev = 'clock_in' AND v_last_log.id IS NOT NULL AND v_last_log.event_type IN ('clock_in', 'break_end') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ya tienes una jornada abierta. Ficha Pausa o Salida.');
  END IF;

  IF v_clean_ev = 'break_start' AND (v_last_log.id IS NULL OR v_last_log.event_type NOT IN ('clock_in', 'break_end')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Debes fichar Entrada antes de iniciar una pausa.');
  END IF;

  IF v_clean_ev = 'break_end' AND (v_last_log.id IS NULL OR v_last_log.event_type <> 'break_start') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No tienes ninguna pausa abierta actualmente.');
  END IF;

  IF v_clean_ev = 'clock_out' AND (v_last_log.id IS NULL OR v_last_log.event_type = 'clock_out') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No tienes ninguna jornada abierta para cerrar.');
  END IF;

  INSERT INTO public.staff_time_logs (
    staff_id, staff_name, event_type, recorded_at, notes, client_tx_id
  )
  VALUES (
    v_member.id,
    v_member.name,
    v_clean_ev,
    v_ts,
    NULLIF(TRIM(COALESCE(p_notes, '')), ''),
    p_client_tx_id
  )
  RETURNING * INTO v_new_log;

  v_status := CASE
    WHEN v_clean_ev IN ('clock_in', 'break_end') THEN 'working'
    WHEN v_clean_ev = 'break_start' THEN 'on_break'
    ELSE 'off_duty'
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'shift_status', v_status,
    'staff_name', v_member.name,
    'log', to_jsonb(v_new_log)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_staff_time_event(UUID, TEXT, TEXT, TEXT, UUID, TIMESTAMPTZ) TO anon, authenticated, service_role;

-- RPC: Verificación de PIN de Administrador para Forzar Cierre Z
CREATE OR REPLACE FUNCTION public.verify_admin_pin_for_override(p_pin TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_pin TEXT := COALESCE(TRIM(p_pin), '');
  v_admin     public.staff_members%ROWTYPE;
BEGIN
  IF length(v_clean_pin) <> 4 OR v_clean_pin !~ '^[0-9]{4}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Introduce un PIN de Administrador de 4 dígitos.');
  END IF;

  SELECT * INTO v_admin
  FROM public.staff_members
  WHERE is_active = true
    AND role_id = 'admin'
    AND extensions.crypt(v_clean_pin, pin_hash) = pin_hash
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PIN de Administrador incorrecto.');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'admin_id', v_admin.id,
    'admin_name', v_admin.name
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_admin_pin_for_override(TEXT) TO anon, authenticated, service_role;

-- ── 2. Módulo de Reservas (public.reservations) ──────────────────────────────
CREATE TABLE IF NOT EXISTS public.reservations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name       TEXT NOT NULL,
  customer_phone      TEXT,
  diners_count        INTEGER NOT NULL DEFAULT 2 CHECK (diners_count >= 1 AND diners_count <= 40),
  reserved_at         TIMESTAMPTZ NOT NULL,
  duration_minutes    INTEGER NOT NULL DEFAULT 90 CHECK (duration_minutes >= 30 AND duration_minutes <= 360),
  table_ref_id        UUID REFERENCES public.restaurant_tables(id) ON DELETE SET NULL,
  allergies           JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes               TEXT,
  status              TEXT NOT NULL DEFAULT 'confirmed'
                        CHECK (status IN ('confirmed', 'seated', 'completed', 'no_show', 'cancelled')),
  order_id            UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  created_by_staff_name TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reservations_reserved_at ON public.reservations (reserved_at);
CREATE INDEX IF NOT EXISTS idx_reservations_table_status ON public.reservations (table_ref_id, status, reserved_at);

ALTER TABLE public.reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "reservations_all_access" ON public.reservations;
CREATE POLICY "reservations_all_access"
  ON public.reservations FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'reservations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.reservations;
  END IF;
END $$;

-- ── 3. Alergias declaradas en public.orders + Multi-IVA excluyendo cortesías ─
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS customer_allergens TEXT[] NOT NULL DEFAULT '{}'::text[];

-- Actualizar compute_order_tax_breakdown para excluir líneas de cortesía (is_comp = true -> 0,00 €)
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
    IF COALESCE((v_item->>'is_comp')::boolean, false) THEN CONTINUE; END IF;
    v_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
    v_price := COALESCE((v_item->>'price')::numeric, 0);
    v_line_gross := ROUND(v_qty * v_price, 2);
    IF v_line_gross <= 0 THEN CONTINUE; END IF;
    v_gross_sum := v_gross_sum + v_line_gross;
  END LOOP;

  IF v_gross_sum > 0 AND v_disc > 0 THEN
    v_ratio := GREATEST(0, (v_gross_sum - LEAST(v_disc, v_gross_sum)) / v_gross_sum);
  ELSE
    v_ratio := 1;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    IF COALESCE((v_item->>'is_comp')::boolean, false) THEN CONTINUE; END IF;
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

-- ── 4. Actualizar march_order_round (tiempos/hold, item_note, is_comp, allergens) ──
DROP FUNCTION IF EXISTS public.march_order_round(
  UUID, INTEGER, UUID, TEXT, TEXT, INTEGER, TEXT, UUID, TEXT, JSONB, TEXT,
  NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, UUID, TEXT, UUID, UUID
);

CREATE OR REPLACE FUNCTION public.march_order_round(
  p_order_id              UUID DEFAULT NULL,
  p_expected_version      INTEGER DEFAULT NULL,
  p_table_ref_id          UUID DEFAULT NULL,
  p_table_label           TEXT DEFAULT 'Local',
  p_channel               TEXT DEFAULT 'local',
  p_diners_count          INTEGER DEFAULT 1,
  p_customer_name         TEXT DEFAULT 'Mesa',
  p_customer_id           UUID DEFAULT NULL,
  p_customer_phone        TEXT DEFAULT NULL,
  p_items                 JSONB DEFAULT '[]'::jsonb,
  p_notes                 TEXT DEFAULT NULL,
  p_discount_amount       NUMERIC DEFAULT 0,
  p_discount_amount_input NUMERIC DEFAULT 0,
  p_discount_type         TEXT DEFAULT 'percent',
  p_delivery_cost         NUMERIC DEFAULT 0,
  p_tax_rate_pct          NUMERIC DEFAULT 10,
  p_staff_id              UUID DEFAULT NULL,
  p_staff_name            TEXT DEFAULT NULL,
  p_order_client_tx_id    UUID DEFAULT NULL,
  p_round_client_tx_id    UUID DEFAULT NULL,
  p_customer_allergens    TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_round public.order_rounds%ROWTYPE;
  v_order          public.orders%ROWTYPE;
  v_found_order    BOOLEAN := false;
  v_channel        TEXT;
  v_delivery_cost  NUMERIC;
  v_subtotal       NUMERIC := 0;
  v_total          NUMERIC := 0;
  v_tax            NUMERIC := 0;
  v_item           JSONB;
  v_prev_item      JSONB;
  v_line_id        TEXT;
  v_qty            NUMERIC;
  v_client_sent    NUMERIC;
  v_prev_sent      NUMERIC;
  v_delta_qty      NUMERIC;
  v_next_sent      NUMERIC;
  v_course         TEXT;
  v_is_comp        BOOLEAN;
  v_items_delta    JSONB := '[]'::jsonb;
  v_updated_items  JSONB := '[]'::jsonb;
  v_round_num      INTEGER := 1;
  v_new_round      public.order_rounds%ROWTYPE;
  v_table_code     TEXT;
  v_order_ref      TEXT;
BEGIN
  IF p_round_client_tx_id IS NOT NULL THEN
    SELECT * INTO v_existing_round
    FROM public.order_rounds
    WHERE client_tx_id = p_round_client_tx_id;

    IF FOUND THEN
      SELECT * INTO v_order FROM public.orders WHERE id = v_existing_round.order_id;
      RETURN jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'order', to_jsonb(v_order),
        'round', to_jsonb(v_existing_round),
        'items_delta', v_existing_round.items_delta
      );
    END IF;
  END IF;

  v_channel := CASE
    WHEN p_channel IN ('local', 'bar', 'takeaway', 'delivery') THEN p_channel
    ELSE 'local'
  END;
  v_delivery_cost := CASE WHEN v_channel = 'delivery' THEN GREATEST(COALESCE(p_delivery_cost, 0), 0) ELSE 0 END;

  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    v_found_order := FOUND;
  ELSIF p_order_client_tx_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE client_tx_id = p_order_client_tx_id FOR UPDATE;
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
        'ok', false,
        'conflict', true,
        'error', 'Esta cuenta ya fue cobrada en otro dispositivo.',
        'current_order', to_jsonb(v_order)
      );
    END IF;

    IF p_expected_version IS NOT NULL AND v_order.version <> p_expected_version THEN
      RETURN jsonb_build_object(
        'ok', false,
        'conflict', true,
        'error', 'La mesa fue actualizada desde otro dispositivo. Recarga la mesa antes de marchar.',
        'current_order', to_jsonb(v_order)
      );
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    v_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
    IF v_qty <= 0 THEN CONTINUE; END IF;

    v_line_id := COALESCE(NULLIF(v_item->>'line_id', ''), NULLIF(v_item->>'cartId', ''), NULLIF(v_item->>'id', ''), gen_random_uuid()::text);
    v_client_sent := GREATEST(COALESCE((v_item->>'sent_qty')::numeric, 0), 0);
    v_prev_sent := v_client_sent;
    v_course := COALESCE(NULLIF(LOWER(TRIM(v_item->>'course')), ''), 'mains');
    v_is_comp := COALESCE((v_item->>'is_comp')::boolean, false);

    IF v_found_order AND jsonb_typeof(v_order.items) = 'array' THEN
      SELECT elem INTO v_prev_item
      FROM jsonb_array_elements(v_order.items) AS elem
      WHERE COALESCE(NULLIF(elem->>'line_id', ''), NULLIF(elem->>'cartId', ''), elem->>'id') = v_line_id
      LIMIT 1;

      IF v_prev_item IS NOT NULL THEN
        v_prev_sent := GREATEST(COALESCE((v_prev_item->>'sent_qty')::numeric, 0), 0);
      END IF;
    END IF;

    -- Si el plato está en estado 'hold' (En espera), NO se marcha todavía (sent_qty permanece en v_prev_sent)
    IF v_course = 'hold' THEN
      v_delta_qty := 0;
      v_next_sent := v_prev_sent;
    ELSE
      v_delta_qty := GREATEST(v_qty - v_prev_sent, 0);
      v_next_sent := GREATEST(v_prev_sent, v_qty);
    END IF;

    IF NOT v_is_comp THEN
      v_subtotal := v_subtotal + (COALESCE((v_item->>'price')::numeric, 0) * v_qty);
    END IF;

    v_updated_items := v_updated_items || jsonb_build_array(
      v_item || jsonb_build_object(
        'line_id', v_line_id,
        'quantity', v_qty,
        'sent_qty', v_next_sent,
        'course', v_course,
        'is_comp', v_is_comp
      )
    );

    IF v_delta_qty > 0 THEN
      v_items_delta := v_items_delta || jsonb_build_array(
        jsonb_build_object(
          'line_id', v_line_id,
          'id', v_item->>'id',
          'name', v_item->>'name',
          'modifier', v_item->>'modifier',
          'course', v_course,
          'item_note', v_item->>'item_note',
          'is_comp', v_is_comp,
          'comp_reason', v_item->>'comp_reason',
          'allergens', COALESCE(v_item->'allergens', '[]'::jsonb),
          'quantity', v_delta_qty,
          'price', COALESCE((v_item->>'price')::numeric, 0),
          'recipe_id', v_item->>'recipe_id',
          'ingredient_id', v_item->>'ingredient_id',
          'quantity_multiplier', COALESCE((v_item->>'quantity_multiplier')::numeric, 1)
        )
      );
    END IF;
  END LOOP;

  v_total := GREATEST(0, ROUND(v_subtotal - COALESCE(p_discount_amount, 0) + v_delivery_cost, 2));
  v_tax := CASE
    WHEN COALESCE(p_tax_rate_pct, 0) > 0 THEN ROUND(v_total - (v_total / (1 + p_tax_rate_pct / 100.0)), 2)
    ELSE 0
  END;

  IF v_found_order THEN
    UPDATE public.orders
    SET customer_name         = COALESCE(NULLIF(TRIM(p_customer_name), ''), customer_name, 'Mesa'),
        customer_id           = COALESCE(p_customer_id, customer_id),
        customer_phone        = COALESCE(NULLIF(TRIM(p_customer_phone), ''), customer_phone),
        customer_allergens    = COALESCE(p_customer_allergens, customer_allergens),
        table_ref_id          = COALESCE(p_table_ref_id, table_ref_id),
        table_id              = COALESCE(NULLIF(TRIM(p_table_label), ''), table_id, 'Local'),
        channel               = v_channel,
        diners_count          = GREATEST(COALESCE(p_diners_count, diners_count, 1), 1),
        total                 = v_total,
        tax_amount            = v_tax,
        discount_amount       = COALESCE(p_discount_amount, 0),
        discount_amount_input = COALESCE(p_discount_amount_input, 0),
        discount_type         = COALESCE(p_discount_type, 'percent'),
        delivery_cost         = v_delivery_cost,
        items                 = v_updated_items,
        notes                 = COALESCE(NULLIF(TRIM(p_notes), ''), notes),
        status                = 'open',
        last_round_at         = NOW(),
        staff_id              = COALESCE(p_staff_id, staff_id),
        staff_name            = COALESCE(p_staff_name, staff_name),
        version               = version + 1
    WHERE id = v_order.id
    RETURNING * INTO v_order;
  ELSE
    IF p_table_ref_id IS NOT NULL THEN
      SELECT code INTO v_table_code FROM public.restaurant_tables WHERE id = p_table_ref_id;
    END IF;
    v_order_ref := COALESCE(v_table_code, UPPER(LEFT(COALESCE(NULLIF(TRIM(p_table_label), ''), 'MESA'), 5)))
      || '-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 4));

    INSERT INTO public.orders (
      customer_name, customer_id, customer_phone, customer_allergens,
      table_ref_id, table_id, channel, diners_count, order_ref,
      ticket_number, total, tax_amount, discount_amount, discount_amount_input,
      discount_type, delivery_cost, items, notes, status,
      opened_at, last_round_at, version, staff_id, staff_name,
      opened_by_staff_id, opened_by_staff_name, client_tx_id
    )
    VALUES (
      COALESCE(NULLIF(TRIM(p_customer_name), ''), 'Mesa'),
      p_customer_id,
      NULLIF(TRIM(COALESCE(p_customer_phone, '')), ''),
      COALESCE(p_customer_allergens, '{}'::text[]),
      p_table_ref_id,
      COALESCE(NULLIF(TRIM(p_table_label), ''), 'Local'),
      v_channel,
      GREATEST(COALESCE(p_diners_count, 1), 1),
      v_order_ref,
      NULL,
      v_total,
      v_tax,
      COALESCE(p_discount_amount, 0),
      COALESCE(p_discount_amount_input, 0),
      COALESCE(p_discount_type, 'percent'),
      v_delivery_cost,
      v_updated_items,
      NULLIF(TRIM(COALESCE(p_notes, '')), ''),
      'open',
      NOW(),
      NOW(),
      1,
      p_staff_id,
      p_staff_name,
      p_staff_id,
      p_staff_name,
      p_order_client_tx_id
    )
    RETURNING * INTO v_order;
  END IF;

  IF jsonb_array_length(v_items_delta) > 0 THEN
    SELECT COALESCE(MAX(round_number), 0) + 1
    INTO v_round_num
    FROM public.order_rounds
    WHERE order_id = v_order.id;

    PERFORM public._deduct_stock_for_items_delta(v_items_delta);

    INSERT INTO public.order_rounds (
      order_id, round_number, items_delta, notes,
      staff_id, staff_name, printed_at, stock_deducted_at, client_tx_id
    )
    VALUES (
      v_order.id, v_round_num, v_items_delta, p_notes,
      p_staff_id, p_staff_name, NOW(), NOW(), p_round_client_tx_id
    )
    RETURNING * INTO v_new_round;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'order', to_jsonb(v_order),
    'round', CASE WHEN v_new_round.id IS NOT NULL THEN to_jsonb(v_new_round) ELSE NULL END,
    'items_delta', v_items_delta
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.march_order_round(
  UUID, INTEGER, UUID, TEXT, TEXT, INTEGER, TEXT, UUID, TEXT, JSONB, TEXT,
  NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, UUID, TEXT, UUID, UUID, TEXT[]
) TO anon, authenticated, service_role;

-- ── 5. Actualizar close_pos_order (cortesías is_comp = 0 € y customer_allergens) ──
DROP FUNCTION IF EXISTS public.close_pos_order(
  UUID, INTEGER, UUID, TEXT, TEXT, INTEGER, TEXT, UUID, TEXT, JSONB, TEXT,
  NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, TEXT, UUID, TEXT, UUID, TIMESTAMPTZ,
  JSONB, UUID, TEXT, TEXT, TEXT, TEXT, JSONB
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
  p_tax_breakdown           JSONB DEFAULT NULL,
  p_customer_allergens      TEXT[] DEFAULT NULL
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
  v_is_comp        BOOLEAN;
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
    v_is_comp := COALESCE((v_item->>'is_comp')::boolean, false);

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
    IF NOT v_is_comp THEN
      v_subtotal := v_subtotal + (COALESCE((v_item->>'price')::numeric, 0) * v_qty);
    END IF;

    v_final_items := v_final_items || jsonb_build_array(
      v_item || jsonb_build_object(
        'line_id', v_line_id,
        'quantity', v_qty,
        'sent_qty', GREATEST(v_prev_sent, v_qty),
        'is_comp', v_is_comp
      )
    );

    IF v_unsent_qty > 0 THEN
      v_unsent_delta := v_unsent_delta || jsonb_build_array(
        jsonb_build_object(
          'line_id', v_line_id,
          'id', v_item->>'id',
          'name', v_item->>'name',
          'modifier', v_item->>'modifier',
          'course', COALESCE(NULLIF(LOWER(TRIM(v_item->>'course')), ''), 'mains'),
          'item_note', v_item->>'item_note',
          'is_comp', v_is_comp,
          'comp_reason', v_item->>'comp_reason',
          'allergens', COALESCE(v_item->'allergens', '[]'::jsonb),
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

  SELECT * INTO v_seq_row FROM public.next_invoice_number(v_series_code, EXTRACT(YEAR FROM v_sold_at)::int);
  v_series_label := v_seq_row.series_label;
  v_ticket_number := v_seq_row.invoice_number;

  IF jsonb_array_length(v_unsent_delta) > 0 THEN
    PERFORM public._deduct_stock_for_items_delta(v_unsent_delta);
  END IF;

  IF v_found_order THEN
    UPDATE public.orders
    SET customer_name           = COALESCE(NULLIF(TRIM(p_customer_name), ''), customer_name, 'Mostrador'),
        customer_id             = COALESCE(p_customer_id, customer_id),
        customer_phone          = COALESCE(NULLIF(TRIM(p_customer_phone), ''), customer_phone),
        customer_allergens      = COALESCE(p_customer_allergens, customer_allergens),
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
      customer_name, customer_id, customer_phone, customer_allergens,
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
      COALESCE(p_customer_allergens, '{}'::text[]),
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
      staff_id, staff_name, printed_at, stock_deducted_at
    )
    VALUES (
      v_order.id, v_round_num, v_unsent_delta, NULLIF(TRIM(COALESCE(p_notes, '')), ''),
      p_staff_id, p_staff_name, NOW(), NOW()
    )
    RETURNING * INTO v_closing_round;
  END IF;

  -- Si había una reserva 'seated' vinculada a esta mesa/orden, marcarla 'completed'
  UPDATE public.reservations
  SET status = 'completed',
      order_id = COALESCE(order_id, v_order.id)
  WHERE status = 'seated'
    AND (order_id = v_order.id OR (v_order.table_ref_id IS NOT NULL AND table_ref_id = v_order.table_ref_id AND reserved_at::date = CURRENT_DATE));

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
  JSONB, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT[]
) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
