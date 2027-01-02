-- Synthetic data in an isolated database only.
begin;
do $$
declare
  d uuid := gen_random_uuid();
  q uuid;
  rev bigint;
  at_fb timestamptz := now()+interval '1 day';
  imgs jsonb := '[{"url":"https://example.test/a","thumb":"https://example.test/ta"},{"url":"https://example.test/b","thumb":"https://example.test/tb"}]';
begin
  if has_column_privilege('anon','public.post_drafts','extra_images','select')
    or has_table_privilege('anon','public.publish_queue','insert')
    or has_function_privilege('anon','public.draft_desk_action(uuid,bigint,text,text,text,timestamptz,text,boolean,text,text,integer,boolean,text,timestamptz,boolean,boolean,jsonb)','execute')
    then raise exception 'anonymous permissions'; end if;
  insert into public.post_drafts(id,brand_id,content) values(d,'abl','假稿');
  select revision into rev from public.post_drafts where id=d;
  update public.post_drafts set extra_images=imgs where id=d;
  if (select revision from public.post_drafts where id=d)<>rev+1 then raise exception 'revision'; end if;
  select revision into rev from public.post_drafts where id=d;
  perform public.draft_desk_action(d,rev,'schedule',p_content=>'假稿',p_image=>'https://example.test/main',
    p_at=>at_fb,p_article_id=>'fake',p_draft_content=>'假稿');
  select queue_id,revision into q,rev from public.post_drafts where id=d;
  if (select extra_image_urls from public.publish_queue where id=q)<>'["https://example.test/a","https://example.test/b"]'::jsonb then
    raise exception 'legacy call did not copy images'; end if;
  perform public.draft_desk_action(d,rev,'edit',p_content=>'假稿',p_image=>'https://example.test/main',
    p_at=>at_fb,p_article_id=>'fake',p_draft_content=>'假稿',p_extra_images=>'[]');
  if (select extra_image_urls from public.publish_queue where id=q) is not null
    or (select extra_images from public.post_drafts where id=d)<>'[]' then raise exception 'clear'; end if;
  select revision into rev from public.post_drafts where id=d;
  perform public.draft_desk_action(d,rev,'edit',p_content=>'假稿',p_image=>'https://example.test/main',
    p_at=>at_fb,p_article_id=>'fake',p_draft_content=>'假稿',p_extra_images=>imgs);
  select revision into rev from public.post_drafts where id=d;
  perform public.draft_desk_action(d,rev,'cancel');
  select revision into rev from public.post_drafts where id=d;
  perform public.draft_desk_action(d,rev,'schedule',p_content=>'假稿',p_image=>'https://example.test/main',
    p_at=>at_fb,p_article_id=>'fake',p_draft_content=>'假稿',p_extra_images=>imgs);
  select queue_id,revision into q,rev from public.post_drafts where id=d;
  update public.publish_queue set status='failed' where id=q;
  perform public.draft_desk_action(d,rev,'schedule',p_content=>'假稿',p_image=>'https://example.test/main',
    p_at=>at_fb,p_article_id=>'fake',p_draft_content=>'假稿');
  if (select queue_id from public.post_drafts where id=d)=q then raise exception 'retry'; end if;
  select queue_id,revision into q,rev from public.post_drafts where id=d;
  if (select extra_image_urls from public.publish_queue where id=q)<>'["https://example.test/a","https://example.test/b"]'::jsonb then
    raise exception 'retry lost images'; end if;
  begin
    perform public.draft_desk_action(d,rev,'edit',p_extra_images=>'[1,2,3,4]');
    raise exception 'accepted four';
  exception when others then if sqlerrm<>'invalid_extra_images' then raise; end if; end;
  begin
    perform public.draft_desk_action(d,rev,'edit',p_extra_images=>'[{"url":"http://bad","thumb":"https://example.test/t"}]');
    raise exception 'accepted invalid url';
  exception when others then if sqlerrm<>'invalid_extra_images' then raise; end if; end;
  begin
    update public.publish_queue set extra_image_urls='["https://example.test/a","https://example.test/b","https://example.test/c","https://example.test/d"]' where id=q;
    raise exception 'accepted four queue';
  exception when check_violation then null; end;
  begin
    update public.publish_queue set extra_image_urls='["http://example.test/a"]' where id=q;
    raise exception 'accepted bad queue url';
  exception when check_violation then null; end;
  update public.publish_queue set status='sending' where id=q;
  begin
    perform public.draft_desk_action(d,rev,'edit',p_content=>'假稿',p_image=>'https://example.test/main',
      p_at=>at_fb,p_article_id=>'fake',p_draft_content=>'假稿',p_extra_images=>'[]');
    raise exception 'changed sending queue';
  exception when others then if sqlerrm<>'queue_busy' then raise; end if; end;
  if (select extra_image_urls from public.publish_queue where id=q) is null then raise exception 'sending images changed'; end if;
end $$;
rollback;
