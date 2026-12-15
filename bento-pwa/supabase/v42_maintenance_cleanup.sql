-- ============================================================================
-- v42: Mantenimiento automático de cron.job_run_details para reducir bloat/RAM
-- ============================================================================

-- 1. Limpieza inmediata de historial antiguo (> 7 días)
DELETE FROM cron.job_run_details
WHERE end_time < now() - interval '7 days';

-- 2. Programar purga semanal (domingos 04:00 UTC) si pg_cron está disponible
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('bachan-weekly-cron-cleanup')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'bachan-weekly-cron-cleanup');

    PERFORM cron.schedule(
      'bachan-weekly-cron-cleanup',
      '0 4 * * 0',
      $cmd$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days';$cmd$
    );
  END IF;
END $$;
