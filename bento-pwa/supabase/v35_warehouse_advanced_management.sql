-- v35: Gestión Avanzada de Insumos en Almacén
-- 1. Ubicación física en almacén (storage_location)
-- 2. Trazabilidad de variación de precio (previous_purchase_price, previous_net_cost_per_unit, price_changed_at)
-- 3. Trigger BEFORE UPDATE (ordenado zzz_ para ejecutarse tras el recálculo de net_cost_per_unit)
-- 4. RPCs seguros para detectar y eliminar insumos huérfanos sin referencias en recipe_ingredients

ALTER TABLE public.ingredients
  ADD COLUMN IF NOT EXISTS storage_location TEXT,
  ADD COLUMN IF NOT EXISTS previous_purchase_price NUMERIC,
  ADD COLUMN IF NOT EXISTS previous_net_cost_per_unit NUMERIC,
  ADD COLUMN IF NOT EXISTS price_changed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_ingredients_storage_location
  ON public.ingredients (storage_location)
  WHERE storage_location IS NOT NULL;

-- Trigger function: guarda el precio anterior cuando cambia purchase_price o net_cost_per_unit (> 0)
CREATE OR REPLACE FUNCTION public.fn_track_ingredient_price_variation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_purchase_changed BOOLEAN := FALSE;
  v_net_changed BOOLEAN := FALSE;
BEGIN
  v_purchase_changed :=
    COALESCE(OLD.purchase_price, 0) > 0
    AND COALESCE(NEW.purchase_price, 0) > 0
    AND ABS(COALESCE(NEW.purchase_price, 0) - COALESCE(OLD.purchase_price, 0)) > 0.0001;

  v_net_changed :=
    COALESCE(OLD.net_cost_per_unit, 0) > 0
    AND COALESCE(NEW.net_cost_per_unit, 0) > 0
    AND ABS(COALESCE(NEW.net_cost_per_unit, 0) - COALESCE(OLD.net_cost_per_unit, 0)) > 0.0001;

  IF v_purchase_changed OR v_net_changed THEN
    IF COALESCE(OLD.purchase_price, 0) > 0 THEN
      NEW.previous_purchase_price := OLD.purchase_price;
    END IF;
    IF COALESCE(OLD.net_cost_per_unit, 0) > 0 THEN
      NEW.previous_net_cost_per_unit := OLD.net_cost_per_unit;
    END IF;
    NEW.price_changed_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS zzz_trg_track_ingredient_price_variation ON public.ingredients;
CREATE TRIGGER zzz_trg_track_ingredient_price_variation
  BEFORE UPDATE ON public.ingredients
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_track_ingredient_price_variation();

-- RPC 1: Devuelve el mapa de uso de cada insumo en public.recipe_ingredients
-- Los insumos con recipe_count = 0 (o ausentes de la respuesta) son huérfanos seguros.
CREATE OR REPLACE FUNCTION public.get_ingredient_recipe_usage()
RETURNS TABLE (
  ingredient_id UUID,
  recipe_count INTEGER,
  recipe_names TEXT[]
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    i.id AS ingredient_id,
    COUNT(DISTINCT ri.recipe_id)::INTEGER AS recipe_count,
    COALESCE(
      ARRAY_AGG(DISTINCT r.name ORDER BY r.name) FILTER (WHERE r.name IS NOT NULL),
      '{}'::TEXT[]
    ) AS recipe_names
  FROM public.ingredients i
  LEFT JOIN public.recipe_ingredients ri ON ri.ingredient_id = i.id
  LEFT JOIN public.recipes r ON r.id = ri.recipe_id
  GROUP BY i.id;
$$;

GRANT EXECUTE ON FUNCTION public.get_ingredient_recipe_usage() TO anon, authenticated, service_role;

-- RPC 2: Eliminación masiva segura de insumos huérfanos únicamente
-- Omite automáticamente cualquier insumo usado en alguna elaboración o bento y devuelve el detalle.
CREATE OR REPLACE FUNCTION public.bulk_delete_orphan_ingredients(p_ingredient_ids UUID[])
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted_ids UUID[] := '{}'::UUID[];
  v_skipped JSONB := '[]'::JSONB;
  v_rec RECORD;
BEGIN
  IF p_ingredient_ids IS NULL OR array_length(p_ingredient_ids, 1) IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'deleted_ids', '[]'::jsonb,
      'deleted_count', 0,
      'skipped', '[]'::jsonb
    );
  END IF;

  FOR v_rec IN
    SELECT
      i.id,
      i.name,
      COALESCE(
        ARRAY_AGG(DISTINCT r.name ORDER BY r.name) FILTER (WHERE r.name IS NOT NULL),
        '{}'::TEXT[]
      ) AS recipe_names,
      COUNT(DISTINCT ri.recipe_id)::INTEGER AS ref_count
    FROM public.ingredients i
    LEFT JOIN public.recipe_ingredients ri ON ri.ingredient_id = i.id
    LEFT JOIN public.recipes r ON r.id = ri.recipe_id
    WHERE i.id = ANY(p_ingredient_ids)
    GROUP BY i.id, i.name
  LOOP
    IF v_rec.ref_count > 0 THEN
      v_skipped := v_skipped || jsonb_build_array(
        jsonb_build_object(
          'id', v_rec.id,
          'name', v_rec.name,
          'recipes', to_jsonb(v_rec.recipe_names)
        )
      );
    ELSE
      -- Limpiar posible registro directo en menu_items si existiera
      DELETE FROM public.menu_items WHERE ingredient_id = v_rec.id;
      DELETE FROM public.ingredients WHERE id = v_rec.id;
      v_deleted_ids := array_append(v_deleted_ids, v_rec.id);
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'deleted_ids', to_jsonb(v_deleted_ids),
    'deleted_count', COALESCE(array_length(v_deleted_ids, 1), 0),
    'skipped', v_skipped
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.bulk_delete_orphan_ingredients(UUID[]) TO anon, authenticated, service_role;
