-- 和频共振系列文章四栏与专用去 AI 味审稿欄位。
-- 只供人工審查後執行，本次 PR 不自動執行 SQL。
alter table public.wechat_articles
  add column if not exists brief jsonb,
  add column if not exists series text,
  add column if not exists series_no integer,
  add column if not exists original_body jsonb,
  add column if not exists review_changes jsonb not null default '[]'::jsonb,
  add column if not exists review_status text;

alter table public.wechat_articles drop constraint if exists wechat_articles_review_status_check;
alter table public.wechat_articles add constraint wechat_articles_review_status_check
  check (review_status in ('成功', '失敗', '無效'));

create unique index if not exists wechat_articles_series_no_idx
  on public.wechat_articles (series, series_no) where archived = false and series is not null and series_no is not null;
