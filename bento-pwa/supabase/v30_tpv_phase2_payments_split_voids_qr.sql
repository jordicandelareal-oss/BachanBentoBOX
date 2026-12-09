-- ============================================================================
-- BaChan ERP / PWA — v30: Fase 2 TPV Avanzado
--   1. Pagos múltiples/mixtos (public.order_payments + orders.payments_summary)
--   2. Separar cuentas (split_pos_order) y Unir/Traspasar mesas (transfer_order_items)
--   3. Anulaciones trazadas con motivo y retorno opcional de stock (void_pos_order)
--   4. Carta Digital QR: menu_items.is_sold_out + daily_stock_remaining,
--      get_public_menu() actualizado y submit_guest_order() con bloqueo FOR UPDATE + pausa QR
-- ============================================================================

-- ── 1. Tabla de Pagos Múltiples / Parciales (public.order_payments) ──────────
CREATE TABLE IF NOT EXISTS public.order_payments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  cash_session_id UUID NULL REFERENCES public.cash_register_sessions(id) ON DELETE SET NULL,
  method          TEXT NOT NULL CHECK (method IN ('cash', 'card', 'bizum', 'voucher')),
  amount          NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  tendered_amount NUMERIC(12,2) NULL,
  change_given    NUMERIC(12,2) NOT NULL DEFAULT 0,
  paid_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  staff_id        UUID NULL,
  staff_name      TEXT NULL,
  client_tx_id    UUID NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_order_payments_client_tx_id_unique
  ON public.order_payments (client_tx_id)
  WHERE client_tx_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_order_payments_order_id
  ON public.order_payments (order_id);

