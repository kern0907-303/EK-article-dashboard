-- Threads 直接寫短文：每日選題、原稿/終稿與審稿紀錄。
-- 只有 service_role 可讀寫；新排程仍交由既有 social_publish_queue runner 發布。

create table if not exists public.threads_direct_daily_runs (
  id uuid primary key default gen_random_uuid(),
  brand text not null check (brand in ('abl', 'nas', 'i8')),
  posting_date date not null,
  generation_status text not null default 'generating'
    check (generation_status in ('generating', 'generated', 'no_topic', 'failed')),
  queue_id uuid unique references public.social_publish_queue (id) on delete set null,
  topic_id uuid references public.topic_ledger (id) on delete set null,
  structure_type text check (structure_type in ('J1', 'J3', 'D2', 'J4', 'D1', 'C7', 'C5')),
  review_status text not null default 'not_required'
    check (review_status in ('not_required', 'awaiting', 'approved', 'blocked', 'delivery_failed')),
  review_token_hash text,
  original_content text,
  final_content text,
  modified boolean not null default false,
  selection_attempts jsonb not null default '[]'::jsonb,
  qa_json jsonb not null default '{}'::jsonb,
  notified_at timestamptz,
  reviewed_at timestamptz,
  error_reason text,
  generated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand, posting_date)
);

create index if not exists threads_direct_daily_runs_date_idx
  on public.threads_direct_daily_runs (posting_date desc, brand);
create index if not exists threads_direct_daily_runs_topic_idx
  on public.threads_direct_daily_runs (topic_id) where topic_id is not null;

alter table public.threads_direct_daily_runs enable row level security;
grant select, insert, update on table public.threads_direct_daily_runs to service_role;

create or replace function public.threads_enqueue_direct_post(
  p_brand text,
  p_posting_date date,
  p_scheduled_at timestamptz,
  p_topic_id uuid,
  p_structure_type text,
  p_content text,
  p_review_token_hash text,
  p_review_enabled boolean,
  p_selection_attempts jsonb,
  p_qa_json jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  run_id uuid;
  v_queue_id uuid;
begin
  if p_brand not in ('abl', 'nas', 'i8') then raise exception 'invalid brand'; end if;
  if p_structure_type not in ('J1', 'J3', 'D2', 'J4', 'D1', 'C7', 'C5') then raise exception 'invalid Threads structure'; end if;
  if char_length(btrim(coalesce(p_content, ''))) not between 150 and 250 then raise exception 'Threads content must be 150 to 250 characters'; end if;

  select id into run_id from public.threads_direct_daily_runs
    where brand = p_brand and posting_date = p_posting_date and generation_status = 'generating'
    for update;
  if run_id is null then raise exception 'daily run is not claimed'; end if;

  perform 1 from public.topic_ledger
    where id = p_topic_id and brand = p_brand and status = 'available'
    for update;
  if not found then raise exception 'topic is no longer available'; end if;

  insert into public.social_publish_queue (platform, brand, content, scheduled_at, status)
    values ('threads', p_brand, btrim(p_content), p_scheduled_at, 'pending')
    returning id into v_queue_id;

  update public.topic_ledger
    set status = 'used', used_at = now(), updated_at = now()
    where id = p_topic_id and brand = p_brand and status = 'available';
  if not found then raise exception 'topic use could not be claimed'; end if;

  update public.threads_direct_daily_runs set
    generation_status = 'generated', queue_id = v_queue_id, topic_id = p_topic_id,
    structure_type = p_structure_type,
    review_status = case when p_review_enabled then 'awaiting' else 'not_required' end,
    review_token_hash = case when p_review_enabled then p_review_token_hash else null end,
    original_content = btrim(p_content), final_content = btrim(p_content), modified = false,
    selection_attempts = coalesce(p_selection_attempts, '[]'::jsonb),
    qa_json = coalesce(p_qa_json, '{}'::jsonb), generated_at = now(), error_reason = null, updated_at = now()
    where id = run_id;
  return v_queue_id;
end;
$$;

create or replace function public.threads_apply_direct_review(
  p_queue_id uuid,
  p_review_token_hash text,
  p_action text,
  p_edited_content text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  run_row public.threads_direct_daily_runs%rowtype;
  next_content text;
begin
  select * into run_row from public.threads_direct_daily_runs
    where queue_id = p_queue_id and review_token_hash = p_review_token_hash and review_status = 'awaiting'
    for update;
  if not found then raise exception 'review link is invalid, expired, or already used'; end if;

  if p_action = 'block' then
    update public.social_publish_queue set status = 'cancelled', updated_at = now()
      where id = p_queue_id and status = 'pending';
    if not found then raise exception 'queue item is no longer pending'; end if;
    update public.threads_direct_daily_runs set review_status = 'blocked', final_content = original_content,
      modified = false, review_token_hash = null, reviewed_at = now(), updated_at = now()
      where id = run_row.id;
    return jsonb_build_object('ok', true, 'action', p_action, 'modified', false);
  end if;

  if p_action = 'approve' then
    next_content := run_row.original_content;
  elsif p_action = 'edit_and_approve' then
    next_content := btrim(coalesce(p_edited_content, ''));
    if char_length(next_content) not between 150 and 250 then raise exception 'edited content must be 150 to 250 characters'; end if;
    update public.social_publish_queue set content = next_content, updated_at = now()
      where id = p_queue_id and status = 'pending';
    if not found then raise exception 'queue item is no longer pending'; end if;
  else
    raise exception 'invalid review action';
  end if;

  update public.threads_direct_daily_runs set review_status = 'approved', final_content = next_content,
    modified = (p_action = 'edit_and_approve'), review_token_hash = null, reviewed_at = now(), updated_at = now()
    where id = run_row.id;
  return jsonb_build_object('ok', true, 'action', p_action, 'modified', (p_action = 'edit_and_approve'));
end;
$$;

revoke all on function public.threads_enqueue_direct_post(text, date, timestamptz, uuid, text, text, text, boolean, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.threads_apply_direct_review(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.threads_enqueue_direct_post(text, date, timestamptz, uuid, text, text, text, boolean, jsonb, jsonb) to service_role;
grant execute on function public.threads_apply_direct_review(uuid, text, text, text) to service_role;
