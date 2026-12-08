-- ============================================================
-- v16: Añadir sort_order a categorías de Elaboraciones e Insumos
-- Fecha: 2026-12-08
-- Propósito:
--   Permitir la ordenación manual persistente de:
--     - public.preparation_categories (Elaboraciones)
--     - public.categories (Insumos)
--     - public.subcategories (Subcategorías de Insumos)
--   replicando exactamente el patrón sort_order de menu_categories (TPV).
-- ============================================================

BEGIN;

-- 1. Añadir columna sort_order si no existe
ALTER TABLE public.preparation_categories
  ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.subcategories
  ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

-- 2. Inicializar sort_order secuencial (1..N) preservando el orden alfabético actual
--    solo para filas que aún tengan sort_order = 0
WITH ranked_prep AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY "Name" ASC) AS rn
  FROM public.preparation_categories
)
UPDATE public.preparation_categories pc
SET sort_order = rp.rn
FROM ranked_prep rp
WHERE pc.id = rp.id
  AND pc.sort_order = 0;

WITH ranked_cat AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY name ASC) AS rn
  FROM public.categories
)
UPDATE public.categories c
SET sort_order = rc.rn
FROM ranked_cat rc
WHERE c.id = rc.id
  AND c.sort_order = 0;

WITH ranked_sub AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY category_id ORDER BY name ASC) AS rn
  FROM public.subcategories
)
UPDATE public.subcategories s
SET sort_order = rs.rn
FROM ranked_sub rs
WHERE s.id = rs.id
  AND s.sort_order = 0;

-- 3. Índices para ordenar rápido por sort_order
CREATE INDEX IF NOT EXISTS idx_preparation_categories_sort_order
  ON public.preparation_categories (sort_order ASC, "Name" ASC);

CREATE INDEX IF NOT EXISTS idx_categories_sort_order
  ON public.categories (sort_order ASC, name ASC);

CREATE INDEX IF NOT EXISTS idx_subcategories_sort_order
  ON public.subcategories (category_id, sort_order ASC, name ASC);

NOTIFY pgrst, 'reload schema';

COMMIT;
