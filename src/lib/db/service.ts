import {
  getAIStatus,
  runContactClassification,
  runConversationAnalysis,
  runMessageGeneration,
} from '@/lib/ai/engine';
import { evaluateMessageQuality } from '@/lib/ai/message-quality-gate';
import {
  formatReplyLearningMemoryBlock,
  resolveVerticalEngineId,
} from '@/lib/ai/vertical-intelligence';
import { computeAnglePerformance } from '@/lib/campaigns/service';
import {
  findDuplicateMatch,
  parseLinkedInOrGenericCsv,
  type ParsedImportContact,
} from '@/lib/csv-import';
import {
  buildEnrichedContact,
  computeDashboardMetrics,
  getOrCreateLocalPreferences,
  normalizeContactFieldsForInsert,
  readLocalStore,
  recordActivity,
  upsertLocalCompany,
  writeLocalStore,
  type LocalStoreState,
} from '@/lib/db/local-adapter';
import { isSupabaseConfigured } from '@/lib/db/supabase-config';
import { getRuntimeEnvSummary } from '@/lib/env';
import type {
  AIAnalysisLogRecord,
  ContactRecord,
  ConversationMessageRecord,
  ConversationRecord,
  EnrichedContact,
  FieldProvenanceValue,
  InvestorProfileRecord,
  OpportunityScoreRecord,
  OutreachDraftRecord,
  UserPreferencesRecord,
} from '@/lib/db/types';
import type {
  InvestorStageStatus,
  InvestorType,
  MessageStrategy,
  OutreachPriority,
  WorkflowStatus,
} from '@/lib/constants';
import {
  clampScore,
  matchesProductQuery,
  newId,
  normalizeCompanyName,
  normalizeFullName,
  nowIso,
  todayDateStr,
} from '@/lib/utils';

