import type { SupabaseClient } from '@supabase/supabase-js';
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
  PRODUCT_CATALOG,
  WORKFLOW_STATUSES,
  type InvestorStageStatus,
  type InvestorType,
  type MessageStrategy,
  type WorkflowStatus,
} from '@/lib/constants';
import { isSupabaseConfigured } from '@/lib/db/supabase-config';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { computeDailyTopOpportunities } from '@/lib/priority-engine';
import type { ContactQueryOptions, ContactListResult } from '@/lib/db/service';
import type {
  AIAnalysisLogRecord,
  ContactClassificationRecord,
  ContactRecord,
  ContactResearchRecord,
  ConversationMessageRecord,
  ConversationRecord,
  DashboardMetrics,
  EnrichedContact,
  FieldProvenanceValue,
  FollowUpRecord,
  InvestorProfileRecord,
  OpportunityScoreRecord,
  OutreachActivityRecord,
  OutreachDraftRecord,
  UserPreferencesRecord,
} from '@/lib/db/types';
import { getRuntimeEnvSummary } from '@/lib/env';
import {
  clampScore,
  matchesProductQuery,
  normalizeCompanyName,
  normalizeEmail,
  normalizeFullName,
  normalizeLinkedInUrl,
  nowIso,
  todayDateStr,
} from '@/lib/utils';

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
  for (const k of keys) prov[k] = c[k] ? sourceTag : 'missing';
  return prov;
}

function hydrateEnriched(
  contacts: ContactRecord[],
  classifications: ContactClassificationRecord[],
  scores: OpportunityScoreRecord[],
  drafts: OutreachDraftRecord[],
  investors: InvestorProfileRecord[],
  followUps: FollowUpRecord[],
  messages: ConversationMessageRecord[],
  research: ContactResearchRecord[] = [],
): EnrichedContact[] {
  const clsMap = new Map<string, ContactClassificationRecord[]>();
  for (const cl of classifications) {
    const arr = clsMap.get(cl.contact_id) || [];
    arr.push(cl);
    clsMap.set(cl.contact_id, arr);
  }
  const scoreMap = new Map<string, OpportunityScoreRecord>();
  for (const s of scores) if (s.is_latest && !scoreMap.has(s.contact_id)) scoreMap.set(s.contact_id, s);
  const draftMap = new Map<string, OutreachDraftRecord>();
  for (const d of drafts) if (d.is_active && !draftMap.has(d.contact_id)) draftMap.set(d.contact_id, d);
  const invMap = new Map<string, InvestorProfileRecord>();
  for (const ip of investors) invMap.set(ip.contact_id, ip);
  const fuMap = new Map<string, FollowUpRecord[]>();
  for (const f of followUps) {
    if (f.status === 'PENDING') {
      const arr = fuMap.get(f.contact_id) || [];
      arr.push(f);
      fuMap.set(f.contact_id, arr);
    }
  }
  const msgCount = new Map<string, number>();
  for (const m of messages) msgCount.set(m.contact_id, (msgCount.get(m.contact_id) || 0) + 1);
  const researchMap = new Map<string, ContactResearchRecord>();
  for (const r of research) {
    if (!researchMap.has(r.contact_id)) researchMap.set(r.contact_id, r);
  }

  return contacts.map((c) => ({
    ...c,
    classifications: (clsMap.get(c.id) || []).sort(
      (a, b) => Number(b.is_primary) - Number(a.is_primary) || b.confidence - a.confidence,
    ),
    latest_score: scoreMap.get(c.id) || null,
    active_draft: draftMap.get(c.id) || null,
    investor_profile: invMap.get(c.id) || null,
    pending_follow_ups: (fuMap.get(c.id) || []).sort((a, b) => a.due_date.localeCompare(b.due_date)),
    conversation_count: msgCount.get(c.id) || 0,
    latest_research: researchMap.get(c.id) || null,
  }));
}

export async function sbLogActivity(
  supabase: SupabaseClient,
  userId: string,
  entry: {
    contact_id?: string | null;
    activity_type: string;
    description: string;
    previous_status?: string | null;
    new_status?: string | null;
    metadata?: Record<string, unknown>;
  },
) {
  await supabase.from('outreach_activities').insert({
    user_id: userId,
    contact_id: entry.contact_id ?? null,
    activity_type: entry.activity_type,
    description: entry.description,
    previous_status: entry.previous_status ?? null,
    new_status: entry.new_status ?? null,
    metadata: entry.metadata ?? {},
  });
}

export async function sbGetOrCreatePreferences(
  supabase: SupabaseClient,
  userId: string,
): Promise<UserPreferencesRecord> {
  const { data: existing } = await supabase
    .from('user_preferences')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (existing) return existing as UserPreferencesRecord;

  const defaults = {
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
  };
  const { data: created, error } = await supabase
    .from('user_preferences')
    .insert(defaults)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return created as UserPreferencesRecord;
}

export async function sbUpsertCompany(
  supabase: SupabaseClient,
  userId: string,
  name: string,
  extra?: { industry?: string | null; location?: string | null; data_source?: string },
): Promise<string | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const norm = normalizeCompanyName(trimmed);
  if (!norm) return null;

  const { data: existing } = await supabase
    .from('companies')
    .select('id')
    .eq('user_id', userId)
    .eq('normalized_name', norm)
    .maybeSingle();
  if (existing) return existing.id as string;

  const { data: created } = await supabase
    .from('companies')
    .insert({
      user_id: userId,
      name: trimmed,
      normalized_name: norm,
      industry: extra?.industry || null,
      location: extra?.location || null,
      data_source: extra?.data_source || 'manual',
    })
    .select('id')
    .single();
  return (created?.id as string) || null;
}

