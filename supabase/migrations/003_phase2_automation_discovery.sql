-- NatureXpress Relationship Intelligence (NRI) — Phase 2 Migration
-- Adds durable background processing queue, automation settings,
-- 5-product opportunity matching columns, enriched outreach & conversation intelligence columns,
-- and compliant Target Account Discovery table.
-- Safe to run multiple times (idempotent).

-- 1. Durable background job queue (Supabase-backed with atomic locking RPC)
create table if not exists public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete cascade,
  job_type text not null check (job_type in (
    'analyze_contact',
    'generate_draft',
    'analyze_conversation',
    'scan_duplicates',
    'refresh_score',
    'daily_priority_refresh'
  )),
  idempotency_key text not null,
  status text not null default 'PENDING' check (status in (
    'PENDING',
    'PROCESSING',
    'COMPLETED',
    'FAILED',
    'CANCELLED',
    'DEAD_LETTER'
  )),
  priority integer not null default 50 check (priority between 0 and 100),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  locked_by text,
  locked_at timestamptz,
  run_after timestamptz not null default timezone('utc', now()),
  started_at timestamptz,
  completed_at timestamptz,
  last_error text,
  error_history jsonb not null default '[]'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  result_summary jsonb,
  batch_id text,
  ai_provider text,
  ai_model text,
  tokens_used integer,
  estimated_cost_usd numeric(12,6),
  duration_ms integer,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, idempotency_key)
);

create index if not exists idx_jobs_user_status_run
  on public.processing_jobs (user_id, status, priority desc, run_after asc);
create index if not exists idx_jobs_contact
  on public.processing_jobs (contact_id);
create index if not exists idx_jobs_locked
  on public.processing_jobs (status, locked_at)
  where status = 'PROCESSING';

-- 2. Automation control settings (per-user)
create table if not exists public.automation_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  is_paused boolean not null default false,
  auto_analyze_on_import boolean not null default true,
  auto_draft_high_priority boolean not null default true,
  auto_dedupe_on_import boolean not null default true,
  auto_followup_suggestions boolean not null default true,
  daily_priority_refresh boolean not null default true,
  strict_ai_mode boolean not null default true,
  batch_size integer not null default 5 check (batch_size between 1 and 25),
  concurrency integer not null default 2 check (concurrency between 1 and 5),
  max_jobs_per_minute integer not null default 12 check (max_jobs_per_minute between 1 and 60),
  daily_ai_cost_limit_usd numeric(10,4) not null default 2.0000,
  last_run_at timestamptz,
  last_run_summary jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 3. Target Account Discovery (compliant public/authorized/user-supplied research)
create table if not exists public.target_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_name text not null,
  normalized_name text not null,
  product_focus text not null check (product_focus in (
    'Doctor Diary',
    'TaxoBrain',
    'EUDR Compliance',
    'Investment',
    'Strategic Partnerships'
  )),
  industry text,
  geography text,
  business_type text,
  desired_designation text,
  website text,
  public_contact_info text,
  target_roles jsonb not null default '[]'::jsonb,
  source_type text not null default 'user_supplied' check (source_type in (
    'public_directory',
    'company_website',
    'authorized_api',
    'user_supplied',
    'ai_research_grounded'
  )),
  source_url text,
  sourced_facts jsonb not null default '{}'::jsonb,
  inferred_notes jsonb not null default '{}'::jsonb,
  unverified_gaps jsonb not null default '[]'::jsonb,
  existing_contact_ids uuid[] not null default '{}',
  research_status text not null default 'IDENTIFIED' check (research_status in (
    'IDENTIFIED',
    'VERIFIED',
    'CONTACT_LINKED',
    'ARCHIVED'
  )),
  confidence text not null default 'Low' check (research_status is not null and confidence in ('High', 'Medium', 'Low')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, normalized_name, product_focus)
);

create index if not exists idx_target_accounts_user_product
  on public.target_accounts (user_id, product_focus);

-- 4. Phase 2 column additions to existing tables
alter table public.contacts
  add column if not exists processing_status text default 'IDLE',
  add column if not exists missing_fields text[] not null default '{}',
  add column if not exists verified_facts jsonb not null default '{}'::jsonb,
  add column if not exists inferred_facts jsonb not null default '{}'::jsonb,
  add column if not exists last_analyzed_at timestamptz,
  add column if not exists ready_for_review_at timestamptz;

alter table public.opportunity_scores
  add column if not exists product_matches jsonb not null default '[]'::jsonb,
  add column if not exists confidence_level text default 'Low',
  add column if not exists insufficient_info boolean not null default false,
  add column if not exists is_fallback boolean not null default false;

alter table public.outreach_drafts
  add column if not exists supporting_evidence jsonb not null default '[]'::jsonb,
  add column if not exists potential_objection text,
  add column if not exists suggested_next_step text,
  add column if not exists is_fallback boolean not null default false;

alter table public.conversations
  add column if not exists response_category text,
  add column if not exists what_they_mean text,
  add column if not exists what_not_to_say jsonb not null default '[]'::jsonb,
  add column if not exists follow_up_timing text,
  add column if not exists polite_only_warning boolean not null default false;

alter table public.ai_analysis_logs
  add column if not exists job_id uuid references public.processing_jobs(id) on delete set null,
  add column if not exists input_tokens_actual integer,
  add column if not exists output_tokens_actual integer,
  add column if not exists thought_tokens_actual integer,
  add column if not exists usage_source text default 'estimated';

-- 5. Triggers for updated_at
do $$
declare
  t text;
begin
  foreach t in array array['processing_jobs', 'automation_settings', 'target_accounts'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.handle_updated_at()', t, t);
  end loop;
end $$;

-- 6. Row Level Security for new tables
do $$
declare
  t text;
begin
  foreach t in array array['processing_jobs', 'automation_settings', 'target_accounts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I_owner_select on public.%I', t, t);
    execute format('drop policy if exists %I_owner_insert on public.%I', t, t);
    execute format('drop policy if exists %I_owner_update on public.%I', t, t);
    execute format('drop policy if exists %I_owner_delete on public.%I', t, t);
    execute format('create policy %I_owner_select on public.%I for select using (auth.uid() = user_id)', t, t);
    execute format('create policy %I_owner_insert on public.%I for insert with check (auth.uid() = user_id)', t, t);
    execute format('create policy %I_owner_update on public.%I for update using (auth.uid() = user_id) with check (auth.uid() = user_id)', t, t);
    execute format('create policy %I_owner_delete on public.%I for delete using (auth.uid() = user_id)', t, t);
  end loop;
end $$;

-- 7. Atomic job claiming RPC (prevents duplicate execution under concurrent workers)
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
  -- Recover stale locked jobs first
  update public.processing_jobs
  set status = case when attempts >= max_attempts then 'DEAD_LETTER' else 'PENDING' end,
      locked_by = null,
      locked_at = null,
      last_error = coalesce(last_error, '') || ' [Recovered from stale lock]'
  where user_id = auth.uid()
    and status = 'PROCESSING'
    and locked_at < timezone('utc', now()) - make_interval(mins => p_stale_minutes);

  return query
  with candidate as (
    select id
    from public.processing_jobs
    where user_id = auth.uid()
      and status = 'PENDING'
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
