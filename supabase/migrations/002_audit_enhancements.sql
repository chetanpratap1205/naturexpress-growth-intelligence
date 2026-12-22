-- Optional enhancement migration: adds audit provenance, message quality gate, and AI cost tracking columns.
-- Safe to run multiple times (idempotent).

alter table public.contacts
  add column if not exists raw_import_data jsonb;

alter table public.outreach_drafts
  add column if not exists quality_gate jsonb;

alter table public.ai_analysis_logs
  add column if not exists input_tokens_est integer,
  add column if not exists output_tokens_est integer,
  add column if not exists estimated_cost_usd numeric(12,6);
