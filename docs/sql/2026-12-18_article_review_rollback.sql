alter table public.auto_pipeline_jobs
  drop constraint if exists auto_pipeline_jobs_review_status_check;

alter table public.auto_pipeline_jobs
  drop column if exists original_text,
  drop column if exists review_changes,
  drop column if exists review_needs_confirm,
  drop column if exists review_status;