CREATE INDEX IF NOT EXISTS idx_order_payments_paid_at
  ON public.order_payments (paid_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_payments_cash_session
  ON public.order_payments (cash_session_id)
  WHERE cash_session_id IS NOT NULL;

ALTER TABLE public.order_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all on order_payments" ON public.order_payments;
CREATE POLICY "Allow all on order_payments"
  ON public.order_payments
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_payments TO anon, authenticated, service_role;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.order_payments;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END;
$$;

-- ── 2. Columnas Fase 2 en public.orders ──────────────────────────────────────
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payments_summary      JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS parent_order_id       UUID NULL REFERENCES public.orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cash_session_id       UUID NULL REFERENCES public.cash_register_sessions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS paid_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cancelled_by_staff_id UUID NULL,
  ADD COLUMN IF NOT EXISTS cancelled_by_staff_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at          TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS void_reason           TEXT NULL,
  ADD COLUMN IF NOT EXISTS stock_restored        BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_orders_parent_order_id
  ON public.orders (parent_order_id)
  WHERE parent_order_id IS NOT NULL;

-- ── 3. Helper interno: registrar pagos en order_payments y resumir ───────────
CREATE OR REPLACE FUNCTION public._record_order_payments(
  p_order_id        UUID,
  p_cash_session_id UUID,
  p_payments        JSONB,
  p_fallback_method TEXT,
  p_total           NUMERIC,
  p_paid_at         TIMESTAMPTZ,
  p_staff_id        UUID,
  p_staff_name      TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session_id   UUID := p_cash_session_id;
  v_pay          JSONB;
  v_method       TEXT;
  v_amount       NUMERIC;
  v_tendered     NUMERIC;
  v_change       NUMERIC;
  v_tx_id        UUID;
  v_summary      JSONB := '[]'::jsonb;
  v_methods      TEXT[] := '{}';
  v_final_method TEXT;
BEGIN
  IF v_session_id IS NULL THEN
    SELECT id INTO v_session_id
    FROM public.cash_register_sessions
    WHERE status = 'open'
    ORDER BY opened_at DESC
    LIMIT 1;
  END IF;

  IF p_payments IS NOT NULL AND jsonb_typeof(p_payments) = 'array' AND jsonb_array_length(p_payments) > 0 THEN
    FOR v_pay IN SELECT * FROM jsonb_array_elements(p_payments)
    LOOP
      v_method := LOWER(COALESCE(NULLIF(TRIM(v_pay->>'method'), ''), 'cash'));
      IF v_method = 'efectivo' THEN v_method := 'cash'; END IF;
      IF v_method = 'tarjeta' THEN v_method := 'card'; END IF;
      IF v_method NOT IN ('cash', 'card', 'bizum', 'voucher') THEN v_method := 'card'; END IF;

      v_amount := ROUND(GREATEST(COALESCE((v_pay->>'amount')::numeric, 0), 0), 2);
      IF v_amount <= 0 THEN CONTINUE; END IF;

      v_tendered := CASE
        WHEN NULLIF(v_pay->>'tendered_amount', '') IS NOT NULL THEN ROUND((v_pay->>'tendered_amount')::numeric, 2)
        ELSE NULL
      END;
      v_change := ROUND(GREATEST(COALESCE((v_pay->>'change_given')::numeric, CASE WHEN v_tendered IS NOT NULL THEN v_tendered - v_amount ELSE 0 END), 0), 2);
      v_tx_id := CASE
        WHEN NULLIF(v_pay->>'client_tx_id', '') IS NOT NULL THEN (v_pay->>'client_tx_id')::uuid
        ELSE NULL
      END;

      INSERT INTO public.order_payments (
        order_id, cash_session_id, method, amount, tendered_amount, change_given,
        paid_at, staff_id, staff_name, client_tx_id
      )
      VALUES (
        p_order_id, v_session_id, v_method, v_amount, v_tendered, v_change,
        COALESCE(p_paid_at, NOW()), p_staff_id, p_staff_name, v_tx_id
      )
      ON CONFLICT (client_tx_id) WHERE client_tx_id IS NOT NULL DO NOTHING;

      v_summary := v_summary || jsonb_build_array(
        jsonb_build_object(
          'method', v_method,
          'amount', v_amount,
          'tendered_amount', v_tendered,
          'change_given', v_change
        )
      );

      IF NOT (v_method = ANY(v_methods)) THEN
        v_methods := array_append(v_methods, v_method);
      END IF;
    END LOOP;
  END IF;

  -- Si no se recibió array de pagos válido, registrar pago único por p_total
  IF jsonb_array_length(v_summary) = 0 THEN
    v_method := LOWER(COALESCE(NULLIF(TRIM(p_fallback_method), ''), 'cash'));
    IF v_method = 'efectivo' THEN v_method := 'cash'; END IF;
    IF v_method = 'tarjeta' THEN v_method := 'card'; END IF;
    IF v_method NOT IN ('cash', 'card', 'bizum', 'voucher') THEN v_method := 'cash'; END IF;

    v_amount := ROUND(GREATEST(COALESCE(p_total, 0), 0), 2);

    INSERT INTO public.order_payments (
      order_id, cash_session_id, method, amount, tendered_amount, change_given,
      paid_at, staff_id, staff_name
    )
    VALUES (
      p_order_id, v_session_id, v_method, v_amount, NULL, 0,
      COALESCE(p_paid_at, NOW()), p_staff_id, p_staff_name
    );

    v_summary := jsonb_build_array(
      jsonb_build_object('method', v_method, 'amount', v_amount, 'tendered_amount', NULL, 'change_given', 0)
    );
    v_methods := ARRAY[v_method];
  END IF;

  IF array_length(v_methods, 1) > 1 THEN
    v_final_method := 'mixed';
  ELSE
    v_final_method := COALESCE(v_methods[1], 'cash');
  END IF;

  RETURN jsonb_build_object(
    'payment_method', v_final_method,
    'payments_summary', v_summary,
    'cash_session_id', v_session_id
  );
END;
$$;

-- ── 4. Actualizar close_pos_order para soportar pagos múltiples (p_payments) ─
DROP FUNCTION IF EXISTS public.close_pos_order(
  UUID, INTEGER, UUID, TEXT, TEXT, INTEGER, TEXT, UUID, TEXT, JSONB, TEXT,
  NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, TEXT, UUID, TEXT, UUID, TIMESTAMPTZ
);

CREATE OR REPLACE FUNCTION public.close_pos_order(
  p_order_id              UUID DEFAULT NULL,
  p_expected_version      INTEGER DEFAULT NULL,
  p_table_ref_id          UUID DEFAULT NULL,
  p_table_label           TEXT DEFAULT 'Barra',
  p_channel               TEXT DEFAULT 'bar',
  p_diners_count          INTEGER DEFAULT 1,
  p_customer_name         TEXT DEFAULT 'Mostrador',
  p_customer_id           UUID DEFAULT NULL,
  p_customer_phone        TEXT DEFAULT NULL,
  p_items                 JSONB DEFAULT '[]'::jsonb,
  p_notes                 TEXT DEFAULT NULL,
  p_discount_amount       NUMERIC DEFAULT 0,
  p_discount_amount_input NUMERIC DEFAULT 0,
  p_discount_type         TEXT DEFAULT 'percent',
  p_delivery_cost         NUMERIC DEFAULT 0,
  p_tax_rate_pct          NUMERIC DEFAULT 10,
  p_payment_method        TEXT DEFAULT 'cash',
  p_staff_id              UUID DEFAULT NULL,
  p_staff_name            TEXT DEFAULT NULL,
  p_client_tx_id          UUID DEFAULT NULL,
  p_sold_at               TIMESTAMPTZ DEFAULT NULL,
  p_payments              JSONB DEFAULT NULL,
  p_cash_session_id       UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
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
  v_prev_sent      NUMERIC;
  v_unsent_qty     NUMERIC;
  v_unsent_delta   JSONB := '[]'::jsonb;
  v_final_items    JSONB := '[]'::jsonb;
  v_next_seq       INTEGER;
  v_ticket_number  TEXT;
  v_sold_at        TIMESTAMPTZ;
  v_round_num      INTEGER;
  v_closing_round  public.order_rounds%ROWTYPE;
  v_pay_meta       JSONB;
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
          'name', COALESCE(v_item->>'name', 'Plato'),
          'quantity', v_unsent_qty,
          'price', COALESCE((v_item->>'price')::numeric, 0),
          'cost', COALESCE((v_item->>'cost')::numeric, 0),
          'modifier', v_item->>'modifier',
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

  IF v_found_order AND v_order.ticket_number IS NOT NULL AND v_order.ticket_number !~* 'OPEN|ERR' THEN
    v_ticket_number := v_order.ticket_number;
  ELSE
    v_next_seq := public.increment_ticket_sequence();
    v_ticket_number := format('T-%s-%s', EXTRACT(YEAR FROM v_sold_at)::int, LPAD(v_next_seq::text, 4, '0'));
  END IF;

  IF jsonb_array_length(v_unsent_delta) > 0 THEN
    PERFORM public._deduct_stock_for_items_delta(v_unsent_delta);
  END IF;

  IF v_found_order THEN
    UPDATE public.orders
    SET customer_name         = COALESCE(NULLIF(TRIM(p_customer_name), ''), customer_name, 'Mostrador'),
        customer_id           = COALESCE(p_customer_id, customer_id),
        customer_phone        = COALESCE(p_customer_phone, customer_phone),
        table_ref_id          = COALESCE(p_table_ref_id, table_ref_id),
        table_id              = COALESCE(NULLIF(TRIM(p_table_label), ''), table_id),
        channel               = v_channel,
        diners_count          = GREATEST(COALESCE(p_diners_count, diners_count, 1), 1),
        ticket_number         = v_ticket_number,
        items                 = v_final_items,
        notes                 = COALESCE(p_notes, notes),
        discount_amount       = COALESCE(p_discount_amount, 0),
        discount_amount_input = COALESCE(p_discount_amount_input, 0),
        discount_type         = COALESCE(p_discount_type, 'percent'),
        delivery_cost         = v_delivery_cost,
        total                 = v_total,
        paid_amount           = v_total,
        tax_amount            = v_tax,
        status                = 'completed',
        sold_at               = v_sold_at,
        stock_deducted_at     = NOW(),
        version               = version + 1,
        staff_id              = COALESCE(p_staff_id, staff_id),
        staff_name            = COALESCE(p_staff_name, staff_name),
        client_tx_id          = COALESCE(p_client_tx_id, client_tx_id)
    WHERE id = v_order.id
    RETURNING * INTO v_order;
  ELSE
    INSERT INTO public.orders (
      customer_name, customer_id, customer_phone, table_ref_id, table_id, channel,
      diners_count, ticket_number, total, paid_amount, tax_amount,
      discount_amount, discount_amount_input, discount_type, delivery_cost,
      items, notes, status, payment_method, opened_at, sold_at, stock_deducted_at,
      version, staff_id, staff_name, opened_by_staff_id, opened_by_staff_name, client_tx_id
    )
    VALUES (
      COALESCE(NULLIF(TRIM(p_customer_name), ''), 'Mostrador'),
      p_customer_id, p_customer_phone, p_table_ref_id,
      COALESCE(NULLIF(TRIM(p_table_label), ''), 'Barra'),
      v_channel, GREATEST(COALESCE(p_diners_count, 1), 1),
      v_ticket_number, v_total, v_total, v_tax,
      COALESCE(p_discount_amount, 0), COALESCE(p_discount_amount_input, 0),
      COALESCE(p_discount_type, 'percent'), v_delivery_cost,
      v_final_items, p_notes, 'completed', COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
      v_sold_at, v_sold_at, NOW(), 1,
      p_staff_id, p_staff_name, p_staff_id, p_staff_name, p_client_tx_id
    )
    RETURNING * INTO v_order;
  END IF;

  -- Registrar desglose de pagos en order_payments y sincronizar resumen en orders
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

  UPDATE public.orders
  SET payment_method   = v_pay_meta->>'payment_method',
      payments_summary = v_pay_meta->'payments_summary',
      cash_session_id  = CASE WHEN NULLIF(v_pay_meta->>'cash_session_id', '') IS NOT NULL THEN (v_pay_meta->>'cash_session_id')::uuid ELSE cash_session_id END
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  IF jsonb_array_length(v_unsent_delta) > 0 THEN
    SELECT COALESCE(MAX(round_number), 0) + 1
    INTO v_round_num
    FROM public.order_rounds
    WHERE order_id = v_order.id;

    INSERT INTO public.order_rounds (
      order_id, round_number, items_delta, notes, staff_id, staff_name, printed_at, stock_deducted_at
    )
    VALUES (
      v_order.id, v_round_num, v_unsent_delta, COALESCE(p_notes, 'Cierre directo'),
      p_staff_id, p_staff_name, v_sold_at, NOW()
    )
    RETURNING * INTO v_closing_round;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'order', to_jsonb(v_order),
    'round', CASE WHEN v_closing_round.id IS NOT NULL THEN to_jsonb(v_closing_round) ELSE NULL END,
    'unsent_delta', v_unsent_delta
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.close_pos_order(
  UUID, INTEGER, UUID, TEXT, TEXT, INTEGER, TEXT, UUID, TEXT, JSONB, TEXT,
  NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, TEXT, UUID, TEXT, UUID, TIMESTAMPTZ, JSONB, UUID
) TO anon, authenticated, service_role;

-- ── 5. RPC Atómico: split_pos_order (Separar por platos o a partes iguales ÷N)
CREATE OR REPLACE FUNCTION public.split_pos_order(
  p_source_order_id  UUID,
  p_expected_version INTEGER DEFAULT NULL,
  p_mode             TEXT DEFAULT 'items', -- 'items' | 'equal'
  p_split_items      JSONB DEFAULT '[]'::jsonb, -- [{ line_id, quantity }]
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
SET search_path = public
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
  v_rem_subtotal  NUMERIC := 0;
  v_rem_total     NUMERIC := 0;
  v_rem_tax       NUMERIC := 0;
  v_next_seq      INTEGER;
  v_ticket_num    TEXT;
  v_pay_meta      JSONB;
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
    -- División a partes iguales (÷N comensales) sin duplicar descuento de stock
    v_remaining_due := GREATEST(0, ROUND(COALESCE(v_src.total, 0) - COALESCE(v_src.paid_amount, 0), 2));
    IF v_remaining_due <= 0.01 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Esta cuenta ya no tiene saldo pendiente.');
    END IF;

    v_child_total := CASE
      WHEN p_split_amount IS NOT NULL AND p_split_amount > 0 THEN LEAST(ROUND(p_split_amount, 2), v_remaining_due)
      ELSE LEAST(ROUND(COALESCE(v_src.total, 0) / GREATEST(COALESCE(p_split_parts, 2), 2), 2), v_remaining_due)
    END;

    v_child_tax := CASE
      WHEN COALESCE(p_tax_rate_pct, 0) > 0 THEN ROUND(v_child_total - (v_child_total / (1 + p_tax_rate_pct / 100.0)), 2)
      ELSE 0
    END;

    v_next_seq := public.increment_ticket_sequence();
    v_ticket_num := format('T-%s-%s', EXTRACT(YEAR FROM v_now)::int, LPAD(v_next_seq::text, 4, '0'));

    v_child_items := jsonb_build_array(
      jsonb_build_object(
        'line_id', gen_random_uuid()::text,
        'id', 'split-equal',
        'name', format('Parte cuenta %s (÷%s)', COALESCE(v_src.table_id, 'Mesa'), GREATEST(COALESCE(p_split_parts, 2), 2)),
        'quantity', 1,
        'sent_qty', 1,
        'price', v_child_total,
        'cost', 0
      )
    );

    INSERT INTO public.orders (
      parent_order_id, customer_name, table_ref_id, table_id, channel, diners_count,
      ticket_number, total, paid_amount, tax_amount, discount_amount, delivery_cost,
      items, notes, status, payment_method, opened_at, sold_at, stock_deducted_at,
      version, staff_id, staff_name, client_tx_id
    )
    VALUES (
      v_src.id, COALESCE(v_src.customer_name, v_src.table_id, 'Mesa') || ' (Parte)',
      NULL, v_src.table_id, v_src.channel, 1,
      v_ticket_num, v_child_total, v_child_total, v_child_tax, 0, 0,
      v_child_items, format('Cobro dividido ÷%s de %s', GREATEST(COALESCE(p_split_parts, 2), 2), COALESCE(v_src.table_id, 'Mesa')),
      'completed', COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
      v_now, v_now, v_now, 1, p_staff_id, p_staff_name, p_client_tx_id
    )
    RETURNING * INTO v_child;

    v_pay_meta := public._record_order_payments(
      v_child.id, NULL, p_payments, p_payment_method, v_child_total, v_now, p_staff_id, p_staff_name
    );

    UPDATE public.orders
    SET payment_method   = v_pay_meta->>'payment_method',
        payments_summary = v_pay_meta->'payments_summary',
        cash_session_id  = CASE WHEN NULLIF(v_pay_meta->>'cash_session_id', '') IS NOT NULL THEN (v_pay_meta->>'cash_session_id')::uuid ELSE cash_session_id END
    WHERE id = v_child.id
    RETURNING * INTO v_child;

    v_new_paid := ROUND(COALESCE(v_src.paid_amount, 0) + v_child_total, 2);

    IF (COALESCE(v_src.total, 0) - v_new_paid) <= 0.01 THEN
      -- Última parte cobrada: descontar cualquier artículo no marchado y cerrar la mesa madre sin emitir doble venta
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

  -- Modo 'items': separar platos concretos sin duplicar descuento de stock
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
  v_child_tax := CASE
    WHEN COALESCE(p_tax_rate_pct, 0) > 0 THEN ROUND(v_child_total - (v_child_total / (1 + p_tax_rate_pct / 100.0)), 2)
    ELSE 0
  END;

  IF jsonb_array_length(v_unsent_delta) > 0 THEN
    PERFORM public._deduct_stock_for_items_delta(v_unsent_delta);
  END IF;

  v_next_seq := public.increment_ticket_sequence();
  v_ticket_num := format('T-%s-%s', EXTRACT(YEAR FROM v_now)::int, LPAD(v_next_seq::text, 4, '0'));

  INSERT INTO public.orders (
    parent_order_id, customer_name, table_ref_id, table_id, channel, diners_count,
    ticket_number, total, paid_amount, tax_amount, discount_amount, delivery_cost,
    items, notes, status, payment_method, opened_at, sold_at, stock_deducted_at,
    version, staff_id, staff_name, client_tx_id
  )
  VALUES (
    v_src.id, COALESCE(v_src.customer_name, v_src.table_id, 'Mesa') || ' (Separada)',
    NULL, v_src.table_id, v_src.channel, 1,
    v_ticket_num, v_child_total, v_child_total, v_child_tax, 0, 0,
    v_child_items, format('Cuenta separada de %s', COALESCE(v_src.table_id, 'Mesa')),
    'completed', COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
    v_now, v_now, v_now, 1, p_staff_id, p_staff_name, p_client_tx_id
  )
  RETURNING * INTO v_child;

  v_pay_meta := public._record_order_payments(
    v_child.id, NULL, p_payments, p_payment_method, v_child_total, v_now, p_staff_id, p_staff_name
  );

  UPDATE public.orders
  SET payment_method   = v_pay_meta->>'payment_method',
      payments_summary = v_pay_meta->'payments_summary',
      cash_session_id  = CASE WHEN NULLIF(v_pay_meta->>'cash_session_id', '') IS NOT NULL THEN (v_pay_meta->>'cash_session_id')::uuid ELSE cash_session_id END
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

GRANT EXECUTE ON FUNCTION public.split_pos_order(
  UUID, INTEGER, TEXT, JSONB, INTEGER, NUMERIC, JSONB, TEXT, NUMERIC, UUID, TEXT, UUID
) TO anon, authenticated, service_role;

-- ── 6. RPC Atómico: transfer_order_items (Unir Mesas y Traspasar Platos) ─────
CREATE OR REPLACE FUNCTION public.transfer_order_items(
  p_source_order_id         UUID,
  p_target_order_id         UUID DEFAULT NULL,
  p_target_table_ref_id     UUID DEFAULT NULL,
  p_item_deltas             JSONB DEFAULT '[]'::jsonb,
  p_merge_all               BOOLEAN DEFAULT false,
  p_expected_source_version INTEGER DEFAULT NULL,
  p_staff_id                UUID DEFAULT NULL,
  p_staff_name              TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src           public.orders%ROWTYPE;
  v_dst           public.orders%ROWTYPE;
  v_dst_table     public.restaurant_tables%ROWTYPE;
  v_has_dst       BOOLEAN := false;
  v_item          JSONB;
  v_req           JSONB;
  v_line_id       TEXT;
  v_src_qty       NUMERIC;
  v_src_sent      NUMERIC;
  v_move_qty      NUMERIC;
  v_move_sent     NUMERIC;
  v_rem_qty       NUMERIC;
  v_rem_sent      NUMERIC;
  v_moved_items   JSONB := '[]'::jsonb;
  v_rem_items     JSONB := '[]'::jsonb;
  v_dst_items     JSONB := '[]'::jsonb;
  v_existing      JSONB;
  v_dst_found     BOOLEAN;
  v_dst_subtotal  NUMERIC := 0;
  v_src_subtotal  NUMERIC := 0;
  v_order_ref     TEXT;
  v_src_released  BOOLEAN := false;
BEGIN
  SELECT * INTO v_src FROM public.orders WHERE id = p_source_order_id FOR UPDATE;
  IF NOT FOUND OR v_src.status NOT IN ('open', 'pending') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La mesa origen no está abierta.');
  END IF;

  IF p_expected_source_version IS NOT NULL AND v_src.version <> p_expected_source_version THEN
    RETURN jsonb_build_object('ok', false, 'conflict', true, 'error', 'La mesa origen fue modificada en otro dispositivo.', 'current_order', to_jsonb(v_src));
  END IF;

  -- Resolver destino: por p_target_order_id o por p_target_table_ref_id
  IF p_target_order_id IS NOT NULL THEN
    IF p_target_order_id = p_source_order_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Origen y destino no pueden ser la misma cuenta.');
    END IF;
    SELECT * INTO v_dst FROM public.orders WHERE id = p_target_order_id FOR UPDATE;
    v_has_dst := FOUND AND v_dst.status IN ('open', 'pending');
  ELSIF p_target_table_ref_id IS NOT NULL THEN
    SELECT * INTO v_dst_table FROM public.restaurant_tables WHERE id = p_target_table_ref_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Mesa destino no encontrada.');
    END IF;

    SELECT * INTO v_dst
    FROM public.orders
    WHERE table_ref_id = p_target_table_ref_id
      AND status IN ('open', 'pending')
    FOR UPDATE;
    v_has_dst := FOUND;
    IF v_has_dst AND v_dst.id = v_src.id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'La mesa destino es la misma que la mesa origen.');
    END IF;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'Indica una mesa o cuenta destino.');
  END IF;

  -- Separar artículos movidos vs remanentes preservando sent_qty
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(v_src.items, '[]'::jsonb))
  LOOP
    v_line_id := COALESCE(NULLIF(v_item->>'line_id', ''), NULLIF(v_item->>'cartId', ''), v_item->>'id');
    v_src_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
    v_src_sent := GREATEST(COALESCE((v_item->>'sent_qty')::numeric, 0), 0);

    IF p_merge_all THEN
      v_move_qty := v_src_qty;
    ELSE
      SELECT elem INTO v_req
      FROM jsonb_array_elements(COALESCE(p_item_deltas, '[]'::jsonb)) AS elem
      WHERE COALESCE(NULLIF(elem->>'line_id', ''), elem->>'id') = v_line_id
      LIMIT 1;
      v_move_qty := LEAST(v_src_qty, GREATEST(COALESCE((v_req->>'quantity')::numeric, 0), 0));
    END IF;

    v_rem_qty := v_src_qty - v_move_qty;
    v_move_sent := LEAST(v_src_sent, v_move_qty);
    v_rem_sent := GREATEST(v_src_sent - v_move_sent, 0);

    IF v_move_qty > 0 THEN
      v_moved_items := v_moved_items || jsonb_build_array(
        v_item || jsonb_build_object('line_id', v_line_id, 'quantity', v_move_qty, 'sent_qty', v_move_sent)
      );
    END IF;

    IF v_rem_qty > 0 THEN
      v_src_subtotal := v_src_subtotal + (COALESCE((v_item->>'price')::numeric, 0) * v_rem_qty);
      v_rem_items := v_rem_items || jsonb_build_array(
        v_item || jsonb_build_object('line_id', v_line_id, 'quantity', v_rem_qty, 'sent_qty', v_rem_sent)
      );
    END IF;
  END LOOP;

  IF jsonb_array_length(v_moved_items) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No hay platos seleccionados para traspasar.');
  END IF;

  -- Si el destino no tenía cuenta abierta aún, crearla en la mesa destino
  IF NOT v_has_dst THEN
    v_order_ref := COALESCE(v_dst_table.code, 'MESA') || '-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 4));
    INSERT INTO public.orders (
      customer_name, table_ref_id, table_id, channel, diners_count, order_ref,
      ticket_number, total, tax_amount, discount_amount, delivery_cost, items,
      status, opened_at, last_round_at, version, staff_id, staff_name, opened_by_staff_id, opened_by_staff_name
    )
    VALUES (
      v_dst_table.label, v_dst_table.id, v_dst_table.label,
      CASE WHEN v_dst_table.zone = 'bar' THEN 'bar' ELSE 'local' END,
      GREATEST(COALESCE(v_src.diners_count, 1), 1),
      v_order_ref, NULL, 0, 0, 0, 0, '[]'::jsonb,
      'open', NOW(), NOW(), 1, p_staff_id, p_staff_name, p_staff_id, p_staff_name
    )
    RETURNING * INTO v_dst;
  END IF;

  -- Combinar items existentes en destino con v_moved_items
  v_dst_items := COALESCE(v_dst.items, '[]'::jsonb);
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_moved_items)
  LOOP
    v_line_id := COALESCE(NULLIF(v_item->>'line_id', ''), v_item->>'id');
    v_dst_found := false;

    -- Reconstruir v_dst_items sumando si ya existe la línea
    SELECT jsonb_agg(
      CASE
        WHEN COALESCE(NULLIF(elem->>'line_id', ''), NULLIF(elem->>'cartId', ''), elem->>'id') = v_line_id THEN
          elem || jsonb_build_object(
            'quantity', COALESCE((elem->>'quantity')::numeric, 0) + COALESCE((v_item->>'quantity')::numeric, 0),
            'sent_qty', COALESCE((elem->>'sent_qty')::numeric, 0) + COALESCE((v_item->>'sent_qty')::numeric, 0)
          )
        ELSE elem
      END
    )
    INTO v_existing
    FROM jsonb_array_elements(v_dst_items) AS elem;

    SELECT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_dst_items) AS elem
      WHERE COALESCE(NULLIF(elem->>'line_id', ''), NULLIF(elem->>'cartId', ''), elem->>'id') = v_line_id
    ) INTO v_dst_found;

    IF v_dst_found THEN
      v_dst_items := COALESCE(v_existing, '[]'::jsonb);
    ELSE
      v_dst_items := v_dst_items || jsonb_build_array(v_item);
    END IF;
  END LOOP;

  SELECT COALESCE(SUM(COALESCE((elem->>'price')::numeric, 0) * COALESCE((elem->>'quantity')::numeric, 0)), 0)
  INTO v_dst_subtotal
  FROM jsonb_array_elements(v_dst_items) AS elem;

  UPDATE public.orders
  SET items         = v_dst_items,
      total         = GREATEST(0, ROUND(v_dst_subtotal - COALESCE(discount_amount, 0) + COALESCE(delivery_cost, 0), 2)),
      diners_count  = CASE WHEN p_merge_all AND v_has_dst THEN COALESCE(diners_count, 1) + COALESCE(v_src.diners_count, 1) ELSE diners_count END,
      last_round_at = NOW(),
      version       = version + 1
  WHERE id = v_dst.id
  RETURNING * INTO v_dst;

  -- Actualizar o liberar mesa origen
  IF jsonb_array_length(v_rem_items) = 0 THEN
    -- Si se fusionó entera, mover el historial de rondas al destino
    UPDATE public.order_rounds SET order_id = v_dst.id WHERE order_id = v_src.id;

    UPDATE public.orders
    SET items        = '[]'::jsonb,
        total        = 0,
        status       = 'cancelled',
        void_reason  = format('Fusionada con %s', COALESCE(v_dst.table_id, 'otra mesa')),
        table_ref_id = NULL,
        version      = version + 1
    WHERE id = v_src.id
    RETURNING * INTO v_src;
    v_src_released := true;
  ELSE
    UPDATE public.orders
    SET items   = v_rem_items,
        total   = GREATEST(0, ROUND(v_src_subtotal - COALESCE(discount_amount, 0) + COALESCE(delivery_cost, 0), 2)),
        version = version + 1
    WHERE id = v_src.id
    RETURNING * INTO v_src;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'source_released', v_src_released,
    'source_order', to_jsonb(v_src),
    'target_order', to_jsonb(v_dst)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.transfer_order_items(
  UUID, UUID, UUID, JSONB, BOOLEAN, INTEGER, UUID, TEXT
) TO anon, authenticated, service_role;

