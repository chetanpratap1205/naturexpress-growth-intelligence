-- NatureXpress Relationship Intelligence (NRI)
-- Complete normalized PostgreSQL schema for Supabase with Row Level Security (RLS)
-- Apply via Supabase CLI (`supabase db push`) or Supabase SQL Editor.

create extension if not exists "pgcrypto";

-- Helper: updated_at trigger
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- 1. user_preferences
create table if not exists public.user_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  founder_name text not null default 'Founder, NatureXpress',
  company_name text not null default 'NatureXpress',
  founder_bio text default '',
  default_language text not null default 'en' check (default_language in ('en', 'hinglish')),
  ai_provider text not null default 'gemini' check (ai_provider in ('gemini', 'openai', 'rules_baseline')),
  gemini_model text not null default 'gemini-4-hydrogen',
  openai_model text not null default 'gpt-4o-mini',
  signature_line text default '',
  daily_outreach_target integer not null default 15 check (daily_outreach_target between 1 and 100),
  require_explicit_approval boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 2. products
create table if not exists public.products (
  id text primary key,
  user_id uuid references auth.users(id) on delete cascade,
  slug text not null,
  name text not null,
  domain text,
  tagline text not null,
  description text not null,
  target_audience text[] not null default '{}',
  objectives text[] not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 3. companies
create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  normalized_name text not null,
  industry text,
  website text,
  location text,
  size_band text,
  description text,
  data_source text not null default 'manual' check (data_source in ('linkedin_export', 'csv_upload', 'manual', 'authorized_api', 'ai_inferred')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, normalized_name)
);

-- 4. contacts
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_id uuid references public.companies(id) on delete set null,
  full_name text not null,
  first_name text,
  last_name text,
  linkedin_url text,
  normalized_linkedin_url text,
  email text,
  normalized_email text,
  current_designation text,
  company_name text,
  industry text,
  location text,
  professional_background text,
  seniority text check (seniority is null or seniority in ('C-Suite / Founder', 'Partner / Director', 'VP / Head', 'Manager / Lead', 'Individual Contributor', 'Advisor / Investor', 'Unknown')),
  relevant_experience text,
  decision_making_authority text,
  business_category text,
  potential_business_relevance text,
  relationship_context text,
  connected_on date,
  last_interaction_date date,
  existing_conversation_notes text,
  workflow_status text not null default 'NEW' check (workflow_status in (
    'NEW',
    'ANALYZED',
    'MESSAGE_READY',
    'APPROVED',
    'MANUALLY_SENT',
    'REPLIED',
    'QUALIFIED',
    'CONVERTED',
    'NOT_INTERESTED'
  )),
  data_source text not null default 'manual' check (data_source in ('linkedin_export', 'csv_upload', 'manual', 'authorized_api')),
  field_provenance jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}',
  is_investor boolean not null default false,
  is_duplicate boolean not null default false,
  duplicate_of_id uuid references public.contacts(id) on delete set null,
  meeting_scheduled boolean not null default false,
  deal_value_inr numeric(14,2),
  archived_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists idx_contacts_dedupe_linkedin
  on public.contacts (user_id, normalized_linkedin_url)
  where normalized_linkedin_url is not null and archived_at is null;

create unique index if not exists idx_contacts_dedupe_email
  on public.contacts (user_id, normalized_email)
  where normalized_email is not null and archived_at is null;

create index if not exists idx_contacts_user_status on public.contacts (user_id, workflow_status);
create index if not exists idx_contacts_user_location on public.contacts (user_id, location);
create index if not exists idx_contacts_user_industry on public.contacts (user_id, industry);
create index if not exists idx_contacts_user_created on public.contacts (user_id, created_at desc);

-- 5. contact_classifications (multi-category)
create table if not exists public.contact_classifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  category text not null check (category in (
    'Doctor Diary Sales',
    'TaxoBrain Sales',
    'EUDR Sales',
    'Investor',
    'Strategic Partnership',
    'Distribution / Channel Partner',
    'Incubator / Government Ecosystem',
    'Other / Not Relevant'
  )),
  product_id text references public.products(id) on delete set null,
  confidence numeric(5,2) not null default 0 check (confidence between 0 and 100),
  is_primary boolean not null default false,
  rationale text not null,
  source text not null default 'ai_inferred' check (source in ('ai_inferred', 'rules_baseline', 'user_verified')),
  prompt_version text,
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, contact_id, category)
);

create index if not exists idx_classifications_contact on public.contact_classifications (contact_id);
create index if not exists idx_classifications_category on public.contact_classifications (user_id, category);

