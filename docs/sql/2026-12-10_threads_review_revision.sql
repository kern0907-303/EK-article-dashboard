-- Threads 審稿退回重寫：保留意見與每輪前後稿；改稿期間先取消該列，避免舊稿到點發出。
alter table public.threads_direct_daily_runs
  add column if not exists review_feedback jsonb not null default '[]'::jsonb,
  add column if not exists review_rewrite_history jsonb not null default '[]'::jsonb;

alter table public.threads_direct_daily_runs
  drop constraint if exists threads_direct_daily_runs_review_status_check;
alter table public.threads_direct_daily_runs
  add constraint threads_direct_daily_runs_review_status_check
  check (review_status in ('not_required', 'awaiting', 'rewriting', 'revised', 'approved', 'blocked', 'delivery_failed'));

create or replace function public.threads_claim_direct_revision(
  p_queue_id uuid,
  p_review_token_hash text,
  p_feedback text,
  p_next_token_hash text,
  p_now timestamptz default now()
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  run_row public.threads_direct_daily_runs%rowtype;
  queue_row public.social_publish_queue%rowtype;
  topic_summary text;
  revise_count integer;
  next_scheduled_at timestamptz;
  queue_was_pending boolean;
  at_time timestamptz := coalesce(p_now, now());
begin
  if length(btrim(coalesce(p_feedback, ''))) = 0 then raise exception 'revision feedback is required'; end if;
  if length(btrim(coalesce(p_feedback, ''))) > 1200 then raise exception 'revision feedback exceeds 1200 characters'; end if;
  if length(coalesce(p_next_token_hash, '')) <> 64 then raise exception 'invalid replacement review token'; end if;

  select * into run_row from public.threads_direct_daily_runs
    where queue_id = p_queue_id for update;
  if not found or run_row.review_token_hash is distinct from p_review_token_hash then
    raise exception 'review link is invalid or expired';
  end if;
  if run_row.review_status not in ('awaiting', 'revised') then
    raise exception 'only awaiting or revised posts can be rewritten';
  end if;

  select * into queue_row from public.social_publish_queue where id = p_queue_id for update;
  if not found then raise exception 'queue item does not exist'; end if;
  if queue_row.status in ('sent', 'sending') then raise exception 'this Threads post was already sent or is being sent'; end if;
  if queue_row.status not in ('pending', 'cancelled') then raise exception 'queue item is no longer eligible for rewrite'; end if;

  revise_count := coalesce(nullif(queue_row.experiment_json ->> 'revise_count', '')::integer, 0);
  if revise_count >= 2 then raise exception 'each post can be returned for rewrite at most twice'; end if;
  -- A failed rewrite leaves a cancelled row with rewrite_blocked=true. If the
  -- reviewer explicitly retries and the next rewrite passes, resume its schedule.
  queue_was_pending := queue_row.status = 'pending' or queue_row.experiment_json ->> 'rewrite_blocked' = 'true';
  next_scheduled_at := queue_row.scheduled_at;
  if queue_row.scheduled_at < at_time + interval '30 minutes' then
    next_scheduled_at := queue_row.scheduled_at + interval '2 hours';
  end if;

  update public.social_publish_queue set
    status = 'cancelled', scheduled_at = next_scheduled_at,
    experiment_json = coalesce(experiment_json, '{}'::jsonb) || jsonb_build_object(
      'revise_count', revise_count + 1,
      'revised_from_feedback', true,
      'review_rewrite_queue_was_pending', queue_was_pending
    ), updated_at = at_time
    where id = p_queue_id;

  update public.threads_direct_daily_runs set
    review_status = 'rewriting', review_token_hash = p_next_token_hash,
    review_feedback = coalesce(review_feedback, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('at', at_time, 'text', btrim(p_feedback))),
    error_reason = null, updated_at = at_time
    where id = run_row.id;

  select summary into topic_summary from public.topic_ledger where id = run_row.topic_id;
  return jsonb_build_object(
    'run_id', run_row.id, 'queue_id', p_queue_id, 'brand', run_row.brand,
    'posting_date', run_row.posting_date, 'topic_id', run_row.topic_id,
    'topic_summary', topic_summary, 'structure_type', run_row.structure_type,
    'review_status', run_row.review_status, 'original_content', run_row.original_content,
    'previous_content', coalesce(run_row.final_content, run_row.original_content),
    'qa_json', run_row.qa_json, 'scheduled_at', next_scheduled_at,
    'schedule_delayed', next_scheduled_at <> queue_row.scheduled_at,
    'queue_was_pending', queue_was_pending,
    'revise_count', revise_count + 1,
    'experiment_json', queue_row.experiment_json
  );
end;
$$;

create or replace function public.threads_complete_direct_revision(
  p_queue_id uuid,
  p_review_token_hash text,
  p_content text,
  p_history jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  run_row public.threads_direct_daily_runs%rowtype;
  queue_row public.social_publish_queue%rowtype;
  resume_pending boolean;
  at_time timestamptz := now();
begin
  if char_length(btrim(coalesce(p_content, ''))) not between 150 and 250 then
    raise exception 'rewritten content must be 150 to 250 characters';
  end if;
  select * into run_row from public.threads_direct_daily_runs where queue_id = p_queue_id for update;
  if not found or run_row.review_status <> 'rewriting' or run_row.review_token_hash is distinct from p_review_token_hash then
    raise exception 'rewrite claim expired';
  end if;
  select * into queue_row from public.social_publish_queue where id = p_queue_id for update;
  if not found or queue_row.status <> 'cancelled' then raise exception 'queue item is no longer held for rewrite'; end if;
  resume_pending := coalesce((queue_row.experiment_json ->> 'review_rewrite_queue_was_pending')::boolean, false);

  update public.social_publish_queue set
    content = btrim(p_content),
    status = case when resume_pending then 'pending' else 'cancelled' end,
    experiment_json = (coalesce(experiment_json, '{}'::jsonb) - 'review_rewrite_queue_was_pending' - 'rewrite_blocked') ||
      jsonb_build_object('revised_from_feedback', true),
    updated_at = at_time
    where id = p_queue_id and status = 'cancelled';
  if not found then raise exception 'queue item is no longer held for rewrite'; end if;

  update public.threads_direct_daily_runs set
    final_content = btrim(p_content), modified = true, review_status = 'revised',
    qa_json = coalesce(p_history -> 'qa', qa_json),
    review_rewrite_history = coalesce(review_rewrite_history, '[]'::jsonb) || jsonb_build_array(coalesce(p_history, '{}'::jsonb) || jsonb_build_object('at', at_time)),
    reviewed_at = null, error_reason = null, updated_at = at_time
    where id = run_row.id;
  return jsonb_build_object('ok', true, 'action', 'revise', 'modified', true, 'review_status', 'revised', 'scheduled_at', queue_row.scheduled_at);
end;
$$;

create or replace function public.threads_fail_direct_revision(
  p_queue_id uuid,
  p_review_token_hash text,
  p_reason text,
  p_history jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  run_row public.threads_direct_daily_runs%rowtype;
  queue_row public.social_publish_queue%rowtype;
  at_time timestamptz := now();
begin
  select * into run_row from public.threads_direct_daily_runs where queue_id = p_queue_id for update;
  if not found or run_row.review_status not in ('rewriting', 'revised') or run_row.review_token_hash is distinct from p_review_token_hash then
    raise exception 'rewrite claim expired';
  end if;
  select * into queue_row from public.social_publish_queue where id = p_queue_id for update;
  if not found or queue_row.status not in ('pending', 'cancelled') then raise exception 'queue item is no longer held for rewrite'; end if;

  if run_row.review_status = 'revised' then
    update public.social_publish_queue set
      status = 'cancelled',
      experiment_json = (coalesce(experiment_json, '{}'::jsonb) - 'review_rewrite_queue_was_pending') || jsonb_build_object('rewrite_blocked', true),
      updated_at = at_time
      where id = p_queue_id and status in ('pending', 'cancelled');
    update public.threads_direct_daily_runs set error_reason = left(coalesce(p_reason, 'rewrite notification failed'), 500), updated_at = at_time where id = run_row.id;
    return jsonb_build_object('ok', true, 'blocked', true, 'reason', 'delivery_failed');
  end if;
  if queue_row.status <> 'cancelled' then raise exception 'queue item is no longer held for rewrite'; end if;

  update public.social_publish_queue set
    status = 'cancelled',
    experiment_json = (coalesce(experiment_json, '{}'::jsonb) - 'review_rewrite_queue_was_pending') || jsonb_build_object('revised_from_feedback', true, 'rewrite_blocked', true),
    updated_at = at_time
    where id = p_queue_id and status = 'cancelled';
  update public.threads_direct_daily_runs set
    review_status = 'revised', error_reason = left(coalesce(p_reason, 'rewrite failed'), 500),
    qa_json = coalesce(p_history -> 'qa', qa_json),
    review_rewrite_history = coalesce(review_rewrite_history, '[]'::jsonb) || jsonb_build_array(coalesce(p_history, '{}'::jsonb) || jsonb_build_object('at', at_time, 'blocked', true, 'error', left(coalesce(p_reason, 'rewrite failed'), 500))),
    reviewed_at = null, updated_at = at_time
    where id = run_row.id;
  return jsonb_build_object('ok', true, 'action', 'revise', 'blocked', true, 'review_status', 'revised', 'scheduled_at', queue_row.scheduled_at);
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
  queue_row public.social_publish_queue%rowtype;
  next_content text;
begin
  select * into run_row from public.threads_direct_daily_runs
    where queue_id = p_queue_id and review_token_hash = p_review_token_hash and review_status in ('awaiting', 'revised')
    for update;
  if not found then raise exception 'review link is invalid, expired, or already used'; end if;
  select * into queue_row from public.social_publish_queue where id = p_queue_id for update;
  if not found then raise exception 'queue item does not exist'; end if;
  if queue_row.status in ('sent', 'sending', 'failed') then raise exception 'queue item is no longer eligible for review'; end if;
  if queue_row.status not in ('pending', 'cancelled') then raise exception 'queue item is no longer pending'; end if;

  if p_action = 'block' then
    update public.social_publish_queue set status = 'cancelled', updated_at = now() where id = p_queue_id and status in ('pending', 'cancelled');
    update public.threads_direct_daily_runs set review_status = 'blocked', review_token_hash = null,
      reviewed_at = now(), updated_at = now() where id = run_row.id;
    return jsonb_build_object('ok', true, 'action', p_action, 'modified', run_row.modified);
  end if;

  if p_action = 'approve' then
    if queue_row.experiment_json ->> 'rewrite_blocked' = 'true' then
      raise exception 'rewrite was blocked; paste a complete final draft before approving';
    end if;
    next_content := coalesce(run_row.final_content, run_row.original_content);
  elsif p_action = 'edit_and_approve' then
    next_content := btrim(coalesce(p_edited_content, ''));
    if char_length(next_content) not between 150 and 250 then raise exception 'edited content must be 150 to 250 characters'; end if;
  else
    raise exception 'invalid review action';
  end if;

  update public.social_publish_queue set content = next_content, status = 'pending',
    experiment_json = coalesce(experiment_json, '{}'::jsonb) - 'rewrite_blocked', updated_at = now()
    where id = p_queue_id and status in ('pending', 'cancelled');
  if not found then raise exception 'queue item is no longer pending'; end if;

  update public.threads_direct_daily_runs set review_status = 'approved', final_content = next_content,
    modified = (run_row.modified or p_action = 'edit_and_approve'), review_token_hash = null, reviewed_at = now(), updated_at = now()
    where id = run_row.id;
  return jsonb_build_object('ok', true, 'action', p_action, 'modified', (run_row.modified or p_action = 'edit_and_approve'));
end;
$$;

revoke all on function public.threads_claim_direct_revision(uuid, text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.threads_complete_direct_revision(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.threads_fail_direct_revision(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.threads_apply_direct_review(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.threads_claim_direct_revision(uuid, text, text, text, timestamptz) to service_role;
grant execute on function public.threads_complete_direct_revision(uuid, text, text, jsonb) to service_role;
grant execute on function public.threads_fail_direct_revision(uuid, text, text, jsonb) to service_role;
grant execute on function public.threads_apply_direct_review(uuid, text, text, text) to service_role;
