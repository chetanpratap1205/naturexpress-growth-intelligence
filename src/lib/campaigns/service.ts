import type { SupabaseClient } from '@supabase/supabase-js';
import { enqueueLocalJobs, sbEnqueueJobs } from '@/lib/automation/queue';
import { readLocalStore, recordActivity, writeLocalStore } from '@/lib/db/local-adapter';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { sbLogActivity } from '@/lib/db/supabase-service';
import type {
  CampaignFunnelMetrics,
  CampaignRecord,
  CampaignStatus,
  ContactRecord,
  ConversationRecord,
  OpportunityScoreRecord,
  OutreachDraftRecord,
  ProductOpportunityName,
} from '@/lib/db/types';
import { newId, nowIso } from '@/lib/utils';

export interface CampaignWithMetrics extends CampaignRecord {
  metrics: CampaignFunnelMetrics;
}

const MIN_SAMPLE_FOR_INFERENCE = 30;

function productMatchesContact(
  productFocus: ProductOpportunityName,
  contact: ContactRecord,
  score: OpportunityScoreRecord | undefined,
): boolean {
  if (!score) {
    // Allow unanalyzed contacts through keyword match when building a first pilot
    const hay = [contact.current_designation, contact.company_name, contact.industry, contact.existing_conversation_notes]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (productFocus === 'Doctor Diary') return /\b(doctor|dr\.|clinic|hospital|medical|dental|healthcare)\b/i.test(hay);
    if (productFocus === 'TaxoBrain') return /\b(chartered accountant|\bca\b|tax|audit|accounting|gst|icai)\b/i.test(hay);
    if (productFocus === 'EUDR Compliance') return /\b(export|coffee|cocoa|rubber|wood|agri|commodity|eudr|sustainability|esg)\b/i.test(hay);
    if (productFocus === 'Investment') return /\b(investor|angel|venture|vc|seed fund|family office|capital|incubator)\b/i.test(hay);
    return /\b(partner|director|founder|ecosystem|channel|consultant|advisor)\b/i.test(hay);
  }
  if (score.recommended_product === productFocus) return true;
  if (productFocus === 'Investment' && contact.is_investor) return true;
  const pm = (score.product_matches || []).find((m) => m.product === productFocus);
  return Boolean(pm && pm.relevance_score >= 45);
}

