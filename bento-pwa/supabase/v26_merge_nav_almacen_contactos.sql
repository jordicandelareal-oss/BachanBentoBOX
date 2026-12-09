-- ============================================================================
-- v26_merge_nav_almacen_contactos.sql
-- Fusiona en public.app_settings las 4 entradas legacy del menú
-- (ingredients + operations -> warehouse; providers + customers -> contacts)
-- preservando posición relativa, visibilidad PC/Móvil y sin claves huérfanas.
-- NO modifica tablas base (ingredients, providers, customers, orders) ni Sheets.
-- ============================================================================

DO $$
DECLARE
  v_nav          jsonb;
  v_items        jsonb;
  v_item         jsonb;
  v_raw_id       text;
  v_mapped_id    text;
  v_vis_d        boolean;
  v_vis_m        boolean;
  v_result       jsonb := '[]'::jsonb;
  v_idx_map      jsonb := '{}'::jsonb;
  v_existing_idx integer;
  v_existing_obj jsonb;
  v_sync_home    boolean;
  v_ops          jsonb;
  v_landing      text;
BEGIN
  -- 1. Migrar navigation_config
  SELECT value INTO v_nav
  FROM public.app_settings
  WHERE key = 'navigation_config';

  IF v_nav IS NOT NULL AND jsonb_typeof(v_nav->'items') = 'array' THEN
    v_items := v_nav->'items';
    v_sync_home := COALESCE((v_nav->>'syncHomeOrder')::boolean, true);

    FOR v_item IN SELECT * FROM jsonb_array_elements(v_items)
    LOOP
      v_raw_id := v_item->>'id';
      v_mapped_id := CASE v_raw_id
        WHEN 'ingredients' THEN 'warehouse'
        WHEN 'operations'  THEN 'warehouse'
        WHEN 'providers'   THEN 'contacts'
        WHEN 'customers'   THEN 'contacts'
        ELSE v_raw_id
      END;

      -- Filtrar solo IDs válidos del catálogo actual
      IF v_mapped_id NOT IN (
        'home', 'pos', 'bento-teishoku', 'preparations',
        'warehouse', 'contacts', 'flyers', 'analytics', 'settings'
      ) THEN
        CONTINUE;
      END IF;

      v_vis_d := CASE WHEN v_mapped_id = 'settings' THEN true ELSE COALESCE((v_item->>'visibleDesktop')::boolean, true) END;
      v_vis_m := CASE WHEN v_mapped_id = 'settings' THEN true ELSE COALESCE((v_item->>'visibleMobile')::boolean, true) END;

      IF v_idx_map ? v_mapped_id THEN
        v_existing_idx := (v_idx_map->>v_mapped_id)::integer;
        v_existing_obj := v_result->v_existing_idx;
        v_result := jsonb_set(
          v_result,
          ARRAY[v_existing_idx::text],
          jsonb_build_object(
            'id', v_mapped_id,
            'visibleDesktop', COALESCE((v_existing_obj->>'visibleDesktop')::boolean, false) OR v_vis_d,
            'visibleMobile',  COALESCE((v_existing_obj->>'visibleMobile')::boolean, false)  OR v_vis_m
          )
        );
      ELSE
        v_idx_map := v_idx_map || jsonb_build_object(v_mapped_id, jsonb_array_length(v_result));
        v_result := v_result || jsonb_build_array(
          jsonb_build_object(
            'id', v_mapped_id,
            'visibleDesktop', v_vis_d,
            'visibleMobile',  v_vis_m
          )
        );
      END IF;
    END LOOP;

    -- Garantizar que warehouse y contacts existen si no había ninguna clave legacy
    IF NOT (v_idx_map ? 'warehouse') THEN
      v_result := v_result || jsonb_build_array(
        jsonb_build_object('id', 'warehouse', 'visibleDesktop', true, 'visibleMobile', true)
      );
    END IF;
    IF NOT (v_idx_map ? 'contacts') THEN
      v_result := v_result || jsonb_build_array(
        jsonb_build_object('id', 'contacts', 'visibleDesktop', true, 'visibleMobile', true)
      );
    END IF;

    UPDATE public.app_settings
    SET value = jsonb_build_object('syncHomeOrder', v_sync_home, 'items', v_result),
        updated_at = now()
    WHERE key = 'navigation_config';
  END IF;

  -- 2. Migrar landingRoute en operations_ux_config si apuntaba a una ruta legacy
  SELECT value INTO v_ops
  FROM public.app_settings
  WHERE key = 'operations_ux_config';

  IF v_ops IS NOT NULL THEN
    v_landing := v_ops->>'landingRoute';
    IF v_landing IN ('/ingredients', '/operations') THEN
      UPDATE public.app_settings
      SET value = jsonb_set(v_ops, '{landingRoute}', '"/almacen"'::jsonb),
          updated_at = now()
      WHERE key = 'operations_ux_config';
    ELSIF v_landing IN ('/providers', '/customers') THEN
      UPDATE public.app_settings
      SET value = jsonb_set(v_ops, '{landingRoute}', '"/contactos"'::jsonb),
          updated_at = now()
      WHERE key = 'operations_ux_config';
    END IF;
  END IF;
END $$;
