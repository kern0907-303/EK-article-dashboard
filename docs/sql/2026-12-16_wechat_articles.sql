-- 和频共振服务号：文章、封面與內文圖的草稿資料。
-- 本檔只供人工審查後在 Supabase 執行；本次 PR 不會自動執行 SQL。
create table if not exists public.wechat_articles (
  id uuid primary key default gen_random_uuid(),
  topic text not null default '',
  title text not null default '',
  digest text not null default '',
  body jsonb not null default '[]'::jsonb,
  cover_url text,
  cover_prompt text,
  planned_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'sending', 'in_draft_box', 'failed', 'unknown')),
  guard_result jsonb,
  draft_media_id text,
  draft_sent_at timestamptz,
  push_started_at timestamptz,
  last_error text,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.wechat_articles enable row level security;
revoke all on table public.wechat_articles from anon, authenticated;
grant all on table public.wechat_articles to service_role;

create index if not exists wechat_articles_active_updated_idx
  on public.wechat_articles (archived, updated_at desc);

create index if not exists wechat_articles_status_idx
  on public.wechat_articles (status, updated_at desc);
