-- Return the complete feedback history from the atomic revision claim so every prior note can be used as factual context.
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
  feedback_history jsonb;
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
  queue_was_pending := queue_row.status = 'pending' or queue_row.experiment_json ->> 'rewrite_blocked' = 'true';
  next_scheduled_at := queue_row.scheduled_at;
  if queue_row.scheduled_at < at_time + interval '30 minutes' then
    next_scheduled_at := queue_row.scheduled_at + interval '2 hours';
  end if;

  feedback_history := coalesce(run_row.review_feedback, '[]'::jsonb)
    || jsonb_build_array(jsonb_build_object('at', at_time, 'text', btrim(p_feedback)));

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
    review_feedback = feedback_history,
    error_reason = null, updated_at = at_time
    where id = run_row.id;

  select summary into topic_summary from public.topic_ledger where id = run_row.topic_id;
  return jsonb_build_object(
    'run_id', run_row.id, 'queue_id', p_queue_id, 'brand', run_row.brand,
    'posting_date', run_row.posting_date, 'topic_id', run_row.topic_id,
    'topic_summary', topic_summary, 'structure_type', run_row.structure_type,
    'review_status', run_row.review_status, 'original_content', run_row.original_content,
    'previous_content', coalesce(run_row.final_content, run_row.original_content),
    'review_feedback', feedback_history,
    'qa_json', run_row.qa_json, 'scheduled_at', next_scheduled_at,
    'schedule_delayed', next_scheduled_at <> queue_row.scheduled_at,
    'queue_was_pending', queue_was_pending,
    'revise_count', revise_count + 1,
    'experiment_json', queue_row.experiment_json
  );
end;
$$;

revoke all on function public.threads_claim_direct_revision(uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.threads_claim_direct_revision(uuid, text, text, text, timestamptz) to service_role;
