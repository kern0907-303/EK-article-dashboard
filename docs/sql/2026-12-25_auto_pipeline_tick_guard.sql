-- 先執行並核對 auto_pipeline_tick_flags.sql 的設定，再執行本檔。
-- 保留既有每分鐘 cron。只有存在可處理工作時才送 HTTP。
-- 本檔不會認領、取消或重做任何資料。
begin;
do $$
declare flags jsonb;
begin
  select decrypted_secret::jsonb into flags from vault.decrypted_secrets
   where name = 'auto_pipeline_tick_flags_v1' limit 1;
  if jsonb_typeof(flags->'pipeline') is distinct from 'boolean'
     or jsonb_typeof(flags->'multiplatform') is distinct from 'boolean'
     or jsonb_typeof(flags->'instagram') is distinct from 'boolean' then
    raise exception '缺少有效的 auto_pipeline_tick_flags_v1';
  end if;
end;
$$;

-- 對齊 JavaScript String.trim() 的空白字元。
create or replace function public.auto_pipeline_tick_norm(p_value text)
returns text language sql immutable set search_path = pg_catalog
as $$
  select lower(btrim(coalesce(p_value,''), U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'));
$$;
revoke all on function public.auto_pipeline_tick_norm(text) from public, anon, authenticated;

create or replace function public.auto_pipeline_tick_has_work(
  p_multiplatform boolean, p_instagram boolean
) returns boolean
language plpgsql stable set search_path = public, pg_temp
as $$
begin
  -- claim 會先回收逾 15 分鐘的 generating / optimizing，即使仍有其他執行中的工作。
  if exists (select 1 from public.auto_pipeline_jobs
             where status in ('generating','optimizing') and updated_at < now() - interval '15 minutes') then
    return true;
  end if;
  if exists (select 1 from public.auto_pipeline_jobs where status = 'pending')
     and not exists (select 1 from public.auto_pipeline_jobs where status in ('generating','optimizing')) then
    return true;
  end if;

  -- runAutoRedo 的第一批最多 100 列，再檢查各平台狀態與母稿。
  if p_multiplatform then
    if exists (
      with recent as (
        select id, job_id, platform, error from public.social_publish_queue
        where status = 'cancelled' and scheduled_at >= now() - interval '14 days'
        order by scheduled_at asc, id asc limit 100
      )
      select 1 from recent r
      join public.auto_pipeline_jobs j on j.id = r.job_id and j.status = 'scheduled'
      join public.publish_queue q on q.id = j.queue_id and q.status = 'pending'
      where r.error ~ '編輯 AI'
        and q.scheduled_at > now() + interval '35 minutes'
        and q.target_pages[1] in ('fb_nas','fb_abl','fb_i8')
        -- 最近的退稿只用來選任務。planRedo 會檢查該任務最多 1,000 列。
        and exists (
          select 1 from (
            select platform, status, error from public.social_publish_queue
            where job_id = j.id order by id asc limit 1000
          ) blocked
          where blocked.status = 'cancelled' and blocked.error ~ '編輯 AI'
            and lower(coalesce(blocked.platform,'')) in ('instagram','threads')
            and (lower(coalesce(blocked.platform,'')) <> 'instagram' or p_instagram)
            and not coalesce(
              jsonb_typeof(j.social_results->'auto_redo') = 'array'
              and (j.social_results->'auto_redo') ? lower(coalesce(blocked.platform,'')), false
            )
            and not exists (
              select 1 from (
                select platform, status from public.social_publish_queue
                where job_id = j.id order by id asc limit 1000
              ) live
              where lower(coalesce(live.platform,'')) = lower(coalesce(blocked.platform,''))
                and live.status is distinct from 'cancelled'
            )
            and not exists (
              select 1 from (
                select platform from public.social_publish_queue
                where job_id = j.id and status <> 'cancelled' order by id asc limit 1000
              ) fresh
              where lower(coalesce(fresh.platform,'')) = lower(coalesce(blocked.platform,''))
            )
        )
    ) then return true; end if;
  end if;

  -- 對齊 cancelDuplicateSocialRows 的 24 小時起始列、兩階段分組與保留順序。
  -- 初始 pending 最多 1000 列，其他列依 job_id 或 article_id 補讀。
  return exists (
    with initial as (
      select id, job_id, article_id, scheduled_at from public.social_publish_queue
      where status = 'pending' and scheduled_at >= now() - interval '24 hours'
      order by scheduled_at asc, id asc limit 1000
    ), by_job as (
      select id from public.social_publish_queue
      where status <> 'cancelled' and job_id in (select job_id from initial where job_id is not null)
      order by id asc limit 1000
    ), by_article as (
      select id from public.social_publish_queue
      where status <> 'cancelled' and article_id in (select article_id from initial where article_id is not null and article_id <> '')
      order by id asc limit 1000
    ), all_rows as (
      select s.id, s.job_id, s.article_id, s.brand, s.platform, s.status, s.created_at
      from public.social_publish_queue s
      where s.id in (select id from initial union select id from by_job union select id from by_article)
    ), job_articles as (
      select j.id, q.article_id from public.auto_pipeline_jobs j
      left join public.publish_queue q on q.id = j.queue_id
      where j.id in (select job_id from initial where job_id is not null)
    ), job_ranked as (
      select a.id, public.auto_pipeline_tick_norm(a.status) as norm_status,
        bool_or(public.auto_pipeline_tick_norm(a.status) in ('sending','sent'))
          over (partition by public.auto_pipeline_tick_norm(a.brand), public.auto_pipeline_tick_norm(a.platform), a.job_id) as delivered,
        count(*) filter (where public.auto_pipeline_tick_norm(a.status) = 'pending')
          over (partition by public.auto_pipeline_tick_norm(a.brand), public.auto_pipeline_tick_norm(a.platform), a.job_id) as pending_count,
        row_number() over (
          partition by public.auto_pipeline_tick_norm(a.brand), public.auto_pipeline_tick_norm(a.platform), a.job_id
          order by (public.auto_pipeline_tick_norm(a.status) = 'pending') desc,
                   coalesce(a.article_id is not null and a.article_id <> '' and a.article_id = j.article_id, false) desc,
                   (a.article_id is not null and a.article_id <> '') desc,
                   date_trunc('milliseconds', a.created_at) asc nulls last, a.id
        ) as keep_rank
      from all_rows a left join job_articles j on j.id = a.job_id
      where a.job_id is not null
    ), job_cancel as (
      select id from job_ranked where norm_status = 'pending'
        and (delivered or (pending_count >= 2 and keep_rank > 1))
    ), article_ranked as (
      select a.id, public.auto_pipeline_tick_norm(a.status) as norm_status,
        bool_or(public.auto_pipeline_tick_norm(a.status) in ('sending','sent'))
          over (partition by public.auto_pipeline_tick_norm(a.brand), public.auto_pipeline_tick_norm(a.platform), a.article_id) as delivered,
        count(*) filter (where public.auto_pipeline_tick_norm(a.status) = 'pending')
          over (partition by public.auto_pipeline_tick_norm(a.brand), public.auto_pipeline_tick_norm(a.platform), a.article_id) as pending_count,
        row_number() over (
          partition by public.auto_pipeline_tick_norm(a.brand), public.auto_pipeline_tick_norm(a.platform), a.article_id
          order by (public.auto_pipeline_tick_norm(a.status) = 'pending') desc,
                   date_trunc('milliseconds', a.created_at) asc nulls last, a.id
        ) as keep_rank
      from all_rows a where a.article_id is not null and a.article_id <> ''
        and a.id not in (select id from job_cancel)
    ), cancelled as (
      select id from job_cancel union
      select id from article_ranked where norm_status = 'pending'
        and (delivered or (pending_count >= 2 and keep_rank > 1))
    )
    select 1 from cancelled c join initial i on i.id = c.id
  );
end;
$$;
revoke all on function public.auto_pipeline_tick_has_work(boolean,boolean) from public, anon, authenticated;

create or replace function public.tick_auto_pipeline()
returns integer language plpgsql security definer set search_path = public, extensions, vault
as $$
declare endpoint text; secret text; flags jsonb;
begin
  begin
    select decrypted_secret::jsonb into flags from vault.decrypted_secrets
      where name = 'auto_pipeline_tick_flags_v1' limit 1;
  exception when invalid_text_representation then
    flags := null;
  end;
  -- 缺少設定時保留原本叫醒行為，避免靜默漏掉工作。
  if jsonb_typeof(flags->'pipeline') = 'boolean'
     and jsonb_typeof(flags->'multiplatform') = 'boolean'
     and jsonb_typeof(flags->'instagram') = 'boolean' then
    if not (flags->>'pipeline')::boolean then return 0; end if;
    if not public.auto_pipeline_tick_has_work((flags->>'multiplatform')::boolean, (flags->>'instagram')::boolean) then
      return 0;
    end if;
  end if;
  select decrypted_secret into endpoint from vault.decrypted_secrets where name = 'auto_pipeline_tick_url' limit 1;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'auto_pipeline_cron_secret' limit 1;
  if endpoint is null or endpoint = '' or secret is null or secret = '' then return 0; end if;
  perform net.http_post(url := endpoint, headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || secret), body := '{}'::jsonb);
  return 1;
end;
$$;
revoke all on function public.tick_auto_pipeline() from public, anon, authenticated;
commit;
