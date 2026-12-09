-- Threads v2.3：只在既有 experiment_json 審稿 metadata 加入 final_severity，保留 RPC 簽章與其他欄位。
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
  v_hook_id text;
begin
  if p_brand not in ('abl', 'nas', 'i8') then raise exception 'invalid brand'; end if;
  if p_structure_type not in ('J1', 'J3', 'D2', 'J4', 'D1', 'C7', 'C5') then raise exception 'invalid Threads structure'; end if;
  if char_length(btrim(coalesce(p_content, ''))) not between 1 and 500 then raise exception 'Threads content must be 1 to 500 characters'; end if;
  v_hook_id := p_qa_json->>'hook_id';
  if coalesce(v_hook_id, '') not in ('challenge', 'you', 'freeinfo') then raise exception 'invalid Threads hook'; end if;

  select id into run_id from public.threads_direct_daily_runs
    where brand = p_brand and posting_date = p_posting_date and generation_status = 'generating'
    for update;
  if run_id is null then raise exception 'daily run is not claimed'; end if;

  perform 1 from public.topic_ledger
    where id = p_topic_id and brand = p_brand and status = 'available'
    for update;
  if not found then raise exception 'topic is no longer available'; end if;

  insert into public.social_publish_queue (platform, brand, content, scheduled_at, status, experiment_json)
    values ('threads', p_brand, btrim(p_content), p_scheduled_at, 'pending', jsonb_build_object(
      'threads_hook_id', v_hook_id,
      'writing_rules_version', p_qa_json->'writing_rules_version',
      'review_pass', p_qa_json->'review_pass',
      'final_review_pass', p_qa_json->'final_review_pass',
      'final_severity', p_qa_json->'final_severity',
      'review_failed_rule_ids', p_qa_json->'review_failed_rule_ids',
      'final_failed_rule_ids', p_qa_json->'final_failed_rule_ids',
      'rewrite_count', p_qa_json->'rewrite_count'
    ))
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

revoke all on function public.threads_enqueue_direct_post(text, date, timestamptz, uuid, text, text, text, boolean, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.threads_enqueue_direct_post(text, date, timestamptz, uuid, text, text, text, boolean, jsonb, jsonb) to service_role;
