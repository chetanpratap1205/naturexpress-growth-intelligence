-- NatureXpress Relationship Intelligence (NRI) — Steps 3, 5 & 6 Migration
-- 1. Step 3: service_role-only job claiming RPC for unattended cron processing.
-- 2. Step 5: 'research_contact' job type + contact_research table (strict provenance).
-- 3. Step 6: campaigns table + campaign tracking columns on processing_jobs & outreach_drafts.
-- Safe to run multiple times (idempotent).

-- ============================================================
-- 1. Allow 'research_contact' in processing_jobs.job_type
-- ============================================================
alter table public.processing_jobs
  drop constraint if exists processing_jobs_job_type_check;

alter table public.processing_jobs
  add constraint processing_jobs_job_type_check check (job_type in (
    'analyze_contact',
    'generate_draft',
    'analyze_conversation',
    'scan_duplicates',
    'refresh_score',
    'daily_priority_refresh',
    'research_contact'
  ));

-- ============================================================
-- 2. Step 3: Unattended Cron RPC (service_role ONLY)
-- ============================================================
create or replace function public.claim_processing_jobs_for_user(
  p_user_id uuid,
  p_worker_id text,
  p_limit integer default 5,
  p_stale_minutes integer default 5
)
returns setof public.processing_jobs
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Recover stale locked jobs for this user first
  update public.processing_jobs
  set status = case when attempts >= max_attempts then 'DEAD_LETTER' else 'PENDING' end,
      locked_by = null,
      locked_at = null,
      last_error = coalesce(last_error, '') || ' [Recovered from stale lock]',
      updated_at = timezone('utc', now())
  where user_id = p_user_id
    and status = 'PROCESSING'
    and locked_at < timezone('utc', now()) - make_interval(mins => p_stale_minutes);

  return query
  with candidate as (
    select id
    from public.processing_jobs
    where user_id = p_user_id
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

revoke all on function public.claim_processing_jobs_for_user(uuid, text, integer, integer) from public;
revoke all on function public.claim_processing_jobs_for_user(uuid, text, integer, integer) from anon;
revoke all on function public.claim_processing_jobs_for_user(uuid, text, integer, integer) from authenticated;
grant execute on function public.claim_processing_jobs_for_user(uuid, text, integer, integer) to service_role;

-- ============================================================
-- 3. Step 5: Selective Public Contact Research table
-- ============================================================
alter table public.contacts
  add column if not exists last_researched_at timestamptz;

create table if not exists public.contact_research (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  source_mode text not null default 'gemini_google_search' check (source_mode in (
    'gemini_google_search',
    'user_supplied',
    'company_website',
    'authorized_api'
  )),
  company_summary text,
  industry text,
  business_model text,
  location text,
  current_role_note text,
  decision_maker_signal text,
  naturexpress_relevance text,
  recent_developments jsonb not null default '[]'::jsonb,
  recommended_angle text,
  findings jsonb not null default '[]'::jsonb,
  missing_information jsonb not null default '[]'::jsonb,
  insufficient_info boolean not null default false,
  confidence_level text not null default 'Low' check (confidence_level in ('High', 'Medium', 'Low')),
  ai_provider text,
  ai_model text,
  prompt_version text,
  researched_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_contact_research_user_contact
  on public.contact_research (user_id, contact_id, researched_at desc);

-- ============================================================
-- 4. Step 6: Pilot Campaigns & Outcome Tracking
-- ============================================================
create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  product_focus text not null check (product_focus in (
    'Doctor Diary',
    'TaxoBrain',
    'EUDR Compliance',
    'Investment',
    'Strategic Partnerships'
  )),
  target_audience text,
  location text,
  min_score_threshold integer not null default 50 check (min_score_threshold between 0 and 100),
  daily_research_limit integer not null default 25 check (daily_research_limit between 0 and 200),
  daily_draft_limit integer not null default 25 check (daily_draft_limit between 1 and 200),
  status text not null default 'DRAFT' check (status in (
    'DRAFT',
    'ACTIVE',
    'PAUSED',
    'COMPLETED'
  )),
  selected_contact_ids uuid[] not null default '{}',
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_campaigns_user_status
  on public.campaigns (user_id, status, created_at desc);

alter table public.processing_jobs
  add column if not exists campaign_id uuid references public.campaigns(id) on delete set null;

alter table public.outreach_drafts
  add column if not exists campaign_id uuid references public.campaigns(id) on delete set null,
  add column if not exists campaign_label text;

create index if not exists idx_drafts_user_campaign
  on public.outreach_drafts (user_id, campaign_id)
  where campaign_id is not null;

-- Triggers & RLS for contact_research and campaigns
do $$
declare
  t text;
begin
  foreach t in array array['contact_research', 'campaigns'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.handle_updated_at()', t, t);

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