-- 6. opportunity_scores
create table if not exists public.opportunity_scores (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  business_relevance integer not null check (business_relevance between 0 and 100),
  decision_making_authority integer not null check (decision_making_authority between 0 and 100),
  potential_buying_intent integer not null check (potential_buying_intent between 0 and 100),
  investment_relevance integer not null check (investment_relevance between 0 and 100),
  partnership_relevance integer not null check (partnership_relevance between 0 and 100),
  composite_score integer not null check (composite_score between 0 and 100),
  outreach_priority text not null check (outreach_priority in ('High', 'Medium', 'Low')),
  recommended_product text not null,
  recommended_motion text not null check (recommended_motion in ('sales', 'investment', 'partnership', 'distribution', 'ecosystem', 'nurture', 'skip')),
  score_rationale jsonb not null default '{}'::jsonb,
  opportunity_explanation text not null,
  confidence_notes text,
  analysis_source text not null default 'ai_inferred' check (analysis_source in ('ai_inferred', 'rules_baseline', 'user_verified')),
  prompt_version text,
  is_latest boolean not null default true,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_scores_contact_latest on public.opportunity_scores (contact_id, is_latest);
create index if not exists idx_scores_priority on public.opportunity_scores (user_id, outreach_priority, composite_score desc);

-- 7. outreach_drafts
create table if not exists public.outreach_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  motion text not null check (motion in ('sales', 'investment', 'partnership', 'distribution', 'ecosystem', 'nurture')),
  language text not null default 'en' check (language in ('en', 'hinglish')),
  selected_strategy text not null check (selected_strategy in ('relationship_first', 'business_opportunity', 'direct_collaboration')),
  strategy_selection_reason text not null,
  strategies jsonb not null default '{}'::jsonb,
  recommended_message text not null,
  alternative_message text not null,
  conversational_objective text not null,
  approval_status text not null default 'DRAFT' check (approval_status in ('DRAFT', 'APPROVED', 'EDITED', 'REJECTED', 'MANUALLY_SENT')),
  approved_at timestamptz,
  manually_sent_at timestamptz,
  ai_provider text not null,
  ai_model text not null,
  prompt_version text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_drafts_contact on public.outreach_drafts (contact_id, is_active);
create index if not exists idx_drafts_status on public.outreach_drafts (user_id, approval_status);

-- 8. conversations
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  subject text,
  channel text not null default 'linkedin_manual' check (channel in ('linkedin_manual', 'email', 'whatsapp', 'call', 'other')),
  intent_type text check (intent_type is null or intent_type in ('sales', 'investment', 'partnership', 'networking', 'not_interested', 'unclear')),
  interest_level text check (interest_level is null or interest_level in ('High', 'Medium', 'Low', 'Negative', 'Unknown')),
  objections text[] not null default '{}',
  latest_summary text,
  recommended_next_action text,
  recommended_reply text,
  recommended_stage text,
  last_message_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_conversations_contact on public.conversations (contact_id);

-- 9. conversation_messages
create table if not exists public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  direction text not null check (direction in ('outbound', 'inbound')),
  body text not null,
  sent_at timestamptz not null default timezone('utc', now()),
  ai_analysis jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_conv_messages_conv on public.conversation_messages (conversation_id, sent_at asc);

-- 10. outreach_activities (audit trail)
create table if not exists public.outreach_activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete cascade,
  activity_type text not null,
  description text not null,
  previous_status text,
  new_status text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_activities_user_created on public.outreach_activities (user_id, created_at desc);
create index if not exists idx_activities_contact on public.outreach_activities (contact_id, created_at desc);

-- 11. follow_ups
create table if not exists public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  title text not null,
  notes text,
  due_date date not null,
  priority text not null default 'Medium' check (priority in ('High', 'Medium', 'Low')),
  status text not null default 'PENDING' check (status in ('PENDING', 'COMPLETED', 'SNOOZED', 'CANCELLED')),
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_followups_due on public.follow_ups (user_id, status, due_date asc);

-- 12. investor_profiles
create table if not exists public.investor_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null unique references public.contacts(id) on delete cascade,
  investor_type text not null check (investor_type in (
    'Angel Investor',
    'Early-Stage VC',
    'Seed Fund',
    'Family Office',
    'Strategic Corporate Investor',
    'Incubator',
    'Government Funding Ecosystem',
    'Startup Mentor'
  )),
  investment_stage text,
  sector_preferences text[] not null default '{}',
  geography text,
  typical_cheque_size text,
  cheque_size_verified boolean not null default false,
  portfolio_relevance text,
  founder_accessibility text check (founder_accessibility is null or founder_accessibility in ('Direct / Connected', 'Warm Intro Possible', 'Cold / Selective', 'Unknown')),
  strategic_value_notes text,
  fit_score integer check (fit_score is null or fit_score between 0 and 100),
  fit_rationale text,
  stage_status text not null default 'IDENTIFIED' check (stage_status in ('IDENTIFIED', 'RESEARCHED', 'OUTREACH_DRAFTED', 'SENT', 'IN_CONVERSATION', 'MEETING_BOOKED', 'PASSED', 'COMMITTED')),
  verified_facts jsonb not null default '{}'::jsonb,
  inferred_notes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 13. ai_analysis_logs
create table if not exists public.ai_analysis_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  operation text not null,
  provider text not null,
  model text not null,
  prompt_id text not null,
  prompt_version text not null,
  status text not null check (status in ('success', 'fallback', 'error')),
  latency_ms integer,
  input_hash text,
  error_message text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_ai_logs_user_created on public.ai_analysis_logs (user_id, created_at desc);

-- Triggers for updated_at
do $$
declare
  t text;
begin
  foreach t in array array[
    'user_preferences', 'products', 'companies', 'contacts',
    'outreach_drafts', 'conversations', 'follow_ups', 'investor_profiles'
  ] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.handle_updated_at()', t, t);
  end loop;
end $$;

-- Row Level Security (strict per-user isolation)
do $$
declare
  t text;
begin
  foreach t in array array[
    'user_preferences', 'companies', 'contacts', 'contact_classifications',
    'opportunity_scores', 'outreach_drafts', 'conversations',
    'conversation_messages', 'outreach_activities', 'follow_ups',
    'investor_profiles', 'ai_analysis_logs'
  ] loop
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

alter table public.products enable row level security;
drop policy if exists products_read_policy on public.products;
drop policy if exists products_write_policy on public.products;
create policy products_read_policy on public.products for select using (user_id is null or auth.uid() = user_id);
create policy products_write_policy on public.products for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Seed core NatureXpress products (global read-only catalog rows)
insert into public.products (id, user_id, slug, name, domain, tagline, description, target_audience, objectives)
values
  ('doctor-diary', null, 'doctor-diary', 'Doctor Diary', 'doctor.naturexpress.in',
   'Clinic management and growth platform',
   'SaaS platform helping independent clinics, doctors, and healthcare practices streamline clinic operations, patient records, appointments, and sustainable practice growth.',
   array['Independent doctors', 'Clinic owners', 'Healthcare entrepreneurs', 'Hospital administrators', 'Healthcare consultants'],
   array['Acquire paying clinics', 'Build channel partners', 'Establish strategic healthcare partnerships']),
  ('taxobrain', null, 'taxobrain', 'TaxoBrain', 'ca.naturexpress.in',
   'SaaS platform for CA firms',
   'Practice intelligence and workflow SaaS tailored for Chartered Accountants and accounting firms to run modern, scalable tax, audit, and compliance practices.',
   array['Chartered Accountants', 'CA firm partners', 'Managing partners', 'Tax professionals', 'Accounting firms'],
   array['Acquire CA firms', 'Establish strategic partners', 'Unlock distribution opportunities']),
  ('eudr-compliance', null, 'eudr-compliance', 'EUDR Compliance', 'eudr.naturexpress.in',
   'Technology platform for EU Deforestation Regulation compliance',
   'End-to-end EUDR due diligence, geolocation traceability, and compliance documentation platform for agri-exporters, commodity traders, and European importers.',
   array['Exporters', 'Coffee traders', 'Agricultural businesses', 'Commodity traders', 'Sustainability consultants', 'Importers', 'Compliance professionals'],
   array['Acquire paying businesses', 'Build implementation partners', 'Form international partnerships']),
  ('investment-partnerships', null, 'investment-partnerships', 'Investment & Strategic Partnerships', 'naturexpress.in',
   'Capital raising and strategic ecosystem partnerships',
   'Founder-level relationships with angels, VCs, family offices, incubators, and strategic corporate investors supporting NatureXpress across multiple vertical SaaS products.',
   array['Angel investors', 'Venture capitalists', 'Family offices', 'Incubators', 'Startup ecosystem leaders', 'Business owners', 'Strategic investors'],
   array['Raise capital', 'Find strategic partners', 'Build meaningful investor relationships'])
on conflict (id) do nothing;
