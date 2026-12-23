import Papa from 'papaparse';
import type { SupabaseClient } from '@supabase/supabase-js';
import { runTargetAccountDiscovery } from '@/lib/ai/engine';
import { getOrCreateLocalPreferences, readLocalStore, writeLocalStore } from '@/lib/db/local-adapter';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { sbGetOrCreatePreferences } from '@/lib/db/supabase-service';
import type { ContactRecord, ProductOpportunityName, TargetAccountRecord } from '@/lib/db/types';
import { discoverViaOpenStreetMap } from '@/lib/discovery/osm-overpass';
import { enrichFromOfficialWebsite, normalizePhoneKey } from '@/lib/discovery/website-enricher';
import { newId, normalizeCompanyName, normalizeEmail, nowIso } from '@/lib/utils';

export function normalizePublicWebsite(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withProto);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.hostname.toLowerCase().includes('linkedin.com')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function mergeContactStrings(existing?: string | null, additions: string[] = []): string | null {
  const parts = [existing || '', ...additions]
    .flatMap((x) => x.split('·'))
    .map((x) => x.trim())
    .filter(Boolean);
  const seenEmails = new Set<string>();
  const seenPhones = new Set<string>();
  const seenOther = new Set<string>();
  const out: string[] = [];

  for (const p of parts) {
    if (p.includes('@')) {
      const k = p.toLowerCase();
      if (!seenEmails.has(k)) {
        seenEmails.add(k);
        out.push(p);
      }
      continue;
    }
    const digits = p.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 13) {
      const pk = normalizePhoneKey(p);
      if (!seenPhones.has(pk)) {
        seenPhones.add(pk);
        out.push(p);
      }
      continue;
    }
    const ok = p.toLowerCase();
    if (!seenOther.has(ok)) {
      seenOther.add(ok);
      out.push(p);
    }
  }
  return out.length > 0 ? out.join(' · ') : null;
}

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

async function persistTargetAccountRecords(params: {
  userId: string;
  records: TargetAccountRecord[];
  supabase?: SupabaseClient | null;
}): Promise<{ accounts: DiscoveredAccountView[]; warning?: string }> {
  if (params.records.length === 0) return { accounts: [] };

  if (params.supabase) {
    const { data: contacts } = await fetchAllRows<ContactRecord>(() =>
      params.supabase!
        .from('contacts')
        .select('*')
        .eq('user_id', params.userId)
        .is('archived_at', null)
        .order('id', { ascending: true }),
    );
    const matched = params.records.map((r) => matchAccountAgainstContacts(r, contacts));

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

    return {
      accounts: matched,
      warning: error
        ? `Discovered accounts, but saving to Supabase failed: ${error.message} (apply migration 003_phase2_automation_discovery.sql).`
        : undefined,
    };
  }

  const s = readLocalStore();
  const contacts = s.contacts.filter((c) => c.user_id === params.userId && !c.archived_at);
  for (const r of params.records) {
    const existing = s.target_accounts.find(
      (a) => a.user_id === params.userId && a.normalized_name === r.normalized_name && a.product_focus === r.product_focus,
    );
    if (!existing) s.target_accounts.push(r);
  }
  writeLocalStore(s);

  return {
    accounts: params.records.map((r) => matchAccountAgainstContacts(r, contacts)),
  };
}

