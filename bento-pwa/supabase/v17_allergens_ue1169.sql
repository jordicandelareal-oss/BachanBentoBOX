-- ============================================================
-- v17: Gestión Integral de los 14 Alérgenos (Reglamento UE 1169/2011)
-- Proyecto: BaChanBentoBox / bento-pwa
-- Fecha: 2026-12-08
-- Incluye:
--   1. Columnas, validaciones y GIN indexes en ingredients, recipes y menu_items
--   2. Herencia recursiva multinivel + overrides manuales (añadir / excluir)
--   3. Sincronización automática con menu_items y reparación de get_public_menu()
--   4. Actualización del trigger Outbox de ingredients para Google Sheets
--   5. Backfill retroactivo conservador de insumos, elaboraciones y menú
-- ============================================================

-- 1. Validador de códigos canónicos (14 alérgenos oficiales UE 1169/2011)
CREATE OR REPLACE FUNCTION public.is_valid_allergen_array(arr TEXT[])
RETURNS BOOLEAN AS $$
BEGIN
    IF arr IS NULL THEN
        RETURN TRUE;
    END IF;
    RETURN arr <@ ARRAY[
        'gluten',
        'crustaceans',
        'eggs',
        'fish',
        'peanuts',
        'soy',
        'milk',
        'tree_nuts',
        'celery',
        'mustard',
        'sesame',
        'sulphites',
        'lupin',
        'molluscs'
    ]::TEXT[];
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Helper para normalizar/ordenar/deduplicar arrays de alérgenos
CREATE OR REPLACE FUNCTION public.normalize_allergen_array(arr TEXT[])
RETURNS TEXT[] AS $$
BEGIN
    IF arr IS NULL OR array_length(arr, 1) IS NULL THEN
        RETURN '{}'::TEXT[];
    END IF;
    RETURN COALESCE(ARRAY(
        SELECT DISTINCT lower(btrim(x))
        FROM unnest(arr) AS x
        WHERE x IS NOT NULL AND btrim(x) <> ''
        ORDER BY 1
    ), '{}'::TEXT[]);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- 2. Columnas en public.ingredients
ALTER TABLE public.ingredients
    ADD COLUMN IF NOT EXISTS allergens TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    ADD COLUMN IF NOT EXISTS allergens_reviewed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.ingredients
    DROP CONSTRAINT IF EXISTS chk_ingredients_allergens;
ALTER TABLE public.ingredients
    ADD CONSTRAINT chk_ingredients_allergens CHECK (public.is_valid_allergen_array(allergens));

CREATE INDEX IF NOT EXISTS idx_ingredients_allergens_gin
    ON public.ingredients USING GIN (allergens);

COMMENT ON COLUMN public.ingredients.allergens IS 'Alérgenos oficiales UE 1169/2011 presentes en el insumo';
COMMENT ON COLUMN public.ingredients.allergens_reviewed IS 'TRUE si el perfil de alérgenos ha sido validado en cocina/etiqueta';

-- 3. Columnas en public.recipes (herencia + overrides manuales)
ALTER TABLE public.recipes
    ADD COLUMN IF NOT EXISTS inherited_allergens TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    ADD COLUMN IF NOT EXISTS allergens_added     TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    ADD COLUMN IF NOT EXISTS allergens_removed   TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    ADD COLUMN IF NOT EXISTS allergens           TEXT[] NOT NULL DEFAULT '{}'::TEXT[];

ALTER TABLE public.recipes
    DROP CONSTRAINT IF EXISTS chk_recipes_allergens;
ALTER TABLE public.recipes
    ADD CONSTRAINT chk_recipes_allergens CHECK (
        public.is_valid_allergen_array(inherited_allergens) AND
        public.is_valid_allergen_array(allergens_added) AND
        public.is_valid_allergen_array(allergens_removed) AND
        public.is_valid_allergen_array(allergens)
    );

CREATE INDEX IF NOT EXISTS idx_recipes_allergens_gin
    ON public.recipes USING GIN (allergens);

