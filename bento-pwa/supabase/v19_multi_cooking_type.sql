-- ============================================================
-- v19: Permitir múltiples tipos de cocción por elaboración (TEXT[])
-- Proyecto: BaChanBentoBox / bento-pwa
-- Fecha: 2026-12-08
-- ============================================================

-- 1. Validador de array de tipos de cocción (8 opciones oficiales)
CREATE OR REPLACE FUNCTION public.is_valid_cooking_type_array(arr TEXT[])
RETURNS BOOLEAN AS $$
BEGIN
    IF arr IS NULL THEN
        RETURN TRUE;
    END IF;
    RETURN arr <@ ARRAY[
        'Fuego',
        'Plancha',
        'Sous-vide',
        'Horno',
        'Freidora',
        'Crudo',
        'Marinado',
        'Fermentación'
    ]::TEXT[];
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- 2. Quitar constraint antiguo de valor único y migrar columna TEXT -> TEXT[] preservando datos
ALTER TABLE public.recipes
    DROP CONSTRAINT IF EXISTS chk_recipes_cooking_type;

DO $$
DECLARE
    v_data_type TEXT;
BEGIN
    SELECT data_type INTO v_data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'recipes'
      AND column_name = 'cooking_type';

    IF v_data_type <> 'ARRAY' THEN
        ALTER TABLE public.recipes
            ALTER COLUMN cooking_type DROP DEFAULT;

        ALTER TABLE public.recipes
            ALTER COLUMN cooking_type TYPE TEXT[]
            USING CASE
                WHEN cooking_type IS NULL OR btrim(cooking_type) = '' THEN '{}'::TEXT[]
                ELSE ARRAY[btrim(cooking_type)]
            END;
    END IF;
END $$;

UPDATE public.recipes
SET cooking_type = '{}'::TEXT[]
WHERE cooking_type IS NULL;

ALTER TABLE public.recipes
    ALTER COLUMN cooking_type SET DEFAULT '{}'::TEXT[],
    ALTER COLUMN cooking_type SET NOT NULL;

ALTER TABLE public.recipes
    ADD CONSTRAINT chk_recipes_cooking_type
    CHECK (public.is_valid_cooking_type_array(cooking_type));

CREATE INDEX IF NOT EXISTS idx_recipes_cooking_type_gin
    ON public.recipes USING GIN (cooking_type);

COMMENT ON COLUMN public.recipes.cooking_type IS 'Tipos de cocción (multi-selección): Fuego, Plancha, Sous-vide, Horno, Freidora, Crudo, Marinado, Fermentación (sincronizado con Recetas!AD)';
