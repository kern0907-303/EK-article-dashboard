-- Threads 高表現貼文 → FB 長文草稿／排程
-- 只有 Dashboard service_role 可讀寫；新稿與既有 FB queue 分離，直到 backlog 清空才排程。

alter table public.post_snapshots
  drop constraint if exists post_snapshots_platform_check;
alter table public.post_snapshots
  add constraint post_snapshots_platform_check
  check (platform in ('threads', 'instagram', 'facebook'));
alter table public.post_snapshots
  add column if not exists reader_replies integer;

create table if not exists public.threads_fb_seed_drafts (
  id uuid primary key default gen_random_uuid(),
  source_threads_queue_id uuid not null unique references public.social_publish_queue(id) on delete restrict,
  source_threads_post_id text not null,
  brand text not null check (brand in ('abl', 'nas', 'i8')),
  structure_type text not null check (structure_type in ('J1', 'J3', 'D2', 'J4', 'D1', 'C7', 'C5')),
  source_published_at timestamptz not null,
  source_synced_at timestamptz not null,
  source_72h_views integer,
  brand_30d_median_views numeric,
  source_reader_replies integer,
  qualifies_by_views boolean not null default false,
  qualifies_by_reader_replies boolean not null default false,
  draft_content text,
  structure_check jsonb not null default '{}'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'sent', 'failed', 'cancelled', 'test')),
  is_test boolean not null default false,
  fb_queue_id uuid references public.publish_queue(id) on delete set null,
  scheduled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists threads_fb_seed_drafts_brand_created_idx
  on public.threads_fb_seed_drafts (brand, created_at desc) where is_test = false;
create index if not exists threads_fb_seed_drafts_fb_queue_idx
  on public.threads_fb_seed_drafts (fb_queue_id) where fb_queue_id is not null;
create index if not exists threads_fb_seed_drafts_status_idx
  on public.threads_fb_seed_drafts (status, created_at) where is_test = false;

alter table public.threads_fb_seed_drafts enable row level security;
revoke all on public.threads_fb_seed_drafts from public, anon, authenticated;
grant all on public.threads_fb_seed_drafts to service_role;

-- 種子排程只能在舊 FB pending 清空後執行，並在交易內防重與限制每週每品牌最多 3 篇。
alter table public.publish_queue drop constraint if exists publish_queue_source_check;
alter table public.publish_queue
  add constraint publish_queue_source_check check (source in ('manual', 'auto_pipeline', 'threads_seed'));
alter table public.publish_queue drop constraint if exists publish_queue_article_required_for_manual;
alter table public.publish_queue
  add constraint publish_queue_article_required_for_manual
  check (source in ('auto_pipeline', 'threads_seed') or article_id is not null);

create or replace function public.schedule_threads_fb_seed(
  p_seed_id uuid,
  p_target_page text,
  p_scheduled_at timestamptz
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  seed public.threads_fb_seed_drafts%rowtype;
  v_queue_id uuid;
  v_week_start timestamptz;
  v_week_end timestamptz;
begin
  select * into seed from public.threads_fb_seed_drafts where id = p_seed_id for update;
  if not found or seed.status <> 'draft' or seed.is_test or seed.draft_content is null or length(trim(seed.draft_content)) = 0 then
    return null;
  end if;
  if p_target_page not in ('fb_nas', 'fb_abl', 'fb_i8') or p_scheduled_at < now() + interval '30 minutes' then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtext(seed.brand)::bigint);
  if exists (
    select 1 from public.publish_queue q
     where q.brand_id = seed.brand and q.status = 'pending'
       and coalesce(q.is_test, false) = false and q.source <> 'threads_seed'
  ) then
    return null;
  end if;

  v_week_start := date_trunc('week', p_scheduled_at at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
  v_week_end := v_week_start + interval '7 days';
  if (
    select count(*) from public.threads_fb_seed_drafts d
     where d.brand = seed.brand and d.status in ('scheduled', 'sent') and d.scheduled_at >= v_week_start and d.scheduled_at < v_week_end
  ) >= 3 then
    return null;
  end if;

  insert into public.publish_queue (
    brand_id, target_pages, content, image_url, article_id, source, is_test,
    scheduled_at, status, results, test_mode, created_at, updated_at
  ) values (
    seed.brand, array[p_target_page], seed.draft_content, null, null, 'threads_seed', false,
    p_scheduled_at, 'pending', '[]'::jsonb, false, now(), now()
  ) returning id into v_queue_id;

  update public.threads_fb_seed_drafts
     set status = 'scheduled', fb_queue_id = v_queue_id, scheduled_at = p_scheduled_at, updated_at = now()
   where id = seed.id;
  return v_queue_id;
end;
$$;

revoke all on function public.schedule_threads_fb_seed(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.schedule_threads_fb_seed(uuid, text, timestamptz) to service_role;