export interface ContactQueryOptions {
  search?: string;
  product?: string;
  category?: string;
  industry?: string;
  location?: string;
  designation?: string;
  priority?: OutreachPriority | '';
  status?: WorkflowStatus | '';
  dateFrom?: string;
  dateTo?: string;
  investorsOnly?: boolean;
  duplicatesOnly?: boolean;
  sortBy?: 'created_at' | 'full_name' | 'composite_score' | 'updated_at';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface ContactListResult {
  items: EnrichedContact[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  facets: {
    industries: string[];
    locations: string[];
    designations: string[];
  };
}

function logAIExecution(
  state: LocalStoreState,
  userId: string,
  contactId: string | null,
  operation: string,
  meta: {
    provider: string;
    model: string;
    prompt_id: string;
    prompt_version: string;
    status: 'success' | 'fallback' | 'error';
    latency_ms: number;
    input_tokens_est?: number;
    output_tokens_est?: number;
    estimated_cost_usd?: number;
    input_hash: string;
    error_message: string | null;
  },
): AIAnalysisLogRecord {
  const entry: AIAnalysisLogRecord = {
    id: newId(),
    user_id: userId,
    contact_id: contactId,
    operation,
    provider: meta.provider,
    model: meta.model,
    prompt_id: meta.prompt_id,
    prompt_version: meta.prompt_version,
    status: meta.status,
    latency_ms: meta.latency_ms,
    input_tokens_est: meta.input_tokens_est ?? null,
    output_tokens_est: meta.output_tokens_est ?? null,
    estimated_cost_usd: meta.estimated_cost_usd ?? null,
    input_hash: meta.input_hash,
    error_message: meta.error_message,
    created_at: nowIso(),
  };
  state.ai_analysis_logs.unshift(entry);
  if (state.ai_analysis_logs.length > 1000) {
    state.ai_analysis_logs = state.ai_analysis_logs.slice(0, 1000);
  }
  return entry;
}

function buildInitialProvenance(c: Partial<ParsedImportContact>): Record<string, FieldProvenanceValue> {
  const prov: Record<string, FieldProvenanceValue> = {};
  const sourceTag: FieldProvenanceValue =
    c.data_source === 'linkedin_export' || c.data_source === 'authorized_api'
      ? 'verified'
      : 'user_supplied';
  const keys: Array<keyof ParsedImportContact> = [
    'full_name',
    'linkedin_url',
    'email',
    'current_designation',
    'company_name',
    'industry',
    'location',
    'professional_background',
    'relevant_experience',
    'relationship_context',
    'connected_on',
    'last_interaction_date',
    'existing_conversation_notes',
  ];
  for (const k of keys) {
    prov[k] = c[k] ? sourceTag : 'missing';
  }
  return prov;
}

export function getFounderCommandCentre(userId: string) {
  const state = readLocalStore();
  const contacts = state.contacts.filter((c) => c.user_id === userId && !c.archived_at);
  const enriched = contacts.map((c) => buildEnrichedContact(state, userId, c));
  const today = todayDateStr();

  const eligibleForToday = enriched
    .filter(
      (c) =>
        c.latest_score &&
        c.latest_score.recommended_motion !== 'skip' &&
        ['NEW', 'ANALYZED', 'MESSAGE_READY', 'APPROVED'].includes(c.workflow_status) &&
        !c.is_duplicate,
    )
    .sort((a, b) => (b.latest_score?.composite_score || 0) - (a.latest_score?.composite_score || 0));

  const contactToday = eligibleForToday.slice(0, 10);

  const topCaTaxoBrain = enriched
    .filter(
      (c) =>
        c.workflow_status !== 'NOT_INTERESTED' &&
        (c.latest_score?.recommended_product === 'TaxoBrain' ||
          c.classifications.some((cl) => cl.category === 'TaxoBrain Sales')),
    )
    .sort((a, b) => (b.latest_score?.composite_score || 0) - (a.latest_score?.composite_score || 0))
    .slice(0, 5);

  const clinicOwners = enriched
    .filter(
      (c) =>
        c.workflow_status !== 'NOT_INTERESTED' &&
        (c.latest_score?.recommended_product === 'Doctor Diary' ||
          c.classifications.some((cl) => cl.category === 'Doctor Diary Sales')) &&
        (c.latest_score?.decision_making_authority || 0) >= 65,
    )
    .sort((a, b) => (b.latest_score?.composite_score || 0) - (a.latest_score?.composite_score || 0))
    .slice(0, 5);

  const eudrIntroducers = enriched
    .filter(
      (c) =>
        c.workflow_status !== 'NOT_INTERESTED' &&
        (c.latest_score?.recommended_product === 'EUDR Compliance' ||
          c.classifications.some(
            (cl) =>
              cl.category === 'EUDR Sales' ||
              (cl.product_id === 'eudr-compliance' &&
                (cl.category === 'Strategic Partnership' || cl.category === 'Distribution / Channel Partner')),
          )),
    )
    .sort(
      (a, b) =>
        (b.latest_score?.partnership_relevance || 0) +
        (b.latest_score?.business_relevance || 0) -
        ((a.latest_score?.partnership_relevance || 0) + (a.latest_score?.business_relevance || 0)),
    )
    .slice(0, 5);

  const topInvestors = enriched
    .filter((c) => c.is_investor && c.workflow_status !== 'NOT_INTERESTED')
    .sort(
      (a, b) =>
        (b.investor_profile?.fit_score ?? b.latest_score?.investment_relevance ?? 0) -
        (a.investor_profile?.fit_score ?? a.latest_score?.investment_relevance ?? 0),
    )
    .slice(0, 5);

  const repliedUnfollowed = enriched.filter((c) => {
    const conv = state.conversations.find((cv) => cv.user_id === userId && cv.contact_id === c.id);
    const hasPending = c.pending_follow_ups.some((f) => f.due_date <= today);
    return (
      c.workflow_status === 'REPLIED' ||
      (conv &&
        conv.interest_level !== 'Negative' &&
        c.workflow_status !== 'CONVERTED' &&
        c.workflow_status !== 'NOT_INTERESTED' &&
        hasPending)
    );
  });

  // Honest conversion ratio by product
  const productStats = ['Doctor Diary', 'TaxoBrain', 'EUDR Compliance', 'Investment & Strategic Partnerships'].map(
    (name) => {
      const cohort = enriched.filter((c) => {
        const rp = c.latest_score?.recommended_product;
        return name === 'Investment & Strategic Partnerships'
          ? rp === 'Investment' || rp === name
          : rp === name;
      });
      const researched = cohort.filter((c) => Boolean(c.last_researched_at)).length;
      const sent = cohort.filter((c) =>
        ['MANUALLY_SENT', 'REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status),
      ).length;
      const replies = cohort.filter((c) =>
        ['REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status),
      ).length;
      const qualified = cohort.filter((c) => ['QUALIFIED', 'CONVERTED'].includes(c.workflow_status)).length;
      const meetings = cohort.filter((c) => c.meeting_scheduled).length;
      const converted = cohort.filter((c) => c.workflow_status === 'CONVERTED' && !c.is_investor).length;
      const revenueInr = cohort
        .filter((c) => c.workflow_status === 'CONVERTED' && !c.is_investor)
        .reduce((sum, c) => sum + Number(c.deal_value_inr || 0), 0);
      return {
        product: name,
        prospects: cohort.length,
        researched,
        sent,
        replies,
        qualified,
        meetings,
        converted,
        revenue_inr: Math.round(revenueInr),
        conversion_rate_pct: sent > 0 ? Math.round((converted / sent) * 100) : 0,
      };
    },
  );
  const topProduct = [...productStats].sort((a, b) => b.converted - a.converted || b.qualified - a.qualified)[0];

  const nextThreeHours: Array<{ slot: string; action: string; reason: string; href: string }> = [];
  if (repliedUnfollowed.length > 0) {
    nextThreeHours.push({
      slot: '0:00 – 0:45',
      action: `Respond to ${repliedUnfollowed.length} warm replied contact(s)`,
      reason: 'Active conversations convert far faster than cold outreach.',
      href: '/conversations',
    });
  }
  const readyApprove = enriched.filter((c) => c.workflow_status === 'MESSAGE_READY').length;
  if (readyApprove > 0) {
    nextThreeHours.push({
      slot: nextThreeHours.length ? '0:45 – 1:45' : '0:00 – 1:00',
      action: `Review, verify quality gate, and manually send ${Math.min(10, readyApprove)} ready draft(s)`,
      reason: 'Keep daily LinkedIn volume high-signal and personally verified.',
      href: '/outreach',
    });
  }
  if (topInvestors.length > 0 && nextThreeHours.length < 3) {
    nextThreeHours.push({
      slot: nextThreeHours.length === 2 ? '1:45 – 2:30' : '1:00 – 2:00',
      action: `Verify mandates & prep founder notes for ${topInvestors.length} top investor(s)`,
      reason: 'Separate investor track requires tailored stage/sector alignment.',
      href: '/investors',
    });
  }
  if (nextThreeHours.length < 3) {
    nextThreeHours.push({
      slot: nextThreeHours.length === 2 ? '2:30 – 3:00' : '2:00 – 3:00',
      action:
        contacts.length === 0
          ? 'Import LinkedIn Connections.csv to populate intelligence'
          : `Classify unprocessed contacts & review top ${Math.min(10, contactToday.length)} TaxoBrain/Doctor Diary/EUDR prospects`,
      reason: 'Feeds tomorrow’s human-approved outreach queue.',
      href: '/contacts',
    });
  }

  return {
    contact_today: contactToday,
    top_ca_taxobrain: topCaTaxoBrain,
    clinic_owners: clinicOwners,
    eudr_introducers: eudrIntroducers,
    top_investors: topInvestors,
    replied_unfollowed: repliedUnfollowed.slice(0, 8),
    product_stats: productStats,
    highest_converting_product: topProduct?.converted || topProduct?.qualified ? topProduct.product : 'Insufficient outcome data',
    next_three_hours: nextThreeHours,
  };
}

export function getDashboardData(userId: string) {
  const state = readLocalStore();
  const metrics = computeDashboardMetrics(state, userId);
  const contacts = state.contacts.filter((c) => c.user_id === userId && !c.archived_at);
  const contactMap = new Map(contacts.map((c) => [c.id, c]));

  const enriched = contacts.map((c) => buildEnrichedContact(state, userId, c));
  const priorityQueue = enriched
    .filter(
      (c) =>
        c.latest_score &&
        c.latest_score.outreach_priority === 'High' &&
        !['CONVERTED', 'NOT_INTERESTED'].includes(c.workflow_status),
    )
    .sort((a, b) => (b.latest_score?.composite_score || 0) - (a.latest_score?.composite_score || 0))
    .slice(0, 8);

  const today = todayDateStr();
  const pendingFollowUps = state.follow_ups
    .filter((f) => f.user_id === userId && f.status === 'PENDING' && contactMap.has(f.contact_id))
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .map((f) => ({
      ...f,
      contact_name: contactMap.get(f.contact_id)?.full_name || 'Unknown',
      company_name: contactMap.get(f.contact_id)?.company_name || null,
    }));

  const unclassifiedCount = enriched.filter((c) => !c.latest_score).length;
  const readyToApprove = enriched.filter((c) => c.workflow_status === 'MESSAGE_READY').length;
  const highUncontacted = enriched.filter(
    (c) =>
      c.latest_score?.outreach_priority === 'High' &&
      ['NEW', 'ANALYZED', 'MESSAGE_READY', 'APPROVED'].includes(c.workflow_status),
  ).length;

  const recommendedFocus: string[] = [];
  if (metrics.total_imported_contacts === 0) {
    recommendedFocus.push('Import your LinkedIn Connections.csv or add key profiles manually to begin analysis.');
  } else {
    if (pendingFollowUps.filter((f) => f.due_date < today).length > 0) {
      recommendedFocus.push(`Follow up on ${pendingFollowUps.filter((f) => f.due_date < today).length} overdue commitment(s).`);
    }
    if (unclassifiedCount > 0) {
      recommendedFocus.push(`Classify ${unclassifiedCount} unprocessed contact(s) across Doctor Diary, TaxoBrain, EUDR, and Investors.`);
    }
    if (readyToApprove > 0) {
      recommendedFocus.push(`Review and approve ${readyToApprove} drafted LinkedIn message(s) for manual sending.`);
    }
    if (highUncontacted > 0) {
      recommendedFocus.push(`Prioritize ${highUncontacted} high-scoring opportunity contact(s) not yet manually sent.`);
    }
    if (metrics.duplicates_detected > 0) {
      recommendedFocus.push(`Review ${metrics.duplicates_detected} flagged duplicate contact(s).`);
    }
    if (recommendedFocus.length === 0) {
      recommendedFocus.push('Pipeline is up to date. Import new connections or log incoming LinkedIn replies.');
    }
  }

  const aiLogs = state.ai_analysis_logs.filter((l) => l.user_id === userId);
  const totalEstCostUsd = Number(
    aiLogs.reduce((acc, l) => acc + (l.estimated_cost_usd || 0), 0).toFixed(4),
  );

  return {
    metrics,
    command_centre: getFounderCommandCentre(userId),
    recent_activities: state.outreach_activities.filter((a) => a.user_id === userId).slice(0, 15),
    priority_queue: priorityQueue,
    overdue_follow_ups: pendingFollowUps.filter((f) => f.due_date < today),
    upcoming_follow_ups: pendingFollowUps.filter((f) => f.due_date >= today).slice(0, 8),
    daily_report: {
      generated_at: nowIso(),
      unclassified_count: unclassifiedCount,
      ready_to_approve_count: readyToApprove,
      high_priority_uncontacted: highUncontacted,
      overdue_follow_up_count: pendingFollowUps.filter((f) => f.due_date < today).length,
      duplicate_count: metrics.duplicates_detected,
      recommended_focus: recommendedFocus,
    },
    ai_usage: {
      total_calls: aiLogs.length,
      genuine_ai_calls: aiLogs.filter((l) => l.status === 'success').length,
      fallback_calls: aiLogs.filter((l) => l.status === 'fallback').length,
      estimated_cost_usd: totalEstCostUsd,
    },
    system_status: {
      storage_mode: isSupabaseConfigured() ? 'supabase_configured' : 'local_workspace',
      ai: getAIStatus(),
      env: getRuntimeEnvSummary(),
    },
  };
}

export function listContacts(userId: string, opts: ContactQueryOptions = {}): ContactListResult {
  const state = readLocalStore();
  const baseContacts = state.contacts.filter((c) => c.user_id === userId && !c.archived_at);

  const industries = Array.from(
    new Set(baseContacts.map((c) => c.industry).filter((x): x is string => Boolean(x))),
  ).sort();
  const locations = Array.from(
    new Set(baseContacts.map((c) => c.location).filter((x): x is string => Boolean(x))),
  ).sort();
  const designations = Array.from(
    new Set(baseContacts.map((c) => c.current_designation).filter((x): x is string => Boolean(x))),
  ).sort();

  let items = baseContacts.map((c) => buildEnrichedContact(state, userId, c));

  if (opts.search?.trim()) {
    const q = opts.search.trim().toLowerCase();
    items = items.filter((c) =>
      [
        c.full_name,
        c.company_name,
        c.current_designation,
        c.industry,
        c.location,
        c.existing_conversation_notes,
        c.tags.join(' '),
        c.classifications.map((cl) => cl.category).join(' '),
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }

  if (opts.product?.trim()) {
    items = items.filter((c) =>
      matchesProductQuery(opts.product!, c.latest_score?.recommended_product, c.classifications),
    );
  }

  if (opts.category?.trim()) {
    const cat = opts.category.trim();
    items = items.filter((c) => c.classifications.some((cl) => cl.category === cat));
  }

  if (opts.industry?.trim()) {
    const ind = opts.industry.trim().toLowerCase();
    items = items.filter((c) => (c.industry || '').toLowerCase() === ind);
  }

  if (opts.location?.trim()) {
    const loc = opts.location.trim().toLowerCase();
    items = items.filter((c) => (c.location || '').toLowerCase().includes(loc));
  }

  if (opts.designation?.trim()) {
    const des = opts.designation.trim().toLowerCase();
    items = items.filter((c) => (c.current_designation || '').toLowerCase().includes(des));
  }

  if (opts.priority) {
    items = items.filter((c) => c.latest_score?.outreach_priority === opts.priority);
  }

  if (opts.status) {
    items = items.filter((c) => c.workflow_status === opts.status);
  }

  if (opts.dateFrom) {
    items = items.filter((c) => c.created_at.slice(0, 10) >= opts.dateFrom!);
  }
  if (opts.dateTo) {
    items = items.filter((c) => c.created_at.slice(0, 10) <= opts.dateTo!);
  }

  if (opts.investorsOnly) {
    items = items.filter(
      (c) =>
        c.is_investor ||
        c.investor_profile !== null ||
        c.classifications.some((cl) => cl.category === 'Investor' || cl.category === 'Incubator / Government Ecosystem'),
    );
  }

  if (opts.duplicatesOnly) {
    items = items.filter((c) => c.is_duplicate);
  }

  const sortBy = opts.sortBy || 'created_at';
  const dir = opts.sortDir === 'asc' ? 1 : -1;
  items.sort((a, b) => {
    if (sortBy === 'full_name') return a.full_name.localeCompare(b.full_name) * dir;
    if (sortBy === 'composite_score') {
      return ((a.latest_score?.composite_score ?? -1) - (b.latest_score?.composite_score ?? -1)) * dir;
    }
    if (sortBy === 'updated_at') return a.updated_at.localeCompare(b.updated_at) * dir;
    return a.created_at.localeCompare(b.created_at) * dir;
  });

  const pageSize = Math.max(1, Math.min(200, opts.pageSize || 25));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, opts.page || 1));
  const slice = items.slice((page - 1) * pageSize, page * pageSize);

  return {
    items: slice,
    total,
    page,
    pageSize,
    totalPages,
    facets: { industries, locations, designations },
  };
}

export function getContactDetail(userId: string, contactId: string): {
  contact: EnrichedContact;
  conversations: Array<ConversationRecord & { messages: ConversationMessageRecord[] }>;
  activities: LocalStoreState['outreach_activities'];
  draft_history: OutreachDraftRecord[];
  score_history: OpportunityScoreRecord[];
  ai_logs: AIAnalysisLogRecord[];
} | null {
  const state = readLocalStore();
  const raw = state.contacts.find(
    (c) => c.user_id === userId && c.id === contactId && !c.archived_at,
  );
  if (!raw) return null;

  const conversations = state.conversations
    .filter((cv) => cv.user_id === userId && cv.contact_id === contactId)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map((cv) => ({
      ...cv,
      messages: state.conversation_messages
        .filter((m) => m.user_id === userId && m.conversation_id === cv.id)
        .sort((a, b) => a.sent_at.localeCompare(b.sent_at)),
    }));

  return {
    contact: buildEnrichedContact(state, userId, raw),
    conversations,
    activities: state.outreach_activities.filter(
      (a) => a.user_id === userId && a.contact_id === contactId,
    ),
    draft_history: state.outreach_drafts
      .filter((d) => d.user_id === userId && d.contact_id === contactId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    score_history: state.opportunity_scores
      .filter((s) => s.user_id === userId && s.contact_id === contactId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    ai_logs: state.ai_analysis_logs.filter(
      (l) => l.user_id === userId && l.contact_id === contactId,
    ),
  };
}

export function createContactRecord(
  userId: string,
  input: Partial<ParsedImportContact> & { full_name: string },
  options?: { allowDuplicateFlag?: boolean },
): { contact: ContactRecord; duplicate_of: ContactRecord | null; duplicate_reason: string | null } {
  const state = readLocalStore();
  const existing = state.contacts.filter((c) => c.user_id === userId && !c.archived_at);
  const dup = findDuplicateMatch(input, existing);

  if (dup && !options?.allowDuplicateFlag) {
    return {
      contact: dup.match,
      duplicate_of: dup.match,
      duplicate_reason: dup.reason,
    };
  }

  const company = input.company_name
    ? upsertLocalCompany(state, userId, input.company_name, {
        industry: input.industry,
        location: input.location,
        data_source: input.data_source || 'manual',
      })
    : null;

  const { normalized_linkedin_url, normalized_email } = normalizeContactFieldsForInsert({
    linkedin_url: input.linkedin_url,
    email: input.email,
  });

  const ts = nowIso();
  const parts = input.full_name.trim().split(/\s+/);
  const contact: ContactRecord = {
    id: newId(),
    user_id: userId,
    company_id: company?.id || null,
    full_name: input.full_name.trim(),
    first_name: input.first_name?.trim() || parts[0] || null,
    last_name:
      input.last_name?.trim() || (parts.length > 1 ? parts.slice(1).join(' ') : null),
    linkedin_url: normalized_linkedin_url || input.linkedin_url?.trim() || null,
    normalized_linkedin_url,
    email: normalized_email || input.email?.trim() || null,
    normalized_email,
    current_designation: input.current_designation?.trim() || null,
    company_name: input.company_name?.trim() || null,
    industry: input.industry?.trim() || null,
    location: input.location?.trim() || null,
    professional_background: input.professional_background?.trim() || null,
    seniority: null,
    relevant_experience: input.relevant_experience?.trim() || null,
    decision_making_authority: null,
    business_category: null,
    potential_business_relevance: null,
    relationship_context: input.relationship_context?.trim() || null,
    connected_on: input.connected_on || null,
    last_interaction_date: input.last_interaction_date || null,
    existing_conversation_notes: input.existing_conversation_notes?.trim() || null,
    workflow_status: 'NEW',
    data_source: input.data_source || 'manual',
    field_provenance: buildInitialProvenance(input),
    tags: input.tags || [],
    is_investor: false,
    is_duplicate: Boolean(dup),
    duplicate_of_id: dup?.match.id || null,
    meeting_scheduled: false,
    deal_value_inr: null,
    archived_at: null,
    created_at: ts,
    updated_at: ts,
  };

  state.contacts.unshift(contact);
  recordActivity(state, userId, {
    contact_id: contact.id,
    activity_type: 'contact_created',
    description: `Added ${contact.full_name} via ${contact.data_source.replace(/_/g, ' ')}.`,
    new_status: 'NEW',
    metadata: dup ? { duplicate_reason: dup.reason, duplicate_of_id: dup.match.id } : {},
  });
  writeLocalStore(state);

  return {
    contact,
    duplicate_of: dup?.match || null,
    duplicate_reason: dup?.reason || null,
  };
}

export function importContactsFromCsv(
  userId: string,
  csvText: string,
  options: {
    source?: 'linkedin_export' | 'csv_upload';
    duplicateStrategy?: 'skip' | 'flag' | 'update_missing';
  } = {},
) {
  const parsed = parseLinkedInOrGenericCsv(csvText, options.source || 'linkedin_export');
  const duplicateStrategy = options.duplicateStrategy || 'skip';
  const state = readLocalStore();
  const userContacts = state.contacts.filter((c) => c.user_id === userId && !c.archived_at);

  let imported = 0;
  let skippedDuplicates = 0;
  let updatedExisting = 0;
  let flaggedDuplicates = 0;
  const createdIds: string[] = [];
  const duplicateDetails: Array<{ name: string; matched_name: string; reason: string }> = [];
  const recordsRequiringReview: Array<{ name: string; flags: string[] }> = [];

  for (const row of parsed.contacts) {
    const dup = findDuplicateMatch(row, userContacts);
    if (dup) {
      duplicateDetails.push({
        name: row.full_name,
        matched_name: dup.match.full_name,
        reason: dup.reason,
      });

      if (duplicateStrategy === 'skip') {
        skippedDuplicates += 1;
        continue;
      }

      if (duplicateStrategy === 'update_missing') {
        const target = dup.match;
        const fieldsToFill: Array<keyof ContactRecord & keyof ParsedImportContact> = [
          'email',
          'linkedin_url',
          'current_designation',
          'company_name',
          'industry',
          'location',
          'professional_background',
          'relevant_experience',
          'relationship_context',
          'connected_on',
          'last_interaction_date',
          'existing_conversation_notes',
        ];
        let changed = false;
        for (const f of fieldsToFill) {
          if (!target[f] && row[f]) {
            (target as unknown as Record<string, unknown>)[f] = row[f];
            target.field_provenance[f] =
              row.data_source === 'linkedin_export' ? 'verified' : 'user_supplied';
            changed = true;
          }
        }
        if (changed) {
          const norm = normalizeContactFieldsForInsert(target);
          target.normalized_linkedin_url = norm.normalized_linkedin_url;
          target.normalized_email = norm.normalized_email;
          target.updated_at = nowIso();
          updatedExisting += 1;
        } else {
          skippedDuplicates += 1;
        }
        continue;
      }
    }

    const company = row.company_name
      ? upsertLocalCompany(state, userId, row.company_name, {
          industry: row.industry,
          location: row.location,
          data_source: row.data_source,
        })
      : null;

    const { normalized_linkedin_url, normalized_email } = normalizeContactFieldsForInsert(row);
    const ts = nowIso();
    const contact: ContactRecord = {
      id: newId(),
      user_id: userId,
      company_id: company?.id || null,
      full_name: row.full_name,
      first_name: row.first_name,
      last_name: row.last_name,
      linkedin_url: normalized_linkedin_url || row.linkedin_url,
      normalized_linkedin_url,
      email: normalized_email,
      normalized_email,
      current_designation: row.current_designation,
      company_name: row.company_name,
      industry: row.industry,
      location: row.location,
      professional_background: row.professional_background,
      seniority: null,
      relevant_experience: row.relevant_experience,
      decision_making_authority: null,
      business_category: null,
      potential_business_relevance: null,
      relationship_context: row.relationship_context,
      connected_on: row.connected_on,
      last_interaction_date: row.last_interaction_date,
      existing_conversation_notes: row.existing_conversation_notes,
      workflow_status: 'NEW',
      data_source: row.data_source,
      field_provenance: buildInitialProvenance(row),
      tags: row.tags,
      is_investor: false,
      is_duplicate: Boolean(dup),
      duplicate_of_id: dup?.match.id || null,
      meeting_scheduled: false,
      deal_value_inr: null,
      raw_import_data: row.raw_import_data || null,
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    };

    if (row.review_flags && row.review_flags.length > 0) {
      recordsRequiringReview.push({ name: row.full_name, flags: row.review_flags });
    }

    state.contacts.unshift(contact);
    userContacts.push(contact);
    createdIds.push(contact.id);
    imported += 1;
    if (dup) flaggedDuplicates += 1;
  }

  recordActivity(state, userId, {
    activity_type: 'csv_import',
    description: `Imported ${imported} contact(s) (${parsed.detectedFormat}). Skipped ${skippedDuplicates} duplicate(s), updated ${updatedExisting}, invalid ${parsed.invalidRecords.length}, review ${recordsRequiringReview.length}.`,
    metadata: {
      detected_format: parsed.detectedFormat,
      imported,
      skipped_duplicates: skippedDuplicates,
      updated_existing: updatedExisting,
      flagged_duplicates: flaggedDuplicates,
      invalid_records: parsed.invalidRecords.length,
      records_requiring_review: recordsRequiringReview.length,
      skipped_blank_rows: parsed.skippedRows,
    },
  });

  writeLocalStore(state);

  return {
    detected_format: parsed.detectedFormat,
    headers: parsed.headers,
    total_rows_parsed: parsed.contacts.length,
    imported,
    skipped_duplicates: skippedDuplicates,
    updated_existing: updatedExisting,
    flagged_duplicates: flaggedDuplicates,
    invalid_records: parsed.invalidRecords,
    invalid_count: parsed.invalidRecords.length,
    records_requiring_review: recordsRequiringReview,
    review_count: recordsRequiringReview.length,
    skipped_blank_rows: parsed.skippedRows,
    warnings: parsed.warnings,
    duplicate_samples: duplicateDetails.slice(0, 20),
    created_ids: createdIds,
  };
}

export async function classifyContactById(userId: string, contactId: string) {
  const state = readLocalStore();
  const contact = state.contacts.find(
    (c) => c.user_id === userId && c.id === contactId && !c.archived_at,
  );
  if (!contact) return null;

  const prefs = getOrCreateLocalPreferences(state, userId);
  const latestResearch =
    state.contact_research
      .filter((r) => r.user_id === userId && r.contact_id === contactId)
      .sort((a, b) => b.researched_at.localeCompare(a.researched_at))[0] || null;
  const aiResult = await runContactClassification(contact, prefs, { latestResearch });
  const out = aiResult.data;
  const ts = nowIso();
  const sourceType: 'ai_inferred' | 'rules_baseline' =
    aiResult.meta.provider === 'rules_baseline' ? 'rules_baseline' : 'ai_inferred';

  // Replace classifications for this contact
  state.contact_classifications = state.contact_classifications.filter(
    (cl) => !(cl.user_id === userId && cl.contact_id === contactId),
  );
  for (const cat of out.categories) {
    state.contact_classifications.push({
      id: newId(),
      user_id: userId,
      contact_id: contactId,
      category: cat.category,
      product_id: cat.product_id,
      confidence: clampScore(cat.confidence),
      is_primary: cat.is_primary,
      rationale: cat.rationale,
      source: sourceType,
      prompt_version: aiResult.meta.prompt_version,
      created_at: ts,
    });
  }

  // Mark previous scores non-latest
  for (const s of state.opportunity_scores) {
    if (s.user_id === userId && s.contact_id === contactId && s.is_latest) {
      s.is_latest = false;
    }
  }

  const score: OpportunityScoreRecord = {
    id: newId(),
    user_id: userId,
    contact_id: contactId,
    business_relevance: clampScore(out.scores.business_relevance),
    decision_making_authority: clampScore(out.scores.decision_making_authority),
    potential_buying_intent: clampScore(out.scores.potential_buying_intent),
    investment_relevance: clampScore(out.scores.investment_relevance),
    partnership_relevance: clampScore(out.scores.partnership_relevance),
    composite_score: clampScore(out.composite_score),
    outreach_priority: out.outreach_priority,
    recommended_product: out.recommended_product,
    recommended_motion: out.recommended_motion,
    score_rationale: out.score_rationale,
    opportunity_explanation: out.opportunity_explanation,
    confidence_notes: out.confidence_notes,
    confidence_level: out.confidence_level || 'Low',
    insufficient_info: Boolean(out.insufficient_info),
    product_matches: out.product_matches || [],
    is_fallback: aiResult.meta.is_fallback_warning,
    analysis_source: sourceType,
    prompt_version: aiResult.meta.prompt_version,
    is_latest: true,
    created_at: ts,
  };
  state.opportunity_scores.unshift(score);

  // Save missing fields + verified vs inferred facts separately
  contact.missing_fields = [
    !contact.current_designation?.trim() ? 'current_designation' : null,
    !contact.company_name?.trim() ? 'company_name' : null,
    !contact.industry?.trim() ? 'industry' : null,
    !contact.location?.trim() ? 'location' : null,
    !contact.email?.trim() ? 'email' : null,
  ].filter((x): x is string => Boolean(x));
  contact.verified_facts = {
    full_name: contact.full_name,
    current_designation: contact.field_provenance.current_designation === 'ai_inferred' ? null : contact.current_designation,
    company_name: contact.field_provenance.company_name === 'ai_inferred' ? null : contact.company_name,
    industry: contact.field_provenance.industry === 'ai_inferred' ? null : contact.industry,
    location: contact.field_provenance.location === 'ai_inferred' ? null : contact.location,
  };
  contact.inferred_facts = {
    seniority: out.seniority,
    inferred_industry: out.inferred_industry,
    decision_making_authority: out.decision_making_authority_summary,
    confidence_level: out.confidence_level || 'Low',
  };
  contact.last_analyzed_at = ts;
  contact.ready_for_review_at = ts;
  contact.processing_status = 'READY_FOR_REVIEW';

  // Update contact inferred fields while preserving verified provenance
  contact.seniority = out.seniority;
  contact.field_provenance.seniority = 'ai_inferred';
  if (!contact.industry && out.inferred_industry) {
    contact.industry = out.inferred_industry;
    contact.field_provenance.industry = 'ai_inferred';
  }
  contact.decision_making_authority = out.decision_making_authority_summary;
  contact.field_provenance.decision_making_authority = 'ai_inferred';
  const primaryCat = out.categories.find((c) => c.is_primary) || out.categories[0];
  contact.business_category = primaryCat.category;
  contact.field_provenance.business_category = 'ai_inferred';
  contact.potential_business_relevance = out.potential_business_relevance;
  contact.field_provenance.potential_business_relevance = 'ai_inferred';

  const isInvestorFlag =
    Boolean(out.investor_assessment?.is_investor) ||
    out.categories.some(
      (c) => c.category === 'Investor' || c.category === 'Incubator / Government Ecosystem',
    );
  contact.is_investor = isInvestorFlag;

  if (isInvestorFlag) {
    const existingIp = state.investor_profiles.find(
      (ip) => ip.user_id === userId && ip.contact_id === contactId,
    );
    const invType: InvestorType = out.investor_assessment?.investor_type || 'Angel Investor';
    if (!existingIp) {
      const ip: InvestorProfileRecord = {
        id: newId(),
        user_id: userId,
        contact_id: contactId,
        investor_type: invType,
        investment_stage: out.investor_assessment?.investment_stage_verified || null,
        sector_preferences: out.investor_assessment?.sector_preferences_verified || [],
        geography: out.investor_assessment?.geography || contact.location || null,
        typical_cheque_size: out.investor_assessment?.typical_cheque_size_verified || null,
        cheque_size_verified: Boolean(out.investor_assessment?.typical_cheque_size_verified),
        portfolio_relevance: out.investor_assessment?.portfolio_relevance || null,
        founder_accessibility: out.investor_assessment?.founder_accessibility || 'Unknown',
        strategic_value_notes: null,
        fit_score: out.investor_assessment?.fit_score ?? clampScore(out.scores.investment_relevance),
        fit_rationale: out.investor_assessment?.fit_rationale || out.score_rationale.investment_relevance,
        stage_status: 'IDENTIFIED',
        verified_facts: {
          designation: contact.current_designation,
          company: contact.company_name,
          location: contact.location,
        },
        inferred_notes: {
          source: sourceType,
          confidence_notes: out.confidence_notes,
        },
        created_at: ts,
        updated_at: ts,
      };
      state.investor_profiles.push(ip);
    } else {
      existingIp.fit_score = out.investor_assessment?.fit_score ?? existingIp.fit_score;
      existingIp.fit_rationale =
        out.investor_assessment?.fit_rationale || existingIp.fit_rationale;
      existingIp.updated_at = ts;
    }
  }

  const prevStatus = contact.workflow_status;
  if (contact.workflow_status === 'NEW') {
    contact.workflow_status = 'ANALYZED';
  }
  contact.updated_at = ts;

  logAIExecution(state, userId, contactId, 'classify_contact', aiResult.meta);
  recordActivity(state, userId, {
    contact_id: contactId,
    activity_type: 'contact_classified',
    description: `Classified ${contact.full_name} as ${primaryCat.category} (${out.outreach_priority}, score ${score.composite_score}) via ${aiResult.meta.provider}.`,
    previous_status: prevStatus,
    new_status: contact.workflow_status,
    metadata: {
      provider: aiResult.meta.provider,
      model: aiResult.meta.model,
      prompt_version: aiResult.meta.prompt_version,
      composite_score: score.composite_score,
    },
  });

  writeLocalStore(state);
  return {
    contact: buildEnrichedContact(state, userId, contact),
    meta: aiResult.meta,
  };
}

export async function generateDraftForContact(
  userId: string,
  contactId: string,
  options: { language?: 'en' | 'hinglish'; customContext?: string; strategy?: MessageStrategy } = {},
) {
  const state = readLocalStore();
  const contact = state.contacts.find(
    (c) => c.user_id === userId && c.id === contactId && !c.archived_at,
  );
  if (!contact) return null;

  const prefs = getOrCreateLocalPreferences(state, userId);
  const score =
    state.opportunity_scores.find(
      (s) => s.user_id === userId && s.contact_id === contactId && s.is_latest,
    ) || null;
  const language = options.language || prefs.default_language;

  const previousOutbound = state.conversation_messages
    .filter((m) => m.user_id === userId && m.contact_id === contactId && m.direction === 'outbound')
    .sort((a, b) => a.sent_at.localeCompare(b.sent_at));

  const verticalForLearning = resolveVerticalEngineId(score, contact);
  const learningMemoryBlock = formatReplyLearningMemoryBlock({
    vertical: verticalForLearning,
    rows: computeAnglePerformance({
      contacts: state.contacts.filter((c) => c.user_id === userId && !c.archived_at),
      drafts: state.outreach_drafts.filter((d) => d.user_id === userId),
      conversations: state.conversations.filter((c) => c.user_id === userId),
    }),
  });

  const latestResearch =
    state.contact_research
      .filter((r) => r.user_id === userId && r.contact_id === contactId)
      .sort((a, b) => b.researched_at.localeCompare(a.researched_at))[0] || null;

  const aiResult = await runMessageGeneration({
    contact,
    score,
    prefs,
    language,
    customContext: options.customContext,
    preferredStrategy: options.strategy,
    previousOutbound,
    latestResearch,
    learningMemoryBlock,
  });

  const ts = nowIso();
  for (const d of state.outreach_drafts) {
    if (d.user_id === userId && d.contact_id === contactId && d.is_active) {
      d.is_active = false;
    }
  }

  const productId =
    score?.recommended_product === 'Doctor Diary'
      ? 'doctor-diary'
      : score?.recommended_product === 'TaxoBrain'
        ? 'taxobrain'
        : score?.recommended_product === 'EUDR Compliance'
          ? 'eudr-compliance'
          : score?.recommended_motion === 'investment'
            ? 'investment-partnerships'
            : null;

  const draftMotion: OutreachDraftRecord['motion'] =
    score && score.recommended_motion !== 'skip' ? score.recommended_motion : 'nurture';

  const qualityGate = evaluateMessageQuality({
    message: aiResult.data.recommended_message,
    contact,
    score,
    motion: draftMotion,
    previousOutbound,
    conversationalObjective: aiResult.data.conversational_objective,
    isFallback: aiResult.meta.is_fallback_warning,
  });

  const draft: OutreachDraftRecord = {
    id: newId(),
    user_id: userId,
    contact_id: contactId,
    product_id: productId,
    motion: draftMotion,
    language,
    selected_strategy: aiResult.data.selected_strategy,
    strategy_selection_reason: aiResult.data.strategy_selection_reason,
    strategies: aiResult.data.strategies,
    recommended_message: aiResult.data.recommended_message,
    alternative_message: aiResult.data.alternative_message,
    conversational_objective: aiResult.data.conversational_objective,
    supporting_evidence: aiResult.data.supporting_evidence || [],
    potential_objection: aiResult.data.potential_objection || null,
    suggested_next_step: aiResult.data.suggested_next_step || null,
    angle_id: aiResult.data.conversion_strategy?.angle_id || null,
    persuasion_dimension: aiResult.data.conversion_strategy?.persuasion_dimension || null,
    conversion_strategy: aiResult.data.conversion_strategy || null,
    channel_drafts: aiResult.data.channel_drafts || null,
    is_fallback: aiResult.meta.is_fallback_warning,
    approval_status: qualityGate.passed ? 'DRAFT' : 'REJECTED',
    approved_at: null,
    manually_sent_at: null,
    quality_gate: qualityGate,
    ai_provider: aiResult.meta.provider,
    ai_model: aiResult.meta.model,
    prompt_version: aiResult.meta.prompt_version,
    is_active: true,
    created_at: ts,
    updated_at: ts,
  };
  state.outreach_drafts.unshift(draft);

  const prevStatus = contact.workflow_status;
  // Message Quality Gate: NEVER mark MESSAGE_READY if the gate failed or contact should be skipped!
  if (qualityGate.should_send && ['NEW', 'ANALYZED'].includes(contact.workflow_status)) {
    contact.workflow_status = 'MESSAGE_READY';
  }
  contact.updated_at = ts;

  const ip = state.investor_profiles.find(
    (item) => item.user_id === userId && item.contact_id === contactId,
  );
  if (ip && ['IDENTIFIED', 'RESEARCHED'].includes(ip.stage_status)) {
    ip.stage_status = 'OUTREACH_DRAFTED';
    ip.updated_at = ts;
  }

  logAIExecution(state, userId, contactId, 'generate_message', aiResult.meta);
  recordActivity(state, userId, {
    contact_id: contactId,
    activity_type: 'message_drafted',
    description: `Drafted ${language.toUpperCase()} outreach (${draft.selected_strategy.replace(/_/g, ' ')}) for ${contact.full_name}. Ready for human approval.`,
    previous_status: prevStatus,
    new_status: contact.workflow_status,
    metadata: { provider: aiResult.meta.provider, prompt_version: aiResult.meta.prompt_version },
  });

  writeLocalStore(state);
  return {
    draft,
    contact: buildEnrichedContact(state, userId, contact),
    meta: aiResult.meta,
  };
}

export async function analyzeInboundConversation(
  userId: string,
  contactId: string,
  params: {
    inbound_message: string;
    outbound_context?: string;
    channel?: ConversationRecord['channel'];
    subject?: string;
  },
) {
  const state = readLocalStore();
  const contact = state.contacts.find(
    (c) => c.user_id === userId && c.id === contactId && !c.archived_at,
  );
  if (!contact) return null;

  const prefs = getOrCreateLocalPreferences(state, userId);
  const ts = nowIso();

  let conversation = state.conversations.find(
    (cv) => cv.user_id === userId && cv.contact_id === contactId,
  );
  if (!conversation) {
    conversation = {
      id: newId(),
      user_id: userId,
      contact_id: contactId,
      subject: params.subject || `LinkedIn thread with ${contact.full_name}`,
      channel: params.channel || 'linkedin_manual',
      intent_type: null,
      interest_level: null,
      objections: [],
      latest_summary: null,
      recommended_next_action: null,
      recommended_reply: null,
      recommended_stage: null,
      last_message_at: ts,
      created_at: ts,
      updated_at: ts,
    };
    state.conversations.unshift(conversation);
  }

  if (params.outbound_context?.trim()) {
    state.conversation_messages.push({
      id: newId(),
      user_id: userId,
      conversation_id: conversation.id,
      contact_id: contactId,
      direction: 'outbound',
      body: params.outbound_context.trim(),
      sent_at: new Date(Date.now() - 60_000).toISOString(),
      ai_analysis: null,
      created_at: ts,
    });
  }

  const history = state.conversation_messages
    .filter((m) => m.user_id === userId && m.conversation_id === conversation.id)
    .sort((a, b) => a.sent_at.localeCompare(b.sent_at));

  const aiResult = await runConversationAnalysis({
    contact,
    history,
    latestInbound: params.inbound_message.trim(),
    prefs,
  });

  const analysis = aiResult.data;

  const inboundMsg: ConversationMessageRecord = {
    id: newId(),
    user_id: userId,
    conversation_id: conversation.id,
    contact_id: contactId,
    direction: 'inbound',
    body: params.inbound_message.trim(),
    sent_at: ts,
    ai_analysis: analysis as unknown as Record<string, unknown>,
    created_at: ts,
  };
  state.conversation_messages.push(inboundMsg);

  conversation.intent_type = analysis.intent_type;
  conversation.response_category = analysis.response_category || null;
  conversation.interest_level = analysis.interest_level;
  conversation.objections = analysis.objections;
  conversation.latest_summary = analysis.summary;
  conversation.what_they_mean = analysis.what_they_mean || analysis.summary;
  conversation.what_not_to_say = analysis.what_not_to_say || [];
  conversation.recommended_next_action = analysis.recommended_next_action;
  conversation.recommended_reply = analysis.recommended_reply;
  conversation.recommended_stage = analysis.recommended_stage;
  conversation.follow_up_timing = analysis.follow_up_timing || null;
  conversation.polite_only_warning = Boolean(analysis.polite_only_warning);
  conversation.last_message_at = ts;
  conversation.updated_at = ts;

  const prevStatus = contact.workflow_status;
  contact.workflow_status = analysis.recommended_stage;
  contact.last_interaction_date = todayDateStr();
  if (analysis.meeting_intent_detected) {
    contact.meeting_scheduled = true;
  }
  contact.updated_at = ts;

  // Sync investor stage if applicable
  const ip = state.investor_profiles.find(
    (item) => item.user_id === userId && item.contact_id === contactId,
  );
  if (ip) {
    if (analysis.interest_level === 'Negative') ip.stage_status = 'PASSED';
    else if (analysis.meeting_intent_detected) ip.stage_status = 'MEETING_BOOKED';
    else ip.stage_status = 'IN_CONVERSATION';
    ip.updated_at = ts;
  }

  // Create follow-up suggestion when returned
  if (typeof analysis.follow_up_in_days === 'number' && analysis.follow_up_in_days >= 0) {
    const due = new Date(Date.now() + analysis.follow_up_in_days * 86_400_000)
      .toISOString()
      .slice(0, 10);
    state.follow_ups.push({
      id: newId(),
      user_id: userId,
      contact_id: contactId,
      title: `Reply / follow up: ${contact.full_name}`,
      notes: analysis.recommended_next_action,
      due_date: due,
      priority: analysis.interest_level === 'High' ? 'High' : 'Medium',
      status: 'PENDING',
      completed_at: null,
      created_at: ts,
      updated_at: ts,
    });
  }

  logAIExecution(state, userId, contactId, 'analyze_conversation', aiResult.meta);
  recordActivity(state, userId, {
    contact_id: contactId,
    activity_type: 'conversation_analyzed',
    description: `Analyzed reply from ${contact.full_name}: ${analysis.intent_type} / ${analysis.interest_level} interest. Stage updated ${prevStatus} → ${contact.workflow_status}.`,
    previous_status: prevStatus,
    new_status: contact.workflow_status,
    metadata: {
      provider: aiResult.meta.provider,
      interest_level: analysis.interest_level,
      intent_type: analysis.intent_type,
      objections: analysis.objections,
    },
  });

  writeLocalStore(state);
  return {
    conversation,
    message: inboundMsg,
    analysis,
    contact: buildEnrichedContact(state, userId, contact),
    meta: aiResult.meta,
  };
}

export function runDuplicateScan(userId: string): { newly_flagged: number; total_duplicates: number } {
  const state = readLocalStore();
  const active = state.contacts
    .filter((c) => c.user_id === userId && !c.archived_at)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  const seenUrl = new Map<string, string>();
  const seenEmail = new Map<string, string>();
  const seenNameCompany = new Map<string, string>();
  let newlyFlagged = 0;

  for (const c of active) {
    const ncKey =
      normalizeFullName(c.full_name) && normalizeCompanyName(c.company_name)
        ? `${normalizeFullName(c.full_name)}::${normalizeCompanyName(c.company_name)}`
        : '';

    const matchId =
      (c.normalized_linkedin_url && seenUrl.get(c.normalized_linkedin_url)) ||
      (c.normalized_email && seenEmail.get(c.normalized_email)) ||
      (ncKey && seenNameCompany.get(ncKey)) ||
      null;

    if (matchId && matchId !== c.id) {
      if (!c.is_duplicate) {
        c.is_duplicate = true;
        c.duplicate_of_id = matchId;
        c.updated_at = nowIso();
        newlyFlagged += 1;
      }
    } else {
      if (c.normalized_linkedin_url) seenUrl.set(c.normalized_linkedin_url, c.id);
      if (c.normalized_email) seenEmail.set(c.normalized_email, c.id);
      if (ncKey) seenNameCompany.set(ncKey, c.id);
    }
  }

  const totalDuplicates = active.filter((c) => c.is_duplicate).length;
  recordActivity(state, userId, {
    activity_type: 'duplicate_scan',
    description: `Duplicate scan complete: ${newlyFlagged} newly flagged, ${totalDuplicates} total duplicate(s).`,
  });
  writeLocalStore(state);
  return { newly_flagged: newlyFlagged, total_duplicates: totalDuplicates };
}

export function exportAllUserData(userId: string) {
  const state = readLocalStore();
  return {
    exported_at: nowIso(),
    application: 'NatureXpress Relationship Intelligence (NRI)',
    contacts: state.contacts.filter((c) => c.user_id === userId),
    companies: state.companies.filter((c) => c.user_id === userId),
    contact_classifications: state.contact_classifications.filter((c) => c.user_id === userId),
    opportunity_scores: state.opportunity_scores.filter((c) => c.user_id === userId),
    outreach_drafts: state.outreach_drafts.filter((c) => c.user_id === userId),
    conversations: state.conversations.filter((c) => c.user_id === userId),
    conversation_messages: state.conversation_messages.filter((c) => c.user_id === userId),
    follow_ups: state.follow_ups.filter((c) => c.user_id === userId),
    investor_profiles: state.investor_profiles.filter((c) => c.user_id === userId),
    outreach_activities: state.outreach_activities.filter((c) => c.user_id === userId),
    ai_analysis_logs: state.ai_analysis_logs.filter((c) => c.user_id === userId),
    user_preferences: state.user_preferences.filter((c) => c.user_id === userId),
  };
}

export function purgeUserData(userId: string) {
  const state = readLocalStore();
  state.contacts = state.contacts.filter((x) => x.user_id !== userId);
  state.companies = state.companies.filter((x) => x.user_id !== userId);
  state.contact_classifications = state.contact_classifications.filter((x) => x.user_id !== userId);
  state.opportunity_scores = state.opportunity_scores.filter((x) => x.user_id !== userId);
  state.outreach_drafts = state.outreach_drafts.filter((x) => x.user_id !== userId);
  state.conversations = state.conversations.filter((x) => x.user_id !== userId);
  state.conversation_messages = state.conversation_messages.filter((x) => x.user_id !== userId);
  state.follow_ups = state.follow_ups.filter((x) => x.user_id !== userId);
  state.investor_profiles = state.investor_profiles.filter((x) => x.user_id !== userId);
  state.outreach_activities = state.outreach_activities.filter((x) => x.user_id !== userId);
  state.ai_analysis_logs = state.ai_analysis_logs.filter((x) => x.user_id !== userId);
  writeLocalStore(state);
}

export function updateInvestorProfileRecord(
  userId: string,
  contactId: string,
  patch: Partial<
    Pick<
      InvestorProfileRecord,
      | 'investor_type'
      | 'investment_stage'
      | 'sector_preferences'
      | 'geography'
      | 'typical_cheque_size'
      | 'cheque_size_verified'
      | 'portfolio_relevance'
      | 'founder_accessibility'
      | 'strategic_value_notes'
      | 'fit_score'
      | 'fit_rationale'
      | 'stage_status'
    >
  >,
): InvestorProfileRecord | null {
  const state = readLocalStore();
  const contact = state.contacts.find((c) => c.user_id === userId && c.id === contactId);
  if (!contact) return null;
  const ts = nowIso();
  let ip = state.investor_profiles.find(
    (item) => item.user_id === userId && item.contact_id === contactId,
  );
  if (!ip) {
    ip = {
      id: newId(),
      user_id: userId,
      contact_id: contactId,
      investor_type: patch.investor_type || 'Angel Investor',
      investment_stage: patch.investment_stage ?? null,
      sector_preferences: patch.sector_preferences || [],
      geography: patch.geography ?? contact.location ?? null,
      typical_cheque_size: patch.typical_cheque_size ?? null,
      cheque_size_verified: Boolean(patch.cheque_size_verified),
      portfolio_relevance: patch.portfolio_relevance ?? null,
      founder_accessibility: patch.founder_accessibility ?? 'Unknown',
      strategic_value_notes: patch.strategic_value_notes ?? null,
      fit_score: patch.fit_score ?? null,
      fit_rationale: patch.fit_rationale ?? null,
      stage_status: (patch.stage_status as InvestorStageStatus) || 'IDENTIFIED',
      verified_facts: {},
      inferred_notes: {},
      created_at: ts,
      updated_at: ts,
    };
    state.investor_profiles.push(ip);
  } else {
    Object.assign(ip, patch, { updated_at: ts });
  }
  contact.is_investor = true;
  contact.updated_at = ts;
  recordActivity(state, userId, {
    contact_id: contactId,
    activity_type: 'investor_profile_updated',
    description: `Updated investor profile for ${contact.full_name} (stage: ${ip.stage_status}).`,
  });
  writeLocalStore(state);
  return ip;
}

export function getPreferences(userId: string): UserPreferencesRecord {
  const state = readLocalStore();
  const prefs = getOrCreateLocalPreferences(state, userId);
  writeLocalStore(state);
  return prefs;
}

export function updatePreferences(
  userId: string,
  patch: Partial<
    Pick<
      UserPreferencesRecord,
      | 'founder_name'
      | 'company_name'
      | 'founder_bio'
      | 'default_language'
      | 'ai_provider'
      | 'gemini_model'
      | 'openai_model'
      | 'signature_line'
      | 'daily_outreach_target'
      | 'require_explicit_approval'
    >
  >,
): UserPreferencesRecord {
  const state = readLocalStore();
  const prefs = getOrCreateLocalPreferences(state, userId);
  Object.assign(prefs, patch, { updated_at: nowIso() });
  writeLocalStore(state);
  return prefs;
}