async function sbLoadUserSnapshot(supabase: SupabaseClient, userId: string) {
  const [
    contactsRes,
    clsRes,
    scoresRes,
    draftsRes,
    convRes,
    msgsRes,
    fuRes,
    invRes,
    actRes,
    logsRes,
    researchRes,
  ] = await Promise.all([
    fetchAllRows<ContactRecord>(() =>
      supabase.from('contacts').select('*').eq('user_id', userId).is('archived_at', null).order('created_at', { ascending: false }).order('id', { ascending: true }),
    ),
    fetchAllRows<ContactClassificationRecord>(() =>
      supabase.from('contact_classifications').select('*').eq('user_id', userId).order('id', { ascending: true }),
    ),
    fetchAllRows<OpportunityScoreRecord>(() =>
      supabase.from('opportunity_scores').select('*').eq('user_id', userId).eq('is_latest', true).order('id', { ascending: true }),
    ),
    fetchAllRows<OutreachDraftRecord>(() =>
      supabase.from('outreach_drafts').select('*').eq('user_id', userId).eq('is_active', true).order('id', { ascending: true }),
    ),
    fetchAllRows<ConversationRecord>(() =>
      supabase.from('conversations').select('*').eq('user_id', userId).order('id', { ascending: true }),
    ),
    fetchAllRows<ConversationMessageRecord>(() =>
      supabase.from('conversation_messages').select('*').eq('user_id', userId).order('sent_at', { ascending: true }).order('id', { ascending: true }),
    ),
    fetchAllRows<FollowUpRecord>(() =>
      supabase.from('follow_ups').select('*').eq('user_id', userId).order('due_date', { ascending: true }).order('id', { ascending: true }),
    ),
    fetchAllRows<InvestorProfileRecord>(() =>
      supabase.from('investor_profiles').select('*').eq('user_id', userId).order('id', { ascending: true }),
    ),
    supabase.from('outreach_activities').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(25),
    supabase.from('ai_analysis_logs').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
    fetchAllRows<ContactResearchRecord>(() =>
      supabase.from('contact_research').select('*').eq('user_id', userId).order('researched_at', { ascending: false }).order('id', { ascending: true }),
    ),
  ]);

  const contacts = contactsRes.data;
  const classifications = clsRes.data;
  const scores = scoresRes.data;
  const drafts = draftsRes.data;
  const conversations = convRes.data;
  const messages = msgsRes.data;
  const followUps = fuRes.data;
  const investors = invRes.data;
  const activities = (actRes.data || []) as OutreachActivityRecord[];
  const aiLogs = (logsRes.data || []) as AIAnalysisLogRecord[];
  const research = researchRes.error ? [] : researchRes.data;

  const enriched = hydrateEnriched(
    contacts,
    classifications,
    scores,
    drafts,
    investors,
    followUps,
    messages,
    research,
  );

  return {
    contacts,
    enriched,
    classifications,
    scores,
    drafts,
    conversations,
    messages,
    followUps,
    investors,
    activities,
    aiLogs,
  };
}

