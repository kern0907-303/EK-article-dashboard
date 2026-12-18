-- 回滚 2026-12-18_wechat_articles_brief.sql（只供人工审查后执行）。
drop index if exists public.wechat_articles_series_no_idx;
alter table public.wechat_articles drop constraint if exists wechat_articles_review_status_check;
alter table public.wechat_articles
  drop column if exists brief,
  drop column if exists series,
  drop column if exists series_no,
  drop column if exists original_body,
  drop column if exists review_changes,
  drop column if exists review_status;
