-- ============================================================================
-- v43: Estado de seguimiento en Elaboraciones (borrador | en_pruebas | validada)
-- ============================================================================

ALTER TABLE public.recipes
  ADD COLUMN IF NOT EXISTS recipe_status text NOT NULL DEFAULT 'borrador';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.recipes'::regclass
      AND conname = 'recipes_recipe_status_check'
  ) THEN
    ALTER TABLE public.recipes
      ADD CONSTRAINT recipes_recipe_status_check
      CHECK (recipe_status IN ('borrador', 'en_pruebas', 'validada'));
  END IF;
END $$;
