-- 回滚 2026-12-18_wechat_review_error.sql（只供人工审查后执行）。
alter table public.wechat_articles drop column if exists review_error;
