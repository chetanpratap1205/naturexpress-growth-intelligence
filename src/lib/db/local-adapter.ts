import fs from 'node:fs';
import path from 'node:path';
import { PRODUCT_CATALOG, WORKFLOW_STATUSES, type WorkflowStatus } from '@/lib/constants';
import type {
  AIAnalysisLogRecord,
  AutomationSettingsRecord,
  CampaignRecord,
  CompanyRecord,
  ContactClassificationRecord,
  ContactRecord,
  ContactResearchRecord,
  ConversationMessageRecord,
  ConversationRecord,
  DashboardMetrics,
  EnrichedContact,
  FollowUpRecord,
  InvestorProfileRecord,
  OpportunityScoreRecord,
  OutreachActivityRecord,
  OutreachDraftRecord,
  ProcessingJobRecord,
  ProductRecord,
  TargetAccountRecord,
  UserPreferencesRecord,
} from '@/lib/db/types';
import {
  newId,
  normalizeCompanyName,
  normalizeEmail,
  normalizeLinkedInUrl,
  nowIso,
  todayDateStr,
} from '@/lib/utils';
import { assertLocalStoreAllowed } from '@/lib/env';

export interface LocalStoreState {
  version: number;
  products: ProductRecord[];
  companies: CompanyRecord[];
  contacts: ContactRecord[];
  contact_classifications: ContactClassificationRecord[];
  opportunity_scores: OpportunityScoreRecord[];
  outreach_drafts: OutreachDraftRecord[];
  conversations: ConversationRecord[];
  conversation_messages: ConversationMessageRecord[];
  outreach_activities: OutreachActivityRecord[];
  follow_ups: FollowUpRecord[];
  investor_profiles: InvestorProfileRecord[];
  ai_analysis_logs: AIAnalysisLogRecord[];
  user_preferences: UserPreferencesRecord[];
  processing_jobs: ProcessingJobRecord[];
  automation_settings: AutomationSettingsRecord[];
  target_accounts: TargetAccountRecord[];
  contact_research: ContactResearchRecord[];
  campaigns: CampaignRecord[];
}

function getStorePath(): string {
  const custom = process.env.NRI_LOCAL_STORE_PATH;
  if (custom) return path.resolve(custom);
  return path.resolve(process.cwd(), '.nri-data', 'store.json');
}

function seedProducts(): ProductRecord[] {
  const ts = nowIso();
  return PRODUCT_CATALOG.map((p) => ({
    id: p.id,
    user_id: null,
    slug: p.slug,
    name: p.name,
    domain: p.domain,
    tagline: p.tagline,
    description: p.description,
    target_audience: [...p.target_audience],
    objectives: [...p.objectives],
    is_active: true,
    created_at: ts,
    updated_at: ts,
  }));
}

function defaultState(): LocalStoreState {
  return {
    version: 1,
    products: seedProducts(),
    companies: [],
    contacts: [],
    contact_classifications: [],
    opportunity_scores: [],
    outreach_drafts: [],
    conversations: [],
    conversation_messages: [],
    outreach_activities: [],
    follow_ups: [],
    investor_profiles: [],
    ai_analysis_logs: [],
    user_preferences: [],
    processing_jobs: [],
    automation_settings: [],
    target_accounts: [],
    contact_research: [],
    campaigns: [],
  };
}

