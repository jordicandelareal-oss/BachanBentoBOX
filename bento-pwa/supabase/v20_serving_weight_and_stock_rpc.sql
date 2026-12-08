-- ============================================================
-- v20: Doble uso en Elaboraciones por peso (sub-receta €/kg + ración carta €/plato)
--      + Función determinista get_recipe_sale_cost
--      + Trigger trigger_sync_recipe_cost_to_menu actualizado
--      + RPC reduce_stock_recursive proporcional y recursiva (sin auto-ocultado TPV)
--      + Saneamiento de Yakimeshi (serving_weight_g = 305 g)
-- Fecha: 2026-12-08
-- ============================================================

-- 1. Nueva columna serving_weight_g en public.recipes (gramos/ml por ración vendida en carta)
ALTER TABLE public.recipes
    ADD COLUMN IF NOT EXISTS serving_weight_g NUMERIC NULL;

ALTER TABLE public.recipes
    DROP CONSTRAINT IF EXISTS chk_recipes_serving_weight_positive;

ALTER TABLE public.recipes
    ADD CONSTRAINT chk_recipes_serving_weight_positive
    CHECK (serving_weight_g IS NULL OR serving_weight_g > 0);

COMMENT ON COLUMN public.recipes.serving_weight_g IS
    'Peso/volumen en gramos o ml de 1 ración vendida individualmente en TPV/carta (solo yield_scenario = weight). Mantiene cost_per_portion en €/kg para sub-recetas.';

-- 2. Función determinista única para el coste unitario de venta en carta/TPV
CREATE OR REPLACE FUNCTION public.get_recipe_sale_cost(
    p_yield_scenario TEXT,
    p_cost_per_portion NUMERIC,
    p_serving_weight_g NUMERIC,
    p_net_yield NUMERIC
)
RETURNS NUMERIC AS $$
BEGIN
    IF p_yield_scenario = 'weight' THEN
        IF COALESCE(p_serving_weight_g, 0) > 0 THEN
            RETURN ROUND((COALESCE(p_cost_per_portion, 0) / 1000.0) * p_serving_weight_g, 4);
        ELSIF COALESCE(p_net_yield, 0) > 0 THEN
            RETURN ROUND((COALESCE(p_cost_per_portion, 0) / 1000.0) * p_net_yield, 4);
        END IF;
    END IF;
    RETURN ROUND(COALESCE(p_cost_per_portion, 0), 4);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- 3. Trigger actualizado: sincroniza menu_items.cost con el coste REAL de ración en carta
CREATE OR REPLACE FUNCTION public.trg_sync_recipe_cost_to_menu()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_sale_cost NUMERIC;
BEGIN
    IF (
        OLD.cost_per_portion IS DISTINCT FROM NEW.cost_per_portion OR
        OLD.serving_weight_g IS DISTINCT FROM NEW.serving_weight_g OR
        OLD.yield_scenario   IS DISTINCT FROM NEW.yield_scenario   OR
        OLD.net_yield        IS DISTINCT FROM NEW.net_yield
    ) THEN
        v_sale_cost := public.get_recipe_sale_cost(
            NEW.yield_scenario,
            NEW.cost_per_portion,
            NEW.serving_weight_g,
            NEW.net_yield
        );

        UPDATE public.menu_items
        SET cost = ROUND(v_sale_cost * COALESCE(quantity_multiplier, 1), 4)
        WHERE recipe_id = NEW.id;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_sync_recipe_cost_to_menu ON public.recipes;
CREATE TRIGGER trigger_sync_recipe_cost_to_menu
AFTER UPDATE OF cost_per_portion, serving_weight_g, yield_scenario, net_yield
ON public.recipes
FOR EACH ROW
EXECUTE FUNCTION public.trg_sync_recipe_cost_to_menu();

