-- v37: Optimización de rendimiento y escalabilidad (10.000+ tickets)
-- 1. Índices compuestos sobre public.orders para evitar Seq Scans
-- 2. RPC get_customers_with_stats(): agrega KPIs de clientes en PostgreSQL sin bajar SELECT * FROM orders
-- 3. RPC get_customer_recent_orders(): carga bajo demanda los últimos tickets de 1 cliente concreto
-- 4. RPC get_orders_kpi_summary(): totales globales exactos sin truncado de 1.000 filas de PostgREST

CREATE INDEX IF NOT EXISTS idx_orders_status_created_at_desc
  ON public.orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_status_sold_at_desc
  ON public.orders (status, sold_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_customer_id
  ON public.orders (customer_id)
  WHERE customer_id IS NOT NULL;

-- 1. Agregación de estadísticas de todos los clientes directamente en servidor
CREATE OR REPLACE FUNCTION public.get_customers_with_stats()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_orders_revenue NUMERIC := 0;
  v_total_orders_count INTEGER := 0;
  v_stats_map JSONB := '{}'::jsonb;
BEGIN
  SELECT
    COALESCE(SUM(COALESCE(total, 0)), 0),
    COUNT(*)::INTEGER
  INTO v_total_orders_revenue, v_total_orders_count
  FROM public.orders
  WHERE status IN ('completed', 'paid', 'delivered', 'finalizado');

  WITH completed_orders AS (
    SELECT
      id,
      customer_id,
      lower(btrim(COALESCE(customer_name, ''))) AS norm_name,
      regexp_replace(COALESCE(customer_phone, ''), '[^0-9]', '', 'g') AS norm_phone,
      COALESCE(total, 0)::NUMERIC AS total,
      COALESCE(sold_at, created_at) AS order_ts,
      items
    FROM public.orders
    WHERE status IN ('completed', 'paid', 'delivered', 'finalizado')
  ),
  matched AS (
    SELECT
      c.id AS cust_id,
      o.id AS order_id,
      o.total,
      o.order_ts,
      o.items
    FROM public.customers c
    JOIN completed_orders o ON (
      o.customer_id = c.id
      OR (
        length(regexp_replace(COALESCE(c.phone, ''), '[^0-9]', '', 'g')) >= 6
        AND o.norm_phone = regexp_replace(COALESCE(c.phone, ''), '[^0-9]', '', 'g')
      )
      OR (
        length(btrim(COALESCE(c.name, ''))) >= 2
        AND lower(btrim(c.name)) NOT IN ('mostrador', 'mostrador general', 'cliente', 'anonimo', 'anónimo')
        AND o.norm_name = lower(btrim(c.name))
      )
    )
  ),
  agg AS (
    SELECT
      cust_id,
      COUNT(DISTINCT order_id)::INTEGER AS orders_count,
      ROUND(COALESCE(SUM(total), 0), 2) AS total_spent,
      MAX(order_ts) AS last_order_date
    FROM matched
    GROUP BY cust_id
  ),
  dish_counts AS (
    SELECT
      m.cust_id,
      COALESCE(NULLIF(btrim(it->>'name'), ''), 'Producto') AS dish_name,
      SUM(COALESCE((it->>'quantity')::NUMERIC, 1)) AS qty_sum
    FROM matched m
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(m.items) = 'array' THEN m.items ELSE '[]'::jsonb END
    ) AS it
    GROUP BY m.cust_id, COALESCE(NULLIF(btrim(it->>'name'), ''), 'Producto')
  ),
  top_dishes_per_cust AS (
    SELECT
      cust_id,
      jsonb_agg(
        jsonb_build_object('name', dish_name, 'qty', qty_sum)
        ORDER BY qty_sum DESC, dish_name ASC
      ) AS top_dishes
    FROM (
      SELECT
        cust_id,
        dish_name,
        qty_sum,
        ROW_NUMBER() OVER (PARTITION BY cust_id ORDER BY qty_sum DESC, dish_name ASC) AS rn
      FROM dish_counts
    ) ranked
    WHERE rn <= 5
    GROUP BY cust_id
  )
  SELECT COALESCE(
    jsonb_object_agg(
      a.cust_id::TEXT,
      jsonb_build_object(
        'ordersCount', a.orders_count,
        'totalSpent', a.total_spent,
        'averageTicket', CASE WHEN a.orders_count > 0 THEN ROUND(a.total_spent / a.orders_count, 2) ELSE 0 END,
        'lastOrderDate', a.last_order_date,
        'topDishes', COALESCE(td.top_dishes, '[]'::jsonb),
        'calculatedFavorite', COALESCE(td.top_dishes->0->>'name', NULL),
        'favoriteDish', COALESCE(td.top_dishes->0->>'name', NULL)
      )
    ),
    '{}'::jsonb
  )
  INTO v_stats_map
  FROM agg a
  LEFT JOIN top_dishes_per_cust td ON td.cust_id = a.cust_id;

  RETURN jsonb_build_object(
    'ok', true,
    'totalOrdersRevenue', ROUND(v_total_orders_revenue, 2),
    'totalOrdersCount', v_total_orders_count,
    'statsByCustomerId', v_stats_map
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_customers_with_stats() TO anon, authenticated, service_role;

-- 2. Últimos pedidos de un cliente concreto (cargado bajo demanda al abrir CustomerDetailModal)
CREATE OR REPLACE FUNCTION public.get_customer_recent_orders(
  p_customer_id UUID,
  p_name TEXT DEFAULT NULL,
  p_phone TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH clean_params AS (
    SELECT
      lower(btrim(COALESCE(p_name, ''))) AS norm_name,
      regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g') AS norm_phone,
      LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100) AS lim
  )
  SELECT COALESCE(
    jsonb_agg(to_jsonb(sub.*) ORDER BY sub.order_ts DESC),
    '[]'::jsonb
  )
  FROM (
    SELECT
      o.id,
      o.ticket_number,
      o.total,
      o.payment_method,
      o.payments_summary,
      o.channel,
      o.table_id,
      o.status,
      o.items,
      o.notes,
      o.discount_amount,
      o.created_at,
      o.sold_at,
      COALESCE(o.sold_at, o.created_at) AS order_ts
    FROM public.orders o, clean_params cp
    WHERE o.status IN ('completed', 'paid', 'delivered', 'finalizado')
      AND (
        o.customer_id = p_customer_id
        OR (
          length(cp.norm_phone) >= 6
          AND regexp_replace(COALESCE(o.customer_phone, ''), '[^0-9]', '', 'g') = cp.norm_phone
        )
        OR (
          length(cp.norm_name) >= 2
          AND cp.norm_name NOT IN ('mostrador', 'mostrador general', 'cliente', 'anonimo', 'anónimo')
          AND lower(btrim(COALESCE(o.customer_name, ''))) = cp.norm_name
        )
      )
    ORDER BY COALESCE(o.sold_at, o.created_at) DESC
    LIMIT (SELECT lim FROM clean_params)
  ) sub;
$$;

GRANT EXECUTE ON FUNCTION public.get_customer_recent_orders(UUID, TEXT, TEXT, INTEGER) TO anon, authenticated, service_role;

-- 3. Resumen rápido server-side de pedidos para Analítica (sin techo de 1.000 filas)
CREATE OR REPLACE FUNCTION public.get_orders_kpi_summary(
  p_from TIMESTAMPTZ DEFAULT NULL,
  p_to TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'ordersCount', COUNT(*)::INTEGER,
    'totalRevenue', ROUND(COALESCE(SUM(COALESCE(total, 0)), 0), 2),
    'totalDiscounts', ROUND(COALESCE(SUM(COALESCE(discount_amount, 0)), 0), 2),
    'avgTicket', CASE WHEN COUNT(*) > 0 THEN ROUND(COALESCE(SUM(COALESCE(total, 0)), 0) / COUNT(*), 2) ELSE 0 END
  )
  FROM public.orders
  WHERE status IN ('completed', 'paid', 'delivered', 'finalizado')
    AND (p_from IS NULL OR COALESCE(sold_at, created_at) >= p_from)
    AND (p_to IS NULL OR COALESCE(sold_at, created_at) <= p_to);
$$;

GRANT EXECUTE ON FUNCTION public.get_orders_kpi_summary(TIMESTAMPTZ, TIMESTAMPTZ) TO anon, authenticated, service_role;
