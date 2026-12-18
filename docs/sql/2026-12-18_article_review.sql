-- 文章生成後去 AI 味審稿的可追溯欄位。
-- 只新增欄位，不改動既有草稿、排程或發布資料。
alter table public.auto_pipeline_jobs
  add column if not exists original_text text,
  add column if not exists review_changes jsonb not null default '[]'::jsonb,
  add column if not exists review_needs_confirm jsonb not null default '[]'::jsonb,
  add column if not exists review_status text;

alter table public.auto_pipeline_jobs
  drop constraint if exists auto_pipeline_jobs_review_status_check;

alter table public.auto_pipeline_jobs
  add constraint auto_pipeline_jobs_review_status_check
  check (review_status in ('成功', '失敗', '無效'));

comment on column public.auto_pipeline_jobs.original_text is '去 AI 味審稿前的 FB 原文';
comment on column public.auto_pipeline_jobs.review_changes is '去 AI 味審稿逐條修改紀錄';
comment on column public.auto_pipeline_jobs.review_needs_confirm is '審稿移出的待確認事項';
comment on column public.auto_pipeline_jobs.review_status is '去 AI 味審稿狀態：成功、失敗、無效';