-- 4. Función auxiliar recursiva de descuento de stock por fracción exacta de lote
CREATE OR REPLACE FUNCTION public.reduce_recipe_batch_fraction(
    p_recipe_id UUID,
    p_batch_fraction NUMERIC,
    p_depth INT DEFAULT 0
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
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
            -- Descuento proporcional exacto del ingrediente (sin desactivar menu_items si stock <= 0)
            UPDATE public.ingredients
            SET stock = COALESCE(stock, 0) - (ri.quantity * p_batch_fraction)
            WHERE id = ri.ingredient_id;

        ELSIF ri.child_recipe_id IS NOT NULL AND ri.quantity > 0 THEN
            -- Sub-receta anidada: convertir cantidad consumida a fracción del lote de la sub-receta
            IF ri.child_yield_scenario = 'weight' THEN
                IF COALESCE(ri.child_net_yield, 0) > 0 THEN
                    v_child_fraction := (ri.quantity * p_batch_fraction) / ri.child_net_yield;
                ELSE
                    -- Fallback defensivo si net_yield no estuviera informado
                    v_child_fraction := (ri.quantity * p_batch_fraction) / 1000.0;
                END IF;
            ELSE
                v_child_fraction := (ri.quantity * p_batch_fraction) / GREATEST(COALESCE(ri.child_portions, 1), 1);
            END IF;

            PERFORM public.reduce_recipe_batch_fraction(
                ri.child_recipe_id,
                v_child_fraction,
                p_depth + 1
            );
        END IF;
    END LOOP;
END;
$$;

-- 5. RPC pública llamada por inventoryService.js al cobrar en TPV
-- Firma compatible 100 %: reduce_stock_recursive(target_recipe_id, target_ingredient_id, multiplier)
DROP FUNCTION IF EXISTS public.reduce_stock_recursive(UUID, DECIMAL);
DROP FUNCTION IF EXISTS public.reduce_stock_recursive(UUID, NUMERIC);
DROP FUNCTION IF EXISTS public.reduce_stock_recursive(UUID, UUID, NUMERIC);

CREATE OR REPLACE FUNCTION public.reduce_stock_recursive(
    target_recipe_id UUID DEFAULT NULL,
    target_ingredient_id UUID DEFAULT NULL,
    multiplier NUMERIC DEFAULT 1
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_recipe RECORD;
    v_batch_fraction NUMERIC;
BEGIN
    IF COALESCE(multiplier, 0) <= 0 THEN
        RETURN;
    END IF;

    -- Caso A: Venta directa de ingrediente/bebida sin receta asociada
    IF target_ingredient_id IS NOT NULL AND target_recipe_id IS NULL THEN
        UPDATE public.ingredients
        SET stock = COALESCE(stock, 0) - multiplier
        WHERE id = target_ingredient_id;
        RETURN;
    END IF;

    -- Caso B: Venta en TPV de una receta (Elaboración o Bento/Teishoku)
    IF target_recipe_id IS NOT NULL THEN
        SELECT yield_scenario, net_yield, portions, serving_weight_g
        INTO v_recipe
        FROM public.recipes
        WHERE id = target_recipe_id;

        IF NOT FOUND THEN
            RETURN;
        END IF;

        IF v_recipe.yield_scenario = 'weight' THEN
            -- Fracción del lote vendida: (serving_weight_g / net_yield) * multiplier
            -- Fallback seguro: 1 lote completo * multiplier si serving_weight_g o net_yield es nulo
            IF COALESCE(v_recipe.serving_weight_g, 0) > 0 AND COALESCE(v_recipe.net_yield, 0) > 0 THEN
                v_batch_fraction := (v_recipe.serving_weight_g / v_recipe.net_yield) * multiplier;
            ELSE
                v_batch_fraction := multiplier;
            END IF;
        ELSE
            v_batch_fraction := multiplier / GREATEST(COALESCE(v_recipe.portions, 1), 1);
        END IF;

        PERFORM public.reduce_recipe_batch_fraction(target_recipe_id, v_batch_fraction, 0);
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_recipe_sale_cost(TEXT, NUMERIC, NUMERIC, NUMERIC) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reduce_stock_recursive(UUID, UUID, NUMERIC) TO anon, authenticated, service_role;

-- 6. Saneamiento confirmado: Yakimeshi (305 g/ración → coste real 0,52 €)
UPDATE public.recipes
SET serving_weight_g = 305,
    platos_estimados = CASE
        WHEN COALESCE(net_yield, 0) > 0 THEN ROUND(net_yield / 305.0, 1)
        ELSE 1
    END
WHERE lower(btrim(name)) = 'yakimeshi'
  AND yield_scenario = 'weight';

-- 7. Backfill: asegurar que TODOS los menu_items con recipe_id reflejan get_recipe_sale_cost
UPDATE public.menu_items mi
SET cost = ROUND(
    public.get_recipe_sale_cost(r.yield_scenario, r.cost_per_portion, r.serving_weight_g, r.net_yield)
    * COALESCE(mi.quantity_multiplier, 1),
    4
)
FROM public.recipes r
WHERE mi.recipe_id = r.id;
