-- 還原原有 tick，保留既有 cron 排程。
begin;
create or replace function public.tick_auto_pipeline()
returns integer language plpgsql security definer set search_path = public, extensions, vault
as $$
declare endpoint text; secret text;
begin
  select decrypted_secret into endpoint from vault.decrypted_secrets where name = 'auto_pipeline_tick_url' limit 1;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'auto_pipeline_cron_secret' limit 1;
  if endpoint is null or endpoint = '' or secret is null or secret = '' then return 0; end if;
  perform net.http_post(url := endpoint, headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || secret), body := '{}'::jsonb);
  return 1;
end;
$$;
revoke all on function public.tick_auto_pipeline() from public, anon, authenticated;
drop function if exists public.auto_pipeline_tick_has_work(boolean,boolean);
drop function if exists public.auto_pipeline_tick_norm(text);
-- 僅在確認此設定由本次建立、且無其他使用者後，才可另行執行：
-- delete from vault.secrets where name = 'auto_pipeline_tick_flags_v1';
commit;