export function readLocalStore(): LocalStoreState {
  assertLocalStoreAllowed();
  const filePath = getStorePath();
  if (!fs.existsSync(/*turbopackIgnore: true*/ filePath)) {
    return defaultState();
  }
  try {
    const raw = fs.readFileSync(/*turbopackIgnore: true*/ filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LocalStoreState>;
    return {
      version: 1,
      products: parsed.products?.length ? parsed.products : seedProducts(),
      companies: parsed.companies || [],
      contacts: parsed.contacts || [],
      contact_classifications: parsed.contact_classifications || [],
      opportunity_scores: parsed.opportunity_scores || [],
      outreach_drafts: parsed.outreach_drafts || [],
      conversations: parsed.conversations || [],
      conversation_messages: parsed.conversation_messages || [],
      outreach_activities: parsed.outreach_activities || [],
      follow_ups: parsed.follow_ups || [],
      investor_profiles: parsed.investor_profiles || [],
      ai_analysis_logs: parsed.ai_analysis_logs || [],
      user_preferences: parsed.user_preferences || [],
      processing_jobs: parsed.processing_jobs || [],
      automation_settings: parsed.automation_settings || [],
      target_accounts: parsed.target_accounts || [],
      contact_research: parsed.contact_research || [],
      campaigns: parsed.campaigns || [],
    };
  } catch (err) {
    // CRITICAL SAFETY FIX: Never silently return empty state on corruption, which would wipe data on next write.
    const backup = `${filePath}.corrupt.${Date.now()}`;
    try {
      fs.copyFileSync(/*turbopackIgnore: true*/ filePath, backup);
    } catch {
      // Ignore copy error; still throw loudly
    }
    throw new Error(
      `Local store file could not be parsed (backup written to ${path.basename(backup)}): ${
        err instanceof Error ? err.message : 'invalid JSON'
      }`,
    );
  }
}

export function writeLocalStore(state: LocalStoreState): void {
  assertLocalStoreAllowed();
  const filePath = getStorePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmp = `${filePath}.${suffix}.tmp`;
  const payload = JSON.stringify(state, null, 2);
  fs.writeFileSync(tmp, payload, 'utf-8');
  try {
    let renamed = false;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        fs.renameSync(tmp, filePath);
        renamed = true;
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') {
          throw err;
        }
        // Brief synchronous backoff for transient Windows file locks (Defender / concurrent reader)
        const waitUntil = Date.now() + 25 * (attempt + 1);
        while (Date.now() < waitUntil) {
          // intentional tiny wait
        }
      }
    }
    if (!renamed) {
      fs.copyFileSync(tmp, filePath);
      fs.unlinkSync(tmp);
    }
  } catch (err) {
    try {
      if (fs.existsSync(/*turbopackIgnore: true*/ tmp)) {
        fs.unlinkSync(/*turbopackIgnore: true*/ tmp);
      }
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function getOrCreateLocalPreferences(
  state: LocalStoreState,
  userId: string,
): UserPreferencesRecord {
  let prefs = state.user_preferences.find((p) => p.user_id === userId);
  if (!prefs) {
    const ts = nowIso();
    prefs = {
      id: newId(),
      user_id: userId,
      founder_name: 'Founder, NatureXpress',
      company_name: 'NatureXpress',
      founder_bio:
        'Founder building vertical SaaS products at NatureXpress: Doctor Diary (clinics), TaxoBrain (CA firms), and EUDR Compliance (exporters & agri supply chains).',
      default_language: 'en',
      ai_provider: 'gemini',
      gemini_model: process.env.NRI_GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
      openai_model: process.env.NRI_OPENAI_MODEL?.trim() || 'gpt-4o-mini',
      signature_line: 'Founder, NatureXpress',
      daily_outreach_target: 15,
      require_explicit_approval: true,
      created_at: ts,
      updated_at: ts,
    };
    state.user_preferences.push(prefs);
  }
  return prefs;
}

export function upsertLocalCompany(
  state: LocalStoreState,
  userId: string,
  name: string,
  extra?: { industry?: string | null; location?: string | null; data_source?: CompanyRecord['data_source'] },
): CompanyRecord | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const norm = normalizeCompanyName(trimmed);
  if (!norm) return null;
  const existing = state.companies.find((c) => c.user_id === userId && c.normalized_name === norm);
  if (existing) {
    if (!existing.industry && extra?.industry) existing.industry = extra.industry;
    if (!existing.location && extra?.location) existing.location = extra.location;
    existing.updated_at = nowIso();
    return existing;
  }
  const ts = nowIso();
  const created: CompanyRecord = {
    id: newId(),
    user_id: userId,
    name: trimmed,
    normalized_name: norm,
    industry: extra?.industry || null,
    website: null,
    location: extra?.location || null,
    size_band: null,
    description: null,
    data_source: extra?.data_source || 'manual',
    created_at: ts,
    updated_at: ts,
  };
  state.companies.push(created);
  return created;
}

export function buildEnrichedContact(
  state: LocalStoreState,
  userId: string,
  contact: ContactRecord,
): EnrichedContact {
  const classifications = state.contact_classifications
    .filter((c) => c.user_id === userId && c.contact_id === contact.id)
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || b.confidence - a.confidence);
  const latest_score =
    state.opportunity_scores.find(
      (s) => s.user_id === userId && s.contact_id === contact.id && s.is_latest,
    ) || null;
  const active_draft =
    state.outreach_drafts.find(
      (d) => d.user_id === userId && d.contact_id === contact.id && d.is_active,
    ) || null;
  const investor_profile =
    state.investor_profiles.find(
      (i) => i.user_id === userId && i.contact_id === contact.id,
    ) || null;
  const pending_follow_ups = state.follow_ups
    .filter(
      (f) => f.user_id === userId && f.contact_id === contact.id && f.status === 'PENDING',
    )
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const conversation_count = state.conversation_messages.filter(
    (m) => m.user_id === userId && m.contact_id === contact.id,
  ).length;
  const latest_research =
    state.contact_research
      .filter((r) => r.user_id === userId && r.contact_id === contact.id)
      .sort((a, b) => b.researched_at.localeCompare(a.researched_at))[0] || null;

  return {
    ...contact,
    classifications,
    latest_score,
    active_draft,
    investor_profile,
    pending_follow_ups,
    conversation_count,
    latest_research,
  };
}

