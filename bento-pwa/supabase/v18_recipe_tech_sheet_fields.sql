-- ============================================================
-- v18: Ficha Técnica Culinaria en recipes + Saneamiento Bento&Teishoku + Teishoku TPV
-- Proyecto: BaChanBentoBox / bento-pwa
-- Fecha: 2026-12-08
-- ============================================================

-- 1. Nuevas columnas operativas en public.recipes (reutilizando `notes` para Preparación)
ALTER TABLE public.recipes
    ADD COLUMN IF NOT EXISTS prep_time_minutes INTEGER DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS utensils          TEXT[]  NOT NULL DEFAULT '{}'::TEXT[],
    ADD COLUMN IF NOT EXISTS cooking_type      TEXT    DEFAULT NULL;

-- 2. Validaciones de integridad
ALTER TABLE public.recipes
    DROP CONSTRAINT IF EXISTS chk_recipes_prep_time_minutes;
ALTER TABLE public.recipes
    ADD CONSTRAINT chk_recipes_prep_time_minutes
    CHECK (prep_time_minutes IS NULL OR (prep_time_minutes >= 0 AND prep_time_minutes <= 10080));

ALTER TABLE public.recipes
    DROP CONSTRAINT IF EXISTS chk_recipes_cooking_type;
ALTER TABLE public.recipes
    ADD CONSTRAINT chk_recipes_cooking_type
    CHECK (
        cooking_type IS NULL OR cooking_type IN (
            'Fuego',
            'Plancha',
            'Sous-vide',
            'Horno',
            'Freidora',
            'Crudo',
            'Marinado',
            'Fermentación'
        )
    );

COMMENT ON COLUMN public.recipes.notes             IS 'Pasos de elaboración / preparación o montaje en cocina (sincronizado con Recetas!T)';
COMMENT ON COLUMN public.recipes.prep_time_minutes IS 'Tiempo estimado de receta / pase en minutos (sincronizado con Recetas!U)';
COMMENT ON COLUMN public.recipes.utensils          IS 'Utensilios y maquinaria necesarios (sincronizado con Recetas!V)';
COMMENT ON COLUMN public.recipes.cooking_type      IS 'Tipo de cocción: Fuego, Plancha, Sous-vide, Horno, Freidora, Crudo, Marinado, Fermentación (sincronizado con Recetas!AD)';

-- 3. Saneamiento de los 3 bentos existentes (0 referencias como child_recipe_id verificadas)
UPDATE public.recipes
SET recipe_type = 'bento'
WHERE id IN (
    '792c74b3-61bd-4701-99cb-0ca91dbb6947', -- Bento surtido (ya tiene prep_cat = Bentos)
    '486c1d55-3861-4f8f-a66a-394fe325ba14'  -- Bento Yuka    (ya tiene prep_cat = E-Bentos)
);

UPDATE public.recipes
SET "preparation_category_Id" = '0c43bac9-471b-4834-952c-81a822965df3' -- Bentos
WHERE id = '19f3605b-f89c-42ea-8de8-c5bf20273637'; -- Bento curry (estaba en Guisos)

-- 4. Crear categoría Teishoku en menu_categories para pestaña propia en el TPV (idempotente)
INSERT INTO public.menu_categories (name, sort_order, is_active)
SELECT 'Teishoku', COALESCE((SELECT MAX(sort_order) + 1 FROM public.menu_categories), 8), TRUE
WHERE NOT EXISTS (
    SELECT 1 FROM public.menu_categories WHERE lower(btrim(name)) = 'teishoku'
);
