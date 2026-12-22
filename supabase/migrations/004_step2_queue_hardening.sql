-- NatureXpress Relationship Intelligence (NRI) — Step 2 Queue Hardening Migration
-- Fixes automatic retry claiming for FAILED jobs with remaining attempts and adds
-- a partial composite index matching claim_processing_jobs.
-- Safe to run multiple times (idempotent).

create index if not exists idx_jobs_user_claimable
  on public.processing_jobs (user_id, priority desc, created_at asc, run_after asc)
  where status in ('PENDING', 'FAILED');

create or replace function public.claim_processing_jobs(
  p_worker_id text,
  p_limit integer default 5,
  p_stale_minutes integer default 5
)
returns setof public.processing_jobs
language plpgsql
security invoker
as $$
begin
  -- 1. Recover stale locked jobs first
  update public.processing_jobs
  set status = case when attempts >= max_attempts then 'DEAD_LETTER' else 'PENDING' end,
      locked_by = null,
      locked_at = null,
      last_error = coalesce(last_error, '') || ' [Recovered from stale lock]',
      updated_at = timezone('utc', now())
  where user_id = auth.uid()
    and status = 'PROCESSING'
    and locked_at < timezone('utc', now()) - make_interval(mins => p_stale_minutes);

  -- 2. Claim PENDING jobs and retryable FAILED jobs whose backoff window elapsed
  return query
  with candidate as (
    select id
    from public.processing_jobs
    where user_id = auth.uid()
      and (
        status = 'PENDING'
        or (status = 'FAILED' and attempts < max_attempts)
      )
      and run_after <= timezone('utc', now())
    order by priority desc, created_at asc
    limit greatest(1, least(p_limit, 25))
    for update skip locked
  )
  update public.processing_jobs j
  set status = 'PROCESSING',
      locked_by = p_worker_id,
      locked_at = timezone('utc', now()),
      started_at = coalesce(j.started_at, timezone('utc', now())),
      attempts = j.attempts + 1,
      updated_at = timezone('utc', now())
  from candidate c
  where j.id = c.id
  returning j.*;
end;
$$;
