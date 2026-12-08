alter table public.post_snapshots
  add column if not exists reader_replies integer null;

alter table public.post_snapshots
  drop constraint if exists post_snapshots_platform_check;

alter table public.post_snapshots
  add constraint post_snapshots_platform_check
  check (platform in ('threads', 'instagram', 'facebook'));

insert into public.analytics_sites (site_id, label, url)
values ('insights', 'Erick Firm Insights', 'https://erickfirm.com/insights/')
on conflict (site_id) do update
set label = excluded.label, url = excluded.url;