COMMENT ON COLUMN public.recipes.inherited_allergens IS 'Alérgenos heredados automáticamente de ingredientes y sub-recetas';
COMMENT ON COLUMN public.recipes.allergens_added IS 'Alérgenos añadidos manualmente (ej. trazas/contaminación cruzada)';
COMMENT ON COLUMN public.recipes.allergens_removed IS 'Alérgenos heredados excluidos manualmente (ej. versión certificada sin gluten)';
COMMENT ON COLUMN public.recipes.allergens IS 'Alérgenos efectivos finales: (inherited_allergens ∪ allergens_added) \ allergens_removed';

-- 4. Columna en public.menu_items
ALTER TABLE public.menu_items
    ADD COLUMN IF NOT EXISTS allergens TEXT[] NOT NULL DEFAULT '{}'::TEXT[];

ALTER TABLE public.menu_items
    DROP CONSTRAINT IF EXISTS chk_menu_items_allergens;
ALTER TABLE public.menu_items
    ADD CONSTRAINT chk_menu_items_allergens CHECK (public.is_valid_allergen_array(allergens));

CREATE INDEX IF NOT EXISTS idx_menu_items_allergens_gin
    ON public.menu_items USING GIN (allergens);

COMMENT ON COLUMN public.menu_items.allergens IS 'Alérgenos efectivos sincronizados automáticamente desde recipes o ingredients';

-- 5. Función de recálculo de alérgenos de una receta
CREATE OR REPLACE FUNCTION public.recalculate_recipe_allergens(p_recipe_id UUID)
RETURNS VOID AS $$
DECLARE
    v_inherited TEXT[];
    v_added     TEXT[];
    v_removed   TEXT[];
    v_final     TEXT[];
BEGIN
    SELECT COALESCE(allergens_added, '{}'::TEXT[]), COALESCE(allergens_removed, '{}'::TEXT[])
    INTO v_added, v_removed
    FROM public.recipes
    WHERE id = p_recipe_id;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    -- Unión de alérgenos de ingredientes directos y sub-recetas (efectivos)
    SELECT COALESCE(ARRAY(
        SELECT DISTINCT a
        FROM (
            SELECT unnest(i.allergens) AS a
            FROM public.recipe_ingredients ri
            JOIN public.ingredients i ON i.id = ri.ingredient_id
            WHERE ri.recipe_id = p_recipe_id
            UNION
            SELECT unnest(cr.allergens) AS a
            FROM public.recipe_ingredients ri
            JOIN public.recipes cr ON cr.id = ri.child_recipe_id
            WHERE ri.recipe_id = p_recipe_id
        ) src
        WHERE a IS NOT NULL AND btrim(a) <> ''
        ORDER BY a
    ), '{}'::TEXT[])
    INTO v_inherited;

    -- Fórmula efectiva: (inherited ∪ added) \ removed
    SELECT COALESCE(ARRAY(
        SELECT DISTINCT a
        FROM (
            SELECT unnest(v_inherited) AS a
            UNION
            SELECT unnest(v_added) AS a
        ) combined
        WHERE a IS NOT NULL
          AND btrim(a) <> ''
          AND NOT (a = ANY(v_removed))
        ORDER BY a
    ), '{}'::TEXT[])
    INTO v_final;

    UPDATE public.recipes
    SET inherited_allergens = v_inherited,
        allergens = v_final
    WHERE id = p_recipe_id
      AND (
          inherited_allergens IS DISTINCT FROM v_inherited
          OR allergens IS DISTINCT FROM v_final
      );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 6. Trigger BEFORE en recipes: normaliza y calcula allergens al cambiar overrides manuales