export async function sbGetDashboardData(supabase: SupabaseClient, userId: string) {
  const snap = await sbLoadUserSnapshot(supabase, userId);
  const { contacts, enriched, classifications, scores, drafts, conversations, messages, followUps, investors, activities, aiLogs } = snap;
  const contactIds = new Set(contacts.map((c) => c.id));
  const contactMap = new Map(contacts.map((c) => [c.id, c]));
  const today = todayDateStr();

  const activeScores = scores.filter((s) => contactIds.has(s.contact_id));
  const activeDrafts = drafts.filter((d) => contactIds.has(d.contact_id));
  const activeConversations = conversations.filter((cv) => contactIds.has(cv.contact_id));
  const activeMessages = messages.filter((m) => contactIds.has(m.contact_id));
  const activeInvestors = investors.filter((ip) => contactIds.has(ip.contact_id));

  const catSet = (category: string) =>
    new Set(classifications.filter((c) => contactIds.has(c.contact_id) && c.category === category).map((c) => c.contact_id));

  const productProspectSet = (category: string, scoreProductNames: string[]) => {
    const ids = catSet(category);
    for (const s of activeScores) {
      if (s.recommended_product && scoreProductNames.includes(s.recommended_product)) {
        ids.add(s.contact_id);
      }
    }
    return ids;
  };

  const pipelineByStatus = {} as Record<WorkflowStatus, number>;
  for (const st of WORKFLOW_STATUSES) pipelineByStatus[st] = 0;
  for (const c of contacts) pipelineByStatus[c.workflow_status] = (pipelineByStatus[c.workflow_status] || 0) + 1;

  const outboundIds = new Set(activeMessages.filter((m) => m.direction === 'outbound').map((m) => m.contact_id));
  const inboundIds = new Set(activeMessages.filter((m) => m.direction === 'inbound').map((m) => m.contact_id));
  const confirmedDraftIds = new Set(activeDrafts.filter((d) => d.approval_status === 'MANUALLY_SENT').map((d) => d.contact_id));
  const messagesManuallySent = new Set([
    ...contacts.filter((c) => c.workflow_status === 'MANUALLY_SENT').map((c) => c.id),
    ...outboundIds,
    ...confirmedDraftIds,
  ]).size;

  // Honest replies count: only contacts explicitly marked REPLIED/QUALIFIED/CONVERTED or with a real inbound message.
  // Never count outbound-only conversation threads as replies!
  const repliesReceived = contacts.filter(
    (c) =>
      ['REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status) ||
      inboundIds.has(c.id),
  ).length;

  const interestedProspects = new Set([
    ...contacts.filter((c) => ['QUALIFIED', 'CONVERTED'].includes(c.workflow_status)).map((c) => c.id),
    ...activeConversations.filter((cv) => cv.interest_level === 'High' || cv.interest_level === 'Medium').map((cv) => cv.contact_id),
  ]).size;

  const investorIds = new Set([
    ...productProspectSet('Investor', ['Investment', 'Investment & Strategic Partnerships']),
    ...contacts.filter((c) => c.is_investor).map((c) => c.id),
  ]);
  const investmentConversations = new Set([
    ...activeConversations.filter((cv) => cv.intent_type === 'investment' && inboundIds.has(cv.contact_id)).map((cv) => cv.contact_id),
    ...activeInvestors.filter((ip) => ['IN_CONVERSATION', 'MEETING_BOOKED', 'COMMITTED'].includes(ip.stage_status)).map((ip) => ip.contact_id),
  ]).size;

  const pendingFollowUps = followUps
    .filter((f) => f.status === 'PENDING' && contactMap.has(f.contact_id))
    .map((f) => ({
      ...f,
      contact_name: contactMap.get(f.contact_id)?.full_name || 'Unknown',
      company_name: contactMap.get(f.contact_id)?.company_name || null,
    }));

  const metrics: DashboardMetrics = {
    total_imported_contacts: contacts.length,
    contacts_analyzed: new Set(activeScores.map((s) => s.contact_id)).size,
    high_priority_opportunities: activeScores.filter((s) => s.outreach_priority === 'High').length,
    doctor_diary_prospects: productProspectSet('Doctor Diary Sales', ['Doctor Diary']).size,
    taxobrain_prospects: productProspectSet('TaxoBrain Sales', ['TaxoBrain']).size,
    eudr_prospects: productProspectSet('EUDR Sales', ['EUDR Compliance']).size,
    investor_prospects: investorIds.size,
    partnership_prospects: catSet('Strategic Partnership').size,
    distribution_prospects: catSet('Distribution / Channel Partner').size,
    ecosystem_prospects: catSet('Incubator / Government Ecosystem').size,
    // Prepared = active drafts awaiting review (DRAFT or EDITED), NOT already-sent drafts.
    messages_prepared: activeDrafts.filter((d) => d.approval_status === 'DRAFT' || d.approval_status === 'EDITED').length,
    messages_approved: activeDrafts.filter((d) => ['APPROVED', 'MANUALLY_SENT'].includes(d.approval_status)).length,
    messages_manually_sent: messagesManuallySent,
    replies_received: repliesReceived,
    interested_prospects: interestedProspects,
    meetings_generated: contacts.filter((c) => c.meeting_scheduled).length,
    paying_customers: contacts.filter((c) => c.workflow_status === 'CONVERTED' && !c.is_investor).length,
    investment_conversations: investmentConversations,
    overdue_follow_ups: pendingFollowUps.filter((f) => f.due_date < today).length,
    due_today_follow_ups: pendingFollowUps.filter((f) => f.due_date === today).length,
    duplicates_detected: contacts.filter((c) => c.is_duplicate).length,
    pipeline_by_status: pipelineByStatus,
  };

  // Founder Command Centre
  const eligible = enriched
    .filter((c) => c.latest_score && c.latest_score.recommended_motion !== 'skip' && ['NEW', 'ANALYZED', 'MESSAGE_READY', 'APPROVED'].includes(c.workflow_status) && !c.is_duplicate)
    .sort((a, b) => (b.latest_score?.composite_score || 0) - (a.latest_score?.composite_score || 0));

  const topCa = enriched.filter((c) => c.workflow_status !== 'NOT_INTERESTED' && (c.latest_score?.recommended_product === 'TaxoBrain' || c.classifications.some((cl) => cl.category === 'TaxoBrain Sales'))).sort((a, b) => (b.latest_score?.composite_score || 0) - (a.latest_score?.composite_score || 0)).slice(0, 5);
  const clinicOwners = enriched.filter((c) => c.workflow_status !== 'NOT_INTERESTED' && (c.latest_score?.recommended_product === 'Doctor Diary' || c.classifications.some((cl) => cl.category === 'Doctor Diary Sales')) && (c.latest_score?.decision_making_authority || 0) >= 65).sort((a, b) => (b.latest_score?.composite_score || 0) - (a.latest_score?.composite_score || 0)).slice(0, 5);
  const eudrIntroducers = enriched.filter((c) => c.workflow_status !== 'NOT_INTERESTED' && (c.latest_score?.recommended_product === 'EUDR Compliance' || c.classifications.some((cl) => cl.category === 'EUDR Sales'))).sort((a, b) => (b.latest_score?.composite_score || 0) - (a.latest_score?.composite_score || 0)).slice(0, 5);
  const topInvestors = enriched.filter((c) => c.is_investor && c.workflow_status !== 'NOT_INTERESTED').sort((a, b) => (b.investor_profile?.fit_score ?? b.latest_score?.investment_relevance ?? 0) - (a.investor_profile?.fit_score ?? a.latest_score?.investment_relevance ?? 0)).slice(0, 5);
  const repliedUnfollowed = enriched.filter((c) => c.workflow_status === 'REPLIED');

  const productStats = PRODUCT_CATALOG.map((p) => {
    const matchesProd = (rp?: string | null) =>
      p.id === 'investment-partnerships'
        ? rp === 'Investment' || rp === p.name
        : rp === p.name;
    const cohort = enriched.filter((c) => matchesProd(c.latest_score?.recommended_product));
    const researched = cohort.filter((c) => Boolean(c.last_researched_at)).length;
    const sent = cohort.filter((c) => ['MANUALLY_SENT', 'REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status)).length;
    const replies = cohort.filter((c) => ['REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status) || inboundIds.has(c.id)).length;
    const qualified = cohort.filter((c) => ['QUALIFIED', 'CONVERTED'].includes(c.workflow_status)).length;
    const meetings = cohort.filter((c) => c.meeting_scheduled).length;
    const converted = cohort.filter((c) => c.workflow_status === 'CONVERTED' && !c.is_investor).length;
    const revenueInr = cohort
      .filter((c) => c.workflow_status === 'CONVERTED' && !c.is_investor)
      .reduce((sum, c) => sum + Number(c.deal_value_inr || 0), 0);
    return {
      product: p.name,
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
  });
  const topProd = [...productStats].sort((a, b) => b.converted - a.converted || b.qualified - a.qualified)[0];

  const unclassifiedCount = enriched.filter((c) => !c.latest_score).length;
  const readyApprove = enriched.filter((c) => c.workflow_status === 'MESSAGE_READY').length;
  const highUncontacted = enriched.filter((c) => c.latest_score?.outreach_priority === 'High' && ['NEW', 'ANALYZED', 'MESSAGE_READY', 'APPROVED'].includes(c.workflow_status)).length;

  const nextThreeHours: Array<{ slot: string; action: string; reason: string; href: string }> = [];
  if (repliedUnfollowed.length > 0) nextThreeHours.push({ slot: '0:00 – 0:45', action: `Respond to ${repliedUnfollowed.length} warm replied contact(s)`, reason: 'Active conversations convert fastest.', href: '/conversations' });
  if (readyApprove > 0) nextThreeHours.push({ slot: nextThreeHours.length ? '0:45 – 1:45' : '0:00 – 1:00', action: `Review & manually send ${Math.min(10, readyApprove)} ready draft(s)`, reason: 'Keep outreach personal and high-signal.', href: '/outreach' });
  if (nextThreeHours.length < 3) nextThreeHours.push({ slot: nextThreeHours.length ? '1:45 – 3:00' : '0:00 – 3:00', action: contacts.length === 0 ? 'Import LinkedIn Connections.csv to begin' : `Classify ${unclassifiedCount} unprocessed contact(s) & review top prospects`, reason: 'Builds tomorrow’s high-priority outreach queue.', href: '/contacts' });

  const recommendedFocus: string[] = [];
  if (contacts.length === 0) recommendedFocus.push('Import your LinkedIn Connections.csv or add key profiles manually to begin analysis.');
  else {
    if (metrics.overdue_follow_ups > 0) recommendedFocus.push(`Follow up on ${metrics.overdue_follow_ups} overdue commitment(s).`);
    if (unclassifiedCount > 0) recommendedFocus.push(`Classify ${unclassifiedCount} unprocessed contact(s).`);
    if (readyApprove > 0) recommendedFocus.push(`Review and approve ${readyApprove} drafted LinkedIn message(s).`);
    if (highUncontacted > 0) recommendedFocus.push(`Prioritize ${highUncontacted} high-scoring contact(s) not yet sent.`);
    if (!recommendedFocus.length) recommendedFocus.push('Pipeline is up to date. Import new connections or log incoming replies.');
  }

  return {
    metrics,
    daily_top_opportunities: computeDailyTopOpportunities({
      contacts: enriched,
      conversations,
      limit: 12,
    }),
    command_centre: {
      contact_today: eligible.slice(0, 10),
      top_ca_taxobrain: topCa,
      clinic_owners: clinicOwners,
      eudr_introducers: eudrIntroducers,
      top_investors: topInvestors,
      replied_unfollowed: repliedUnfollowed.slice(0, 8),
      product_stats: productStats,
      highest_converting_product: topProd?.converted || topProd?.qualified ? topProd.product : 'Insufficient outcome data',
      next_three_hours: nextThreeHours,
    },
    recent_activities: activities.slice(0, 15),
    priority_queue: eligible.slice(0, 8),
    overdue_follow_ups: pendingFollowUps.filter((f) => f.due_date < today),
    upcoming_follow_ups: pendingFollowUps.filter((f) => f.due_date >= today).slice(0, 8),
    daily_report: {
      generated_at: nowIso(),
      unclassified_count: unclassifiedCount,
      ready_to_approve_count: readyApprove,
      high_priority_uncontacted: highUncontacted,
      overdue_follow_up_count: metrics.overdue_follow_ups,
      duplicate_count: metrics.duplicates_detected,
      recommended_focus: recommendedFocus,
    },
    ai_usage: {
      total_calls: aiLogs.length,
      genuine_ai_calls: aiLogs.filter((l) => l.status === 'success').length,
      fallback_calls: aiLogs.filter((l) => l.status === 'fallback').length,
      estimated_cost_usd: Number(aiLogs.reduce((acc, l) => acc + (l.estimated_cost_usd || 0), 0).toFixed(4)),
    },
    system_status: {
      storage_mode: isSupabaseConfigured() ? 'supabase_configured' : 'local_workspace',
      ai: getAIStatus(),
      env: getRuntimeEnvSummary(),
    },
  };
}

export async function sbListContacts(
  supabase: SupabaseClient,
  userId: string,
  opts: ContactQueryOptions = {},
): Promise<ContactListResult> {
  const snap = await sbLoadUserSnapshot(supabase, userId);
  const industries = Array.from(new Set(snap.contacts.map((c) => c.industry).filter((x): x is string => Boolean(x)))).sort();
  const locations = Array.from(new Set(snap.contacts.map((c) => c.location).filter((x): x is string => Boolean(x)))).sort();
  const designations = Array.from(new Set(snap.contacts.map((c) => c.current_designation).filter((x): x is string => Boolean(x)))).sort();

  let items = snap.enriched;
  if (opts.search?.trim()) {
    const q = opts.search.trim().toLowerCase();
    items = items.filter((c) => [c.full_name, c.company_name, c.current_designation, c.industry, c.location, c.existing_conversation_notes, (c.tags || []).join(' '), c.classifications.map((cl) => cl.category).join(' ')].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
  }
  if (opts.product?.trim()) {
    items = items.filter((c) =>
      matchesProductQuery(opts.product!, c.latest_score?.recommended_product, c.classifications),
    );
  }
  if (opts.category?.trim()) items = items.filter((c) => c.classifications.some((cl) => cl.category === opts.category));
  if (opts.industry?.trim()) items = items.filter((c) => (c.industry || '').toLowerCase() === opts.industry!.toLowerCase());
  if (opts.location?.trim()) items = items.filter((c) => (c.location || '').toLowerCase().includes(opts.location!.toLowerCase()));
  if (opts.designation?.trim()) items = items.filter((c) => (c.current_designation || '').toLowerCase().includes(opts.designation!.toLowerCase()));
  if (opts.priority) items = items.filter((c) => c.latest_score?.outreach_priority === opts.priority);
  if (opts.status) items = items.filter((c) => c.workflow_status === opts.status);
  if (opts.dateFrom) items = items.filter((c) => c.created_at.slice(0, 10) >= opts.dateFrom!);
  if (opts.dateTo) items = items.filter((c) => c.created_at.slice(0, 10) <= opts.dateTo!);
  if (opts.investorsOnly) items = items.filter((c) => c.is_investor || c.investor_profile !== null || c.classifications.some((cl) => cl.category === 'Investor' || cl.category === 'Incubator / Government Ecosystem'));
  if (opts.duplicatesOnly) items = items.filter((c) => c.is_duplicate);

  const sortBy = opts.sortBy || 'created_at';
  const dir = opts.sortDir === 'asc' ? 1 : -1;
  items.sort((a, b) => {
    if (sortBy === 'full_name') return a.full_name.localeCompare(b.full_name) * dir;
    if (sortBy === 'composite_score') return ((a.latest_score?.composite_score ?? -1) - (b.latest_score?.composite_score ?? -1)) * dir;
    if (sortBy === 'updated_at') return a.updated_at.localeCompare(b.updated_at) * dir;
    return a.created_at.localeCompare(b.created_at) * dir;
  });

  const pageSize = Math.max(1, Math.min(200, opts.pageSize || 25));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, opts.page || 1));
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total,
    page,
    pageSize,
    totalPages,
    facets: { industries, locations, designations },
  };
}

export async function sbGetContactDetail(supabase: SupabaseClient, userId: string, contactId: string) {
  const { data: raw } = await supabase
    .from('contacts')
    .select('*')
    .eq('user_id', userId)
    .eq('id', contactId)
    .is('archived_at', null)
    .maybeSingle();
  if (!raw) return null;

  const [clsRes, scoresRes, draftsRes, convRes, msgsRes, fuRes, invRes, actRes, logsRes, researchRes] = await Promise.all([
    supabase.from('contact_classifications').select('*').eq('user_id', userId).eq('contact_id', contactId),
    supabase.from('opportunity_scores').select('*').eq('user_id', userId).eq('contact_id', contactId).order('created_at', { ascending: false }),
    supabase.from('outreach_drafts').select('*').eq('user_id', userId).eq('contact_id', contactId).order('created_at', { ascending: false }),
    supabase.from('conversations').select('*').eq('user_id', userId).eq('contact_id', contactId).order('updated_at', { ascending: false }),
    supabase.from('conversation_messages').select('*').eq('user_id', userId).eq('contact_id', contactId).order('sent_at', { ascending: true }),
    supabase.from('follow_ups').select('*').eq('user_id', userId).eq('contact_id', contactId).order('due_date', { ascending: true }),
    supabase.from('investor_profiles').select('*').eq('user_id', userId).eq('contact_id', contactId),
    supabase.from('outreach_activities').select('*').eq('user_id', userId).eq('contact_id', contactId).order('created_at', { ascending: false }),
    supabase.from('ai_analysis_logs').select('*').eq('user_id', userId).eq('contact_id', contactId).order('created_at', { ascending: false }),
    supabase.from('contact_research').select('*').eq('user_id', userId).eq('contact_id', contactId).order('researched_at', { ascending: false }).limit(5),
  ]);

  const messages = (msgsRes.data || []) as ConversationMessageRecord[];
  const research = researchRes.error ? [] : ((researchRes.data || []) as ContactResearchRecord[]);
  const contact = hydrateEnriched(
    [raw as ContactRecord],
    (clsRes.data || []) as ContactClassificationRecord[],
    (scoresRes.data || []) as OpportunityScoreRecord[],
    (draftsRes.data || []) as OutreachDraftRecord[],
    (invRes.data || []) as InvestorProfileRecord[],
    (fuRes.data || []) as FollowUpRecord[],
    messages,
    research,
  )[0];

  const conversations = ((convRes.data || []) as ConversationRecord[]).map((cv) => ({
    ...cv,
    messages: messages.filter((m) => m.conversation_id === cv.id),
  }));

  return {
    contact,
    conversations,
    activities: (actRes.data || []) as OutreachActivityRecord[],
    draft_history: (draftsRes.data || []) as OutreachDraftRecord[],
    score_history: (scoresRes.data || []) as OpportunityScoreRecord[],
    ai_logs: (logsRes.data || []) as AIAnalysisLogRecord[],
  };
}

export async function sbCreateContact(
  supabase: SupabaseClient,
  userId: string,
  input: Partial<ParsedImportContact> & { full_name: string },
  options?: { allowDuplicateFlag?: boolean },
) {
  const { data: existing } = await fetchAllRows<ContactRecord>(() =>
    supabase
      .from('contacts')
      .select('*')
      .eq('user_id', userId)
      .is('archived_at', null)
      .order('id', { ascending: true }),
  );
  const dup = findDuplicateMatch(input, existing);
  if (dup && !options?.allowDuplicateFlag) {
    return { contact: dup.match, duplicate_of: dup.match, duplicate_reason: dup.reason };
  }

  const companyId = input.company_name
    ? await sbUpsertCompany(supabase, userId, input.company_name, {
        industry: input.industry,
        location: input.location,
        data_source: input.data_source || 'manual',
      })
    : null;

  const normUrl = normalizeLinkedInUrl(input.linkedin_url);
  const normEmail = normalizeEmail(input.email);
  const parts = input.full_name.trim().split(/\s+/);

  const { data: created, error } = await supabase
    .from('contacts')
    .insert({
      user_id: userId,
      company_id: companyId,
      full_name: input.full_name.trim(),
      first_name: input.first_name?.trim() || parts[0] || null,
      last_name: input.last_name?.trim() || (parts.length > 1 ? parts.slice(1).join(' ') : null),
      linkedin_url: normUrl || input.linkedin_url?.trim() || null,
      normalized_linkedin_url: normUrl,
      email: normEmail,
      normalized_email: normEmail,
      current_designation: input.current_designation?.trim() || null,
      company_name: input.company_name?.trim() || null,
      industry: input.industry?.trim() || null,
      location: input.location?.trim() || null,
      professional_background: input.professional_background?.trim() || null,
      relevant_experience: input.relevant_experience?.trim() || null,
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
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  await sbLogActivity(supabase, userId, {
    contact_id: created.id,
    activity_type: 'contact_created',
    description: `Added ${created.full_name} via ${String(created.data_source).replace(/_/g, ' ')}.`,
    new_status: 'NEW',
  });
  return { contact: created as ContactRecord, duplicate_of: dup?.match || null, duplicate_reason: dup?.reason || null };
}

export async function sbImportContactsCsv(
  supabase: SupabaseClient,
  userId: string,
  csvText: string,
  options: { source?: 'linkedin_export' | 'csv_upload'; duplicateStrategy?: 'skip' | 'flag' | 'update_missing' } = {},
) {
  const parsed = parseLinkedInOrGenericCsv(csvText, options.source || 'linkedin_export');
  const duplicateStrategy = options.duplicateStrategy || 'skip';
  const { data: existing } = await fetchAllRows<ContactRecord>(() =>
    supabase
      .from('contacts')
      .select('*')
      .eq('user_id', userId)
      .is('archived_at', null)
      .order('id', { ascending: true }),
  );

  let imported = 0;
  let skippedDuplicates = 0;
  let updatedExisting = 0;
  let flaggedDuplicates = 0;
  const createdIds: string[] = [];
  const duplicateDetails: Array<{ name: string; matched_name: string; reason: string }> = [];
  const recordsRequiringReview: Array<{ name: string; flags: string[] }> = [];

  for (const row of parsed.contacts) {
    const dup = findDuplicateMatch(row, existing);
    if (dup) {
      duplicateDetails.push({ name: row.full_name, matched_name: dup.match.full_name, reason: dup.reason });
      if (duplicateStrategy === 'skip') {
        skippedDuplicates += 1;
        continue;
      }
      if (duplicateStrategy === 'update_missing') {
        const patch: Record<string, unknown> = {};
        const fields: Array<keyof ContactRecord & keyof ParsedImportContact> = ['email', 'linkedin_url', 'current_designation', 'company_name', 'industry', 'location', 'professional_background', 'relevant_experience', 'relationship_context', 'connected_on', 'last_interaction_date', 'existing_conversation_notes'];
        for (const f of fields) {
          if (!dup.match[f] && row[f]) patch[f] = row[f];
        }
        if (Object.keys(patch).length > 0) {
          await supabase.from('contacts').update(patch).eq('user_id', userId).eq('id', dup.match.id);
          updatedExisting += 1;
        } else {
          skippedDuplicates += 1;
        }
        continue;
      }
    }

    const companyId = row.company_name
      ? await sbUpsertCompany(supabase, userId, row.company_name, { industry: row.industry, location: row.location, data_source: row.data_source })
      : null;
    const normUrl = normalizeLinkedInUrl(row.linkedin_url);
    const normEmail = normalizeEmail(row.email);

    const { data: created, error } = await supabase
      .from('contacts')
      .insert({
        user_id: userId,
        company_id: companyId,
        full_name: row.full_name,
        first_name: row.first_name,
        last_name: row.last_name,
        linkedin_url: normUrl || row.linkedin_url,
        normalized_linkedin_url: dup ? null : normUrl,
        email: dup ? null : normEmail,
        normalized_email: dup ? null : normEmail,
        current_designation: row.current_designation,
        company_name: row.company_name,
        industry: row.industry,
        location: row.location,
        professional_background: row.professional_background,
        relevant_experience: row.relevant_experience,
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
        raw_import_data: row.raw_import_data || null,
      })
      .select('*')
      .single();

    if (error || !created) {
      skippedDuplicates += 1;
      continue;
    }

    existing.push(created as ContactRecord);
    createdIds.push(created.id as string);
    imported += 1;
    if (dup) flaggedDuplicates += 1;
    if (row.review_flags.length) recordsRequiringReview.push({ name: row.full_name, flags: row.review_flags });
  }

  await sbLogActivity(supabase, userId, {
    activity_type: 'csv_import',
    description: `Imported ${imported} contact(s) into Supabase (${parsed.detectedFormat}). Skipped ${skippedDuplicates}, updated ${updatedExisting}, invalid ${parsed.invalidRecords.length}.`,
  });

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

export async function sbClassifyContact(supabase: SupabaseClient, userId: string, contactId: string) {
  const { data: raw } = await supabase.from('contacts').select('*').eq('user_id', userId).eq('id', contactId).is('archived_at', null).maybeSingle();
  if (!raw) return null;
  const contact = raw as ContactRecord;
  const [prefs, researchRes] = await Promise.all([
    sbGetOrCreatePreferences(supabase, userId),
    supabase.from('contact_research').select('*').eq('user_id', userId).eq('contact_id', contactId).order('researched_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const latestResearch = researchRes.error ? null : ((researchRes.data || null) as ContactResearchRecord | null);
  const aiResult = await runContactClassification(contact, prefs, { latestResearch });
  const out = aiResult.data;
  const sourceType = aiResult.meta.provider === 'rules_baseline' ? 'rules_baseline' : 'ai_inferred';

  await supabase.from('contact_classifications').delete().eq('user_id', userId).eq('contact_id', contactId);
  await supabase.from('contact_classifications').insert(
    out.categories.map((cat) => ({
      user_id: userId,
      contact_id: contactId,
      category: cat.category,
      product_id: cat.product_id,
      confidence: clampScore(cat.confidence),
      is_primary: cat.is_primary,
      rationale: cat.rationale,
      source: sourceType,
      prompt_version: aiResult.meta.prompt_version,
    })),
  );

  await supabase.from('opportunity_scores').update({ is_latest: false }).eq('user_id', userId).eq('contact_id', contactId).eq('is_latest', true);
  await supabase.from('opportunity_scores').insert({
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
    analysis_source: sourceType,
    prompt_version: aiResult.meta.prompt_version,
    is_latest: true,
  });

  const primary = out.categories.find((c) => c.is_primary) || out.categories[0];
  const isInvestorFlag = Boolean(out.investor_assessment?.is_investor) || out.categories.some((c) => c.category === 'Investor' || c.category === 'Incubator / Government Ecosystem');
  const prov = { ...(contact.field_provenance || {}), seniority: 'ai_inferred', decision_making_authority: 'ai_inferred', business_category: 'ai_inferred', potential_business_relevance: 'ai_inferred' };
  const updatePayload: Record<string, unknown> = {
    seniority: out.seniority,
    decision_making_authority: out.decision_making_authority_summary,
    business_category: primary.category,
    potential_business_relevance: out.potential_business_relevance,
    is_investor: isInvestorFlag,
    field_provenance: prov,
  };
  if (!contact.industry && out.inferred_industry) updatePayload.industry = out.inferred_industry;
  if (contact.workflow_status === 'NEW') updatePayload.workflow_status = 'ANALYZED';

  await supabase.from('contacts').update(updatePayload).eq('user_id', userId).eq('id', contactId);

  if (isInvestorFlag) {
    const { data: existingIp } = await supabase.from('investor_profiles').select('id').eq('user_id', userId).eq('contact_id', contactId).maybeSingle();
    if (!existingIp) {
      await supabase.from('investor_profiles').insert({
        user_id: userId,
        contact_id: contactId,
        investor_type: (out.investor_assessment?.investor_type || 'Angel Investor') as InvestorType,
        investment_stage: out.investor_assessment?.investment_stage_verified || null,
        sector_preferences: out.investor_assessment?.sector_preferences_verified || [],
        geography: out.investor_assessment?.geography || contact.location || null,
        typical_cheque_size: out.investor_assessment?.typical_cheque_size_verified || null,
        cheque_size_verified: Boolean(out.investor_assessment?.typical_cheque_size_verified),
        portfolio_relevance: out.investor_assessment?.portfolio_relevance || null,
        founder_accessibility: out.investor_assessment?.founder_accessibility || 'Unknown',
        fit_score: out.investor_assessment?.fit_score ?? clampScore(out.scores.investment_relevance),
        fit_rationale: out.investor_assessment?.fit_rationale || out.score_rationale.investment_relevance,
        stage_status: 'IDENTIFIED',
      });
    }
  }

  await supabase.from('ai_analysis_logs').insert({
    user_id: userId,
    contact_id: contactId,
    operation: 'classify_contact',
    provider: aiResult.meta.provider,
    model: aiResult.meta.model,
    prompt_id: aiResult.meta.prompt_id,
    prompt_version: aiResult.meta.prompt_version,
    status: aiResult.meta.status,
    latency_ms: aiResult.meta.latency_ms,
    input_tokens_est: aiResult.meta.input_tokens_est,
    output_tokens_est: aiResult.meta.output_tokens_est,
    estimated_cost_usd: aiResult.meta.estimated_cost_usd,
    input_hash: aiResult.meta.input_hash,
    error_message: aiResult.meta.error_message,
  });

  await sbLogActivity(supabase, userId, {
    contact_id: contactId,
    activity_type: 'contact_classified',
    description: `Classified ${contact.full_name} as ${primary.category} (${out.outreach_priority}) via ${aiResult.meta.provider}.`,
    previous_status: contact.workflow_status,
    new_status: contact.workflow_status === 'NEW' ? 'ANALYZED' : contact.workflow_status,
  });

  const detail = await sbGetContactDetail(supabase, userId, contactId);
  return { contact: detail!.contact, meta: aiResult.meta };
}

export async function sbGenerateDraft(
  supabase: SupabaseClient,
  userId: string,
  contactId: string,
  options: { language?: 'en' | 'hinglish'; customContext?: string; strategy?: MessageStrategy } = {},
) {
  const { data: raw } = await supabase.from('contacts').select('*').eq('user_id', userId).eq('id', contactId).is('archived_at', null).maybeSingle();
  if (!raw) return null;
  const contact = raw as ContactRecord;
  const prefs = await sbGetOrCreatePreferences(supabase, userId);

  const [scoreRes, prevRes, researchRes, draftsRes, convsRes, contactsRes] = await Promise.all([
    supabase.from('opportunity_scores').select('*').eq('user_id', userId).eq('contact_id', contactId).eq('is_latest', true).maybeSingle(),
    supabase.from('conversation_messages').select('*').eq('user_id', userId).eq('contact_id', contactId).eq('direction', 'outbound').order('sent_at', { ascending: true }),
    supabase.from('contact_research').select('*').eq('user_id', userId).eq('contact_id', contactId).order('researched_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('outreach_drafts').select('contact_id, product_id, angle_id, persuasion_dimension, conversion_strategy, approval_status').eq('user_id', userId).limit(500),
    supabase.from('conversations').select('contact_id, last_message_at, updated_at, response_category, interest_level').eq('user_id', userId).limit(500),
    supabase.from('contacts').select('id, workflow_status, meeting_scheduled, is_investor, deal_value_inr').eq('user_id', userId).is('archived_at', null).limit(500),
  ]);
  const score = (scoreRes.data || null) as OpportunityScoreRecord | null;
  const previousOutbound = (prevRes.data || []) as ConversationMessageRecord[];
  const latestResearch = researchRes.error ? null : ((researchRes.data || null) as ContactResearchRecord | null);
  const language = options.language || prefs.default_language;
  const verticalForLearning = resolveVerticalEngineId(score, contact);
  const learningMemoryBlock =
    !draftsRes.error && !convsRes.error && !contactsRes.error
      ? formatReplyLearningMemoryBlock({
          vertical: verticalForLearning,
          rows: computeAnglePerformance({
            contacts: (contactsRes.data || []) as ContactRecord[],
            drafts: (draftsRes.data || []) as OutreachDraftRecord[],
            conversations: (convsRes.data || []) as ConversationRecord[],
          }),
        })
      : '';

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

  await supabase.from('outreach_drafts').update({ is_active: false }).eq('user_id', userId).eq('contact_id', contactId).eq('is_active', true);

  const draftMotion: OutreachDraftRecord['motion'] = score && score.recommended_motion !== 'skip' ? score.recommended_motion : 'nurture';
  const productId = score?.recommended_product === 'Doctor Diary' ? 'doctor-diary' : score?.recommended_product === 'TaxoBrain' ? 'taxobrain' : score?.recommended_product === 'EUDR Compliance' ? 'eudr-compliance' : score?.recommended_motion === 'investment' ? 'investment-partnerships' : null;
  const qg = evaluateMessageQuality({
    message: aiResult.data.recommended_message,
    contact,
    score,
    motion: draftMotion,
    previousOutbound,
    conversationalObjective: aiResult.data.conversational_objective,
    isFallback: aiResult.meta.is_fallback_warning,
  });

  const baseInsert = {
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
    approval_status: qg.passed ? 'DRAFT' : 'REJECTED',
    quality_gate: qg,
    ai_provider: aiResult.meta.provider,
    ai_model: aiResult.meta.model,
    prompt_version: aiResult.meta.prompt_version,
    is_active: true,
  };

  const extendedInsert = {
    ...baseInsert,
    angle_id: aiResult.data.conversion_strategy?.angle_id || null,
    persuasion_dimension: aiResult.data.conversion_strategy?.persuasion_dimension || null,
    conversion_strategy: aiResult.data.conversion_strategy || null,
    channel_drafts: aiResult.data.channel_drafts || null,
  };

  let { data: created, error } = await supabase
    .from('outreach_drafts')
    .insert(extendedInsert)
    .select('*')
    .single();
  if (error && (error.code === 'PGRST204' || /angle_id|conversion_strategy|channel_drafts|column.*does not exist/i.test(error.message))) {
    const retry = await supabase
      .from('outreach_drafts')
      .insert(baseInsert)
      .select('*')
      .single();
    created = retry.data;
    error = retry.error;
  }
  if (error) throw new Error(error.message);

  if (qg.should_send && ['NEW', 'ANALYZED'].includes(contact.workflow_status)) {
    await supabase.from('contacts').update({ workflow_status: 'MESSAGE_READY' }).eq('user_id', userId).eq('id', contactId);
  }

  await supabase.from('ai_analysis_logs').insert({
    user_id: userId,
    contact_id: contactId,
    operation: 'generate_message',
    provider: aiResult.meta.provider,
    model: aiResult.meta.model,
    prompt_id: aiResult.meta.prompt_id,
    prompt_version: aiResult.meta.prompt_version,
    status: aiResult.meta.status,
    latency_ms: aiResult.meta.latency_ms,
    input_tokens_est: aiResult.meta.input_tokens_est,
    output_tokens_est: aiResult.meta.output_tokens_est,
    estimated_cost_usd: aiResult.meta.estimated_cost_usd,
    input_hash: aiResult.meta.input_hash,
    error_message: aiResult.meta.error_message,
  });

  await sbLogActivity(supabase, userId, {
    contact_id: contactId,
    activity_type: 'message_drafted',
    description: `Drafted ${language.toUpperCase()} outreach (${aiResult.data.selected_strategy.replace(/_/g, ' ')}) for ${contact.full_name}.`,
  });

  const detail = await sbGetContactDetail(supabase, userId, contactId);
  return {
    draft: {
      ...(created as OutreachDraftRecord),
      quality_gate: qg,
      angle_id: aiResult.data.conversion_strategy?.angle_id || null,
      persuasion_dimension: aiResult.data.conversion_strategy?.persuasion_dimension || null,
      conversion_strategy: aiResult.data.conversion_strategy || null,
      channel_drafts: aiResult.data.channel_drafts || null,
    },
    contact: detail!.contact,
    meta: aiResult.meta,
  };
}

export async function sbAnalyzeConversation(
  supabase: SupabaseClient,
  userId: string,
  contactId: string,
  params: { inbound_message: string; outbound_context?: string; channel?: ConversationRecord['channel']; subject?: string },
) {
  const { data: raw } = await supabase.from('contacts').select('*').eq('user_id', userId).eq('id', contactId).is('archived_at', null).maybeSingle();
  if (!raw) return null;
  const contact = raw as ContactRecord;
  const prefs = await sbGetOrCreatePreferences(supabase, userId);

  let { data: conv } = await supabase.from('conversations').select('*').eq('user_id', userId).eq('contact_id', contactId).maybeSingle();
  if (!conv) {
    const { data: newConv, error } = await supabase
      .from('conversations')
      .insert({
        user_id: userId,
        contact_id: contactId,
        subject: params.subject || `LinkedIn thread with ${contact.full_name}`,
        channel: params.channel || 'linkedin_manual',
        last_message_at: nowIso(),
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    conv = newConv;
  }

  if (params.outbound_context?.trim()) {
    await supabase.from('conversation_messages').insert({
      user_id: userId,
      conversation_id: conv.id,
      contact_id: contactId,
      direction: 'outbound',
      body: params.outbound_context.trim(),
      sent_at: new Date(Date.now() - 60_000).toISOString(),
    });
  }

  const { data: historyData } = await supabase
    .from('conversation_messages')
    .select('*')
    .eq('user_id', userId)
    .eq('conversation_id', conv.id)
    .order('sent_at', { ascending: true });
  const history = (historyData || []) as ConversationMessageRecord[];

  const aiResult = await runConversationAnalysis({
    contact,
    history,
    latestInbound: params.inbound_message.trim(),
    prefs,
  });
  const analysis = aiResult.data;
  const ts = nowIso();

  const { data: inboundMsg } = await supabase
    .from('conversation_messages')
    .insert({
      user_id: userId,
      conversation_id: conv.id,
      contact_id: contactId,
      direction: 'inbound',
      body: params.inbound_message.trim(),
      sent_at: ts,
      ai_analysis: analysis,
    })
    .select('*')
    .single();

  await supabase
    .from('conversations')
    .update({
      intent_type: analysis.intent_type,
      interest_level: analysis.interest_level,
      objections: analysis.objections,
      latest_summary: analysis.summary,
      recommended_next_action: analysis.recommended_next_action,
      recommended_reply: analysis.recommended_reply,
      recommended_stage: analysis.recommended_stage,
      last_message_at: ts,
    })
    .eq('user_id', userId)
    .eq('id', conv.id);

  const contactPatch: Record<string, unknown> = {
    workflow_status: analysis.recommended_stage,
    last_interaction_date: todayDateStr(),
  };
  if (analysis.meeting_intent_detected) contactPatch.meeting_scheduled = true;
  await supabase.from('contacts').update(contactPatch).eq('user_id', userId).eq('id', contactId);

  if (typeof analysis.follow_up_in_days === 'number' && analysis.follow_up_in_days >= 0) {
    const due = new Date(Date.now() + analysis.follow_up_in_days * 86_400_000).toISOString().slice(0, 10);
    await supabase.from('follow_ups').insert({
      user_id: userId,
      contact_id: contactId,
      title: `Reply / follow up: ${contact.full_name}`,
      notes: analysis.recommended_next_action,
      due_date: due,
      priority: analysis.interest_level === 'High' ? 'High' : 'Medium',
      status: 'PENDING',
    });
  }

  await supabase.from('ai_analysis_logs').insert({
    user_id: userId,
    contact_id: contactId,
    operation: 'analyze_conversation',
    provider: aiResult.meta.provider,
    model: aiResult.meta.model,
    prompt_id: aiResult.meta.prompt_id,
    prompt_version: aiResult.meta.prompt_version,
    status: aiResult.meta.status,
    latency_ms: aiResult.meta.latency_ms,
    input_tokens_est: aiResult.meta.input_tokens_est,
    output_tokens_est: aiResult.meta.output_tokens_est,
    estimated_cost_usd: aiResult.meta.estimated_cost_usd,
    input_hash: aiResult.meta.input_hash,
    error_message: aiResult.meta.error_message,
  });

  await sbLogActivity(supabase, userId, {
    contact_id: contactId,
    activity_type: 'conversation_analyzed',
    description: `Analyzed reply from ${contact.full_name}: ${analysis.intent_type} / ${analysis.interest_level}.`,
    previous_status: contact.workflow_status,
    new_status: analysis.recommended_stage,
  });

  const detail = await sbGetContactDetail(supabase, userId, contactId);
  return { conversation: conv, message: inboundMsg, analysis, contact: detail!.contact, meta: aiResult.meta };
}

export async function sbRunDuplicateScan(supabase: SupabaseClient, userId: string) {
  const { data: active } = await fetchAllRows<ContactRecord>(() =>
    supabase
      .from('contacts')
      .select('*')
      .eq('user_id', userId)
      .is('archived_at', null)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
  );
  const seenUrl = new Map<string, string>();
  const seenEmail = new Map<string, string>();
  const seenNc = new Map<string, string>();
  let newlyFlagged = 0;

  for (const c of active) {
    const ncKey = normalizeFullName(c.full_name) && normalizeCompanyName(c.company_name) ? `${normalizeFullName(c.full_name)}::${normalizeCompanyName(c.company_name)}` : '';
    const matchId = (c.normalized_linkedin_url && seenUrl.get(c.normalized_linkedin_url)) || (c.normalized_email && seenEmail.get(c.normalized_email)) || (ncKey && seenNc.get(ncKey)) || null;
    if (matchId && matchId !== c.id) {
      if (!c.is_duplicate) {
        await supabase.from('contacts').update({ is_duplicate: true, duplicate_of_id: matchId }).eq('user_id', userId).eq('id', c.id);
        newlyFlagged += 1;
      }
    } else {
      if (c.normalized_linkedin_url) seenUrl.set(c.normalized_linkedin_url, c.id);
      if (c.normalized_email) seenEmail.set(c.normalized_email, c.id);
      if (ncKey) seenNc.set(ncKey, c.id);
    }
  }
  return { newly_flagged: newlyFlagged, total_duplicates: active.filter((c) => c.is_duplicate).length + newlyFlagged };
}

export async function sbUpdateInvestorProfile(
  supabase: SupabaseClient,
  userId: string,
  contactId: string,
  patch: Partial<InvestorProfileRecord>,
) {
  const { data: contact } = await supabase.from('contacts').select('id, location').eq('user_id', userId).eq('id', contactId).maybeSingle();
  if (!contact) return null;
  const { data: existing } = await supabase.from('investor_profiles').select('id').eq('user_id', userId).eq('contact_id', contactId).maybeSingle();
  let result;
  if (existing) {
    const { data, error } = await supabase.from('investor_profiles').update(patch).eq('user_id', userId).eq('contact_id', contactId).select('*').single();
    if (error) throw new Error(error.message);
    result = data;
  } else {
    const { data, error } = await supabase.from('investor_profiles').insert({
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
    }).select('*').single();
    if (error) throw new Error(error.message);
    result = data;
  }
  await supabase.from('contacts').update({ is_investor: true }).eq('user_id', userId).eq('id', contactId);
  return result as InvestorProfileRecord;
}
