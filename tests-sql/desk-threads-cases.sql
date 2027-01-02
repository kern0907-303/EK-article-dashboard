-- Run after the isolated bootstrap and migrations. Synthetic data only.
begin;
do $$
declare
  d_id uuid := gen_random_uuid();
  rev bigint;
  fb uuid;
  th uuid;
  at_fb timestamptz := now()+interval '1 day';
  at_th timestamptz := now()+interval '2 days';
  fn text := 'public.draft_desk_action(uuid,bigint,text,text,text,timestamptz,text,boolean,text,text,integer,boolean,text,timestamptz,boolean,boolean,jsonb)';
begin
  if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
    or has_column_privilege('anon','public.post_drafts','threads_content','select')
    or has_column_privilege('authenticated','public.post_drafts','threads_content','select')
    or not has_function_privilege('service_role',fn,'execute') then raise exception 'permissions'; end if;
  insert into public.post_drafts(id,brand_id,content) values(d_id,'abl','假稿長版');
  select revision into rev from public.post_drafts where post_drafts.id=d_id;
  begin
    perform public.draft_desk_action(d_id,rev,'schedule',p_content=>'假稿長版',p_image=>'https://example.test/image',
      p_at=>at_fb,p_article_id=>'manual-abl-dialogue-'||d_id,p_draft_content=>'假稿長版',
      p_threads_content=>'假稿短版',p_threads_at=>at_fb,p_also_threads=>true);
    raise exception 'expected invalid time';
  exception when others then if sqlerrm <> 'invalid_threads_schedule' then raise; end if; end;
  if exists(select 1 from public.publish_queue) then raise exception 'Facebook not rolled back'; end if;
  perform public.draft_desk_action(d_id,rev,'schedule',p_content=>'假稿長版',p_image=>'https://example.test/image',
    p_at=>at_fb,p_article_id=>'manual-abl-dialogue-'||d_id,p_draft_content=>'假稿長版',
    p_threads_content=>'假稿短版',p_threads_at=>at_th,p_also_threads=>true);
  select queue_id,social_queue_id,revision into fb,th,rev from public.post_drafts where post_drafts.id=d_id;
  if fb is null or th is null then raise exception 'missing queues'; end if;
  -- Repeat with an old revision after a lost response.
  perform public.draft_desk_action(d_id,1,'schedule');
  if (select count(*) from public.publish_queue)<>1 or (select count(*) from public.social_publish_queue)<>1
    then raise exception 'duplicate'; end if;
  update public.social_publish_queue set status='sending' where social_publish_queue.id=th;
  begin
    perform public.draft_desk_action(d_id,rev,'cancel');
    raise exception 'expected busy';
  exception when others then if sqlerrm <> 'queue_busy' then raise; end if; end;
  if (select status from public.publish_queue where publish_queue.id=fb)<>'pending' then raise exception 'FB changed'; end if;
  update public.social_publish_queue set status='pending' where social_publish_queue.id=th;
  perform public.draft_desk_action(d_id,rev,'cancel');
  if (select status from public.publish_queue where publish_queue.id=fb)<>'cancelled'
    or (select status from public.social_publish_queue where social_publish_queue.id=th)<>'cancelled' then raise exception 'cancel'; end if;
  select revision into rev from public.post_drafts where post_drafts.id=d_id;
  perform public.draft_desk_action(d_id,rev,'schedule',p_content=>'假稿長版',p_image=>'https://example.test/image',
    p_at=>at_fb,p_article_id=>'manual-abl-dialogue-'||d_id,p_draft_content=>'假稿長版',
    p_threads_content=>'假稿短版',p_threads_at=>at_th,p_also_threads=>true);
  select queue_id,social_queue_id,revision into fb,th,rev from public.post_drafts where post_drafts.id=d_id;
  update public.social_publish_queue set status='sent' where social_publish_queue.id=th;
  perform public.draft_desk_action(d_id,rev,'cancel');
  select revision into rev from public.post_drafts where post_drafts.id=d_id;
  perform public.draft_desk_action(d_id,rev,'schedule',p_content=>'假稿長版',p_image=>'https://example.test/image',
    p_at=>at_fb,p_article_id=>'manual-abl-dialogue-'||d_id,p_draft_content=>'假稿長版',
    p_threads_content=>'假稿短版',p_threads_at=>at_th,p_also_threads=>true);
  if (select count(*) from public.social_publish_queue)<>2 then raise exception 'sent Threads duplicated'; end if;
  select queue_id,social_queue_id,revision into fb,th,rev from public.post_drafts where post_drafts.id=d_id;
  update public.publish_queue set status='sent' where publish_queue.id=fb;
  update public.social_publish_queue set status='pending' where social_publish_queue.id=th;
  perform public.draft_desk_action(d_id,rev,'threads_edit',p_threads_content=>'改過短版',p_threads_at=>at_th+interval '1 hour',p_also_threads=>true);
  select revision into rev from public.post_drafts where post_drafts.id=d_id;
  perform public.draft_desk_action(d_id,rev,'threads_cancel');
  select revision into rev from public.post_drafts where post_drafts.id=d_id;
  perform public.draft_desk_action(d_id,rev,'threads_schedule',p_threads_content=>'短版',p_threads_at=>at_th,p_also_threads=>true);
  select social_queue_id,revision into th,rev from public.post_drafts where post_drafts.id=d_id;
  update public.social_publish_queue set status='failed',error='發送結果不明' where social_publish_queue.id=th;
  begin
    perform public.draft_desk_action(d_id,rev,'threads_schedule',p_threads_content=>'短版',p_threads_at=>at_th,p_also_threads=>true);
    raise exception 'expected unknown';
  exception when others then if sqlerrm <> 'threads_unknown_result' then raise; end if; end;
  perform public.draft_desk_action(d_id,rev,'threads_schedule',p_threads_content=>'短版',p_threads_at=>at_th,
    p_also_threads=>true,p_confirm_threads_unknown=>true);
  select revision into rev from public.post_drafts where post_drafts.id=d_id;
  begin
    perform public.draft_desk_action(d_id,rev,'threads_edit',p_threads_content=>repeat('字',481),p_threads_at=>at_th);
    raise exception 'expected length';
  exception when others then if sqlerrm <> 'invalid_threads' then raise; end if; end;
  begin
    perform public.draft_desk_action(d_id,rev,'threads_edit',p_threads_content=>' ',p_threads_at=>at_th);
    raise exception 'expected blank';
  exception when others then if sqlerrm <> 'invalid_threads' then raise; end if; end;
