-- NatureXpress Autonomous Sales Engine — Phase 1 & 2 Migration
-- Safe to run multiple times (idempotent).
-- Adds:
--   1. Email MX / WhatsApp / suppression tracking columns on contacts
--   2. email_suppressions (hard stop-list checked before every outbound send)
--   3. outreach_sequences (idempotent multi-step email & WhatsApp queue)
--   4. discovery_city_queue (automated daily city/vertical rotation)
--   5. send_daily_counters (atomic daily ramp-limit enforcement per SaaS)

-- ============================================================
-- 1. Contacts extensions
-- ============================================================
alter table public.contacts
  add column if not exists email_mx_status text not null default 'unchecked'
    check (email_mx_status in ('valid', 'invalid', 'unknown', 'unchecked')),
  add column if not exists email_mx_checked_at timestamptz,
  add column if not exists whatsapp_phone text,
  add column if not exists unsubscribed_at timestamptz,
  add column if not exists last_email_sent_at timestamptz,
  add column if not exists last_wa_clicked_at timestamptz;

create index if not exists idx_contacts_user_mx_status
  on public.contacts (user_id, email_mx_status)
  where archived_at is null;

create index if not exists idx_contacts_user_whatsapp_phone
  on public.contacts (user_id, whatsapp_phone)
  where whatsapp_phone is not null and archived_at is null;

-- ============================================================
-- 2. Email suppressions (hard stop-list — zero sends allowed)
-- ============================================================
create table if not exists public.email_suppressions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  normalized_email text not null,
  reason text not null check (reason in ('unsubscribed', 'hard_bounce', 'complaint', 'manual_block', 'invalid_mx')),
  source text not null default 'system',
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, normalized_email)
);

alter table public.email_suppressions enable row level security;

drop policy if exists email_suppressions_owner_all on public.email_suppressions;
create policy email_suppressions_owner_all
  on public.email_suppressions
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============================================================
-- 3. Outreach sequences (idempotent multi-step send ledger)
-- ============================================================
create table if not exists public.outreach_sequences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  product text not null,
  channel text not null check (channel in ('email', 'whatsapp_manual', 'whatsapp_api')),
  step integer not null default 1 check (step >= 1 and step <= 5),
  status text not null default 'queued' check (status in (
    'queued',
    'sent',
    'replied',
    'cancelled',
    'failed',
    'bounced',
    'suppressed'
  )),
  provider_message_id text,
  thread_id text,
  subject text,
  body text not null,
  scheduled_for timestamptz not null default timezone('utc', now()),
  sent_at timestamptz,
  error_message text,
  idempotency_key text not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, idempotency_key)
);

alter table public.outreach_sequences enable row level security;

drop policy if exists outreach_sequences_owner_all on public.outreach_sequences;
create policy outreach_sequences_owner_all
  on public.outreach_sequences
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_outreach_sequences_due
  on public.outreach_sequences (user_id, status, scheduled_for)
  where status = 'queued';

create index if not exists idx_outreach_sequences_contact
  on public.outreach_sequences (user_id, contact_id, channel, step);

-- ============================================================
-- 4. Automated discovery city rotation queue
-- ============================================================
create table if not exists public.discovery_city_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  vertical text not null check (vertical in ('Doctor Diary', 'TaxoBrain', 'EUDR Compliance')),
  city text not null,
  country text not null default 'India',
  priority integer not null default 10,
  is_active boolean not null default true,
  last_run_at timestamptz,
  leads_found integer not null default 0,
  emails_verified integer not null default 0,
  last_error text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, vertical, city, country)
);

alter table public.discovery_city_queue enable row level security;

drop policy if exists discovery_city_queue_owner_all on public.discovery_city_queue;
create policy discovery_city_queue_owner_all
  on public.discovery_city_queue
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_discovery_city_queue_next
  on public.discovery_city_queue (user_id, vertical, is_active, last_run_at nulls first, priority desc);

-- ============================================================
-- 5. Daily outbound ramp-limit counters (atomic caps per SaaS)
-- ============================================================
create table if not exists public.send_daily_counters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  send_date date not null default current_date,
  product text not null,
  channel text not null check (channel in ('email', 'whatsapp_manual', 'whatsapp_api')),
  sent_count integer not null default 0,
  daily_limit integer not null default 10,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, send_date, product, channel)
);

alter table public.send_daily_counters enable row level security;

drop policy if exists send_daily_counters_owner_all on public.send_daily_counters;
create policy send_daily_counters_owner_all
  on public.send_daily_counters
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
