-- ============================================================================
-- BaChan ERP / PWA — v29: Fase 1 TPV Resiliente de Hostelería
--   1. Tabla public.restaurant_tables (M1-M7 Interior, T1-T3 Terraza, B1-B3 Barra)
--   2. Extensiones de public.orders (cuenta abierta, bloqueo optimista, client_tx_id, RLS)
--   3. Tabla public.order_rounds (rondas incrementales de cocina + stock idempotente)
--   4. RPCs atómicos: march_order_round() y close_pos_order() (numeración fiscal SOLO al cobrar)
--   5. Verificadores salteados SHA-256 para cambio de operario por PIN en modo offline
-- ============================================================================

-- ── 1. Tabla de Mesas del Restaurante ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.restaurant_tables (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code       TEXT NOT NULL UNIQUE,
  label      TEXT NOT NULL,
  zone       TEXT NOT NULL CHECK (zone IN ('interior', 'terrace', 'bar')),
  seats      INTEGER NOT NULL DEFAULT 2 CHECK (seats >= 1 AND seats <= 30),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_restaurant_tables_zone_sort
  ON public.restaurant_tables (zone, sort_order ASC, label ASC);

ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all on restaurant_tables" ON public.restaurant_tables;
CREATE POLICY "Allow all on restaurant_tables"
  ON public.restaurant_tables
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.restaurant_tables TO anon, authenticated, service_role;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.restaurant_tables;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END;
$$;

-- Semilla inicial confirmada: M1-M7 Interior, T1-T3 Terraza, B1-B3 Barra
INSERT INTO public.restaurant_tables (code, label, zone, seats, sort_order, is_active)
VALUES
  ('M1', 'Mesa 1',    'interior', 4,  10, true),
  ('M2', 'Mesa 2',    'interior', 4,  20, true),
  ('M3', 'Mesa 3',    'interior', 4,  30, true),
  ('M4', 'Mesa 4',    'interior', 2,  40, true),
  ('M5', 'Mesa 5',    'interior', 2,  50, true),
  ('M6', 'Mesa 6',    'interior', 2,  60, true),
  ('M7', 'Mesa 7',    'interior', 2,  70, true),
  ('T1', 'Terraza 1', 'terrace',  4, 110, true),
  ('T2', 'Terraza 2', 'terrace',  4, 120, true),
  ('T3', 'Terraza 3', 'terrace',  4, 130, true),
  ('B1', 'Barra 1',   'bar',      2, 210, true),
  ('B2', 'Barra 2',   'bar',      2, 220, true),
  ('B3', 'Barra 3',   'bar',      2, 230, true)
ON CONFLICT (code) DO NOTHING;

-- ── 2. Extensiones de public.orders y compatibilidad RLS ─────────────────────
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_status_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_status_check
  CHECK (status = ANY (ARRAY['open'::text, 'pending'::text, 'completed'::text, 'cancelled'::text, 'archived_test'::text]));

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS table_ref_id         UUID NULL REFERENCES public.restaurant_tables(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS channel              TEXT NOT NULL DEFAULT 'local',
  ADD COLUMN IF NOT EXISTS diners_count         INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS order_ref            TEXT NULL,
  ADD COLUMN IF NOT EXISTS opened_at            TIMESTAMPTZ NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS last_round_at        TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS version              INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS opened_by_staff_id   UUID NULL,
  ADD COLUMN IF NOT EXISTS opened_by_staff_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS client_tx_id         UUID NULL,
  ADD COLUMN IF NOT EXISTS stock_deducted_at    TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS notes                TEXT NULL;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_channel_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_channel_check
  CHECK (channel IN ('local', 'bar', 'takeaway', 'delivery'));

-- Índice único parcial: impide abrir 2 cuentas simultáneas sobre la misma mesa física
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_unique_open_table
  ON public.orders (table_ref_id)
  WHERE status IN ('open', 'pending') AND table_ref_id IS NOT NULL;

-- Idempotencia para sincronización offline
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_tx_id_unique
  ON public.orders (client_tx_id)
  WHERE client_tx_id IS NOT NULL;

-- Acelera consultas de Arqueo Z por sold_at
CREATE INDEX IF NOT EXISTS idx_orders_status_sold_at
  ON public.orders (status, sold_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_open_status
  ON public.orders (status, opened_at DESC)
  WHERE status IN ('open', 'pending');

-- Garantizar RLS operativa para dispositivos autorizados (incluyendo transición BENTO2026)
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow operational access on orders" ON public.orders;
CREATE POLICY "Allow operational access on orders"
  ON public.orders
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders TO anon, authenticated, service_role;

-- Asegurar Realtime en public.orders
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END;
$$;

-- Garantizar pos_config y increment_ticket_sequence SECURITY DEFINER + RLS compatible
CREATE TABLE IF NOT EXISTS public.pos_config (
  id         SERIAL PRIMARY KEY,
  key        TEXT UNIQUE NOT NULL,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.pos_config (key, value)
VALUES ('ticket_sequence', '{"last_number": 0}'::jsonb)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.pos_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow operational access on pos_config" ON public.pos_config;
CREATE POLICY "Allow operational access on pos_config"
  ON public.pos_config
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON public.pos_config TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.increment_ticket_sequence()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  next_val INTEGER;
BEGIN
  INSERT INTO public.pos_config (key, value)
  VALUES ('ticket_sequence', '{"last_number": 0}'::jsonb)
  ON CONFLICT (key) DO NOTHING;

  UPDATE public.pos_config
  SET value = jsonb_set(value, '{last_number}', to_jsonb(COALESCE((value->>'last_number')::int, 0) + 1)),
      updated_at = NOW()
  WHERE key = 'ticket_sequence'
  RETURNING (value->>'last_number')::int INTO next_val;

  RETURN next_val;
END;
$$;

GRANT EXECUTE ON FUNCTION public.increment_ticket_sequence() TO anon, authenticated, service_role;

-- ── 3. Tabla de Rondas Incrementales de Cocina (public.order_rounds) ─────────
CREATE TABLE IF NOT EXISTS public.order_rounds (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id          UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  round_number      INTEGER NOT NULL DEFAULT 1,
  items_delta       JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes             TEXT NULL,
  staff_id          UUID NULL,
  staff_name        TEXT NULL,
  printed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  stock_deducted_at TIMESTAMPTZ NULL,
  client_tx_id      UUID NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_order_rounds_client_tx_id_unique
  ON public.order_rounds (client_tx_id)
  WHERE client_tx_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_order_rounds_order_id_num
  ON public.order_rounds (order_id, round_number ASC);

ALTER TABLE public.order_rounds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all on order_rounds" ON public.order_rounds;
CREATE POLICY "Allow all on order_rounds"
  ON public.order_rounds
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_rounds TO anon, authenticated, service_role;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.order_rounds;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END;
$$;

-- ── 4. Helper interno: descontar stock para un array JSONB de delta ──────────
CREATE OR REPLACE FUNCTION public._deduct_stock_for_items_delta(p_delta JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_recipe_id UUID;
  v_ingredient_id UUID;
  v_qty NUMERIC;
  v_mult NUMERIC;
BEGIN
  IF p_delta IS NULL OR jsonb_typeof(p_delta) <> 'array' THEN
    RETURN;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_delta)
  LOOP
    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);
    IF v_qty <= 0 THEN
      CONTINUE;
    END IF;

    v_mult := GREATEST(COALESCE((v_item->>'quantity_multiplier')::numeric, 1), 0.0001);
    v_recipe_id := CASE WHEN NULLIF(v_item->>'recipe_id', '') IS NOT NULL THEN (v_item->>'recipe_id')::uuid ELSE NULL END;
    v_ingredient_id := CASE WHEN NULLIF(v_item->>'ingredient_id', '') IS NOT NULL THEN (v_item->>'ingredient_id')::uuid ELSE NULL END;

    IF v_recipe_id IS NOT NULL OR v_ingredient_id IS NOT NULL THEN
      PERFORM public.reduce_stock_recursive(v_recipe_id, v_ingredient_id, v_qty * v_mult);
    END IF;
  END LOOP;
END;
$$;

-- ── 5. RPC Atómico: march_order_round (Cuenta Abierta + Ronda + Stock Idempotente)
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
  p_round_client_tx_id    UUID DEFAULT NULL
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
  v_items_delta    JSONB := '[]'::jsonb;
  v_updated_items  JSONB := '[]'::jsonb;
  v_round_num      INTEGER := 1;
  v_new_round      public.order_rounds%ROWTYPE;
  v_table_code     TEXT;
  v_order_ref      TEXT;
BEGIN
  -- 1. Idempotencia estricta por p_round_client_tx_id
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

  -- Normalizar canal y coste de envío (0 € salvo Delivery)
  v_channel := CASE
    WHEN p_channel IN ('local', 'bar', 'takeaway', 'delivery') THEN p_channel
    ELSE 'local'
  END;
  v_delivery_cost := CASE WHEN v_channel = 'delivery' THEN GREATEST(COALESCE(p_delivery_cost, 0), 0) ELSE 0 END;

  -- 2. Resolver cuenta abierta existente (por id, client_tx_id o table_ref_id) con bloqueo FOR UPDATE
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

  -- 3. Validación de bloqueo optimista (multi-dispositivo)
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

  -- 4. Calcular delta incremental (solo unidades nuevas respecto a sent_qty previo en BD)
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    v_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
    IF v_qty <= 0 THEN
      CONTINUE;
    END IF;

    v_line_id := COALESCE(NULLIF(v_item->>'line_id', ''), NULLIF(v_item->>'cartId', ''), NULLIF(v_item->>'id', ''), gen_random_uuid()::text);
    v_client_sent := GREATEST(COALESCE((v_item->>'sent_qty')::numeric, 0), 0);
    v_prev_sent := v_client_sent;

    IF v_found_order AND jsonb_typeof(v_order.items) = 'array' THEN
      SELECT elem INTO v_prev_item
      FROM jsonb_array_elements(v_order.items) AS elem
      WHERE COALESCE(NULLIF(elem->>'line_id', ''), NULLIF(elem->>'cartId', ''), elem->>'id') = v_line_id
      LIMIT 1;

      IF v_prev_item IS NOT NULL THEN
        v_prev_sent := GREATEST(COALESCE((v_prev_item->>'sent_qty')::numeric, 0), 0);
      END IF;
    END IF;

    v_delta_qty := GREATEST(v_qty - v_prev_sent, 0);
    v_next_sent := GREATEST(v_prev_sent, v_qty);
    v_subtotal := v_subtotal + (COALESCE((v_item->>'price')::numeric, 0) * v_qty);

    v_updated_items := v_updated_items || jsonb_build_array(
      v_item || jsonb_build_object(
        'line_id', v_line_id,
        'quantity', v_qty,
        'sent_qty', v_next_sent
      )
    );

    IF v_delta_qty > 0 THEN
      v_items_delta := v_items_delta || jsonb_build_array(
        jsonb_build_object(
          'line_id', v_line_id,
          'id', v_item->>'id',
          'name', COALESCE(v_item->>'name', 'Plato'),
          'quantity', v_delta_qty,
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

  -- 5. Crear o actualizar la cuenta abierta (SIN consumir ticket_number fiscal)
  IF v_found_order THEN
    UPDATE public.orders
    SET customer_name         = COALESCE(NULLIF(TRIM(p_customer_name), ''), customer_name, 'Mesa'),
        customer_id           = COALESCE(p_customer_id, customer_id),
        customer_phone        = COALESCE(p_customer_phone, customer_phone),
        table_ref_id          = COALESCE(p_table_ref_id, table_ref_id),
        table_id              = COALESCE(NULLIF(TRIM(p_table_label), ''), table_id),
        channel               = v_channel,
        diners_count          = GREATEST(COALESCE(p_diners_count, diners_count, 1), 1),
        items                 = v_updated_items,
        notes                 = COALESCE(p_notes, notes),
        discount_amount       = COALESCE(p_discount_amount, 0),
        discount_amount_input = COALESCE(p_discount_amount_input, 0),
        discount_type         = COALESCE(p_discount_type, 'percent'),
        delivery_cost         = v_delivery_cost,
        total                 = v_total,
        tax_amount            = v_tax,
        status                = 'open',
        last_round_at         = CASE WHEN jsonb_array_length(v_items_delta) > 0 THEN NOW() ELSE COALESCE(last_round_at, NOW()) END,
        version               = version + 1,
        staff_id              = COALESCE(p_staff_id, staff_id),
        staff_name            = COALESCE(p_staff_name, staff_name)
    WHERE id = v_order.id
    RETURNING * INTO v_order;
  ELSE
    IF p_table_ref_id IS NOT NULL THEN
      SELECT code INTO v_table_code FROM public.restaurant_tables WHERE id = p_table_ref_id;
    END IF;
    v_order_ref := COALESCE(v_table_code, UPPER(LEFT(v_channel, 3))) || '-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 4));

    INSERT INTO public.orders (
      customer_name,
      customer_id,
      customer_phone,
      table_ref_id,
      table_id,
      channel,
      diners_count,
      order_ref,
      ticket_number,
      total,
      tax_amount,
      discount_amount,
      discount_amount_input,
      discount_type,
      delivery_cost,
      items,
      notes,
      status,
      payment_method,
      opened_at,
      last_round_at,
      version,
      staff_id,
      staff_name,
      opened_by_staff_id,
      opened_by_staff_name,
      client_tx_id
    )
    VALUES (
      COALESCE(NULLIF(TRIM(p_customer_name), ''), NULLIF(TRIM(p_table_label), ''), 'Mesa'),
      p_customer_id,
      p_customer_phone,
      p_table_ref_id,
      COALESCE(NULLIF(TRIM(p_table_label), ''), 'Local'),
      v_channel,
      GREATEST(COALESCE(p_diners_count, 1), 1),
      v_order_ref,
      NULL, -- Numeración fiscal reservada EXCLUSIVAMENTE para el cierre/cobro
      v_total,
      v_tax,
      COALESCE(p_discount_amount, 0),
      COALESCE(p_discount_amount_input, 0),
      COALESCE(p_discount_type, 'percent'),
      v_delivery_cost,
      v_updated_items,
      p_notes,
      'open',
      NULL,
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

  -- 6. Registrar ronda incremental y descontar stock SOLO de v_items_delta
  IF jsonb_array_length(v_items_delta) > 0 THEN
    SELECT COALESCE(MAX(round_number), 0) + 1
    INTO v_round_num
    FROM public.order_rounds
    WHERE order_id = v_order.id;

    PERFORM public._deduct_stock_for_items_delta(v_items_delta);

    INSERT INTO public.order_rounds (
      order_id,
      round_number,
      items_delta,
      notes,
      staff_id,
      staff_name,
      printed_at,
      stock_deducted_at,
      client_tx_id
    )
    VALUES (
      v_order.id,
      v_round_num,
      v_items_delta,
      p_notes,
      p_staff_id,
      p_staff_name,
      NOW(),
      NOW(),
      p_round_client_tx_id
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
  NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, UUID, TEXT, UUID, UUID
) TO anon, authenticated, service_role;

-- ── 6. RPC Atómico: close_pos_order (Cobro + Numeración Fiscal + Stock Pendiente)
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
  p_sold_at               TIMESTAMPTZ DEFAULT NULL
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
BEGIN
  -- 1. Idempotencia estricta por p_client_tx_id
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

  -- 2. Resolver cuenta abierta existente con bloqueo FOR UPDATE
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

  -- 3. Calcular únicamente unidades pendientes de descontar (quantity - sent_qty)
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    v_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 0), 0);
    IF v_qty <= 0 THEN
      CONTINUE;
    END IF;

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

  -- 4. Asignar número fiscal correlativo EXCLUSIVAMENTE al cobrar
  IF v_found_order AND v_order.ticket_number IS NOT NULL AND v_order.ticket_number !~* 'OPEN|ERR' THEN
    v_ticket_number := v_order.ticket_number;
  ELSE
    v_next_seq := public.increment_ticket_sequence();
    v_ticket_number := format('T-%s-%s', EXTRACT(YEAR FROM v_sold_at)::int, LPAD(v_next_seq::text, 4, '0'));
  END IF;

  -- 5. Descontar stock únicamente de las líneas no marchadas todavía
  IF jsonb_array_length(v_unsent_delta) > 0 THEN
    PERFORM public._deduct_stock_for_items_delta(v_unsent_delta);
  END IF;

  -- 6. Cerrar o insertar el ticket definitivo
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
        tax_amount            = v_tax,
        status                = 'completed',
        payment_method        = COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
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
      customer_name,
      customer_id,
      customer_phone,
      table_ref_id,
      table_id,
      channel,
      diners_count,
      ticket_number,
      total,
      tax_amount,
      discount_amount,
      discount_amount_input,
      discount_type,
      delivery_cost,
      items,
      notes,
      status,
      payment_method,
      opened_at,
      sold_at,
      stock_deducted_at,
      version,
      staff_id,
      staff_name,
      opened_by_staff_id,
      opened_by_staff_name,
      client_tx_id
    )
    VALUES (
      COALESCE(NULLIF(TRIM(p_customer_name), ''), 'Mostrador'),
      p_customer_id,
      p_customer_phone,
      p_table_ref_id,
      COALESCE(NULLIF(TRIM(p_table_label), ''), 'Barra'),
      v_channel,
      GREATEST(COALESCE(p_diners_count, 1), 1),
      v_ticket_number,
      v_total,
      v_tax,
      COALESCE(p_discount_amount, 0),
      COALESCE(p_discount_amount_input, 0),
      COALESCE(p_discount_type, 'percent'),
      v_delivery_cost,
      v_final_items,
      p_notes,
      'completed',
      COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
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

  -- Registrar ronda final si quedaron artículos descontados al cierre (auditoría 100%)
  IF jsonb_array_length(v_unsent_delta) > 0 THEN
    SELECT COALESCE(MAX(round_number), 0) + 1
    INTO v_round_num
    FROM public.order_rounds
    WHERE order_id = v_order.id;

    INSERT INTO public.order_rounds (
      order_id,
      round_number,
      items_delta,
      notes,
      staff_id,
      staff_name,
      printed_at,
      stock_deducted_at
    )
    VALUES (
      v_order.id,
      v_round_num,
      v_unsent_delta,
      COALESCE(p_notes, 'Cierre directo'),
      p_staff_id,
      p_staff_name,
      v_sold_at,
      NOW()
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
  NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, TEXT, UUID, TEXT, UUID, TIMESTAMPTZ
) TO anon, authenticated, service_role;

-- ── 7. Verificadores SHA-256 con sal para cambio de operario offline ─────────
ALTER TABLE public.staff_members
  ADD COLUMN IF NOT EXISTS offline_pin_salt     TEXT NULL,
  ADD COLUMN IF NOT EXISTS offline_pin_verifier TEXT NULL;

-- Backfill seguro (solo en servidor) para PINs iniciales aún vigentes (1111..6666)
DO $$
DECLARE
  v_rec  RECORD;
  v_pin  TEXT;
  v_salt TEXT;
BEGIN
  FOR v_rec IN
    SELECT id, pin_hash
    FROM public.staff_members
    WHERE offline_pin_verifier IS NULL
  LOOP
    FOR v_pin IN SELECT unnest(ARRAY['1111','2222','3333','4444','5555','6666'])
    LOOP
      IF extensions.crypt(v_pin, v_rec.pin_hash) = v_rec.pin_hash THEN
        v_salt := encode(extensions.gen_random_bytes(16), 'hex');
        UPDATE public.staff_members
        SET offline_pin_salt     = v_salt,
            offline_pin_verifier = encode(extensions.digest(v_salt || ':' || v_rec.id::text || ':' || v_pin, 'sha256'), 'hex')
        WHERE id = v_rec.id;
        EXIT;
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Actualizar verify_staff_pin para poblar offline_pin_verifier si faltaba
CREATE OR REPLACE FUNCTION public.verify_staff_pin(p_staff_id uuid, p_pin text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_member       public.staff_members%ROWTYPE;
  v_role         public.staff_roles%ROWTYPE;
  v_clean_pin    text;
  v_remaining_s  integer;
  v_salt         text;
  v_verifier     text;
BEGIN
  v_clean_pin := COALESCE(TRIM(p_pin), '');
  IF length(v_clean_pin) <> 4 OR v_clean_pin !~ '^[0-9]{4}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El PIN debe tener 4 dígitos numéricos.');
  END IF;

  SELECT * INTO v_member
  FROM public.staff_members
  WHERE id = p_staff_id;

  IF NOT FOUND OR NOT v_member.is_active THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Operario no disponible o desactivado.');
  END IF;

  IF v_member.locked_until IS NOT NULL AND v_member.locked_until > now() THEN
    v_remaining_s := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_member.locked_until - now())))::integer);
    RETURN jsonb_build_object(
      'ok', false,
      'locked', true,
      'retry_after_seconds', v_remaining_s,
      'error', format('Demasiados intentos. Espera %s segundos.', v_remaining_s)
    );
  END IF;

  IF extensions.crypt(v_clean_pin, v_member.pin_hash) = v_member.pin_hash THEN
    v_salt := COALESCE(v_member.offline_pin_salt, encode(extensions.gen_random_bytes(16), 'hex'));
    v_verifier := COALESCE(
      v_member.offline_pin_verifier,
      encode(extensions.digest(v_salt || ':' || v_member.id::text || ':' || v_clean_pin, 'sha256'), 'hex')
    );

    UPDATE public.staff_members
    SET failed_attempts      = 0,
        locked_until         = NULL,
        last_login_at        = now(),
        offline_pin_salt     = v_salt,
        offline_pin_verifier = v_verifier,
        updated_at           = now()
    WHERE id = v_member.id;

    SELECT * INTO v_role FROM public.staff_roles WHERE id = v_member.role_id;

    RETURN jsonb_build_object(
      'ok', true,
      'staff', jsonb_build_object(
        'id', v_member.id,
        'name', v_member.name,
        'avatar_emoji', v_member.avatar_emoji,
        'avatar_color', v_member.avatar_color,
        'avatar_url', v_member.avatar_url,
        'role_id', v_member.role_id,
        'role_label', v_role.label,
        'default_landing_route', v_role.default_landing_route,
        'permissions', v_role.permissions
      ),
      'offline_verifier', jsonb_build_object(
        'id', v_member.id,
        'salt', v_salt,
        'verifier', v_verifier
      )
    );
  ELSE
    IF v_member.failed_attempts + 1 >= 5 THEN
      UPDATE public.staff_members
      SET failed_attempts = 0,
          locked_until = now() + interval '2 minutes',
          updated_at = now()
      WHERE id = v_member.id;
      RETURN jsonb_build_object(
        'ok', false,
        'locked', true,
        'retry_after_seconds', 120,
        'error', '5 intentos fallidos. Usuario bloqueado 2 minutos.'
      );
    ELSE
      UPDATE public.staff_members
      SET failed_attempts = failed_attempts + 1,
          updated_at = now()
      WHERE id = v_member.id;
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'PIN incorrecto.',
        'attempts_left', 5 - (v_member.failed_attempts + 1)
      );
    END IF;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_staff_pin(uuid, text) TO anon, authenticated;

