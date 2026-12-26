-- =============================================================================
-- v58_optimize_connections_triggers_rls_memory.sql
-- 1. Acota triggers de public.ingredients con UPDATE OF y WHEN (OLD IS DISTINCT FROM NEW)
--    para evitar cascadas de recálculo en RAM al descontar stock en TPV.
-- 2. Crea índices faltantes en recipe_ingredients y orders(cash_session_id),
--    y elimina el índice duplicado idx_orders_status_sold_at.
-- 3. Ajusta la limpieza automática de cron.job_run_details a 3 días.
-- Nota: Las 13 políticas RLS con auth.role() ya fueron optimizadas a (SELECT auth.role())
--    en v57_security_invoker_rls_initplan.sql.
-- =============================================================================

-- 1. Acotar triggers en public.ingredients
DROP TRIGGER IF EXISTS trg_calculate_cost ON public.ingredients;
CREATE TRIGGER trg_calculate_cost
  BEFORE INSERT OR UPDATE OF purchase_price, purchase_format, unit_id, calculation_type, waste_percentage
  ON public.ingredients
  FOR EACH ROW
  EXECUTE FUNCTION calculate_cost_per_unit();

DROP TRIGGER IF EXISTS trg_recalculate_net_cost ON public.ingredients;
CREATE TRIGGER trg_recalculate_net_cost
  BEFORE INSERT OR UPDATE OF purchase_price, purchase_format, unit_id, calculation_type, waste_percentage
  ON public.ingredients
  FOR EACH ROW
  EXECUTE FUNCTION calculate_net_cost_formula();

DROP TRIGGER IF EXISTS trigger_ingredient_price_to_recipe ON public.ingredients;
CREATE TRIGGER trigger_ingredient_price_to_recipe
  AFTER UPDATE OF purchase_price, purchase_format, unit_id, calculation_type, waste_percentage, net_cost_per_unit, cost_per_unit
  ON public.ingredients
  FOR EACH ROW
  WHEN (
    OLD.purchase_price IS DISTINCT FROM NEW.purchase_price OR
    OLD.purchase_format IS DISTINCT FROM NEW.purchase_format OR
    OLD.unit_id IS DISTINCT FROM NEW.unit_id OR
    OLD.calculation_type IS DISTINCT FROM NEW.calculation_type OR
    OLD.waste_percentage IS DISTINCT FROM NEW.waste_percentage OR
    OLD.net_cost_per_unit IS DISTINCT FROM NEW.net_cost_per_unit OR
    OLD.cost_per_unit IS DISTINCT FROM NEW.cost_per_unit
  )
  EXECUTE FUNCTION trg_on_ingredient_price_change();

DROP TRIGGER IF EXISTS trigger_price_history ON public.ingredients;
CREATE TRIGGER trigger_price_history
  AFTER UPDATE OF purchase_price, net_cost_per_unit, cost_per_unit
  ON public.ingredients
  FOR EACH ROW
  WHEN (
    OLD.purchase_price IS DISTINCT FROM NEW.purchase_price OR
    OLD.net_cost_per_unit IS DISTINCT FROM NEW.net_cost_per_unit OR
    OLD.cost_per_unit IS DISTINCT FROM NEW.cost_per_unit
  )
  EXECUTE FUNCTION trg_record_price_history();

DROP TRIGGER IF EXISTS zzz_trg_track_ingredient_price_variation ON public.ingredients;
CREATE TRIGGER zzz_trg_track_ingredient_price_variation
  BEFORE UPDATE OF purchase_price
  ON public.ingredients
  FOR EACH ROW
  WHEN (OLD.purchase_price IS DISTINCT FROM NEW.purchase_price)
  EXECUTE FUNCTION fn_track_ingredient_price_variation();

DROP TRIGGER IF EXISTS trigger_ingredients_allergens_cascade ON public.ingredients;
CREATE TRIGGER trigger_ingredients_allergens_cascade
  AFTER UPDATE OF allergens
  ON public.ingredients
  FOR EACH ROW
  WHEN (OLD.allergens IS DISTINCT FROM NEW.allergens)
  EXECUTE FUNCTION trg_ingredients_allergens_cascade();

DROP TRIGGER IF EXISTS trigger_log_ingredient_price_history ON public.ingredients;
CREATE TRIGGER trigger_log_ingredient_price_history
  AFTER UPDATE OF purchase_price, net_cost_per_unit
  ON public.ingredients
  FOR EACH ROW
  WHEN (
    OLD.purchase_price IS DISTINCT FROM NEW.purchase_price OR
    OLD.net_cost_per_unit IS DISTINCT FROM NEW.net_cost_per_unit
  )
  EXECUTE FUNCTION trg_log_ingredient_price_history();

DROP TRIGGER IF EXISTS trigger_sync_provider_kpis_on_ingredient_meta ON public.ingredients;
CREATE TRIGGER trigger_sync_provider_kpis_on_ingredient_meta
  AFTER UPDATE OF min_stock, provider_id
  ON public.ingredients
  FOR EACH ROW
  WHEN (
    OLD.min_stock IS DISTINCT FROM NEW.min_stock OR
    OLD.provider_id IS DISTINCT FROM NEW.provider_id
  )
  EXECUTE FUNCTION trg_sync_provider_kpis_on_ingredient_meta();

-- 2. Índices en claves foráneas y filtros frecuentes
CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_recipe_id
  ON public.recipe_ingredients (recipe_id);

CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_ingredient_id
  ON public.recipe_ingredients (ingredient_id)
  WHERE ingredient_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_child_recipe_id
  ON public.recipe_ingredients (child_recipe_id)
  WHERE child_recipe_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_cash_session_id
  ON public.orders (cash_session_id)
  WHERE cash_session_id IS NOT NULL;

DROP INDEX IF EXISTS public.idx_orders_status_sold_at;

-- 3. Limpieza ligera diaria de cron.job_run_details (retención 3 días)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('bachan-weekly-cron-cleanup')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'bachan-weekly-cron-cleanup');

    PERFORM cron.schedule(
      'bachan-daily-cron-cleanup',
      '0 4 * * *',
      $job$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days';$job$
    );
  END IF;
END $$;
