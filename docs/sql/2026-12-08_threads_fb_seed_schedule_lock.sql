-- Prevent concurrent daily runs from exceeding the per-brand weekly seed limit.
create or replace function public.schedule_threads_fb_seed(
  p_seed_id uuid,
  p_target_page text,
  p_scheduled_at timestamptz
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  seed public.threads_fb_seed_drafts%rowtype;
  v_queue_id uuid;
  v_week_start timestamptz;
  v_week_end timestamptz;
begin
  select * into seed from public.threads_fb_seed_drafts where id = p_seed_id for update;
  if not found or seed.status <> 'draft' or seed.is_test or seed.draft_content is null or length(trim(seed.draft_content)) = 0 then
    return null;
  end if;
  if p_target_page not in ('fb_nas', 'fb_abl', 'fb_i8') or p_scheduled_at < now() + interval '30 minutes' then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtext(seed.brand)::bigint);
  if exists (
    select 1 from public.publish_queue q
     where q.brand_id = seed.brand and q.status = 'pending'
       and coalesce(q.is_test, false) = false and q.source <> 'threads_seed'
  ) then
    return null;
  end if;

  v_week_start := date_trunc('week', p_scheduled_at at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
  v_week_end := v_week_start + interval '7 days';
  if (
    select count(*) from public.threads_fb_seed_drafts d
     where d.brand = seed.brand and d.status in ('scheduled', 'sent') and d.scheduled_at >= v_week_start and d.scheduled_at < v_week_end
  ) >= 3 then
    return null;
  end if;

  insert into public.publish_queue (
    brand_id, target_pages, content, image_url, article_id, source, is_test,
    scheduled_at, status, results, test_mode, created_at, updated_at
  ) values (
    seed.brand, array[p_target_page], seed.draft_content, null, null, 'threads_seed', false,
    p_scheduled_at, 'pending', '[]'::jsonb, false, now(), now()
  ) returning id into v_queue_id;

  update public.threads_fb_seed_drafts
     set status = 'scheduled', fb_queue_id = v_queue_id, scheduled_at = p_scheduled_at, updated_at = now()
   where id = seed.id;
  return v_queue_id;
end;
$$;

revoke all on function public.schedule_threads_fb_seed(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.schedule_threads_fb_seed(uuid, text, timestamptz) to service_role;