CREATE OR REPLACE FUNCTION public.trg_recipes_compute_effective_allergens()
RETURNS TRIGGER AS $$
BEGIN
    NEW.inherited_allergens := public.normalize_allergen_array(NEW.inherited_allergens);
    NEW.allergens_added     := public.normalize_allergen_array(NEW.allergens_added);
    NEW.allergens_removed   := public.normalize_allergen_array(NEW.allergens_removed);

    -- Si un alérgeno está en added y en removed a la vez, priorizar según el último cambio
    IF TG_OP = 'UPDATE' THEN
        IF OLD.allergens_added IS DISTINCT FROM NEW.allergens_added THEN
            NEW.allergens_removed := COALESCE(ARRAY(
                SELECT x FROM unnest(NEW.allergens_removed) AS x
                WHERE NOT (x = ANY(NEW.allergens_added))
                ORDER BY x
            ), '{}'::TEXT[]);
        ELSIF OLD.allergens_removed IS DISTINCT FROM NEW.allergens_removed THEN
            NEW.allergens_added := COALESCE(ARRAY(
                SELECT x FROM unnest(NEW.allergens_added) AS x
                WHERE NOT (x = ANY(NEW.allergens_removed))
                ORDER BY x
            ), '{}'::TEXT[]);
        END IF;
    END IF;

    NEW.allergens := COALESCE(ARRAY(
        SELECT DISTINCT a
        FROM (
            SELECT unnest(NEW.inherited_allergens) AS a
            UNION
            SELECT unnest(NEW.allergens_added) AS a
        ) combined
        WHERE NOT (a = ANY(NEW.allergens_removed))
        ORDER BY a
    ), '{}'::TEXT[]);

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_recipes_compute_effective_allergens ON public.recipes;
CREATE TRIGGER trigger_recipes_compute_effective_allergens
BEFORE INSERT OR UPDATE OF inherited_allergens, allergens_added, allergens_removed ON public.recipes
FOR EACH ROW EXECUTE FUNCTION public.trg_recipes_compute_effective_allergens();

-- 7. Trigger AFTER en recipes: cascada a recetas padre (nivel N) + sincronización a menu_items
CREATE OR REPLACE FUNCTION public.trg_recipes_allergens_cascade()
RETURNS TRIGGER AS $$
DECLARE
    v_parent_id UUID;
BEGIN
    IF OLD.allergens IS NOT DISTINCT FROM NEW.allergens THEN
        RETURN NEW;
    END IF;

    -- Sincronizar menu_items vinculados a esta receta (base y packs)
    UPDATE public.menu_items
    SET allergens = NEW.allergens
    WHERE recipe_id = NEW.id
      AND allergens IS DISTINCT FROM NEW.allergens;

    -- Propagar hacia recetas padre (protección anti-ciclo por profundidad)
    IF pg_trigger_depth() < 10 THEN
        FOR v_parent_id IN
            SELECT DISTINCT recipe_id
            FROM public.recipe_ingredients
            WHERE child_recipe_id = NEW.id
        LOOP
            PERFORM public.recalculate_recipe_allergens(v_parent_id);
        END LOOP;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_recipes_allergens_cascade ON public.recipes;
CREATE TRIGGER trigger_recipes_allergens_cascade
AFTER UPDATE OF allergens ON public.recipes
FOR EACH ROW EXECUTE FUNCTION public.trg_recipes_allergens_cascade();

-- 8. Trigger BEFORE en ingredients: normaliza array de alérgenos
CREATE OR REPLACE FUNCTION public.trg_ingredients_normalize_allergens()
RETURNS TRIGGER AS $$
BEGIN
    NEW.allergens := public.normalize_allergen_array(NEW.allergens);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_ingredients_normalize_allergens ON public.ingredients;
CREATE TRIGGER trigger_ingredients_normalize_allergens
BEFORE INSERT OR UPDATE OF allergens ON public.ingredients
FOR EACH ROW EXECUTE FUNCTION public.trg_ingredients_normalize_allergens();

-- 9. Trigger AFTER en ingredients: cascada a recetas + menu_items directos
CREATE OR REPLACE FUNCTION public.trg_ingredients_allergens_cascade()
RETURNS TRIGGER AS $$
DECLARE
    v_recipe_id UUID;