-- Actualizar admin_upsert_staff_member para regenerar offline_pin_verifier al cambiar PIN
CREATE OR REPLACE FUNCTION public.admin_upsert_staff_member(
  p_admin_staff_id uuid,
  p_id             uuid DEFAULT NULL,
  p_name           text DEFAULT NULL,
  p_role_id        text DEFAULT NULL,
  p_avatar_emoji   text DEFAULT '👤',
  p_avatar_color   text DEFAULT '#0c1c2e',
  p_pin            text DEFAULT NULL,
  p_is_active      boolean DEFAULT true,
  p_avatar_url     text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_name text;
  v_clean_pin  text;
  v_clean_url  text;
  v_saved_id   uuid;
  v_active_admins integer;
  v_salt       text;
  v_verifier   text;
BEGIN
  IF NOT public.is_staff_admin(p_admin_staff_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo un Administrador puede gestionar usuarios.');
  END IF;

  v_clean_name := COALESCE(TRIM(p_name), '');
  IF length(v_clean_name) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El nombre debe tener al menos 2 caracteres.');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.staff_roles WHERE id = p_role_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Rol no válido.');
  END IF;

  v_clean_pin := NULLIF(TRIM(COALESCE(p_pin, '')), '');
  IF v_clean_pin IS NOT NULL AND (length(v_clean_pin) <> 4 OR v_clean_pin !~ '^[0-9]{4}$') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El PIN debe ser de exactamente 4 dígitos numéricos.');
  END IF;

  v_clean_url := NULLIF(TRIM(COALESCE(p_avatar_url, '')), '');

  IF p_id IS NULL THEN
    IF v_clean_pin IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Indica un PIN inicial de 4 dígitos para el nuevo operario.');
    END IF;

    v_saved_id := gen_random_uuid();
    v_salt := encode(extensions.gen_random_bytes(16), 'hex');
    v_verifier := encode(extensions.digest(v_salt || ':' || v_saved_id::text || ':' || v_clean_pin, 'sha256'), 'hex');

    INSERT INTO public.staff_members (
      id, name, role_id, avatar_emoji, avatar_color, avatar_url,
      pin_hash, offline_pin_salt, offline_pin_verifier, is_active
    )
    VALUES (
      v_saved_id,
      v_clean_name,
      p_role_id,
      COALESCE(NULLIF(TRIM(p_avatar_emoji), ''), '👤'),
      COALESCE(NULLIF(TRIM(p_avatar_color), ''), '#0c1c2e'),
      v_clean_url,
      extensions.crypt(v_clean_pin, extensions.gen_salt('bf')),
      v_salt,
      v_verifier,
      COALESCE(p_is_active, true)
    );
  ELSE
    IF COALESCE(p_is_active, true) = false OR p_role_id <> 'admin' THEN
      SELECT COUNT(*) INTO v_active_admins
      FROM public.staff_members
      WHERE role_id = 'admin' AND is_active = true AND id <> p_id;
      IF v_active_admins = 0 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Debe quedar al menos un Administrador activo.');
      END IF;
    END IF;

    IF v_clean_pin IS NOT NULL THEN
      v_salt := encode(extensions.gen_random_bytes(16), 'hex');
      v_verifier := encode(extensions.digest(v_salt || ':' || p_id::text || ':' || v_clean_pin, 'sha256'), 'hex');
    END IF;

    UPDATE public.staff_members
    SET name                 = v_clean_name,
        role_id              = p_role_id,
        avatar_emoji         = COALESCE(NULLIF(TRIM(p_avatar_emoji), ''), avatar_emoji),
        avatar_color         = COALESCE(NULLIF(TRIM(p_avatar_color), ''), avatar_color),
        avatar_url           = v_clean_url,
        is_active            = COALESCE(p_is_active, is_active),
        pin_hash             = CASE WHEN v_clean_pin IS NOT NULL THEN extensions.crypt(v_clean_pin, extensions.gen_salt('bf')) ELSE pin_hash END,
        offline_pin_salt     = CASE WHEN v_clean_pin IS NOT NULL THEN v_salt ELSE offline_pin_salt END,
        offline_pin_verifier = CASE WHEN v_clean_pin IS NOT NULL THEN v_verifier ELSE offline_pin_verifier END,
        failed_attempts      = CASE WHEN v_clean_pin IS NOT NULL THEN 0 ELSE failed_attempts END,
        locked_until         = CASE WHEN v_clean_pin IS NOT NULL THEN NULL ELSE locked_until END,
        updated_at           = now()
    WHERE id = p_id
    RETURNING id INTO v_saved_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_saved_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_upsert_staff_member(uuid, uuid, text, text, text, text, text, boolean, text) TO anon, authenticated;

-- RPC de solo lectura para precargar verificadores salteados en IndexedDB del dispositivo autorizado
CREATE OR REPLACE FUNCTION public.get_offline_pin_verifiers()
RETURNS TABLE (
  id       uuid,
  salt     text,
  verifier text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.id, m.offline_pin_salt AS salt, m.offline_pin_verifier AS verifier
  FROM public.staff_members m
  WHERE m.is_active = true
    AND m.offline_pin_salt IS NOT NULL
    AND m.offline_pin_verifier IS NOT NULL;
$$;

GRANT EXECUTE ON FUNCTION public.get_offline_pin_verifiers() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
