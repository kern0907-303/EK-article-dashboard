-- 新產稿才記錄檢查結果。既有任務／排程列無須回填。
alter table public.auto_pipeline_jobs add column if not exists experiment_json jsonb;
alter table public.publish_queue add column if not exists experiment_json jsonb;

CREATE OR REPLACE FUNCTION public.enqueue_auto_pipeline_job(p_job_id uuid, p_content text, p_target_page text, p_image_url text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare job public.auto_pipeline_jobs%rowtype; v_queue_id uuid;
begin
  select * into job from public.auto_pipeline_jobs where id = p_job_id for update;
  if not found then return null; end if;
  if job.queue_id is not null then return job.queue_id; end if;
  if job.status <> 'optimizing' or job.scheduled_at is null or job.scheduled_at < now() + interval '30 minutes' then return null; end if;
  if p_target_page = 'fb_erick' or p_target_page not in ('fb_nas', 'fb_abl', 'fb_i8') then return null; end if;
  if p_image_url is not null and p_image_url !~ '^https://' then p_image_url := null; end if;
  insert into public.publish_queue (
    brand_id, target_pages, content, image_url, article_id, source, is_test,
    scheduled_at, status, results, test_mode, created_at, updated_at, experiment_json
  ) values (
    job.brand_id, array[p_target_page], p_content, p_image_url, null, 'auto_pipeline', false,
    job.scheduled_at, 'pending', '[]'::jsonb, false, now(), now(), job.experiment_json
  ) returning id into v_queue_id;
  update public.auto_pipeline_jobs
     set status = 'scheduled', current_step = '已排程，未審', queue_id = v_queue_id,
         draft_content = p_content, error_reason = null, updated_at = now()
   where id = p_job_id;
  return v_queue_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.threads_complete_direct_revision(p_queue_id uuid, p_review_token_hash text, p_content text, p_history jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      jsonb_build_object('revised_from_feedback', true) ||
      jsonb_strip_nulls(jsonb_build_object(
        'erick_rules_version', p_history #> '{qa,erick_rules_version}',
        'erick_rule_hits', p_history #> '{qa,erick_rule_hits}',
        'final_severity', p_history #> '{qa,final_severity}',
        'final_review_pass', p_history #> '{qa,final_review_pass}',
        'final_failed_rule_ids', p_history #> '{qa,final_failed_rule_ids}'
      )),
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
$function$;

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
    )))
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
$function$;
