begin;
-- Validation uses CASE to avoid evaluating array functions on non-arrays.
create function public.desk_valid_extra_images(v jsonb, objects boolean) returns boolean
language sql immutable strict set search_path = pg_catalog
as $$
  select case when jsonb_typeof(v) <> 'array' then false
    when jsonb_array_length(v)>3 then false
    else not exists (
      select 1 from jsonb_array_elements(v) e
      where case when objects then
        jsonb_typeof(e) is distinct from 'object'
        or jsonb_typeof(e->'url') is distinct from 'string'
        or jsonb_typeof(e->'thumb') is distinct from 'string'
        or coalesce(e->>'url','') !~ '^https://[^[:space:]/]+/[^[:space:]]+$'
        or coalesce(e->>'thumb','') !~ '^https://[^[:space:]/]+/[^[:space:]]+$'
      else jsonb_typeof(e) is distinct from 'string'
        or coalesce(e#>>'{}','') !~ '^https://[^[:space:]/]+/[^[:space:]]+$'
      end
    ) end
$$;
alter table public.publish_queue add column extra_image_urls jsonb
  check (extra_image_urls is null or (public.desk_valid_extra_images(extra_image_urls,false) and jsonb_array_length(extra_image_urls)>=1));
alter table public.post_drafts add column extra_images jsonb not null default '[]'::jsonb
  check (public.desk_valid_extra_images(extra_images,true));
revoke all on function public.desk_valid_extra_images(jsonb,boolean) from public,anon,authenticated;
grant execute on function public.desk_valid_extra_images(jsonb,boolean) to service_role;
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
         new.also_website,new.status,new.rework_note,new.threads_content,new.threads_at,new.also_threads,new.extra_images)
    is distinct from
     row(old.content,old.openings,old.opening_index,old.image_url,old.suggested_at,
         old.also_website,old.status,old.rework_note,old.threads_content,old.threads_at,old.also_threads,old.extra_images) then
    new.revision := old.revision + 1;
  else
    new.revision := old.revision;
  end if;
  return new;
end;
$$;

