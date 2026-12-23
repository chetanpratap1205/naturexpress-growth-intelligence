-- NatureXpress Relationship Intelligence (NRI) — Step 6: Vertical Sales Intelligence Migration
-- 1. Adds structured conversion strategy, angle attribution, and multi-channel drafts to outreach_drafts.
-- 2. Adds industry_triggers table with RLS for verified, dated regulatory & market triggers.
-- Safe to run multiple times (idempotent).

-- ============================================================
-- 1. Outreach draft intelligence columns (angle outcome tracking)
-- ============================================================
alter table public.outreach_drafts
  add column if not exists angle_id text,
  add column if not exists persuasion_dimension text,
  add column if not exists conversion_strategy jsonb,
  add column if not exists channel_drafts jsonb;

create index if not exists idx_outreach_drafts_user_angle
  on public.outreach_drafts (user_id, angle_id)
  where angle_id is not null;

-- ============================================================
-- 2. Verified industry triggers table (RLS enforced)
-- ============================================================
create table if not exists public.industry_triggers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  vertical text not null check (vertical in ('taxobrain', 'doctor-diary', 'eudr-compliance', 'investment')),
  title text not null,
  summary text not null,
  persuasion_dimension text not null check (persuasion_dimension in (
    'financial_pain',
    'risk_exposure',
    'opportunity_cost',
    'competitive_pressure',
    'regulatory_urgency',
    'status_quo_cost',
    'desired_future'
  )),
  effective_date date,
  source_url text,
  safe_framing_rule text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.industry_triggers enable row level security;

drop policy if exists industry_triggers_owner_all on public.industry_triggers;
create policy industry_triggers_owner_all
  on public.industry_triggers
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_industry_triggers_user_vertical
  on public.industry_triggers (user_id, vertical)
  where is_active = true;