export function computeDashboardMetrics(
  state: LocalStoreState,
  userId: string,
): DashboardMetrics {
  const contacts = state.contacts.filter((c) => c.user_id === userId && !c.archived_at);
  const contactIds = new Set(contacts.map((c) => c.id));
  const classifications = state.contact_classifications.filter(
    (c) => c.user_id === userId && contactIds.has(c.contact_id),
  );
  const scores = state.opportunity_scores.filter(
    (s) => s.user_id === userId && contactIds.has(s.contact_id) && s.is_latest,
  );
  const activeDrafts = state.outreach_drafts.filter(
    (d) => d.user_id === userId && contactIds.has(d.contact_id) && d.is_active,
  );
  const conversations = state.conversations.filter(
    (c) => c.user_id === userId && contactIds.has(c.contact_id),
  );
  const followUps = state.follow_ups.filter(
    (f) => f.user_id === userId && contactIds.has(f.contact_id) && f.status === 'PENDING',
  );
  const today = todayDateStr();

  const catSet = (category: string) =>
    new Set(classifications.filter((c) => c.category === category).map((c) => c.contact_id));

  const productProspectSet = (category: string, scoreProductNames: string[]) => {
    const ids = catSet(category);
    for (const s of scores) {
      if (s.recommended_product && scoreProductNames.includes(s.recommended_product)) {
        ids.add(s.contact_id);
      }
    }
    return ids;
  };

  const pipelineByStatus = {} as Record<WorkflowStatus, number>;
  for (const st of WORKFLOW_STATUSES) {
    pipelineByStatus[st] = 0;
  }
  for (const c of contacts) {
    pipelineByStatus[c.workflow_status] = (pipelineByStatus[c.workflow_status] || 0) + 1;
  }

  const outboundContactIds = new Set(
    state.conversation_messages
      .filter((m) => m.user_id === userId && contactIds.has(m.contact_id) && m.direction === 'outbound')
      .map((m) => m.contact_id),
  );
  const inboundContactIds = new Set(
    state.conversation_messages
      .filter((m) => m.user_id === userId && contactIds.has(m.contact_id) && m.direction === 'inbound')
      .map((m) => m.contact_id),
  );
  const confirmedDraftContactIds = new Set(
    state.outreach_drafts
      .filter((d) => d.user_id === userId && contactIds.has(d.contact_id) && d.approval_status === 'MANUALLY_SENT')
      .map((d) => d.contact_id),
  );
  const messagesManuallySent = new Set([
    ...contacts.filter((c) => c.workflow_status === 'MANUALLY_SENT').map((c) => c.id),
    ...outboundContactIds,
    ...confirmedDraftContactIds,
  ]).size;

  const repliesReceived = contacts.filter(
    (c) =>
      ['REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status) ||
      inboundContactIds.has(c.id),
  ).length;

  const interestedProspects = new Set([
    ...contacts.filter((c) => ['QUALIFIED', 'CONVERTED'].includes(c.workflow_status)).map((c) => c.id),
    ...conversations
      .filter((conv) => conv.interest_level === 'High' || conv.interest_level === 'Medium')
      .map((conv) => conv.contact_id),
  ]).size;

  const investorIds = new Set([
    ...productProspectSet('Investor', ['Investment', 'Investment & Strategic Partnerships']),
    ...contacts.filter((c) => c.is_investor).map((c) => c.id),
  ]);

  const investmentConversations = new Set([
    ...conversations.filter((conv) => conv.intent_type === 'investment' && inboundContactIds.has(conv.contact_id)).map((conv) => conv.contact_id),
    ...state.investor_profiles
      .filter(
        (ip) =>
          ip.user_id === userId &&
          contactIds.has(ip.contact_id) &&
          ['IN_CONVERSATION', 'MEETING_BOOKED', 'COMMITTED'].includes(ip.stage_status),
      )
      .map((ip) => ip.contact_id),
  ]).size;

  return {
    total_imported_contacts: contacts.length,
    contacts_analyzed: new Set(scores.map((s) => s.contact_id)).size,
    high_priority_opportunities: scores.filter((s) => s.outreach_priority === 'High').length,
    doctor_diary_prospects: productProspectSet('Doctor Diary Sales', ['Doctor Diary']).size,
    taxobrain_prospects: productProspectSet('TaxoBrain Sales', ['TaxoBrain']).size,
    eudr_prospects: productProspectSet('EUDR Sales', ['EUDR Compliance']).size,
    investor_prospects: investorIds.size,
    partnership_prospects: catSet('Strategic Partnership').size,
    distribution_prospects: catSet('Distribution / Channel Partner').size,
    ecosystem_prospects: catSet('Incubator / Government Ecosystem').size,
    messages_prepared: activeDrafts.filter((d) => d.approval_status === 'DRAFT' || d.approval_status === 'EDITED').length,
    messages_approved: activeDrafts.filter((d) =>
      ['APPROVED', 'MANUALLY_SENT'].includes(d.approval_status),
    ).length,
    messages_manually_sent: messagesManuallySent,
    replies_received: repliesReceived,
    interested_prospects: interestedProspects,
    meetings_generated: contacts.filter((c) => c.meeting_scheduled).length,
    paying_customers: contacts.filter((c) => c.workflow_status === 'CONVERTED' && !c.is_investor).length,
    investment_conversations: investmentConversations,
    overdue_follow_ups: followUps.filter((f) => f.due_date < today).length,
    due_today_follow_ups: followUps.filter((f) => f.due_date === today).length,
    duplicates_detected: contacts.filter((c) => c.is_duplicate).length,
    pipeline_by_status: pipelineByStatus,
  };
}

export function normalizeContactFieldsForInsert(input: {
  linkedin_url?: string | null;
  email?: string | null;
}) {
  const normalized_linkedin_url = normalizeLinkedInUrl(input.linkedin_url);
  const normalized_email = normalizeEmail(input.email);
  return { normalized_linkedin_url, normalized_email };
}

export function recordActivity(
  state: LocalStoreState,
  userId: string,
  entry: {
    contact_id?: string | null;
    activity_type: string;
    description: string;
    previous_status?: string | null;
    new_status?: string | null;
    metadata?: Record<string, unknown>;
  },
): OutreachActivityRecord {
  const item: OutreachActivityRecord = {
    id: newId(),
    user_id: userId,
    contact_id: entry.contact_id ?? null,
    activity_type: entry.activity_type,
    description: entry.description,
    previous_status: entry.previous_status ?? null,
    new_status: entry.new_status ?? null,
    metadata: entry.metadata ?? {},
    created_at: nowIso(),
  };
  state.outreach_activities.unshift(item);
  if (state.outreach_activities.length > 2000) {
    state.outreach_activities = state.outreach_activities.slice(0, 2000);
  }
  return item;
}
