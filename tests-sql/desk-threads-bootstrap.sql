-- Isolated PostgreSQL test database only. No production connection.
create role anon;
create role authenticated;
create role service_role;
create table public.publish_queue (
  id uuid primary key default gen_random_uuid(), brand_id text not null,
  target_pages text[] not null, content text not null, image_url text, article_id text,
  source text, is_test boolean default false, scheduled_at timestamptz not null,
  status text not null, results jsonb, test_mode boolean, error text, updated_at timestamptz default now()
);
create table public.social_publish_queue (
  id uuid primary key default gen_random_uuid(), platform text not null, brand text not null,
  content text not null, image_url text, article_id text, scheduled_at timestamptz not null,
  status text not null, error text, post_url text, updated_at timestamptz default now()
);
create table public.insights_articles (id uuid primary key, brand_id text, title text, content text, status text);
grant select,insert,update,delete on public.publish_queue,public.social_publish_queue,public.insights_articles to service_role;
