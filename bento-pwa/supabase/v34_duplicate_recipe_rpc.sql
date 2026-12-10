-- v34: RPC transaccional para duplicar recetas (Elaboraciones y Bento&Teishoku)
-- Clona cabecera completa de public.recipes + todas las líneas de public.recipe_ingredients
-- garantizando is_published = false, image_url = NULL, reference_image_url = NULL, sale_price = 0
-- (sin tocar menu_items ni la receta original) y encolando automáticamente el alta independiente en Google Sheets.

CREATE OR REPLACE FUNCTION public.duplicate_recipe(
  p_source_recipe_id UUID,
  p_new_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src public.recipes%ROWTYPE;
  v_clean_name TEXT;
  v_new_id UUID;
  v_copied_lines INTEGER := 0;
  v_result_row JSONB;
  v_unit_name TEXT;
  v_line RECORD;
  v_idx INTEGER := 0;
  v_base_ts TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_source_recipe_id IS NULL THEN
    RAISE EXCEPTION 'Debes indicar la receta original a duplicar.';
  END IF;

  v_clean_name := btrim(COALESCE(p_new_name, ''));
  IF v_clean_name = '' THEN
    RAISE EXCEPTION 'El nombre de la copia no puede estar vacío.';
  END IF;

  SELECT *
  INTO v_src
  FROM public.recipes
  WHERE id = p_source_recipe_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró la receta original.';
  END IF;

  -- Evitar nombres duplicados (comparación insensible a mayúsculas y espacios)
  IF EXISTS (
    SELECT 1
    FROM public.recipes
    WHERE lower(btrim(name)) = lower(v_clean_name)
  ) THEN
    RAISE EXCEPTION 'Ya existe una ficha con el nombre "%". Elige otro nombre.', v_clean_name;
  END IF;

  -- 1. Insertar cabecera clonada (oculta en TPV, sin foto ni PVP)
  INSERT INTO public.recipes (
    name,
    recipe_type,
    "preparation_category_Id",
    menu_category_id,
    category,
    "Unid_Id",
    "UNit Name",
    yield_scenario,
    adjustment_percent,
    net_yield,
    portions,
    serving_weight_g,
    platos_estimados,
    cost_per_portion,
    modifiers,
    sort_order,
    notes,
    prep_time_minutes,
    utensils,
    cooking_type,
    inherited_allergens,
    allergens_added,
    allergens_removed,
    allergens,
    is_published,
    sale_price,
    image_url,
    reference_image_url
  )
  VALUES (
    v_clean_name,
    v_src.recipe_type,
    v_src."preparation_category_Id",
    v_src.menu_category_id,
    v_src.category,
    v_src."Unid_Id",
    v_src."UNit Name",
    COALESCE(v_src.yield_scenario, 'units'),
    COALESCE(v_src.adjustment_percent, 0),
    v_src.net_yield,
    COALESCE(v_src.portions, 1),
    v_src.serving_weight_g,
    COALESCE(v_src.platos_estimados, 0),
    COALESCE(v_src.cost_per_portion, 0),
    COALESCE(v_src.modifiers, '[]'::jsonb),
    COALESCE(v_src.sort_order, 0),
    v_src.notes,
    v_src.prep_time_minutes,
    COALESCE(v_src.utensils, '{}'::text[]),
    COALESCE(v_src.cooking_type, '{}'::text[]),
    COALESCE(v_src.inherited_allergens, '{}'::text[]),
    COALESCE(v_src.allergens_added, '{}'::text[]),
    COALESCE(v_src.allergens_removed, '{}'::text[]),
    COALESCE(v_src.allergens, '{}'::text[]),
    false,
    0,
    NULL,
    NULL
  )
  RETURNING id INTO v_new_id;

  -- 2. Clonar todas las líneas de escandallo preservando el orden original
  FOR v_line IN
    SELECT ingredient_id, child_recipe_id, quantity
    FROM public.recipe_ingredients
    WHERE recipe_id = p_source_recipe_id
    ORDER BY created_at ASC NULLS LAST, id ASC
  LOOP
    v_idx := v_idx + 1;
    INSERT INTO public.recipe_ingredients (
      recipe_id,
      ingredient_id,
      child_recipe_id,
      quantity,
      created_at
    )
    VALUES (
      v_new_id,
      v_line.ingredient_id,
      v_line.child_recipe_id,
      v_line.quantity,
      v_base_ts + make_interval(secs => v_idx * 0.001)
    );
    v_copied_lines := v_copied_lines + 1;
  END LOOP;

  -- 3. Leer la ficha resultante ya recalculada por los triggers de costes y alérgenos
  SELECT u.name
  INTO v_unit_name
  FROM public.recipes r
  LEFT JOIN public.units u ON u.id = r."Unid_Id"
  WHERE r.id = v_new_id;

  SELECT to_jsonb(r.*) || jsonb_build_object(
    'unit_name', COALESCE(v_unit_name, 'ud'),
    'cost_per_portion', COALESCE(r.cost_per_portion, 0)
  )
  INTO v_result_row
  FROM public.recipes r
  WHERE r.id = v_new_id;

  RETURN jsonb_build_object(
    'ok', true,
    'recipe', v_result_row,
    'ingredients_count', v_copied_lines
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.duplicate_recipe(UUID, TEXT) TO anon, authenticated, service_role;
