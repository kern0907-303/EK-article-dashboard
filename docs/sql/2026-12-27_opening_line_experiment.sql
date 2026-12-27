begin;
alter table public.experiments drop constraint if exists experiments_variable_check;
alter table public.experiments add constraint experiments_variable_check check (variable in ('structure','genre','opening_line'));

CREATE OR REPLACE FUNCTION public.threads_enqueue_direct_post(p_brand text, p_posting_date date, p_scheduled_at timestamp with time zone, p_topic_id uuid, p_structure_type text, p_content text, p_review_token_hash text, p_review_enabled boolean, p_selection_attempts jsonb, p_qa_json jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  run_id uuid;
  v_queue_id uuid;
  v_hook_id text;
  erick_blocked boolean;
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

  select exists (
    select 1 from jsonb_array_elements_text(p_qa_json->'final_hard_issues') as issue(code)
      where starts_with(issue.code, 'erick_rule:')
  ) into erick_blocked;
  insert into public.social_publish_queue (platform, brand, content, scheduled_at, status, experiment_json)
    values ('threads', p_brand, btrim(p_content), p_scheduled_at,
      case when erick_blocked then 'cancelled' else 'pending' end, jsonb_build_object(
      'threads_hook_id', v_hook_id,
      'writing_rules_version', p_qa_json->'writing_rules_version',
      'review_pass', p_qa_json->'review_pass',
      'final_review_pass', p_qa_json->'final_review_pass',
      'final_severity', p_qa_json->'final_severity',
      'review_failed_rule_ids', p_qa_json->'review_failed_rule_ids',
      'final_failed_rule_ids', p_qa_json->'final_failed_rule_ids',
      'rewrite_count', p_qa_json->'rewrite_count'
    ) || jsonb_strip_nulls(jsonb_build_object(
      'erick_rules_version', p_qa_json->'erick_rules_version',
      'erick_rule_hits', p_qa_json->'erick_rule_hits',
      'rewrite_blocked', case when erick_blocked then true end
    )) || case when p_qa_json->'opening_experiment' is not null then
      jsonb_strip_nulls(jsonb_build_object(
        'experiment_id', p_qa_json #> '{opening_experiment,experiment_id}',
        'variable', p_qa_json #> '{opening_experiment,variable}',
        'arm', p_qa_json #> '{opening_experiment,arm}',
        'opening_line_text', p_qa_json #> '{opening_experiment,opening_line_text}',
        'experiment_excluded', p_qa_json #> '{opening_experiment,experiment_excluded}',
        'threads_method_version', p_qa_json->'threads_method_version'
      )) else '{}'::jsonb end)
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
$function$
;
commit;
