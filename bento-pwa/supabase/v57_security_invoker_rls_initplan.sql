-- =============================================================================
-- v57_security_invoker_rls_initplan.sql
-- 1. Activa security_invoker = true en las 8 vistas públicas críticas
--    (evita bypass de RLS por SECURITY DEFINER).
-- 2. Optimiza las 13 políticas RLS que evaluaban auth.role() por fila,
--    envolviéndolo en (SELECT auth.role()) para evaluación única (InitPlan).
--    Preserva intacta la compatibilidad con x-bachan-key y sesión autenticada.
-- Nota: El cast seguro jsonb -> text[] de allergens en confirm_supplier_invoice
--    ya quedó aplicado y verificado en v55_fix_confirm_invoice_allergens_and_units.sql.
-- Nota: ALTER DATABASE postgres REFRESH COLLATION VERSION se ejecuta aparte
--    fuera de bloque transaccional.
-- =============================================================================

-- 1. Vistas -> security_invoker = true
DO $$
DECLARE
  v_name text;
  v_views text[] := ARRAY[
    'public.v_provider_kpis_summary',
    'public.view_bento_maker_costs',
    'public.v_elaboraciones_tpv',
    'public.v_sheets_sync_health',
    'public.view_recipe_costs',
    'public.view_recipe_costs_detailed',
    'public.view_inventario_legible',
    'public.view_recetas_legibles'
  ];
BEGIN
  FOREACH v_name IN ARRAY v_views
  LOOP
    IF to_regclass(v_name) IS NOT NULL THEN
      EXECUTE format('ALTER VIEW %s SET (security_invoker = true);', v_name);
    END IF;
  END LOOP;
END $$;

-- 2. Políticas RLS -> (SELECT auth.role()) InitPlan
-- 2a. Tablas con política "Admin All Access" (auth.role() = 'authenticated' OR x-bachan-key)
DO $$
DECLARE
  t_name text;
  t_tables text[] := ARRAY[
    'categories',
    'ingredients',
    'menu_categories',
    'menu_items',
    'orders',
    'pos_config',
    'preparation_categories',
    'price_history',
    'recipe_ingredients',
    'recipes',
    'subcategories'
  ];
BEGIN
  FOREACH t_name IN ARRAY t_tables
  LOOP
    IF to_regclass(format('public.%I', t_name)) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS "Admin All Access" ON public.%I;', t_name);
      EXECUTE format(
        'CREATE POLICY "Admin All Access" ON public.%I FOR ALL TO public USING (((SELECT auth.role()) = ''authenticated''::text) OR (((current_setting(''request.headers''::text, true))::json ->> ''x-bachan-key''::text) = ''BachAn_Master_2026_Secure''::text));',
        t_name
      );
    END IF;
  END LOOP;
END $$;

-- 2b. Políticas adicionales en menu_items y orders
DROP POLICY IF EXISTS "Admins can do everything on menu_items" ON public.menu_items;
CREATE POLICY "Admins can do everything on menu_items" ON public.menu_items
  FOR ALL TO public
  USING ((SELECT auth.role()) = 'authenticated'::text);

DROP POLICY IF EXISTS "Admins can do everything on orders" ON public.orders;
CREATE POLICY "Admins can do everything on orders" ON public.orders
  FOR ALL TO public
  USING ((SELECT auth.role()) = 'authenticated'::text);
