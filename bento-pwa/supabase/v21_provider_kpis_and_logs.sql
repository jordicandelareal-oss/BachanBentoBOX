-- ============================================================
-- v21: Motor de KPIs de Proveedores
--      - public.ingredient_price_history + trigger automático
--      - public.stock_restock_logs + trigger automático en reposiciones
--      - Sincronización automática de KPIs de proveedores hacia sheets_sync_outbox
--      - Vista public.v_provider_kpis_summary para PWA y sheets-sync
-- Fecha: 2026-12-08
-- ============================================================

-- 1. Tabla de historial y evolución de precios con contexto de proveedor
CREATE TABLE IF NOT EXISTS public.ingredient_price_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ingredient_id UUID NOT NULL REFERENCES public.ingredients(id) ON DELETE CASCADE,
    provider_id UUID NULL REFERENCES public.providers(id) ON DELETE SET NULL,
    old_purchase_price NUMERIC(12,4),
    new_purchase_price NUMERIC(12,4),
    old_net_cost NUMERIC(12,4),
    new_net_cost NUMERIC(12,4),
    variation_percent NUMERIC(8,2),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_iph_provider_changed
    ON public.ingredient_price_history (provider_id, changed_at DESC);

CREATE INDEX IF NOT EXISTS idx_iph_ingredient_changed
    ON public.ingredient_price_history (ingredient_id, changed_at DESC);

ALTER TABLE public.ingredient_price_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all access to ingredient_price_history" ON public.ingredient_price_history;
CREATE POLICY "Allow all access to ingredient_price_history"
    ON public.ingredient_price_history
    FOR ALL
    TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- 2. Tabla de registros de reposición / entradas positivas de stock
