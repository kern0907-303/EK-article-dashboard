begin;
lock table public.post_drafts in access exclusive mode;
-- Linked queue entries remain untouched. Resolve any pending Threads entries before rollback.
do $$ begin
  if exists(select 1 from public.post_drafts where social_queue_id is not null or threads_content is not null or threads_at is not null) then
    raise exception '稿件已有 Threads 資料，請先備份並處理排程';
  end if;
end $$;
drop function public.draft_desk_action(uuid,bigint,text,text,text,timestamptz,text,boolean,text,text,integer,boolean,text,timestamptz,boolean,boolean);
create or replace function public.post_drafts_touch() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    new.revision := 1;
    new.created_at := now();
    new.updated_at := now();
    new.opening_reference := coalesce(new.opening_reference, public.draft_first_paragraph(new.content));
    return new;
  end if;
  new.created_at := old.created_at;
  new.updated_at := now();
  if new.openings is distinct from old.openings
    or (old.status = 'rework' and new.status = 'draft') then
    new.opening_reference := public.draft_first_paragraph(new.content);
  elsif new.opening_index is distinct from old.opening_index and new.opening_index is not null then
    new.opening_reference := public.draft_first_paragraph(new.openings ->> new.opening_index);
  end if;
  if row(new.content,new.openings,new.opening_index,new.image_url,new.suggested_at,
         new.also_website,new.status,new.rework_note)
    is distinct from
     row(old.content,old.openings,old.opening_index,old.image_url,old.suggested_at,
         old.also_website,old.status,old.rework_note) then
    new.revision := old.revision + 1;
  else
    new.revision := old.revision;
  end if;
  return new;
end;
$$;

alter table public.post_drafts
  drop column social_queue_id, drop column also_threads, drop column threads_at, drop column threads_content;
commit;
