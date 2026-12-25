-- 只供 Erick 審閱後在 Supabase SQL Editor 執行；本檔不會由備份程式自動執行。
-- pg_cron 以 UTC 計時；03:15 UTC = 台北 11:15。若要避開尖峰，可自行調整時間。
DO $$
BEGIN
  IF to_regclass('cron.job_run_details') IS NOT NULL THEN
    PERFORM cron.schedule(
      'ek-clean-system-records',
      '15 3 * * *',
      $job$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days';$job$
    );
  END IF;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END
$$;

DO $$
BEGIN
  IF to_regclass('net._http_response') IS NOT NULL THEN
    PERFORM cron.schedule(
      'ek-clean-http-responses',
      '20 3 * * *',
      $job$DELETE FROM net._http_response WHERE created < now() - interval '7 days';$job$
    );
  END IF;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END
$$;

-- 手動立即清一次（可省略；排程建立後每天會清理）。
DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days';
DELETE FROM net._http_response WHERE created < now() - interval '7 days';