CREATE TABLE IF NOT EXISTS public.stock_restock_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ingredient_id UUID NOT NULL REFERENCES public.ingredients(id) ON DELETE CASCADE,
    provider_id UUID NULL REFERENCES public.providers(id) ON DELETE SET NULL,
    quantity_added NUMERIC(12,3) NOT NULL CHECK (quantity_added > 0),
    unit_cost NUMERIC(12,6) NOT NULL DEFAULT 0,
    total_cost NUMERIC(12,4) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_srl_provider_created
    ON public.stock_restock_logs (provider_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_srl_ingredient_created
    ON public.stock_restock_logs (ingredient_id, created_at DESC);

ALTER TABLE public.stock_restock_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all access to stock_restock_logs" ON public.stock_restock_logs;
CREATE POLICY "Allow all access to stock_restock_logs"
    ON public.stock_restock_logs
    FOR ALL
    TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- 3. Trigger: registrar evolución de precios (purchase_price o net_cost_per_unit)
CREATE OR REPLACE FUNCTION public.trg_log_ingredient_price_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_old_pp NUMERIC := COALESCE(OLD.purchase_price, 0);
    v_new_pp NUMERIC := COALESCE(NEW.purchase_price, 0);
    v_old_nc NUMERIC := COALESCE(OLD.net_cost_per_unit, OLD.cost_per_unit, 0);
    v_new_nc NUMERIC := COALESCE(NEW.net_cost_per_unit, NEW.cost_per_unit, 0);
    v_var_pct NUMERIC := NULL;
BEGIN
    IF (OLD.purchase_price IS DISTINCT FROM NEW.purchase_price)
       OR (OLD.net_cost_per_unit IS DISTINCT FROM NEW.net_cost_per_unit)
    THEN
        -- Evitar registrar ruido si ambos valores son prácticamente idénticos (< 0.0001)
        IF ABS(v_new_pp - v_old_pp) >= 0.0001 OR ABS(v_new_nc - v_old_nc) >= 0.0001 THEN
            IF v_old_nc > 0 AND v_new_nc > 0 THEN
                v_var_pct := ROUND(((v_new_nc - v_old_nc) / v_old_nc) * 100.0, 2);
            ELSIF v_old_pp > 0 AND v_new_pp > 0 THEN
                v_var_pct := ROUND(((v_new_pp - v_old_pp) / v_old_pp) * 100.0, 2);
            END IF;

            INSERT INTO public.ingredient_price_history (
                ingredient_id,
                provider_id,
                old_purchase_price,
                new_purchase_price,
                old_net_cost,
                new_net_cost,
                variation_percent,
                changed_at
            ) VALUES (
                NEW.id,
                NEW.provider_id,
                OLD.purchase_price,
                NEW.purchase_price,
                v_old_nc,
                v_new_nc,
                v_var_pct,
                NOW()
            );

            IF NEW.provider_id IS NOT NULL THEN
                PERFORM public.enqueue_sheets_sync('provider', NEW.provider_id, 'UPSERT');
            END IF;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_log_ingredient_price_history ON public.ingredients;
CREATE TRIGGER trigger_log_ingredient_price_history
AFTER UPDATE OF purchase_price, net_cost_per_unit
ON public.ingredients
FOR EACH ROW
EXECUTE FUNCTION public.trg_log_ingredient_price_history();

-- 4. Trigger: registrar reposiciones positivas de stock (NEW.stock > OLD.stock)
--    y refrescar KPIs del proveedor en Sheets cuando repone o cruza el stock mínimo
CREATE OR REPLACE FUNCTION public.trg_log_stock_restock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_old_stock NUMERIC := COALESCE(OLD.stock, 0);
    v_new_stock NUMERIC := COALESCE(NEW.stock, 0);
    v_qty_added NUMERIC;
    v_net_cost  NUMERIC := COALESCE(NEW.net_cost_per_unit, NEW.cost_per_unit, 0);
    v_unit_cost NUMERIC;
    v_total_cost NUMERIC;
    v_was_low BOOLEAN;
    v_is_low  BOOLEAN;
BEGIN
    IF v_new_stock > v_old_stock THEN
        v_qty_added := v_new_stock - v_old_stock;

        -- En BaChan: stock se expresa en 'ud' para calculation_type='unidad' y en 'g'/'ml' para peso
        IF COALESCE(NEW.calculation_type, 'peso') = 'unidad' THEN
            v_unit_cost := v_net_cost;
        ELSE
            v_unit_cost := v_net_cost / 1000.0;
        END IF;

        v_total_cost := ROUND(v_qty_added * v_unit_cost, 4);

        INSERT INTO public.stock_restock_logs (
            ingredient_id,
            provider_id,
            quantity_added,
            unit_cost,
            total_cost,
            created_at
        ) VALUES (
            NEW.id,
            NEW.provider_id,
            v_qty_added,
            ROUND(v_unit_cost, 6),
            v_total_cost,
            NOW()
        );

        IF NEW.provider_id IS NOT NULL THEN
            PERFORM public.enqueue_sheets_sync('provider', NEW.provider_id, 'UPSERT');
        END IF;
    ELSE
        -- Si bajó el stock y cruzó el umbral de stock mínimo, refrescar KPI del proveedor en Sheets
        v_was_low := COALESCE(OLD.min_stock, 0) > 0 AND v_old_stock <= COALESCE(OLD.min_stock, 0);
        v_is_low  := COALESCE(NEW.min_stock, 0) > 0 AND v_new_stock <= COALESCE(NEW.min_stock, 0);
        IF v_was_low IS DISTINCT FROM v_is_low AND NEW.provider_id IS NOT NULL THEN
            PERFORM public.enqueue_sheets_sync('provider', NEW.provider_id, 'UPSERT');
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_log_stock_restock ON public.ingredients;
CREATE TRIGGER trigger_log_stock_restock
AFTER UPDATE OF stock
ON public.ingredients
FOR EACH ROW
EXECUTE FUNCTION public.trg_log_stock_restock();

-- 5. Trigger: encolar sync de KPIs de proveedor cuando cambia min_stock o vinculación provider_id
CREATE OR REPLACE FUNCTION public.trg_sync_provider_kpis_on_ingredient_meta()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF OLD.provider_id IS DISTINCT FROM NEW.provider_id THEN
        IF OLD.provider_id IS NOT NULL THEN
            PERFORM public.enqueue_sheets_sync('provider', OLD.provider_id, 'UPSERT');
        END IF;
        IF NEW.provider_id IS NOT NULL THEN
            PERFORM public.enqueue_sheets_sync('provider', NEW.provider_id, 'UPSERT');
        END IF;
    ELSIF OLD.min_stock IS DISTINCT FROM NEW.min_stock AND NEW.provider_id IS NOT NULL THEN
        PERFORM public.enqueue_sheets_sync('provider', NEW.provider_id, 'UPSERT');
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_sync_provider_kpis_on_ingredient_meta ON public.ingredients;
CREATE TRIGGER trigger_sync_provider_kpis_on_ingredient_meta
AFTER UPDATE OF min_stock, provider_id
ON public.ingredients
FOR EACH ROW
EXECUTE FUNCTION public.trg_sync_provider_kpis_on_ingredient_meta();

-- 6. Backfill idempotente desde public.price_history (transiciones reales previas)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.ingredient_price_history LIMIT 1) THEN
        WITH ordered_ph AS (
            SELECT
                ph.ingredient_id,
                i.provider_id,
                ph.price AS new_pp,
                LAG(ph.price) OVER (PARTITION BY ph.ingredient_id ORDER BY ph.date ASC, ph.id ASC) AS old_pp,
                ph.date AS changed_at,
                i.purchase_format,
                i.calculation_type,
                COALESCE(i.waste_percentage, 0) AS waste_pct
            FROM public.price_history ph
            JOIN public.ingredients i ON i.id = ph.ingredient_id
            WHERE ph.price IS NOT NULL
        ),
        transitions AS (
            SELECT
                ingredient_id,
                provider_id,
                old_pp,
                new_pp,
                changed_at,
                CASE
                    WHEN COALESCE(purchase_format, 0) > 0 THEN
                        ROUND(
                            ((old_pp / purchase_format) * CASE WHEN calculation_type = 'peso' THEN 1000.0 ELSE 1.0 END)
                            / NULLIF(1.0 - (GREATEST(waste_pct, 0) / 100.0), 0),
                            4
                        )
                    ELSE old_pp
                END AS old_nc,
                CASE
                    WHEN COALESCE(purchase_format, 0) > 0 THEN
                        ROUND(
                            ((new_pp / purchase_format) * CASE WHEN calculation_type = 'peso' THEN 1000.0 ELSE 1.0 END)
                            / NULLIF(1.0 - (GREATEST(waste_pct, 0) / 100.0), 0),
                            4
                        )
                    ELSE new_pp
                END AS new_nc,
                CASE
                    WHEN COALESCE(old_pp, 0) > 0 THEN ROUND(((new_pp - old_pp) / old_pp) * 100.0, 2)
                    ELSE NULL
                END AS var_pct
            FROM ordered_ph
            WHERE old_pp IS NOT NULL
              AND ABS(new_pp - old_pp) >= 0.0001
        )
        INSERT INTO public.ingredient_price_history (
            ingredient_id,
            provider_id,
            old_purchase_price,
            new_purchase_price,
            old_net_cost,
            new_net_cost,
            variation_percent,
            changed_at
        )
        SELECT
            ingredient_id,
            provider_id,
            old_pp,
            new_pp,
            old_nc,
            new_nc,
            var_pct,
            changed_at
        FROM transitions;
    END IF;
