import type { SupabaseClient } from '@supabase/supabase-js';
import { runTargetAccountDiscovery } from '@/lib/ai/engine';
import { getOrCreateLocalPreferences, readLocalStore, writeLocalStore } from '@/lib/db/local-adapter';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { sbGetOrCreatePreferences } from '@/lib/db/supabase-service';
import type { ContactRecord, ProductOpportunityName, TargetAccountRecord } from '@/lib/db/types';
import { newId, normalizeCompanyName, nowIso } from '@/lib/utils';

export interface DiscoveredAccountView extends TargetAccountRecord {
  existing_connections: Array<{
    id: string;
    full_name: string;
    current_designation: string | null;
    workflow_status: string;
    linkedin_url: string | null;
  }>;
  intro_opportunities: string[];
  missing_decision_makers: string[];
}

export function matchAccountAgainstContacts(
  account: TargetAccountRecord,
  contacts: ContactRecord[],
): DiscoveredAccountView {
  const normAcct = normalizeCompanyName(account.company_name);
  const matching = contacts.filter((c) => {
    if (c.archived_at || !c.company_name) return false;
    const normC = normalizeCompanyName(c.company_name);
    if (!normC || !normAcct) return false;
    if (normC === normAcct) return true;
    const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Require exact word boundary match so "Sharma Co 1" never falsely matches "Sharma Co 10"
    const reAcctInC = new RegExp(`\\b${escape(normAcct)}\\b`, 'i');
    const reCInAcct = new RegExp(`\\b${escape(normC)}\\b`, 'i');
    return (normAcct.length >= 6 && reAcctInC.test(normC)) || (normC.length >= 6 && reCInAcct.test(normAcct));
  });

  const desired = (account.desired_designation || '').toLowerCase();
  const hasDesiredDm = desired
    ? matching.some((c) => (c.current_designation || '').toLowerCase().includes(desired.split(/\s+/)[0]))
    : false;

  const introOpportunities =
    matching.length > 0 && !hasDesiredDm
      ? [`You already know ${matching.map((m) => m.full_name).join(', ')} at ${account.company_name} — ask for a warm intro to ${account.desired_designation || 'decision-maker'}.`]
      : matching.length > 0
        ? [`Direct existing connection(s) found at ${account.company_name}.`]
        : [];

  const missingDecisionMakers: string[] = [];
  if (!hasDesiredDm && account.desired_designation) {
    missingDecisionMakers.push(`${account.desired_designation} (not found in your existing connections)`);
  }
  for (const role of account.target_roles || []) {
    if (!matching.some((c) => (c.current_designation || '').toLowerCase().includes(role.role.toLowerCase().split(/\s+/)[0]))) {
      missingDecisionMakers.push(`${role.role} (${role.verification_status})`);
    }
  }

  return {
    ...account,
    existing_contact_ids: matching.map((m) => m.id),
    existing_connections: matching.map((m) => ({
      id: m.id,
      full_name: m.full_name,
      current_designation: m.current_designation,
      workflow_status: m.workflow_status,
      linkedin_url: m.linkedin_url,
    })),
    intro_opportunities: introOpportunities,
    missing_decision_makers: Array.from(new Set(missingDecisionMakers)).slice(0, 5),
  };
}

export function listLocalTargetAccounts(userId: string): DiscoveredAccountView[] {
  const state = readLocalStore();
  const contacts = state.contacts.filter((c) => c.user_id === userId && !c.archived_at);
  return state.target_accounts
    .filter((a) => a.user_id === userId && a.research_status !== 'ARCHIVED')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((a) => matchAccountAgainstContacts(a, contacts));
}

