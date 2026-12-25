-- 只供 Erick 審閱後執行；不要在備份程式中自動執行。
DO $$
DECLARE
  job_id bigint;
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RETURN;
  END IF;
  SELECT jobid INTO job_id FROM cron.job WHERE jobname = 'ek-clean-system-records';
  IF job_id IS NOT NULL THEN PERFORM cron.unschedule(job_id); END IF;
  SELECT jobid INTO job_id FROM cron.job WHERE jobname = 'ek-clean-http-responses';
  IF job_id IS NOT NULL THEN PERFORM cron.unschedule(job_id); END IF;
END
$$;