export async function discoverAndSaveViaOpenStreetMap(params: {
  userId: string;
  product: ProductOpportunityName;
  industry: string;
  geography: string;
  businessType: string;
  desiredDesignation: string;
  limit?: number;
  supabase?: SupabaseClient | null;
}): Promise<{
  accounts: DiscoveredAccountView[];
  provider: string;
  model: string;
  cost_usd: number;
  query_note: string;
  resolved_location: string;
  warning?: string;
}> {
  const osm = await discoverViaOpenStreetMap({
    product: params.product,
    industry: params.industry,
    geography: params.geography,
    businessType: params.businessType,
    desiredDesignation: params.desiredDesignation,
    limit: params.limit ?? 20,
  });

  const ts = nowIso();
  const records: TargetAccountRecord[] = osm.accounts.map((a) => ({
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

  const persisted = await persistTargetAccountRecords({
    userId: params.userId,
    records,
    supabase: params.supabase,
  });

  return {
    accounts: persisted.accounts,
    provider: 'openstreetmap',
    model: 'overpass-api-v1',
    cost_usd: 0,
    query_note: osm.query_note,
    resolved_location: osm.resolved_location,
    warning: persisted.warning,
  };
}

function pickCsvField(row: Record<string, string>, keys: string[]): string {
  for (const k of keys) {
    for (const rowKey of Object.keys(row)) {
      if (rowKey.trim().toLowerCase().replace(/[^a-z0-9]/g, '') === k) {
        const val = (row[rowKey] || '').trim();
        if (val) return val;
      }
    }
  }
  return '';
}

export async function importTargetAccountsFromCsv(params: {
  userId: string;
  csvText: string;
  product: ProductOpportunityName;
  industry: string;
  geography: string;
  businessType: string;
  desiredDesignation: string;
  supabase?: SupabaseClient | null;
}): Promise<{
  accounts: DiscoveredAccountView[];
  imported: number;
  skipped_empty: number;
  skipped_duplicates: number;
  warning?: string;
}> {
  const parsed = Papa.parse<Record<string, string>>(params.csvText, {
    header: true,
    skipEmptyLines: true,
  });

  if (parsed.errors.length > 0 && parsed.data.length === 0) {
    throw new Error(`Invalid CSV file: ${parsed.errors[0].message}`);
  }

  const ts = nowIso();
  const seen = new Set<string>();
  const records: TargetAccountRecord[] = [];
  let skippedEmpty = 0;
  let skippedDuplicates = 0;

  for (const row of parsed.data.slice(0, 500)) {
    const companyName = pickCsvField(row, [
      'companyname',
      'company',
      'firmname',
      'businessname',
      'name',
      'title',
      'organization',
    ]);
    if (!companyName || companyName.length < 2) {
      skippedEmpty += 1;
      continue;
    }

    const norm = normalizeCompanyName(companyName);
    if (!norm || seen.has(norm)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(norm);

    const rawWebsite = pickCsvField(row, ['website', 'url', 'officialwebsite', 'site', 'domain']) || null;
    const website = normalizePublicWebsite(rawWebsite);
    const email = pickCsvField(row, ['email', 'publicemail', 'contactemail', 'emailaddress']);
    const phone = pickCsvField(row, ['phone', 'phonenumber', 'officephone', 'mobile', 'telephone']);
    const rawContact = pickCsvField(row, ['publiccontactinfo', 'contact', 'contactinfo']);
    const publicContactInfo = mergeContactStrings(rawContact, [email, phone]);
    const sourceUrl = pickCsvField(row, ['sourceurl', 'source', 'directoryurl', 'mapsurl', 'googlemapsurl']) || null;
    const notes = pickCsvField(row, ['notes', 'address', 'summary', 'description', 'category']) || null;
    const rowGeo = pickCsvField(row, ['geography', 'city', 'location']) || params.geography;
    const rowIndustry = pickCsvField(row, ['industry', 'category']) || params.industry;
    const rawSourceType = pickCsvField(row, ['sourcetype']).toLowerCase();

    const sourceType: TargetAccountRecord['source_type'] =
      rawSourceType === 'public_directory' ||
      rawSourceType === 'company_website' ||
      rawSourceType === 'authorized_api' ||
      rawSourceType === 'ai_research_grounded'
        ? rawSourceType
        : sourceUrl
          ? 'public_directory'
          : 'user_supplied';

    const gaps: string[] = [];
    if (!website) gaps.push('Official website not supplied — add or verify');
    if (!publicContactInfo) gaps.push('Public email/phone not supplied — enrich from website');
    gaps.push(`Verify active ${params.desiredDesignation} name before outreach`);

    records.push({
      id: newId(),
      user_id: params.userId,
      company_name: companyName,
      normalized_name: norm,
      product_focus: params.product,
      industry: rowIndustry,
      geography: rowGeo,
      business_type: params.businessType,
      desired_designation: params.desiredDesignation,
      website,
      public_contact_info: publicContactInfo,
      target_roles: [
        {
          role: params.desiredDesignation,
          rationale: `Target decision-maker role for ${params.product}`,
          verification_status: 'unverified',
        },
      ],
      source_type: sourceType,
      source_url: sourceUrl,
      sourced_facts: {
        summary: notes || `Imported from CSV for ${params.businessType} in ${rowGeo}.`,
        website,
        public_contact_info: publicContactInfo,
        notes,
      },
      inferred_notes: {
        fit_rationale: `Imported target matching ${params.product} (${params.businessType}, ${rowGeo}).`,
      },
      unverified_gaps: gaps,
      existing_contact_ids: [],
      research_status: 'IDENTIFIED',
      confidence: website && publicContactInfo ? 'High' : website || publicContactInfo ? 'Medium' : 'Low',
      created_at: ts,
      updated_at: ts,
    });
  }

  const persisted = await persistTargetAccountRecords({
    userId: params.userId,
    records,
    supabase: params.supabase,
  });

  return {
    accounts: persisted.accounts,
    imported: records.length,
    skipped_empty: skippedEmpty,
    skipped_duplicates: skippedDuplicates,
    warning: persisted.warning,
  };
}

export async function enrichSavedTargetAccount(params: {
  userId: string;
  accountId: string;
  supabase?: SupabaseClient | null;
}): Promise<{
  account: DiscoveredAccountView;
  pages_checked: string[];
  emails_found: string[];
  phones_found: string[];
  team_hints: string[];
  error: string | null;
}> {
  let target: TargetAccountRecord | null = null;
  let contacts: ContactRecord[] = [];

  if (params.supabase) {
    const [acctRes, contactsRes] = await Promise.all([
      params.supabase
        .from('target_accounts')
        .select('*')
        .eq('user_id', params.userId)
        .eq('id', params.accountId)
        .maybeSingle(),
      fetchAllRows<ContactRecord>(() =>
        params.supabase!
          .from('contacts')
          .select('*')
          .eq('user_id', params.userId)
          .is('archived_at', null)
          .order('id', { ascending: true }),
      ),
    ]);
    target = (acctRes.data as TargetAccountRecord) || null;
    contacts = contactsRes.data;
  } else {
    const s = readLocalStore();
    target = s.target_accounts.find((a) => a.user_id === params.userId && a.id === params.accountId) || null;
    contacts = s.contacts.filter((c) => c.user_id === params.userId && !c.archived_at);
  }

  if (!target) throw new Error('Target account not found.');
  if (!target.website) throw new Error('Add an official website URL before running website enrichment.');

  const enriched = await enrichFromOfficialWebsite(target.website);
  const ts = nowIso();

  const mergedContact = mergeContactStrings(target.public_contact_info, [
    ...enriched.emails.slice(0, 2),
    ...enriched.phones.slice(0, 2),
  ]);

  const updatedSummaryParts = [target.sourced_facts?.summary || ''];
  if (enriched.meta_description && !updatedSummaryParts[0].includes(enriched.meta_description.slice(0, 30))) {
    updatedSummaryParts.push(`Website summary: ${enriched.meta_description}`);
  } else if (enriched.title && !updatedSummaryParts[0].includes(enriched.title.slice(0, 30))) {
    updatedSummaryParts.push(`Website title: ${enriched.title}`);
  }

  const nextGaps = (target.unverified_gaps || []).filter((g) => {
    if (enriched.emails.length > 0 && /email/i.test(g)) return false;
    if (enriched.phones.length > 0 && /phone/i.test(g)) return false;
    return true;
  });

  const nextConfidence: TargetAccountRecord['confidence'] =
    mergedContact && target.website ? 'High' : target.confidence;

  const updatedSourcedFacts: Record<string, string | null> = {
    ...target.sourced_facts,
    summary: updatedSummaryParts.filter(Boolean).join(' ').trim() || null,
    website: target.website,
    public_contact_info: mergedContact,
    enriched_from_url: enriched.pages_checked[0] || target.website,
    team_hints: enriched.team_hints.length > 0 ? enriched.team_hints.join(', ') : (target.sourced_facts?.team_hints || null),
  };

  const updatedRecord: TargetAccountRecord = {
    ...target,
    public_contact_info: mergedContact,
    sourced_facts: updatedSourcedFacts,
    unverified_gaps: nextGaps,
    confidence: nextConfidence,
    updated_at: ts,
  };

  if (params.supabase) {
    await params.supabase
      .from('target_accounts')
      .update({
        public_contact_info: updatedRecord.public_contact_info,
        sourced_facts: updatedRecord.sourced_facts,
        unverified_gaps: updatedRecord.unverified_gaps,
        confidence: updatedRecord.confidence,
        updated_at: ts,
      })
      .eq('user_id', params.userId)
      .eq('id', params.accountId);
  } else {
    const s = readLocalStore();
    const idx = s.target_accounts.findIndex((a) => a.user_id === params.userId && a.id === params.accountId);
    if (idx >= 0) s.target_accounts[idx] = updatedRecord;
    writeLocalStore(s);
  }

  return {
    account: matchAccountAgainstContacts(updatedRecord, contacts),
    pages_checked: enriched.pages_checked,
    emails_found: enriched.emails,
    phones_found: enriched.phones,
    team_hints: enriched.team_hints,
    error: enriched.error,
  };
}

export async function updateTargetAccount(params: {
  userId: string;
  accountId: string;
  updates: {
    website?: string | null;
    public_contact_info?: string | null;
    desired_designation?: string | null;
    notes?: string | null;
    research_status?: TargetAccountRecord['research_status'];
  };
  supabase?: SupabaseClient | null;
}): Promise<DiscoveredAccountView> {
  const ts = nowIso();
  const patchWebsite =
    params.updates.website !== undefined ? normalizePublicWebsite(params.updates.website) : undefined;

  if (params.supabase) {
    const { data: existingRow } = await params.supabase
      .from('target_accounts')
      .select('*')
      .eq('user_id', params.userId)
      .eq('id', params.accountId)
      .maybeSingle();
    if (!existingRow) throw new Error('Target account not found.');
    const existing = existingRow as TargetAccountRecord;
    const nextFacts: Record<string, string | null> = { ...existing.sourced_facts };
    if (patchWebsite !== undefined) nextFacts.website = patchWebsite;
    if (params.updates.public_contact_info !== undefined) {
      nextFacts.public_contact_info = params.updates.public_contact_info?.trim() || null;
    }
    if (params.updates.notes !== undefined) {
      nextFacts.notes = params.updates.notes?.trim() || null;
      nextFacts.summary = params.updates.notes?.trim() || nextFacts.summary || null;
    }
    const nextWebsite = patchWebsite !== undefined ? patchWebsite : existing.website;
    const nextContact =
      params.updates.public_contact_info !== undefined
        ? params.updates.public_contact_info?.trim() || null
        : existing.public_contact_info;
    const nextConfidence: TargetAccountRecord['confidence'] =
      nextWebsite && nextContact ? 'High' : nextWebsite || nextContact ? 'Medium' : 'Low';

    const { data: updated, error } = await params.supabase
      .from('target_accounts')
      .update({
        website: nextWebsite,
        public_contact_info: nextContact,
        desired_designation: params.updates.desired_designation?.trim() || existing.desired_designation,
        sourced_facts: nextFacts,
        research_status: params.updates.research_status || existing.research_status,
        confidence: nextConfidence,
        updated_at: ts,
      })
      .eq('user_id', params.userId)
      .eq('id', params.accountId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    const { data: contacts } = await fetchAllRows<ContactRecord>(() =>
      params.supabase!
        .from('contacts')
        .select('*')
        .eq('user_id', params.userId)
        .is('archived_at', null)
        .order('id', { ascending: true }),
    );
    return matchAccountAgainstContacts(updated as TargetAccountRecord, contacts);
  }

  const s = readLocalStore();
  const idx = s.target_accounts.findIndex((a) => a.user_id === params.userId && a.id === params.accountId);
  if (idx < 0) throw new Error('Target account not found.');
  const existing = s.target_accounts[idx];
  const nextFacts: Record<string, string | null> = { ...existing.sourced_facts };
  if (patchWebsite !== undefined) nextFacts.website = patchWebsite;
  if (params.updates.public_contact_info !== undefined) {
    nextFacts.public_contact_info = params.updates.public_contact_info?.trim() || null;
  }
  if (params.updates.notes !== undefined) {
    nextFacts.notes = params.updates.notes?.trim() || null;
    nextFacts.summary = params.updates.notes?.trim() || nextFacts.summary || null;
  }
  const nextWebsite = patchWebsite !== undefined ? patchWebsite : existing.website;
  const nextContact =
    params.updates.public_contact_info !== undefined
      ? params.updates.public_contact_info?.trim() || null
      : existing.public_contact_info;
  const updated: TargetAccountRecord = {
    ...existing,
    website: nextWebsite,
    public_contact_info: nextContact,
    desired_designation: params.updates.desired_designation?.trim() || existing.desired_designation,
    sourced_facts: nextFacts,
    research_status: params.updates.research_status || existing.research_status,
    confidence: nextWebsite && nextContact ? 'High' : nextWebsite || nextContact ? 'Medium' : 'Low',
    updated_at: ts,
  };
  s.target_accounts[idx] = updated;
  writeLocalStore(s);
  return matchAccountAgainstContacts(
    updated,
    s.contacts.filter((c) => c.user_id === params.userId && !c.archived_at),
  );
}

export async function promoteTargetAccountToContact(params: {
  userId: string;
  accountId: string;
  supabase?: SupabaseClient | null;
}): Promise<{ contact_id: string; full_name: string; already_existed: boolean }> {
  let account: TargetAccountRecord | null = null;
  if (params.supabase) {
    const { data } = await params.supabase
      .from('target_accounts')
      .select('*')
      .eq('user_id', params.userId)
      .eq('id', params.accountId)
      .maybeSingle();
    account = (data as TargetAccountRecord) || null;
  } else {
    const s = readLocalStore();
    account = s.target_accounts.find((a) => a.user_id === params.userId && a.id === params.accountId) || null;
  }
  if (!account) throw new Error('Target account not found.');

  // Extract first email from public_contact_info if present
  const emailMatch = (account.public_contact_info || '').match(
    /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/,
  );
  const rawEmail = emailMatch ? emailMatch[1].toLowerCase() : null;
  const firstHint = (account.sourced_facts?.team_hints || '').split(',')[0]?.trim() || '';
  const contactName = firstHint || `${account.company_name} (${account.desired_designation || 'Lead'})`;
  const ts = nowIso();
  const notes = [
    `Promoted from Target Account Discovery (${account.product_focus})`,
    account.website ? `Website: ${account.website}` : null,
    account.public_contact_info ? `Public contact: ${account.public_contact_info}` : null,
    account.source_url ? `Source: ${account.source_url}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  if (params.supabase) {
    const { data: created, error } = await params.supabase
      .from('contacts')
      .insert({
        user_id: params.userId,
        full_name: contactName,
        first_name: firstHint ? firstHint.split(/\s+/)[0] : null,
        email: rawEmail,
        normalized_email: normalizeEmail(rawEmail),
        current_designation: account.desired_designation,
        company_name: account.company_name,
        industry: account.industry,
        location: account.geography,
        relationship_context: notes,
        workflow_status: 'NEW',
        data_source: 'manual',
        tags: ['target-discovery', account.product_focus.toLowerCase().replace(/\s+/g, '-')],
      })
      .select('id, full_name')
      .single();
    if (error) throw new Error(error.message);

    await params.supabase
      .from('target_accounts')
      .update({ research_status: 'CONTACT_LINKED', updated_at: ts })
      .eq('user_id', params.userId)
      .eq('id', params.accountId);

    return { contact_id: created.id, full_name: created.full_name, already_existed: false };
  }

  const s = readLocalStore();
  const existing = s.contacts.find(
    (c) =>
      c.user_id === params.userId &&
      !c.archived_at &&
      normalizeCompanyName(c.company_name) === account!.normalized_name &&
      c.full_name.toLowerCase() === contactName.toLowerCase(),
  );
  if (existing) {
    return { contact_id: existing.id, full_name: existing.full_name, already_existed: true };
  }
  const contactId = newId();
  s.contacts.unshift({
    id: contactId,
    user_id: params.userId,
    company_id: null,
    full_name: contactName,
    first_name: firstHint ? firstHint.split(/\s+/)[0] : null,
    last_name: null,
    linkedin_url: null,
    normalized_linkedin_url: null,
    email: rawEmail,
    normalized_email: normalizeEmail(rawEmail),
    current_designation: account.desired_designation,
    company_name: account.company_name,
    industry: account.industry,
    location: account.geography,
    professional_background: null,
    seniority: null,
    relevant_experience: null,
    decision_making_authority: null,
    business_category: null,
    potential_business_relevance: null,
    relationship_context: notes,
    connected_on: null,
    last_interaction_date: null,
    existing_conversation_notes: null,
    workflow_status: 'NEW',
    data_source: 'manual',
    field_provenance: { company_name: 'user_supplied' },
    tags: ['target-discovery', account.product_focus.toLowerCase().replace(/\s+/g, '-')],
    is_investor: account.product_focus === 'Investment',
    is_duplicate: false,
    duplicate_of_id: null,
    meeting_scheduled: false,
    deal_value_inr: null,
    archived_at: null,
    created_at: ts,
    updated_at: ts,
  });
  const aIdx = s.target_accounts.findIndex((a) => a.user_id === params.userId && a.id === params.accountId);
  if (aIdx >= 0) {
    s.target_accounts[aIdx].research_status = 'CONTACT_LINKED';
    s.target_accounts[aIdx].updated_at = ts;
  }
  writeLocalStore(s);
  return { contact_id: contactId, full_name: contactName, already_existed: false };
}