end $$;
do $$
declare
  d_id uuid := gen_random_uuid();
  rev bigint;
  fb uuid;
  th uuid;
  at_fb timestamptz := now()+interval '1 day';
  at_th timestamptz := now()+interval '2 days';
begin
  insert into public.post_drafts(id,brand_id,content) values(d_id,'abl','合成長版');
  select revision into rev from public.post_drafts where id=d_id;
  perform public.draft_desk_action(d_id,rev,'schedule',p_content=>'合成長版',p_image=>'https://example.test/image',
    p_at=>at_fb,p_article_id=>'manual-abl-dialogue-'||d_id,p_draft_content=>'合成長版');
  select queue_id,revision into fb,rev from public.post_drafts where id=d_id;
  perform public.draft_desk_action(d_id,rev,'threads_schedule',p_threads_content=>'合成短版',
    p_threads_at=>at_th,p_also_threads=>true);
  select social_queue_id,revision into th,rev from public.post_drafts where id=d_id;
  perform public.draft_desk_action(d_id,rev,'edit',p_content=>'改過長版',p_image=>'https://example.test/image',
    p_at=>at_fb,p_article_id=>'manual-abl-dialogue-'||d_id,p_draft_content=>'改過長版',
    p_threads_content=>'改過短版',p_threads_at=>at_th+interval '1 hour',p_also_threads=>true);
  if (select content from public.social_publish_queue where id=th)<>'改過短版' or
    (select scheduled_at from public.social_publish_queue where id=th)<>at_th+interval '1 hour' then
    raise exception 'Threads edit'; end if;
  select revision into rev from public.post_drafts where id=d_id;
  perform public.draft_desk_action(d_id,rev,'threads_cancel');
  if (select status from public.publish_queue where id=fb)<>'pending' or
     (select status from public.social_publish_queue where id=th)<>'cancelled' then raise exception 'single cancel'; end if;
  select revision into rev from public.post_drafts where id=d_id;
  perform public.draft_desk_action(d_id,rev,'cancel');
  if (select status from public.post_drafts where id=d_id)<>'draft' or
     (select status from public.publish_queue where id=fb)<>'cancelled' then raise exception 'legacy cancel'; end if;
end $$;
do $$
declare
  d_id uuid := gen_random_uuid();
  rev bigint;
  fb uuid;
  th uuid;
  at_fb timestamptz := now()+interval '1 day';
  at_th timestamptz := now()+interval '2 days';
begin
  insert into public.post_drafts(id,brand_id,content) values(d_id,'abl','假稿長版');
  select revision into rev from public.post_drafts where id=d_id;
  perform public.draft_desk_action(d_id,rev,'schedule',p_content=>'假稿長版',p_image=>'https://example.test/image',
    p_at=>at_fb,p_article_id=>'manual-abl-dialogue-'||d_id,p_draft_content=>'假稿長版',
    p_threads_content=>'原短版',p_threads_at=>at_th,p_also_threads=>true);
  select queue_id,social_queue_id,revision into fb,th,rev from public.post_drafts where id=d_id;
  update public.publish_queue set status='failed' where id=fb;
  perform public.draft_desk_action(d_id,rev,'schedule',p_content=>'假稿重排',p_image=>'https://example.test/image',
    p_at=>at_fb+interval '2 days',p_article_id=>'manual-abl-dialogue-'||d_id,p_draft_content=>'假稿重排',
    p_threads_content=>'新短版',p_threads_at=>at_th+interval '2 days',p_also_threads=>true);
  select queue_id,revision into fb,rev from public.post_drafts where id=d_id;
  if (select social_queue_id from public.post_drafts where id=d_id)<>th or
     (select count(*) from public.social_publish_queue where article_id='manual-abl-dialogue-'||d_id)<>1 or
     (select content from public.social_publish_queue where id=th)<>'新短版' or
     (select scheduled_at from public.social_publish_queue where id=th)<>at_th+interval '2 days' then
    raise exception 'retry did not update pending Threads'; end if;
  update public.publish_queue set status='failed' where id=fb;
  perform public.draft_desk_action(d_id,rev,'schedule',p_content=>'僅臉書',p_image=>'https://example.test/image',
    p_at=>at_fb+interval '4 days',p_article_id=>'manual-abl-dialogue-'||d_id,p_draft_content=>'僅臉書',
    p_threads_content=>'新短版',p_threads_at=>at_th+interval '4 days',p_also_threads=>false);
  if (select status from public.social_publish_queue where id=th)<>'cancelled' or
     (select social_queue_id from public.post_drafts where id=d_id) is not null then
    raise exception 'retry did not cancel pending Threads'; end if;
end $$;
rollback;
