-- Review agent writes one row per review and links it to its Meko trace and report (applied 2026-12-24).
alter table onecontext.reviews
  add column if not exists meko_conversation_id text,
  add column if not exists artifact_hash text,
  add column if not exists previous_artifact_hash text,
  add column if not exists violations int,
  add column if not exists model text;
create index if not exists reviews_pr_created on onecontext.reviews (pr_number, created_at desc);

-- A learning is logged once per Meko memory; promote/keep updates the same row.
alter table onecontext.learnings_log
  add column if not exists pr_number int,
  add column if not exists created_at timestamptz not null default now();
create unique index if not exists learnings_log_memory on onecontext.learnings_log (meko_memory_id);

-- Aggregated, text-free view for the public dashboard.
create or replace view onecontext.v_learning_cycle with (security_invoker = false) as
select
  (select count(*) from onecontext.reviews)::int                                      as reviews,
  (select count(*) from onecontext.reviews where previous_artifact_hash is not null)::int as reviews_with_history,
  (select count(*) from onecontext.learnings_log where status = 'pending')::int        as pending,
  (select count(*) from onecontext.learnings_log where status = 'promoted')::int       as promoted,
  (select count(*) from onecontext.learnings_log where status = 'private')::int        as private;

grant select on onecontext.v_learning_cycle to onecontext_app;