export function computeCampaignFunnelMetrics(params: {
  campaign: CampaignRecord;
  contacts: ContactRecord[];
  scores: OpportunityScoreRecord[];
  drafts: OutreachDraftRecord[];
  conversations: ConversationRecord[];
  researchedContactIds: Set<string>;
}): CampaignFunnelMetrics {
  const selectedSet = new Set(params.campaign.selected_contact_ids || []);
  const cohortContacts = params.contacts.filter((c) => selectedSet.has(c.id));
  const cohortIds = new Set(cohortContacts.map((c) => c.id));
  const campaignDrafts = params.drafts.filter(
    (d) =>
      d.campaign_id === params.campaign.id ||
      (d.is_active && cohortIds.has(d.contact_id)),
  );
  const convByContact = new Map<string, ConversationRecord>();
  for (const cv of params.conversations) {
    if (cohortIds.has(cv.contact_id)) {
      const prev = convByContact.get(cv.contact_id);
      if (!prev || (cv.last_message_at || cv.updated_at) > (prev.last_message_at || prev.updated_at)) {
        convByContact.set(cv.contact_id, cv);
      }
    }
  }
  const scoreMap = new Map(params.scores.filter((s) => s.is_latest).map((s) => [s.contact_id, s]));

  const contactsResearched = cohortContacts.filter(
    (c) => Boolean(c.last_researched_at) || params.researchedContactIds.has(c.id),
  ).length;
  const opportunitiesIdentified = cohortContacts.filter((c) => {
    const s = scoreMap.get(c.id);
    return s && !s.insufficient_info && s.recommended_motion !== 'skip';
  }).length;
  const draftsPrepared = new Set(campaignDrafts.map((d) => d.contact_id)).size;
  const messagesApproved = new Set(
    campaignDrafts
      .filter((d) => d.approval_status === 'APPROVED' || d.approval_status === 'MANUALLY_SENT')
      .map((d) => d.contact_id),
  ).size;
  const messagesManuallySent = new Set([
    ...campaignDrafts.filter((d) => d.approval_status === 'MANUALLY_SENT').map((d) => d.contact_id),
    ...cohortContacts
      .filter((c) => ['MANUALLY_SENT', 'REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status))
      .map((c) => c.id),
  ]).size;

  const replies = cohortContacts.filter(
    (c) =>
      ['REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status) ||
      Boolean(convByContact.get(c.id)?.last_message_at && convByContact.get(c.id)?.response_category),
  ).length;
  const positiveReplies = cohortContacts.filter((c) => {
    const cv = convByContact.get(c.id);
    return (
      ['QUALIFIED', 'CONVERTED'].includes(c.workflow_status) ||
      (cv && (cv.interest_level === 'High' || cv.interest_level === 'Medium'))
    );
  }).length;
  const negativeReplies = cohortContacts.filter((c) => {
    const cv = convByContact.get(c.id);
    return c.workflow_status === 'NOT_INTERESTED' || cv?.interest_level === 'Negative';
  }).length;
  const meetings = cohortContacts.filter((c) => c.meeting_scheduled).length;
  const converted = cohortContacts.filter((c) => c.workflow_status === 'CONVERTED' && !c.is_investor).length;
  const revenueInr = cohortContacts
    .filter((c) => c.workflow_status === 'CONVERTED' && !c.is_investor)
    .reduce((sum, c) => sum + Number(c.deal_value_inr || 0), 0);
  const investmentConversations = cohortContacts.filter((c) => {
    const cv = convByContact.get(c.id);
    return c.is_investor && (cv?.intent_type === 'investment' || ['REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status));
  }).length;

  const replyRate = messagesManuallySent > 0 ? Math.round((replies / messagesManuallySent) * 100) : 0;
  const meetingRate = messagesManuallySent > 0 ? Math.round((meetings / messagesManuallySent) * 100) : 0;
  const conversionRate = messagesManuallySent > 0 ? Math.round((converted / messagesManuallySent) * 100) : 0;

  return {
    selected_contacts: cohortContacts.length,
    contacts_researched: contactsResearched,
    opportunities_identified: opportunitiesIdentified,
    drafts_prepared: draftsPrepared,
    messages_approved: messagesApproved,
    messages_manually_sent: messagesManuallySent,
    replies,
    positive_replies: positiveReplies,
    negative_replies: negativeReplies,
    meetings,
    converted,
    revenue_inr: Math.round(revenueInr),
    investment_conversations: investmentConversations,
    reply_rate_pct: replyRate,
    meeting_rate_pct: meetingRate,
    conversion_rate_pct: conversionRate,
    sample_size_warning:
      messagesManuallySent < MIN_SAMPLE_FOR_INFERENCE
        ? `Low sample size (${messagesManuallySent}/${MIN_SAMPLE_FOR_INFERENCE} sent) — treat rates as directional only, not causal proof.`
        : null,
  };
}

function selectEligibleContacts(params: {
  contacts: ContactRecord[];
  scores: OpportunityScoreRecord[];
  drafts: OutreachDraftRecord[];
  productFocus: ProductOpportunityName;
  targetAudience?: string | null;
  location?: string | null;
  minScoreThreshold: number;
  limit: number;
}): ContactRecord[] {
  const scoreMap = new Map(params.scores.filter((s) => s.is_latest).map((s) => [s.contact_id, s]));
  const alreadySentIds = new Set(
    params.drafts
      .filter((d) => d.approval_status === 'MANUALLY_SENT')
      .map((d) => d.contact_id),
  );
  const audienceTerms = (params.targetAudience || '')
    .toLowerCase()
    .split(/[,;/]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const locationFilter = (params.location || '').trim().toLowerCase();

  return params.contacts
    .filter((c) => {
      if (c.archived_at || c.is_duplicate) return false;
      if (['NOT_INTERESTED', 'CONVERTED', 'MANUALLY_SENT', 'REPLIED', 'QUALIFIED'].includes(c.workflow_status)) {
        return false;
      }
      if (alreadySentIds.has(c.id)) return false;

      const s = scoreMap.get(c.id);
      if (s?.recommended_motion === 'skip') return false;
      if (s && s.composite_score < params.minScoreThreshold) return false;
      if (!productMatchesContact(params.productFocus, c, s)) return false;

      if (locationFilter && !(c.location || '').toLowerCase().includes(locationFilter)) {
        return false;
      }
      if (audienceTerms.length > 0) {
        const text = [c.current_designation, c.company_name, c.industry, c.professional_background]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!audienceTerms.some((term) => text.includes(term))) return false;
      }
      return true;
    })
    .sort((a, b) => (scoreMap.get(b.id)?.composite_score ?? 45) - (scoreMap.get(a.id)?.composite_score ?? 45))
    .slice(0, params.limit);
}

export function listLocalCampaigns(userId: string): CampaignWithMetrics[] {
  const s = readLocalStore();
  const contacts = s.contacts.filter((c) => c.user_id === userId && !c.archived_at);
  const scores = s.opportunity_scores.filter((x) => x.user_id === userId && x.is_latest);
  const drafts = s.outreach_drafts.filter((d) => d.user_id === userId);
  const conversations = s.conversations.filter((c) => c.user_id === userId);
  const researchedIds = new Set(s.contact_research.filter((r) => r.user_id === userId).map((r) => r.contact_id));

  return s.campaigns
    .filter((c) => c.user_id === userId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((campaign) => ({
      ...campaign,
      metrics: computeCampaignFunnelMetrics({
        campaign,
        contacts,
        scores,
        drafts,
        conversations,
        researchedContactIds: researchedIds,
      }),
    }));
}

export async function listSupabaseCampaigns(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ campaigns: CampaignWithMetrics[]; migrationRequired: boolean }> {
  const { data: campRows, error: campErr } = await supabase
    .from('campaigns')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (campErr) {
    if (campErr.code === 'PGRST205' || campErr.code === '42P01' || /does not exist|could not find/i.test(campErr.message)) {
      return { campaigns: [], migrationRequired: true };
    }
    throw new Error(campErr.message);
  }

  const campaigns = (campRows || []) as CampaignRecord[];
  if (campaigns.length === 0) return { campaigns: [], migrationRequired: false };

  const [contactsRes, scoresRes, draftsRes, convRes, resRes] = await Promise.all([
    fetchAllRows<ContactRecord>(() => supabase.from('contacts').select('*').eq('user_id', userId).is('archived_at', null).order('id', { ascending: true })),
    fetchAllRows<OpportunityScoreRecord>(() => supabase.from('opportunity_scores').select('*').eq('user_id', userId).eq('is_latest', true).order('id', { ascending: true })),
    fetchAllRows<OutreachDraftRecord>(() => supabase.from('outreach_drafts').select('*').eq('user_id', userId).order('id', { ascending: true })),
    fetchAllRows<ConversationRecord>(() => supabase.from('conversations').select('*').eq('user_id', userId).order('id', { ascending: true })),
    fetchAllRows<{ contact_id: string }>(() => supabase.from('contact_research').select('contact_id').eq('user_id', userId).order('id', { ascending: true })),
  ]);
  const researchedIds = new Set(resRes.data.map((r) => r.contact_id));

  return {
    campaigns: campaigns.map((campaign) => ({
      ...campaign,
      metrics: computeCampaignFunnelMetrics({
        campaign,
        contacts: contactsRes.data,
        scores: scoresRes.data,
        drafts: draftsRes.data,
        conversations: convRes.data,
        researchedContactIds: researchedIds,
      }),
    })),
    migrationRequired: false,
  };
}

export async function createAndLaunchCampaign(params: {
  userId: string;
  name: string;
  productFocus: ProductOpportunityName;
  targetAudience?: string | null;
  location?: string | null;
  minScoreThreshold: number;
  dailyResearchLimit: number;
  dailyDraftLimit: number;
  supabase?: SupabaseClient | null;
}): Promise<{
  campaign: CampaignRecord;
  selected_count: number;
  enqueued_research: number;
  enqueued_analyze: number;
  enqueued_drafts: number;
  migrationRequired?: boolean;
}> {
  const ts = nowIso();
  const batchCap = Math.max(1, Math.min(params.dailyDraftLimit, 200));

  if (params.supabase) {
    const supabase = params.supabase;
    const [contactsRes, scoresRes, draftsRes] = await Promise.all([
      fetchAllRows<ContactRecord>(() => supabase.from('contacts').select('*').eq('user_id', params.userId).is('archived_at', null).order('id', { ascending: true })),
      fetchAllRows<OpportunityScoreRecord>(() => supabase.from('opportunity_scores').select('*').eq('user_id', params.userId).eq('is_latest', true).order('id', { ascending: true })),
      fetchAllRows<OutreachDraftRecord>(() => supabase.from('outreach_drafts').select('*').eq('user_id', params.userId).order('id', { ascending: true })),
    ]);

    const eligible = selectEligibleContacts({
      contacts: contactsRes.data,
      scores: scoresRes.data,
      drafts: draftsRes.data,
      productFocus: params.productFocus,
      targetAudience: params.targetAudience,
      location: params.location,
      minScoreThreshold: params.minScoreThreshold,
      limit: batchCap,
    });
    const selectedIds = eligible.map((c) => c.id);

    const { data: created, error } = await supabase
      .from('campaigns')
      .insert({
        user_id: params.userId,
        name: params.name.trim(),
        product_focus: params.productFocus,
        target_audience: params.targetAudience?.trim() || null,
        location: params.location?.trim() || null,
        min_score_threshold: params.minScoreThreshold,
        daily_research_limit: params.dailyResearchLimit,
        daily_draft_limit: params.dailyDraftLimit,
        status: 'ACTIVE',
        selected_contact_ids: selectedIds,
        started_at: ts,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === 'PGRST205' || error.code === '42P01' || /does not exist|could not find/i.test(error.message)) {
        throw new Error('Apply supabase/migrations/005_steps3_to_6_copilot.sql in Supabase SQL Editor first.');
      }
      throw new Error(error.message);
    }

    const campaign = created as CampaignRecord;
    const scoreMap = new Map(scoresRes.data.map((s) => [s.contact_id, s]));
    const researchTargets = eligible
      .filter((c) => !c.last_researched_at && (c.missing_fields?.length || 0) >= 1)
      .slice(0, params.dailyResearchLimit);
    const analyzeTargets = eligible.filter((c) => !scoreMap.has(c.id));
    const draftTargets = eligible.filter((c) => scoreMap.has(c.id)).slice(0, params.dailyDraftLimit);

    const batchId = `camp-${campaign.id.slice(0, 8)}`;
    const payload = { campaign_label: campaign.name, product_focus: campaign.product_focus };

    const [eqR, eqA, eqD] = await Promise.all([
      researchTargets.length
        ? sbEnqueueJobs(supabase, params.userId, researchTargets.map((c) => ({ contact_id: c.id, job_type: 'research_contact' as const, priority: 70, batch_id: batchId, campaign_id: campaign.id, payload, version_tag: campaign.id.slice(0, 8) })))
        : Promise.resolve({ enqueued: 0, skipped_existing: 0, job_ids: [], migrationRequired: false }),
      analyzeTargets.length
        ? sbEnqueueJobs(supabase, params.userId, analyzeTargets.map((c) => ({ contact_id: c.id, job_type: 'analyze_contact' as const, priority: 65, batch_id: batchId, campaign_id: campaign.id, payload, version_tag: campaign.id.slice(0, 8) })))
        : Promise.resolve({ enqueued: 0, skipped_existing: 0, job_ids: [], migrationRequired: false }),
      draftTargets.length
        ? sbEnqueueJobs(supabase, params.userId, draftTargets.map((c) => ({ contact_id: c.id, job_type: 'generate_draft' as const, priority: 75, batch_id: batchId, campaign_id: campaign.id, payload, version_tag: campaign.id.slice(0, 8) })))
        : Promise.resolve({ enqueued: 0, skipped_existing: 0, job_ids: [], migrationRequired: false }),
    ]);

    await sbLogActivity(supabase, params.userId, {
      activity_type: 'campaign_launched',
      description: `Launched "${campaign.name}" (${campaign.product_focus}) with ${selectedIds.length} eligible contacts (${eqR.enqueued} research, ${eqA.enqueued} analyze, ${eqD.enqueued} draft jobs queued).`,
    });

    return {
      campaign,
      selected_count: selectedIds.length,
      enqueued_research: eqR.enqueued,
      enqueued_analyze: eqA.enqueued,
      enqueued_drafts: eqD.enqueued,
      migrationRequired: eqR.migrationRequired || eqA.migrationRequired || eqD.migrationRequired,
    };
  }

  // Local workspace store
  const s = readLocalStore();
  const contacts = s.contacts.filter((c) => c.user_id === params.userId && !c.archived_at);
  const scores = s.opportunity_scores.filter((x) => x.user_id === params.userId && x.is_latest);
  const drafts = s.outreach_drafts.filter((d) => d.user_id === params.userId);

  const eligible = selectEligibleContacts({
    contacts,
    scores,
    drafts,
    productFocus: params.productFocus,
    targetAudience: params.targetAudience,
    location: params.location,
    minScoreThreshold: params.minScoreThreshold,
    limit: batchCap,
  });

  const campaign: CampaignRecord = {
    id: newId(),
    user_id: params.userId,
    name: params.name.trim(),
    product_focus: params.productFocus,
    target_audience: params.targetAudience?.trim() || null,
    location: params.location?.trim() || null,
    min_score_threshold: params.minScoreThreshold,
    daily_research_limit: params.dailyResearchLimit,
    daily_draft_limit: params.dailyDraftLimit,
    status: 'ACTIVE',
    selected_contact_ids: eligible.map((c) => c.id),
    started_at: ts,
    completed_at: null,
    created_at: ts,
    updated_at: ts,
  };
  s.campaigns.unshift(campaign);
  recordActivity(s, params.userId, {
    activity_type: 'campaign_launched',
    description: `Launched "${campaign.name}" (${campaign.product_focus}) with ${eligible.length} eligible contacts.`,
  });
  writeLocalStore(s);

  const scoreMap = new Map(scores.map((x) => [x.contact_id, x]));
  const researchTargets = eligible
    .filter((c) => !c.last_researched_at && (c.missing_fields?.length || 0) >= 1)
    .slice(0, params.dailyResearchLimit);
  const analyzeTargets = eligible.filter((c) => !scoreMap.has(c.id));
  const draftTargets = eligible.filter((c) => scoreMap.has(c.id)).slice(0, params.dailyDraftLimit);
  const batchId = `camp-${campaign.id.slice(0, 8)}`;
  const payload = { campaign_label: campaign.name, product_focus: campaign.product_focus };

  const eqR = researchTargets.length
    ? enqueueLocalJobs(params.userId, researchTargets.map((c) => ({ contact_id: c.id, job_type: 'research_contact' as const, priority: 70, batch_id: batchId, campaign_id: campaign.id, payload, version_tag: campaign.id.slice(0, 8) })))
    : { enqueued: 0 };
  const eqA = analyzeTargets.length
    ? enqueueLocalJobs(params.userId, analyzeTargets.map((c) => ({ contact_id: c.id, job_type: 'analyze_contact' as const, priority: 65, batch_id: batchId, campaign_id: campaign.id, payload, version_tag: campaign.id.slice(0, 8) })))
    : { enqueued: 0 };
  const eqD = draftTargets.length
    ? enqueueLocalJobs(params.userId, draftTargets.map((c) => ({ contact_id: c.id, job_type: 'generate_draft' as const, priority: 75, batch_id: batchId, campaign_id: campaign.id, payload, version_tag: campaign.id.slice(0, 8) })))
    : { enqueued: 0 };

  return {
    campaign,
    selected_count: eligible.length,
    enqueued_research: eqR.enqueued,
    enqueued_analyze: eqA.enqueued,
    enqueued_drafts: eqD.enqueued,
  };
}

export interface AnglePerformanceRow {
  angle_id: string;
  persuasion_dimension: string;
  product_id: string | null;
  drafts: number;
  sent: number;
  replies: number;
  positive_replies: number;
  meetings: number;
  converted: number;
  revenue_inr: number;
  positive_reply_rate_pct: number;
}

/**
 * Proprietary conversion-intelligence learning rollup: attributes real outreach outcomes
 * (sent -> reply -> positive reply -> meeting -> paid deal) back to each vertical blind-spot angle.
 */
export function computeAnglePerformance(params: {
  contacts: ContactRecord[];
  drafts: OutreachDraftRecord[];
  conversations: ConversationRecord[];
}): AnglePerformanceRow[] {
  const contactMap = new Map(params.contacts.map((c) => [c.id, c]));
  const convByContact = new Map<string, ConversationRecord>();
  for (const cv of params.conversations) {
    const prev = convByContact.get(cv.contact_id);
    if (!prev || (cv.last_message_at || cv.updated_at) > (prev.last_message_at || prev.updated_at)) {
      convByContact.set(cv.contact_id, cv);
    }
  }

  const buckets = new Map<string, AnglePerformanceRow & { contactIds: Set<string>; sentIds: Set<string> }>();
  for (const d of params.drafts) {
    const angleId = d.angle_id || d.conversion_strategy?.angle_id || 'legacy-untagged';
    const dim = d.persuasion_dimension || d.conversion_strategy?.persuasion_dimension || 'unspecified';
    let row = buckets.get(angleId);
    if (!row) {
      row = {
        angle_id: angleId,
        persuasion_dimension: dim,
        product_id: d.product_id,
        drafts: 0,
        sent: 0,
        replies: 0,
        positive_replies: 0,
        meetings: 0,
        converted: 0,
        revenue_inr: 0,
        positive_reply_rate_pct: 0,
        contactIds: new Set(),
        sentIds: new Set(),
      };
      buckets.set(angleId, row);
    }
    row.drafts += 1;
    if (d.approval_status === 'MANUALLY_SENT') row.sentIds.add(d.contact_id);
    row.contactIds.add(d.contact_id);
  }

  return Array.from(buckets.values())
    .map((row) => {
      for (const cid of row.contactIds) {
        const c = contactMap.get(cid);
        if (!c) continue;
        const cv = convByContact.get(cid);
        if (['MANUALLY_SENT', 'REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status)) {
          row.sentIds.add(cid);
        }
        if (
          ['REPLIED', 'QUALIFIED', 'CONVERTED'].includes(c.workflow_status) ||
          Boolean(cv?.last_message_at && cv?.response_category)
        ) {
          row.replies += 1;
        }
        if (
          ['QUALIFIED', 'CONVERTED'].includes(c.workflow_status) ||
          (cv && (cv.interest_level === 'High' || cv.interest_level === 'Medium'))
        ) {
          row.positive_replies += 1;
        }
        if (c.meeting_scheduled) row.meetings += 1;
        if (c.workflow_status === 'CONVERTED' && !c.is_investor) {
          row.converted += 1;
          row.revenue_inr += Number(c.deal_value_inr || 0);
        }
      }
      const sent = row.sentIds.size;
      return {
        angle_id: row.angle_id,
        persuasion_dimension: row.persuasion_dimension,
        product_id: row.product_id,
        drafts: row.drafts,
        sent,
        replies: row.replies,
        positive_replies: row.positive_replies,
        meetings: row.meetings,
        converted: row.converted,
        revenue_inr: Math.round(row.revenue_inr),
        positive_reply_rate_pct: sent > 0 ? Math.round((row.positive_replies / sent) * 100) : 0,
      };
    })
    .sort((a, b) => b.revenue_inr - a.revenue_inr || b.positive_replies - a.positive_replies || b.sent - a.sent);
}

export async function updateCampaignStatus(params: {
  userId: string;
  campaignId: string;
  status: CampaignStatus;
  supabase?: SupabaseClient | null;
}): Promise<CampaignRecord | null> {
  const ts = nowIso();
  if (params.supabase) {
    const patch: Record<string, unknown> = { status: params.status };
    if (params.status === 'COMPLETED') patch.completed_at = ts;
    const { data, error } = await params.supabase
      .from('campaigns')
      .update(patch)
      .eq('user_id', params.userId)
      .eq('id', params.campaignId)
      .select('*')
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as CampaignRecord) || null;
  }

  const s = readLocalStore();
  const c = s.campaigns.find((x) => x.user_id === params.userId && x.id === params.campaignId);
  if (!c) return null;
  c.status = params.status;
  if (params.status === 'COMPLETED') c.completed_at = ts;
  c.updated_at = ts;
  writeLocalStore(s);
  return c;
}