drop function public.draft_desk_action(uuid,bigint,text,text,text,timestamptz,text,boolean,text,text,integer,boolean,text,timestamptz,boolean,boolean);
create function public.draft_desk_action(
  p_id uuid, p_revision bigint, p_action text,
  p_content text default null, p_image text default null, p_at timestamptz default null,
  p_article_id text default null, p_confirm_unknown boolean default false,
  p_draft_content text default null, p_thumb text default null,
  p_opening_index integer default null, p_also_website boolean default false,
  p_threads_content text default null, p_threads_at timestamptz default null,
  p_also_threads boolean default false, p_confirm_threads_unknown boolean default false,
  p_extra_images jsonb default null
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public
as $$
declare
  d public.post_drafts%rowtype;
  f public.publish_queue%rowtype;
  t public.social_publish_queue%rowtype;
  has_t boolean := false;
  tid uuid;
  fb_at timestamptz;
  article text := 'manual-abl-dialogue-' || p_id::text;
  body text := public.draft_normalize(coalesce(p_threads_content,''));
  joint boolean := p_action in ('schedule','edit','cancel');
  want_threads boolean;
begin
  if p_extra_images is not null and not public.desk_valid_extra_images(p_extra_images, true) then
    raise exception 'invalid_extra_images';
  end if;
  if p_action not in ('schedule','edit','cancel','archive_unknown','threads_schedule','threads_edit','threads_cancel') then
    raise exception 'invalid_action';
  end if;
  select * into d from public.post_drafts where id=p_id for update;
  if not found or d.brand_id <> 'abl' then raise exception 'draft_missing'; end if;
  if d.queue_id is not null then
    select * into f from public.publish_queue where id=d.queue_id for update;
    if not found or f.brand_id <> 'abl' then raise exception 'queue_busy'; end if;
  end if;
  if d.social_queue_id is not null then
    select * into t from public.social_publish_queue where id=d.social_queue_id for update;
    has_t := found;
    if has_t and (t.platform <> 'threads' or t.brand <> 'abl' or t.article_id is distinct from article) then
      raise exception 'queue_busy';
    end if;
  end if;
  -- Lost response retries must return the already committed result.
  if p_action='schedule' and d.status='scheduled' and f.status in ('pending','sending','sent','partial') then
    return jsonb_build_object('draft',to_jsonb(d),'queue_id',d.queue_id);
  end if;
  if p_action='threads_schedule' and has_t and t.status in ('pending','sending','sent') then
    return jsonb_build_object('draft',to_jsonb(d),'queue_id',d.queue_id);
  end if;
  if d.revision is distinct from p_revision then raise exception 'revision_conflict'; end if;
  if p_action='archive_unknown' then
    return public.draft_queue_action(p_id,p_revision,p_action,p_confirm_unknown=>p_confirm_unknown);
  end if;
  if p_action in ('threads_schedule','threads_edit','threads_cancel') and
     (d.status <> 'scheduled' or d.queue_id is null or f.status not in ('pending','sending','sent','partial','failed')) then
    raise exception 'queue_busy';
  end if;
  want_threads := (p_action in ('schedule','edit') and p_also_threads and body <> '')
    or p_action in ('threads_schedule','threads_edit');
  if p_action='threads_cancel' and has_t and t.status not in ('pending','cancelled') then
    raise exception 'queue_busy';
  end if;
  if (p_action='cancel' or p_action='threads_cancel' or (p_action in ('schedule','edit') and not want_threads))
     and has_t and t.status='sending' then raise exception 'queue_busy'; end if;
  if (p_action='cancel' or p_action='threads_cancel' or (p_action in ('schedule','edit') and not want_threads))
     and has_t and t.status='pending' and t.scheduled_at < now()+interval '2 minutes' then
    raise exception 'queue_busy';
  end if;
  if want_threads then
    fb_at := case when p_action in ('schedule','edit') then p_at else f.scheduled_at end;
    if body='' or char_length(body)>480 or position('【首則留言】' in body)>0
       or body ~* '(https?://|www[.]|[[:alnum:]_-]+[.][[:alpha:]]{2,}([/:?#[:space:]]|$))' then
      raise exception 'invalid_threads';
    end if;
    -- Sent/sending entries are never duplicated or changed by a Facebook action.
    if not has_t or t.status not in ('pending','sending','sent') or p_action='threads_edit'
       or (t.status='pending' and p_action in ('schedule','edit')) then
      if p_threads_at is null or p_threads_at < now()+interval '5 minutes'
        or p_threads_at > now()+interval '30 days' or fb_at is null or p_threads_at <= fb_at then
        raise exception 'invalid_threads_schedule';
      end if;
    end if;
    if has_t and t.status='failed' and coalesce(t.error,'') like '%發送結果不明%'
      and not p_confirm_threads_unknown then raise exception 'threads_unknown_result'; end if;
    if p_action='threads_edit' and (not has_t or t.status<>'pending'
       or t.scheduled_at < now()+interval '2 minutes') then raise exception 'queue_busy'; end if;
  end if;
  if p_action in ('schedule','edit','cancel') then
    perform public.draft_queue_action(p_id,p_revision,p_action,p_content,p_image,p_at,
      p_article_id,p_confirm_unknown,p_draft_content,p_thumb,p_opening_index,p_also_website);
    select * into d from public.post_drafts where id=p_id;
    if p_action in ('schedule','edit') then
      if p_extra_images is not null then
        update public.post_drafts set extra_images=p_extra_images where id=p_id;
      end if;
      -- Copy the current draft images even when an older caller omits the parameter.
      select * into d from public.post_drafts where id=p_id;
      update public.publish_queue set extra_image_urls=(
        select case when count(*)=0 then null else jsonb_agg(e->'url' order by ord) end
        from jsonb_array_elements(d.extra_images) with ordinality as x(e,ord)
      ) where id=d.queue_id and status='pending';
    end if;
  end if;
  if want_threads then
    if has_t and t.status='pending' and p_action in ('schedule','edit','threads_edit') then
      if t.scheduled_at < now()+interval '2 minutes' then raise exception 'queue_busy'; end if;
      update public.social_publish_queue set content=body,scheduled_at=p_threads_at,updated_at=now()
        where id=t.id and status='pending';
    elsif not has_t or t.status in ('failed','cancelled') then
      insert into public.social_publish_queue(platform,brand,content,image_url,article_id,scheduled_at,status)
        values ('threads','abl',body,null,article,p_threads_at,'pending') returning id into tid;
      update public.post_drafts set social_queue_id=tid where id=p_id;
    end if;
  elsif p_action in ('cancel','threads_cancel','schedule','edit')
    and has_t and t.status='pending' then
    update public.social_publish_queue set status='cancelled',updated_at=now() where id=t.id and status='pending';
    update public.post_drafts set social_queue_id=null,
      also_threads=case when p_action='threads_cancel' then false else also_threads end where id=p_id;
  end if;
  if p_action in ('schedule','edit','threads_schedule','threads_edit') then
    update public.post_drafts set threads_content=nullif(body,''),threads_at=p_threads_at,
      also_threads=p_also_threads where id=p_id;
  end if;
  select * into d from public.post_drafts where id=p_id;
  return jsonb_build_object('draft',to_jsonb(d),'queue_id',d.queue_id);
end;
$$;
revoke all on function public.draft_desk_action(uuid,bigint,text,text,text,timestamptz,text,boolean,text,text,integer,boolean,text,timestamptz,boolean,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.draft_desk_action(uuid,bigint,text,text,text,timestamptz,text,boolean,text,text,integer,boolean,text,timestamptz,boolean,boolean,jsonb) to service_role;
commit;