-- ── 7. Anulación Trazada con Devolución Opcional de Stock (void_pos_order) ───
CREATE OR REPLACE FUNCTION public._restore_recipe_batch_fraction(
  p_recipe_id      UUID,
  p_batch_fraction NUMERIC,
  p_depth          INT DEFAULT 0
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ri RECORD;
  v_child_fraction NUMERIC;
BEGIN
  IF p_recipe_id IS NULL OR COALESCE(p_batch_fraction, 0) <= 0 OR p_depth > 6 THEN
    RETURN;
  END IF;

  FOR ri IN
    SELECT
      rec_ing.ingredient_id,
      rec_ing.child_recipe_id,
      COALESCE(rec_ing.quantity, 0) AS quantity,
      cr.yield_scenario             AS child_yield_scenario,
      cr.net_yield                  AS child_net_yield,
      cr.portions                   AS child_portions
    FROM public.recipe_ingredients rec_ing
    LEFT JOIN public.recipes cr ON cr.id = rec_ing.child_recipe_id
    WHERE rec_ing.recipe_id = p_recipe_id
  LOOP
    IF ri.ingredient_id IS NOT NULL AND ri.quantity > 0 THEN
      UPDATE public.ingredients
      SET stock = COALESCE(stock, 0) + (ri.quantity * p_batch_fraction)
      WHERE id = ri.ingredient_id;
    ELSIF ri.child_recipe_id IS NOT NULL AND ri.quantity > 0 THEN
      IF ri.child_yield_scenario = 'weight' THEN
        v_child_fraction := (ri.quantity * p_batch_fraction) / GREATEST(COALESCE(ri.child_net_yield, 1000.0), 1.0);
      ELSE
        v_child_fraction := (ri.quantity * p_batch_fraction) / GREATEST(COALESCE(ri.child_portions, 1), 1);
      END IF;
      PERFORM public._restore_recipe_batch_fraction(ri.child_recipe_id, v_child_fraction, p_depth + 1);
    END IF;
  END LOOP;
END;
$$;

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
SET search_path = public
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

  -- Si se elige devolver al inventario y aún no se ha restaurado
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

  UPDATE public.orders
  SET status                  = 'cancelled',
      cancelled_by_staff_id   = p_staff_id,
      cancelled_by_staff_name = COALESCE(NULLIF(TRIM(p_staff_name), ''), 'Operario'),
      cancelled_at            = NOW(),
      void_reason             = v_clean_reason,
      stock_restored          = COALESCE(p_restore_stock, false),
      table_ref_id            = NULL,
      version                 = version + 1
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  RETURN jsonb_build_object('ok', true, 'order', to_jsonb(v_order));
END;
$$;

GRANT EXECUTE ON FUNCTION public.void_pos_order(UUID, TEXT, BOOLEAN, UUID, TEXT) TO anon, authenticated, service_role;

-- ── 8. Carta Digital / QR: Control 86 / Agotado, Tirada Limitada y Pausa ────
ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS is_sold_out           BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS daily_stock_remaining INTEGER NULL;

ALTER TABLE public.menu_items
  DROP CONSTRAINT IF EXISTS chk_menu_items_daily_stock_nonneg;

ALTER TABLE public.menu_items
  ADD CONSTRAINT chk_menu_items_daily_stock_nonneg
  CHECK (daily_stock_remaining IS NULL OR daily_stock_remaining >= 0);

-- Actualizar get_public_menu() para devolver is_sold_out y daily_stock_remaining
DROP FUNCTION IF EXISTS public.get_public_menu();

CREATE FUNCTION public.get_public_menu()
RETURNS TABLE (
  id                    UUID,
  name                  TEXT,
  description           TEXT,
  price                 NUMERIC,
  image_url             TEXT,
  quantity_multiplier   NUMERIC,
  menu_category_id      UUID,
  sort_order            INTEGER,
  allergens             TEXT[],
  is_sold_out           BOOLEAN,
  daily_stock_remaining INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    m.id,
    m.name,
    m.description,
    m.price,
    m.image_url,
    COALESCE(m.quantity_multiplier, 1)::NUMERIC,
    m.menu_category_id,
    COALESCE(m.sort_order, 0)::INTEGER,
    COALESCE(m.allergens, '{}'::TEXT[]),
    COALESCE(m.is_sold_out, false)::BOOLEAN,
    m.daily_stock_remaining::INTEGER
  FROM public.menu_items m
  WHERE m.active = TRUE
  ORDER BY m.sort_order ASC NULLS LAST, m.name ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_menu() TO anon, authenticated, service_role;

-- Actualizar submit_guest_order() con bloqueo FOR UPDATE, verificación de pausa QR y mesa /qr/:tableCode
CREATE OR REPLACE FUNCTION public.submit_guest_order(p_order JSONB)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_biz_cfg      JSONB;
  v_paused       BOOLEAN := false;
  v_pause_msg    TEXT;
  v_item         JSONB;
  v_item_id      UUID;
  v_req_qty      INTEGER;
  v_menu_row     public.menu_items%ROWTYPE;
  v_table_code   TEXT;
  v_table_row    public.restaurant_tables%ROWTYPE;
  v_name         TEXT;
  v_contact      TEXT;
  v_time         TEXT;
  v_total        NUMERIC := 0;
  v_tax_rate     NUMERIC := 10;
  v_clean_items  JSONB := '[]'::jsonb;
  v_table_label  TEXT;
  v_channel      TEXT := 'takeaway';
  v_order_ref    TEXT;
  new_order_id   UUID;
BEGIN
  -- 1. Comprobar interruptor de emergencia QR en app_settings
  SELECT value INTO v_biz_cfg FROM public.app_settings WHERE key = 'business_config';
  v_paused := COALESCE((v_biz_cfg->>'qrOrderingPaused')::boolean, false);
  IF v_paused THEN
    v_pause_msg := COALESCE(
      NULLIF(TRIM(v_biz_cfg->>'qrPauseMessage'), ''),
      'Cocina en pico de servicio. Los pedidos QR están pausados temporalmente.'
    );
    RAISE EXCEPTION 'QR_PAUSED: %', v_pause_msg;
  END IF;

  v_tax_rate := COALESCE((v_biz_cfg->>'tpvTaxRatePct')::numeric, 10);

  IF p_order->'items' IS NULL OR jsonb_typeof(p_order->'items') <> 'array' OR jsonb_array_length(p_order->'items') = 0 THEN
    RAISE EXCEPTION 'El pedido no contiene artículos.';
  END IF;

  -- 2. Bloqueo atómico FOR UPDATE en orden determinista de menu_items (evita sobreventa y deadlocks)
  FOR v_item IN
    SELECT elem
    FROM jsonb_array_elements(p_order->'items') AS elem
    ORDER BY (elem->>'id') ASC
  LOOP
    v_item_id := (v_item->>'id')::uuid;
    v_req_qty := GREATEST(COALESCE((v_item->>'quantity')::int, 1), 1);

    SELECT * INTO v_menu_row
    FROM public.menu_items
    WHERE id = v_item_id
    FOR UPDATE;

    IF NOT FOUND OR v_menu_row.active IS NOT TRUE THEN
      RAISE EXCEPTION 'SOLD_OUT: El plato "%" ya no está disponible en carta.', COALESCE(v_item->>'name', 'seleccionado');
    END IF;

    IF COALESCE(v_menu_row.is_sold_out, false) = true THEN
      RAISE EXCEPTION 'SOLD_OUT: Lo sentimos, acaba de agotarse "%" (86).', v_menu_row.name;
    END IF;

    IF v_menu_row.daily_stock_remaining IS NOT NULL THEN
      IF v_menu_row.daily_stock_remaining < v_req_qty THEN
        RAISE EXCEPTION 'SOLD_OUT: Lo sentimos, solo quedan % ud(s) de "%".', v_menu_row.daily_stock_remaining, v_menu_row.name;
      END IF;

      UPDATE public.menu_items
      SET daily_stock_remaining = daily_stock_remaining - v_req_qty,
          is_sold_out           = CASE WHEN (daily_stock_remaining - v_req_qty) <= 0 THEN true ELSE is_sold_out END
      WHERE id = v_menu_row.id;
    END IF;

    v_total := v_total + (COALESCE(v_menu_row.price, 0) * v_req_qty);

    v_clean_items := v_clean_items || jsonb_build_array(
      jsonb_build_object(
        'line_id', gen_random_uuid()::text,
        'id', v_menu_row.id,
        'name', v_menu_row.name,
        'quantity', v_req_qty,
        'sent_qty', 0,
        'price', COALESCE(v_menu_row.price, 0),
        'cost', COALESCE(v_menu_row.cost, 0),
        'recipe_id', v_menu_row.recipe_id,
        'ingredient_id', v_menu_row.ingredient_id,
        'quantity_multiplier', COALESCE(v_menu_row.quantity_multiplier, 1)
      )
    );
  END LOOP;

  -- 3. Resolver si viene desde un QR de mesa física (/qr/M4) o desde Carta Web
  v_name := COALESCE(NULLIF(TRIM(p_order->>'customer_name'), ''), 'Cliente QR');
  v_contact := NULLIF(TRIM(p_order->>'customer_contact'), '');
  v_time := COALESCE(NULLIF(TRIM(p_order->>'delivery_time'), ''), 'Sala');
  v_table_code := UPPER(NULLIF(TRIM(p_order->>'table_code'), ''));

  IF v_table_code IS NOT NULL THEN
    SELECT * INTO v_table_row
    FROM public.restaurant_tables
    WHERE UPPER(code) = v_table_code AND is_active = true
    LIMIT 1;
  END IF;

  IF v_table_row.id IS NOT NULL THEN
    v_table_label := format('QR · %s', v_table_row.label);
    v_channel := CASE WHEN v_table_row.zone = 'bar' THEN 'bar' ELSE 'local' END;
    v_order_ref := 'QR-' || v_table_row.code || '-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 3));
  ELSE
    v_table_label := 'Web ' || v_time;
    v_channel := 'takeaway';
    v_order_ref := 'WEB-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 4));
  END IF;

  -- Inserta como pedido entrante 'pending' SIN consumir ticket_number fiscal ni chocar con idx_orders_unique_open_table
  INSERT INTO public.orders (
    customer_name,
    customer_phone,
    table_id,
    channel,
    order_ref,
    ticket_number,
    total,
    tax_amount,
    discount_amount,
    delivery_cost,
    items,
    notes,
    status,
    payment_method,
    opened_at,
    created_at
  )
  VALUES (
    v_name,
    v_contact,
    v_table_label,
    v_channel,
    v_order_ref,
    NULL,
    ROUND(v_total, 2),
    CASE WHEN v_tax_rate > 0 THEN ROUND(v_total - (v_total / (1 + v_tax_rate / 100.0)), 2) ELSE 0 END,
    0,
    0,
    v_clean_items,
    NULLIF(TRIM(p_order->>'notes'), ''),
    'pending',
    NULL,
    NOW(),
    NOW()
  )
  RETURNING id INTO new_order_id;

  RETURN new_order_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_guest_order(JSONB) TO anon, authenticated, service_role;

-- 9. Sembrar claves QR por defecto en app_settings.business_config si no existen
UPDATE public.app_settings
SET value = jsonb_build_object(
      'qrOrderingPaused', false,
      'qrPauseMessage', 'Cocina a máxima capacidad en este momento. Vuelve a intentarlo en unos minutos o avisa a tu camarero.',
      'qrEstimatedWaitMin', 15
    ) || COALESCE(value, '{}'::jsonb),
    updated_at = NOW()
WHERE key = 'business_config';

NOTIFY pgrst, 'reload schema';