export async function discoverAndSaveTargetAccounts(params: {
  userId: string;
  product: ProductOpportunityName;
  industry: string;
  geography: string;
  businessType: string;
  desiredDesignation: string;
  supabase?: SupabaseClient | null;
}): Promise<{ accounts: DiscoveredAccountView[]; provider: string; model: string; cost_usd: number; warning?: string }> {
  const prefs = params.supabase
    ? await sbGetOrCreatePreferences(params.supabase, params.userId)
    : getOrCreateLocalPreferences(readLocalStore(), params.userId);

  const aiResult = await runTargetAccountDiscovery({
    product: params.product,
    industry: params.industry,
    geography: params.geography,
    businessType: params.businessType,
    desiredDesignation: params.desiredDesignation,
    prefs,
  });

  const ts = nowIso();
  const records: TargetAccountRecord[] = aiResult.data.accounts.map((a) => ({
    id: newId(),
    user_id: params.userId,
    company_name: a.company_name,
    normalized_name: normalizeCompanyName(a.company_name),
    product_focus: params.product,
    industry: params.industry,
    geography: params.geography,
    business_type: params.businessType,
    desired_designation: params.desiredDesignation,
    website: a.website,
    public_contact_info: a.public_contact_info,
    target_roles: a.target_roles,
    source_type: a.source_type,
    source_url: a.source_url,
    sourced_facts: {
      summary: a.sourced_summary,
      website: a.website,
      public_contact_info: a.public_contact_info,
    },
    inferred_notes: {
      fit_rationale: a.inferred_fit_note,
    },
    unverified_gaps: a.unverified_gaps,
    existing_contact_ids: [],
    research_status: 'IDENTIFIED',
    confidence: a.confidence,
    created_at: ts,
    updated_at: ts,
  }));

  if (params.supabase) {
    const { data: contacts } = await fetchAllRows<ContactRecord>(() =>
      params.supabase!
        .from('contacts')
        .select('*')
        .eq('user_id', params.userId)
        .is('archived_at', null)
        .order('id', { ascending: true }),
    );
    const matched = records.map((r) => matchAccountAgainstContacts(r, contacts));

    const { error } = await params.supabase
      .from('target_accounts')
      .upsert(
        matched.map((m) => ({
          user_id: params.userId,
          company_name: m.company_name,
          normalized_name: m.normalized_name,
          product_focus: m.product_focus,
          industry: m.industry,
          geography: m.geography,
          business_type: m.business_type,
          desired_designation: m.desired_designation,
          website: m.website,
          public_contact_info: m.public_contact_info,
          target_roles: m.target_roles,
          source_type: m.source_type,
          source_url: m.source_url,
          sourced_facts: m.sourced_facts,
          inferred_notes: m.inferred_notes,
          unverified_gaps: m.unverified_gaps,
          existing_contact_ids: m.existing_contact_ids,
          research_status: m.existing_contact_ids.length > 0 ? 'CONTACT_LINKED' : 'IDENTIFIED',
          confidence: m.confidence,
        })),
        { onConflict: 'user_id,normalized_name,product_focus' },
      );

    await params.supabase.from('ai_analysis_logs').insert({
      user_id: params.userId,
      operation: 'target_discovery',
      provider: aiResult.meta.provider,
      model: aiResult.meta.model,
      prompt_id: aiResult.meta.prompt_id,
      prompt_version: aiResult.meta.prompt_version,
      status: aiResult.meta.status,
      latency_ms: aiResult.meta.latency_ms,
      input_tokens_est: aiResult.meta.input_tokens_est,
      output_tokens_est: aiResult.meta.output_tokens_est,
      input_tokens_actual: aiResult.meta.input_tokens_actual,
      output_tokens_actual: aiResult.meta.output_tokens_actual,
      thought_tokens_actual: aiResult.meta.thought_tokens_actual,
      usage_source: aiResult.meta.usage_source,
      estimated_cost_usd: aiResult.meta.estimated_cost_usd,
      input_hash: aiResult.meta.input_hash,
    });

    return {
      accounts: matched,
      provider: aiResult.meta.provider,
      model: aiResult.meta.model,
      cost_usd: aiResult.meta.estimated_cost_usd,
      warning: error ? `Found accounts via Gemini, but saving to Supabase failed: ${error.message} (apply migration 003_phase2_automation_discovery.sql).` : undefined,
    };
  }

  const s = readLocalStore();
  const contacts = s.contacts.filter((c) => c.user_id === params.userId && !c.archived_at);
  for (const r of records) {
    const existing = s.target_accounts.find(
      (a) => a.user_id === params.userId && a.normalized_name === r.normalized_name && a.product_focus === r.product_focus,
    );
    if (!existing) s.target_accounts.push(r);
  }
  s.ai_analysis_logs.unshift({
    id: newId(),
    user_id: params.userId,
    contact_id: null,
    operation: 'target_discovery',
    provider: aiResult.meta.provider,
    model: aiResult.meta.model,
    prompt_id: aiResult.meta.prompt_id,
    prompt_version: aiResult.meta.prompt_version,
    status: aiResult.meta.status,
    latency_ms: aiResult.meta.latency_ms,
    input_tokens_est: aiResult.meta.input_tokens_est,
    output_tokens_est: aiResult.meta.output_tokens_est,
    input_tokens_actual: aiResult.meta.input_tokens_actual,
    output_tokens_actual: aiResult.meta.output_tokens_actual,
    thought_tokens_actual: aiResult.meta.thought_tokens_actual,
    usage_source: aiResult.meta.usage_source,
    estimated_cost_usd: aiResult.meta.estimated_cost_usd,
    input_hash: aiResult.meta.input_hash,
    error_message: aiResult.meta.error_message,
    created_at: ts,
  });
  writeLocalStore(s);

  return {
    accounts: records.map((r) => matchAccountAgainstContacts(r, contacts)),
    provider: aiResult.meta.provider,
    model: aiResult.meta.model,
    cost_usd: aiResult.meta.estimated_cost_usd,
  };
}