END $$;

-- 7. Vista consolidada de KPIs por proveedor (consumida por PWA y sheets-sync)
CREATE OR REPLACE VIEW public.v_provider_kpis_summary AS
SELECT
    p.id AS provider_id,
    p.name AS provider_name,
    COALESCE(p.min_order, 0)::NUMERIC AS min_order,
    COALESCE((
        SELECT COUNT(*)::INT
        FROM public.ingredients i
        WHERE i.provider_id = p.id
    ), 0) AS ingredients_count,
    COALESCE((
        SELECT COUNT(*)::INT
        FROM public.ingredients i
        WHERE i.provider_id = p.id
          AND COALESCE(i.min_stock, 0) > 0
          AND COALESCE(i.stock, 0) <= COALESCE(i.min_stock, 0)
    ), 0) AS low_stock_count,
    COALESCE((
        SELECT ROUND(SUM(s.total_cost), 2)
        FROM public.stock_restock_logs s
        WHERE s.provider_id = p.id
          AND s.created_at >= NOW() - INTERVAL '30 days'
    ), 0)::NUMERIC AS restock_30d_cost,
    COALESCE((
        SELECT ROUND(SUM(s.total_cost), 2)
        FROM public.stock_restock_logs s
        WHERE s.provider_id = p.id
          AND date_trunc('month', s.created_at AT TIME ZONE 'Europe/Madrid')
              = date_trunc('month', NOW() AT TIME ZONE 'Europe/Madrid')
    ), 0)::NUMERIC AS restock_month_cost,
    COALESCE((
        SELECT ROUND(SUM(s.total_cost), 2)
        FROM public.stock_restock_logs s
        WHERE s.provider_id = p.id
    ), 0)::NUMERIC AS restock_total_cost,
    COALESCE((
        SELECT ROUND(AVG(h.variation_percent), 2)
        FROM public.ingredient_price_history h
        WHERE h.provider_id = p.id
          AND h.variation_percent IS NOT NULL
    ), 0)::NUMERIC AS avg_price_variation_pct,
    COALESCE((
        SELECT COUNT(*)::INT
        FROM public.ingredient_price_history h
        WHERE h.provider_id = p.id
    ), 0) AS price_changes_count
FROM public.providers p;

GRANT SELECT ON public.v_provider_kpis_summary TO anon, authenticated, service_role;