BEGIN
    IF OLD.allergens IS NOT DISTINCT FROM NEW.allergens THEN
        RETURN NEW;
    END IF;

    -- Insumos publicados directamente en TPV/Menú
    UPDATE public.menu_items
    SET allergens = NEW.allergens
    WHERE ingredient_id = NEW.id
      AND allergens IS DISTINCT FROM NEW.allergens;

    -- Recetas que usan este ingrediente
    FOR v_recipe_id IN
        SELECT DISTINCT recipe_id
        FROM public.recipe_ingredients
        WHERE ingredient_id = NEW.id
    LOOP
        PERFORM public.recalculate_recipe_allergens(v_recipe_id);
    END LOOP;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_ingredients_allergens_cascade ON public.ingredients;
CREATE TRIGGER trigger_ingredients_allergens_cascade
AFTER UPDATE OF allergens ON public.ingredients
FOR EACH ROW EXECUTE FUNCTION public.trg_ingredients_allergens_cascade();

-- 10. Trigger AFTER en recipe_ingredients: recalcula alérgenos de la receta
CREATE OR REPLACE FUNCTION public.trg_ri_allergens_recalc()
RETURNS TRIGGER AS $$
DECLARE
    v_recipe_id UUID;
BEGIN
    v_recipe_id := COALESCE(NEW.recipe_id, OLD.recipe_id);
    IF v_recipe_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.recipes WHERE id = v_recipe_id) THEN
        PERFORM public.recalculate_recipe_allergens(v_recipe_id);
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_ri_allergens_recalc ON public.recipe_ingredients;
CREATE TRIGGER trigger_ri_allergens_recalc
AFTER INSERT OR UPDATE OR DELETE ON public.recipe_ingredients
FOR EACH ROW EXECUTE FUNCTION public.trg_ri_allergens_recalc();

-- 11. Trigger BEFORE INSERT/UPDATE en menu_items: hereda automáticamente alérgenos de recipe_id / ingredient_id
CREATE OR REPLACE FUNCTION public.trg_menu_items_sync_allergens()
RETURNS TRIGGER AS $$
DECLARE
    v_source_allergens TEXT[];
BEGIN
    IF NEW.recipe_id IS NOT NULL THEN
        SELECT allergens INTO v_source_allergens FROM public.recipes WHERE id = NEW.recipe_id;
        IF FOUND THEN
            NEW.allergens := COALESCE(v_source_allergens, '{}'::TEXT[]);
        END IF;
    ELSIF NEW.ingredient_id IS NOT NULL THEN
        SELECT allergens INTO v_source_allergens FROM public.ingredients WHERE id = NEW.ingredient_id;
        IF FOUND THEN
            NEW.allergens := COALESCE(v_source_allergens, '{}'::TEXT[]);
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_menu_items_sync_allergens ON public.menu_items;
CREATE TRIGGER trigger_menu_items_sync_allergens
BEFORE INSERT OR UPDATE OF recipe_id, ingredient_id ON public.menu_items
FOR EACH ROW EXECUTE FUNCTION public.trg_menu_items_sync_allergens();

