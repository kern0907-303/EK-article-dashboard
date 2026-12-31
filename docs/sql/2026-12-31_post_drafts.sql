begin;

create function public.draft_normalize(t text) returns text
language sql immutable strict
set search_path = pg_catalog
as $$ select regexp_replace(replace(replace(t, E'\r\n', E'\n'), E'\r', E'\n'), '^[[:space:]]+|[[:space:]]+$', '', 'g') $$;

create function public.draft_first_paragraph(t text) returns text
language sql immutable strict
set search_path = pg_catalog
as $$ select (regexp_split_to_array(public.draft_normalize(t), E'\n[ \t]*\n'))[1] $$;

create function public.draft_first_sentence(t text) returns text
language sql immutable strict
set search_path = pg_catalog
as $$
  select left(regexp_replace(
    coalesce((regexp_match(
      regexp_replace(public.draft_normalize(t), '^[#*[:space:]]+', ''),
      $re$^[^。！？!?[:cntrl:]]*[。！？!?]?[」』”’）]*$re$
    ))[1], ''), '[#*]', '', 'g'), 60)
$$;

create table public.post_drafts (
  id uuid primary key default gen_random_uuid(),
  brand_id text not null check (brand_id in ('abl','nas','i8')),
  status text not null default 'draft' check (status in ('draft','rework','scheduled','archived')),
  content text not null check (length(public.draft_normalize(content)) > 0),
  first_sentence text generated always as (public.draft_first_sentence(content)) stored,
  openings jsonb not null default '[]'::jsonb,
  opening_index integer,
  opening_reference text,
  source_note text,
  image_scene text,
  image_url text,
  image_thumb_url text,
  candidate_image_url text,
  candidate_thumb_url text,
  image_count integer not null default 0 check (image_count between 0 and 5),
  suggested_at timestamptz,
  also_website boolean not null default false,
  website_article_id uuid,
  website_payload_hash text,
  queue_id uuid unique references public.publish_queue(id) on delete set null,
  rework_note text,
  revision bigint not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (case when jsonb_typeof(openings) = 'array'
    then jsonb_array_length(openings) <= 3
    else false end),
  check (case when opening_index is null then true
    when jsonb_typeof(openings) = 'array'
    then opening_index between 0 and 2 and opening_index < jsonb_array_length(openings)
    else false end)
);

create index post_drafts_brand_status_updated_idx on public.post_drafts(brand_id,status,updated_at desc);

create function public.post_drafts_touch() returns trigger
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

create trigger post_drafts_touch_trigger before insert or update on public.post_drafts
for each row execute function public.post_drafts_touch();

alter table public.post_drafts enable row level security;
revoke all on public.post_drafts from public, anon, authenticated;
grant select, insert, update, delete on public.post_drafts to service_role;
revoke all on function public.draft_normalize(text), public.draft_first_paragraph(text),
  public.draft_first_sentence(text), public.post_drafts_touch() from public, anon, authenticated;
grant execute on function public.draft_normalize(text), public.draft_first_paragraph(text),
  public.draft_first_sentence(text), public.post_drafts_touch() to service_role;

