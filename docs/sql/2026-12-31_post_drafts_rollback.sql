begin;
lock table public.post_drafts in access exclusive mode;
do $$ begin
  if exists(select 1 from public.post_drafts) then
    raise exception '稿件表已有資料，請先備份並確認還原方案';
  end if;
end $$;
drop function public.draft_queue_action(uuid,bigint,text,text,text,timestamptz,text,boolean,text,text,integer,boolean);
drop function public.draft_publish_website(uuid,bigint,text,text,text);
drop trigger post_drafts_touch_trigger on public.post_drafts;
drop function public.post_drafts_touch();
drop table public.post_drafts;
drop function public.draft_first_sentence(text);
drop function public.draft_first_paragraph(text);
drop function public.draft_normalize(text);
commit;