-- 12. Actualizar trigger Outbox de ingredients (v15) para vigilar cambios de allergens
CREATE OR REPLACE FUNCTION public.trg_sheets_sync_ingredients()
RETURNS TRIGGER AS $$
DECLARE
    v_recipe_id UUID;
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.enqueue_sheets_sync(
            'ingredient', OLD.id, 'DELETE',
            jsonb_build_object('previous_name', btrim(OLD.name))
        );
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        -- Filtrar cambios exclusivos de stock / alarmas para no saturar en servicio TPV
        IF (
            OLD.name IS NOT DISTINCT FROM NEW.name AND
            OLD.category_id IS NOT DISTINCT FROM NEW.category_id AND
            OLD.subcategory_id IS NOT DISTINCT FROM NEW.subcategory_id AND
            OLD.purchase_format IS NOT DISTINCT FROM NEW.purchase_format AND
            OLD.purchase_price IS NOT DISTINCT FROM NEW.purchase_price AND
            OLD.cost_per_unit IS NOT DISTINCT FROM NEW.cost_per_unit AND
            OLD.net_cost_per_unit IS NOT DISTINCT FROM NEW.net_cost_per_unit AND
            OLD.waste_percentage IS NOT DISTINCT FROM NEW.waste_percentage AND
            OLD.calculation_type IS NOT DISTINCT FROM NEW.calculation_type AND
            OLD.provider_id IS NOT DISTINCT FROM NEW.provider_id AND
            OLD.provider IS NOT DISTINCT FROM NEW.provider AND
            OLD.sale_price IS NOT DISTINCT FROM NEW.sale_price AND
            OLD.is_published IS NOT DISTINCT FROM NEW.is_published AND
            OLD.allergens IS NOT DISTINCT FROM NEW.allergens
        ) THEN
            RETURN NEW;
        END IF;

        PERFORM public.enqueue_sheets_sync(
            'ingredient', NEW.id, 'UPSERT',
            CASE WHEN OLD.name IS DISTINCT FROM NEW.name
                 THEN jsonb_build_object('previous_name', btrim(OLD.name))
                 ELSE '{}'::jsonb
            END
        );

        -- Si se renombró el ingrediente, reencolar recetas que lo usan para actualizar Recetas!E
        IF OLD.name IS DISTINCT FROM NEW.name THEN
            FOR v_recipe_id IN
                SELECT DISTINCT recipe_id FROM public.recipe_ingredients WHERE ingredient_id = NEW.id
            LOOP
                PERFORM public.enqueue_sheets_sync('recipe', v_recipe_id, 'UPSERT');
            END LOOP;
        END IF;

        RETURN NEW;
    ELSE
        PERFORM public.enqueue_sheets_sync('ingredient', NEW.id, 'UPSERT');
        RETURN NEW;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 13. Reparar y ampliar RPC get_public_menu() con allergens TEXT[]
DROP FUNCTION IF EXISTS public.get_public_menu();
CREATE OR REPLACE FUNCTION public.get_public_menu()
RETURNS TABLE(
    id UUID,
    name TEXT,
    description TEXT,
    price NUMERIC,
    image_url TEXT,
    quantity_multiplier NUMERIC,
    menu_category_id UUID,
    sort_order INTEGER,
    allergens TEXT[]
)
LANGUAGE plpgsql
SECURITY DEFINER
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
        COALESCE(m.allergens, '{}'::TEXT[])
    FROM public.menu_items m
    WHERE m.active = TRUE
    ORDER BY m.sort_order ASC NULLS LAST, m.name ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_menu() TO anon, authenticated;

-- ============================================================
-- 14. BACKFILL RETROACTIVO CONSERVADOR (106 Insumos + 60 Recetas + 29 Menu Items)
-- Nota:
--   - Insumos inequívocos y base limpios: allergens_reviewed = TRUE
--   - 14 insumos compuestos/comerciales: alérgenos seguros base + allergens_reviewed = FALSE
--     para revisión rápida desde la vista de Insumos.
-- ============================================================

-- 14.1 Marcar todos los insumos como revisados inicialmente (base sin alérgenos)
UPDATE public.ingredients
SET allergens_reviewed = TRUE
WHERE allergens_reviewed = FALSE;

-- 14.2 Asignar alérgenos inequívocos (Bloque A - Confianza Alta)
UPDATE public.ingredients SET allergens = ARRAY['gluten'], allergens_reviewed = TRUE
WHERE lower(btrim(name)) IN ('harina de trigo', 'panko', 'obleas gyoza', 'fideos yakisoba');

UPDATE public.ingredients SET allergens = ARRAY['gluten', 'soy'], allergens_reviewed = TRUE
WHERE lower(btrim(name)) = 'salsa soja';

UPDATE public.ingredients SET allergens = ARRAY['soy'], allergens_reviewed = TRUE
WHERE lower(btrim(name)) IN ('edamame', 'tofu blando', 'tofu duro', 'soja amarilla', 'soja negra', 'soja bio');