-- The caller has already validated copy, image, brand, and time.
-- Locks are acquired in draft -> queue order. The dispatcher locks queue rows only.
create function public.draft_queue_action(
  p_id uuid, p_revision bigint, p_action text,
  p_content text default null, p_image text default null, p_at timestamptz default null,
  p_article_id text default null, p_confirm_unknown boolean default false,
  p_draft_content text default null, p_thumb text default null,
  p_opening_index integer default null, p_also_website boolean default false
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public
as $$
declare d public.post_drafts%rowtype; q public.publish_queue%rowtype; qid uuid;
begin
  select * into d from public.post_drafts where id = p_id for update;
  if not found then raise exception 'draft_missing'; end if;
  if d.brand_id <> 'abl' then raise exception 'brand_not_supported'; end if;
  -- A repeated schedule after a lost response returns the existing pending row.
  if p_action = 'schedule' and d.queue_id is not null then
    select * into q from public.publish_queue where id = d.queue_id for update;
    if found and q.status in ('pending','sending','sent','partial') then
      return jsonb_build_object('draft',to_jsonb(d),'queue_id',q.id);
    end if;
  end if;
  if d.revision <> p_revision then raise exception 'revision_conflict'; end if;
  if p_action = 'schedule' then
    if d.queue_id is not null then
      select * into q from public.publish_queue where id = d.queue_id for update;
      if found and q.status = 'failed' and coalesce(q.error,'') like '%發送結果不明%'
        and not p_confirm_unknown then raise exception 'unknown_result'; end if;
      if found and q.status not in ('failed','cancelled') then raise exception 'queue_busy'; end if;
    end if;
    if d.status not in ('draft','rework','scheduled') then raise exception 'invalid_status'; end if;
    if p_at is null or p_at < now() + interval '5 minutes' or p_at > now() + interval '30 days'
      or coalesce(p_image,'') = '' or coalesce(p_article_id,'') = ''
      or coalesce(p_content,'') = '' then raise exception 'invalid_schedule'; end if;
    insert into public.publish_queue(brand_id,target_pages,content,image_url,article_id,source,is_test,
      scheduled_at,status,results,test_mode)
    values ('abl',array['fb_abl'],p_content,p_image,p_article_id,'manual',false,p_at,'pending','[]'::jsonb,false)
    returning id into qid;
    update public.post_drafts set status='scheduled',queue_id=qid,
      content=coalesce(p_draft_content,content),image_url=p_image,image_thumb_url=p_thumb,suggested_at=p_at,
      opening_index=p_opening_index,also_website=p_also_website
      where id=p_id returning * into d;
  elsif p_action = 'archive_unknown' then
    select * into q from public.publish_queue where id=d.queue_id for update;
    if not found or q.status <> 'failed' or coalesce(q.error,'') not like '%發送結果不明%'
      or not p_confirm_unknown or q.source <> 'manual' or q.brand_id <> 'abl'
      then raise exception 'queue_busy'; end if;
    update public.post_drafts set status='archived' where id=p_id returning * into d;
  elsif p_action in ('edit','cancel') then
    if d.status <> 'scheduled' or d.queue_id is null then raise exception 'queue_missing'; end if;
    select * into q from public.publish_queue where id=d.queue_id for update;
    if not found or q.status <> 'pending' or q.scheduled_at < now() + interval '2 minutes'
      or q.source <> 'manual' or q.brand_id <> 'abl' or q.target_pages <> array['fb_abl']
      or q.is_test then raise exception 'queue_busy'; end if;
    if p_action = 'cancel' then
      update public.publish_queue set status='cancelled',updated_at=now() where id=q.id and status='pending';
      if not found then raise exception 'queue_busy'; end if;
      update public.post_drafts set status='draft',queue_id=null where id=p_id returning * into d;
    else
      if p_at is null or p_at < now() + interval '5 minutes' or p_at > now() + interval '30 days'
        or coalesce(p_image,'')='' or coalesce(p_content,'')='' then raise exception 'invalid_schedule'; end if;
      if coalesce(p_article_id,'')='' or coalesce(length(public.draft_normalize(p_draft_content)),0)=0 then
        raise exception 'invalid_schedule';
      end if;
      update public.publish_queue set content=p_content,image_url=p_image,scheduled_at=p_at,
        article_id=p_article_id,updated_at=now()
        where id=q.id and status='pending';
      if not found then raise exception 'queue_busy'; end if;
      update public.post_drafts set content=p_draft_content,image_url=p_image,
        image_thumb_url=p_thumb,suggested_at=p_at,opening_index=p_opening_index,
        also_website=p_also_website where id=p_id returning * into d;
    end if;
  else raise exception 'invalid_action'; end if;
  return jsonb_build_object('draft',to_jsonb(d),'queue_id',d.queue_id);
end;
$$;

-- Website write and success marker are atomic. The allocated UUID survives retries.
create function public.draft_publish_website(
  p_id uuid, p_revision bigint, p_title text, p_content text, p_hash text
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public
as $$
declare d public.post_drafts%rowtype; aid uuid;
begin
  select * into d from public.post_drafts where id=p_id for update;
  if not found then raise exception 'draft_missing'; end if;
  if d.brand_id <> 'abl' or d.revision <> p_revision then raise exception 'revision_conflict'; end if;
  aid := coalesce(d.website_article_id,gen_random_uuid());
  if d.website_payload_hash is distinct from p_hash then
    insert into public.insights_articles(id,brand_id,title,content,status)
    values (aid,d.brand_id,p_title,p_content,'published')
    on conflict(id) do update set title=excluded.title,content=excluded.content,status='published';
    update public.post_drafts set website_article_id=aid,website_payload_hash=p_hash
      where id=p_id returning * into d;
  end if;
  return to_jsonb(d);
end;
$$;

revoke all on function public.draft_queue_action(uuid,bigint,text,text,text,timestamptz,text,boolean,text,text,integer,boolean),
  public.draft_publish_website(uuid,bigint,text,text,text) from public, anon, authenticated;
grant execute on function public.draft_queue_action(uuid,bigint,text,text,text,timestamptz,text,boolean,text,text,integer,boolean),
  public.draft_publish_website(uuid,bigint,text,text,text) to service_role;
commit;
