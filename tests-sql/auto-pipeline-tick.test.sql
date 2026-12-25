-- 僅供 scripts/test-auto-pipeline-tick.sh 建立的隔離資料庫使用。
create role anon;
create role authenticated;
create schema vault;
create schema net;
create table vault.decrypted_secrets(name text, decrypted_secret text);
create table net.requests(url text, headers jsonb, body jsonb);
create function net.http_post(url text, headers jsonb, body jsonb) returns bigint
language plpgsql as $$ begin
  insert into net.requests values (url, headers, body);
  return 1;
end $$;
create table public.auto_pipeline_jobs(id uuid primary key, status text, updated_at timestamptz, queue_id uuid, social_results jsonb);
create table public.publish_queue(id uuid primary key, status text, scheduled_at timestamptz, target_pages text[], article_id text);
create table public.social_publish_queue(id uuid primary key, job_id uuid, article_id text, brand text, platform text, status text, error text, scheduled_at timestamptz, created_at timestamptz);
insert into vault.decrypted_secrets values
  ('auto_pipeline_tick_flags_v1','{"pipeline":true,"multiplatform":true,"instagram":true}'),
  ('auto_pipeline_tick_url','http://localhost/test'), ('auto_pipeline_cron_secret','test');
\ir ../docs/sql/2026-12-25_auto_pipeline_tick_guard.sql
create function public.assert_tick(expected integer, label text) returns void
language plpgsql as $$ declare actual integer; before_count integer; after_count integer; begin
  select count(*) into before_count from net.requests;
  actual := public.tick_auto_pipeline();
  select count(*) into after_count from net.requests;
  if actual <> expected or after_count - before_count <> expected then
    raise exception '%: expected %, got %, requests %', label, expected, actual, after_count-before_count;
  end if;
end $$;
select assert_tick(0,'empty');
insert into auto_pipeline_jobs values ('00000000-0000-0000-0000-000000000001','pending',now(),null,null);
select assert_tick(1,'pending');
update auto_pipeline_jobs set status='generating';
select assert_tick(0,'active');
update auto_pipeline_jobs set updated_at=now()-interval '16 minutes';
select assert_tick(1,'stale recovery');
update auto_pipeline_jobs set status='scheduled', queue_id='00000000-0000-0000-0000-000000000002', updated_at=now();
insert into publish_queue values ('00000000-0000-0000-0000-000000000002','pending',now()+interval '1 hour',array['fb_nas'],'a');
insert into social_publish_queue values ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','a','nas','instagram','cancelled','編輯 AI 退稿',now(),now());
select assert_tick(1,'redo');
update social_publish_queue set platform='facebook';
insert into social_publish_queue values ('00000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-000000000001','a','nas','threads','cancelled','編輯 AI 退稿',now()-interval '15 days',now());
select assert_tick(1,'recent candidate selects job with older blocked platform');
delete from social_publish_queue where id='00000000-0000-0000-0000-000000000009';
update social_publish_queue set platform='instagram';
update vault.decrypted_secrets set decrypted_secret='{"pipeline":true,"multiplatform":true,"instagram":false}' where name='auto_pipeline_tick_flags_v1';
select assert_tick(0,'instagram disabled');
update vault.decrypted_secrets set decrypted_secret='{"pipeline":true,"multiplatform":true,"instagram":true}' where name='auto_pipeline_tick_flags_v1';
update auto_pipeline_jobs set social_results='{"auto_redo":["instagram"]}';
select assert_tick(0,'already redone');
update auto_pipeline_jobs set social_results=null;
update publish_queue set scheduled_at=now()+interval '35 minutes';
select assert_tick(0,'lead time boundary');
update publish_queue set scheduled_at=now()+interval '1 hour';
insert into social_publish_queue values ('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','a','nas','instagram','failed',null,now(),now());
select assert_tick(0,'live platform');
delete from social_publish_queue;
insert into social_publish_queue values
 ('00000000-0000-0000-0000-000000000005',null,'a','nas','threads','pending',null,now(),now()),
 ('00000000-0000-0000-0000-000000000006',null,'a','nas','threads','pending',null,now(),now()+interval '1 second');
select assert_tick(1,'duplicate article');
update social_publish_queue set status='sent' where id='00000000-0000-0000-0000-000000000005';
select assert_tick(1,'delivered duplicate');
update social_publish_queue set scheduled_at=now()-interval '25 hours';
select assert_tick(0,'outside pending window');
delete from social_publish_queue;
insert into social_publish_queue values
 ('00000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000001','other','nas','threads','pending',null,now(),now()),
 ('00000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-000000000001','a','nas','threads','pending',null,now(),now()+interval '1 second');
select assert_tick(1,'duplicate job');
-- 補讀上限外的 sent 不應改變去重判斷。
delete from social_publish_queue;
insert into social_publish_queue
select ('00000000-0000-0000-0000-' || lpad(to_hex(i),12,'0'))::uuid,
  '00000000-0000-0000-0000-000000000001', null, 'nas', 'threads',
  case when i=1 then 'pending' when i=1001 then 'sent' else 'failed' end,
  null, now(), now()
from generate_series(1,1001) i;
select assert_tick(0,'dedupe lookup limit');
update social_publish_queue set status='sent' where id='00000000-0000-0000-0000-000000000002';
select assert_tick(1,'dedupe delivered within limit');
update vault.decrypted_secrets set decrypted_secret='{"pipeline":false,"multiplatform":true,"instagram":true}' where name='auto_pipeline_tick_flags_v1';
select assert_tick(0,'pipeline disabled');
delete from vault.decrypted_secrets where name='auto_pipeline_tick_flags_v1';
select assert_tick(1,'missing flags fallback');
\ir ../docs/sql/2026-12-25_auto_pipeline_tick_rollback.sql
select assert_tick(1,'rollback');