UPDATE public.ingredients SET allergens = ARRAY['eggs'], allergens_reviewed = TRUE
WHERE lower(btrim(name)) = 'huevos';

UPDATE public.ingredients SET allergens = ARRAY['fish'], allergens_reviewed = TRUE
WHERE lower(btrim(name)) IN ('atún', 'atun', 'atún de lata', 'atun de lata', 'atún rojo', 'atun rojo', 'salmon', 'salmón', 'salmón premium', 'salmon premium', 'corvina', 'ikura', 'masago, rojo');

UPDATE public.ingredients SET allergens = ARRAY['crustaceans'], allergens_reviewed = TRUE
WHERE lower(btrim(name)) IN ('langostino', 'langostino cocido', 'ebi sushi');

UPDATE public.ingredients SET allergens = ARRAY['molluscs'], allergens_reviewed = TRUE
WHERE lower(btrim(name)) = 'pulpo';

UPDATE public.ingredients SET allergens = ARRAY['milk'], allergens_reviewed = TRUE
WHERE lower(btrim(name)) IN ('mantequilla', 'queso filadelfia', 'queso untar');

UPDATE public.ingredients SET allergens = ARRAY['sesame'], allergens_reviewed = TRUE
WHERE lower(btrim(name)) IN ('sesamo blanco', 'sésamo blanco', 'sesamo negro', 'sésamo negro', 'aceite sesamo', 'aceite sésamo', 'sichimi togarashi');

-- 14.3 Asignar alérgenos base conservadores a los 14 insumos comerciales + marcar allergens_reviewed = FALSE
UPDATE public.ingredients SET allergens = ARRAY['fish'], allergens_reviewed = FALSE
WHERE lower(btrim(name)) IN ('dashi', 'surimi');

UPDATE public.ingredients SET allergens = ARRAY['fish', 'sesame', 'soy'], allergens_reviewed = FALSE
WHERE lower(btrim(name)) = 'furikake';

UPDATE public.ingredients SET allergens = ARRAY['eggs'], allergens_reviewed = FALSE
WHERE lower(btrim(name)) IN ('mayonesa', 'kewpie');

UPDATE public.ingredients SET allergens = ARRAY['soy'], allergens_reviewed = FALSE
WHERE lower(btrim(name)) = 'miso';

UPDATE public.ingredients SET allergens = ARRAY['sesame', 'soy'], allergens_reviewed = FALSE
WHERE lower(btrim(name)) = 'wakame ensalada';

UPDATE public.ingredients SET allergens = '{}'::TEXT[], allergens_reviewed = FALSE
WHERE lower(btrim(name)) IN ('kimuchi no moto', 'salchichas', 'wasabi', 'mirin', 'sake', 'vinagre de arroz', 'jengibre encurtido');

-- 14.4 Recalcular todas las recetas en 4 pasadas (cubre profundidad máxima actual = 3)
DO $$
DECLARE
    i INT;
    r RECORD;
BEGIN
    FOR i IN 1..4 LOOP
        FOR r IN SELECT id FROM public.recipes LOOP
            PERFORM public.recalculate_recipe_allergens(r.id);
        END LOOP;
    END LOOP;
END $$;

-- 14.5 Sincronizar todos los menu_items existentes desde recipes e ingredients
UPDATE public.menu_items mi
SET allergens = COALESCE(r.allergens, '{}'::TEXT[])
FROM public.recipes r
WHERE mi.recipe_id = r.id
  AND mi.allergens IS DISTINCT FROM COALESCE(r.allergens, '{}'::TEXT[]);

UPDATE public.menu_items mi
SET allergens = COALESCE(i.allergens, '{}'::TEXT[])
FROM public.ingredients i
WHERE mi.ingredient_id = i.id
  AND mi.recipe_id IS NULL
  AND mi.allergens IS DISTINCT FROM COALESCE(i.allergens, '{}'::TEXT[]);
