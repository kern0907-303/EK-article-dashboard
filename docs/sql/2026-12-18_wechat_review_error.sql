-- 和频共振服务号：独立保存去 AI 味审稿失败原因。
-- 只供人工审查后执行，本次 PR 不自动执行 SQL。
alter table public.wechat_articles
  add column if not exists review_error text;
