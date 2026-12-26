-- =============================================================================
-- v56_menu_subcategories_and_fixed_10_vat.sql
-- 1. Soporte general de subcategorías opcionales en TPV (menu_categories.has_subcategories)
-- 2. Tabla public.menu_subcategories vinculada bidireccionalmente con public.subcategories
-- 3. Columna public.menu_items.subcategory_id (nullable, protege artículos sin clasificar)
-- 4. Seed / sincronización de las 6 subcategorías de BEBIDAS con Insumos -> Bebida
-- 5. Simplificación de IVA de venta al 10 % único (sin tocar IVA soportado de compras)
-- =============================================================================

-- 1. Columnas en menu_categories
ALTER TABLE public.menu_categories
  ADD COLUMN IF NOT EXISTS has_subcategories boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS linked_category_id uuid NULL REFERENCES public.categories(id) ON DELETE SET NULL;

-- 2. Tabla menu_subcategories
CREATE TABLE IF NOT EXISTS public.menu_subcategories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_category_id uuid NOT NULL REFERENCES public.menu_categories(id) ON DELETE CASCADE,
  linked_subcategory_id uuid NULL REFERENCES public.subcategories(id) ON DELETE SET NULL,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_menu_subcategories_cat_name
  ON public.menu_subcategories (menu_category_id, lower(trim(name)));

ALTER TABLE public.menu_subcategories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read menu_subcategories" ON public.menu_subcategories;
CREATE POLICY "Allow read menu_subcategories" ON public.menu_subcategories
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Allow write menu_subcategories" ON public.menu_subcategories;
CREATE POLICY "Allow write menu_subcategories" ON public.menu_subcategories
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.menu_subcategories TO anon, authenticated;

-- 3. Columna subcategory_id en menu_items
ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS subcategory_id uuid NULL REFERENCES public.menu_subcategories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_menu_items_subcategory_id
  ON public.menu_items (subcategory_id);

-- 4. Sincronización BEBIDAS (TPV) <-> Bebida (Insumos) y seed de las 6 subcategorías
DO $$
DECLARE
  v_menu_bebidas_id uuid;
  v_insumo_bebida_id uuid;
  v_item record;
  v_sub_id uuid;
BEGIN
  -- Localizar Bebidas en menu_categories
  SELECT id INTO v_menu_bebidas_id
  FROM public.menu_categories
  WHERE lower(trim(name)) IN ('bebidas', 'bebida')
  ORDER BY sort_order
  LIMIT 1;

  -- Localizar o crear Bebida/Bebidas en categories (Insumos)
  SELECT id INTO v_insumo_bebida_id
  FROM public.categories
  WHERE lower(trim(name)) IN ('bebidas', 'bebida')
  ORDER BY created_at
  LIMIT 1;

  IF v_insumo_bebida_id IS NULL THEN
    INSERT INTO public.categories (name, sort_order)
    VALUES ('Bebidas', 1)
    RETURNING id INTO v_insumo_bebida_id;
  END IF;

  -- Activar subcategorías y enlace únicamente en BEBIDAS
  IF v_menu_bebidas_id IS NOT NULL THEN
    UPDATE public.menu_categories
    SET has_subcategories = true,
        linked_category_id = v_insumo_bebida_id
    WHERE id = v_menu_bebidas_id;
  END IF;

  -- Normalizar y garantizar las 6 subcategorías en orden
  FOR v_item IN
    SELECT * FROM (VALUES
      (1, 'Agua',               ARRAY['agua', 'aguas']),
      (2, 'Refrescos',          ARRAY['refrescos', 'refresco']),
      (3, 'Cerveza',            ARRAY['cerveza', 'cervezas']),
      (4, 'Vino',               ARRAY['vino', 'vinos']),
      (5, 'Sake / Licores',     ARRAY['sake / licores', 'sake', 'licores']),
      (6, 'Cafés e Infusiones', ARRAY['cafés e infusiones', 'cafes e infusiones', 'café', 'infusiones'])
    ) AS t(ord, canonical_name, aliases)
  LOOP
    -- Buscar existente en public.subcategories bajo Bebida
    SELECT id INTO v_sub_id
    FROM public.subcategories
    WHERE category_id = v_insumo_bebida_id
      AND lower(trim(name)) = ANY(v_item.aliases)
    LIMIT 1;

    IF v_sub_id IS NULL THEN
      INSERT INTO public.subcategories (category_id, name, sort_order)
      VALUES (v_insumo_bebida_id, v_item.canonical_name, v_item.ord)
      RETURNING id INTO v_sub_id;
    ELSE
      UPDATE public.subcategories
      SET name = v_item.canonical_name,
          sort_order = v_item.ord
      WHERE id = v_sub_id;
    END IF;

    -- Asegurar su par en public.menu_subcategories
    IF v_menu_bebidas_id IS NOT NULL THEN
      INSERT INTO public.menu_subcategories (menu_category_id, linked_subcategory_id, name, sort_order, is_active)
      VALUES (v_menu_bebidas_id, v_sub_id, v_item.canonical_name, v_item.ord, true)
      ON CONFLICT (menu_category_id, (lower(trim(name))))
      DO UPDATE SET
        linked_subcategory_id = COALESCE(EXCLUDED.linked_subcategory_id, public.menu_subcategories.linked_subcategory_id),
        sort_order = EXCLUDED.sort_order,
        is_active = true;
    END IF;
  END LOOP;
END $$;

-- 5. Simplificar IVA de venta al 10 % fijo (sin tocar compras/proveedores)
UPDATE public.menu_items
SET tax_category = 'food_standard',
    tax_rate_pct = 10
WHERE tax_category IS DISTINCT FROM 'food_standard'
   OR tax_rate_pct IS DISTINCT FROM 10;

UPDATE public.menu_categories
SET default_tax_category = 'food_standard'
WHERE default_tax_category IS DISTINCT FROM 'food_standard';
