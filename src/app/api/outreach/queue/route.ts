import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { buildEnrichedContact, readLocalStore } from '@/lib/db/local-adapter';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import type {
  CampaignRecord,
  ContactClassificationRecord,
  ContactRecord,
  ContactResearchRecord,
  ConversationMessageRecord,
  ConversationRecord,
  EnrichedContact,
  FollowUpRecord,
  InvestorProfileRecord,
  OpportunityScoreRecord,
  OutreachDraftRecord,
} from '@/lib/db/types';
import { computeDailyTopOpportunities } from '@/lib/priority-engine';

export interface OutreachQueueItem extends EnrichedContact {
  priority_score: number;
  why_it_matters: string;
  evidence_tags: string[];
  next_action: string;
}

function daysSince(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const ms = Date.parse(dateStr);
  if (Number.isNaN(ms)) return null;
  return Math.floor((Date.now() - ms) / 86_400_000);
}

/**
 * Unified Copilot Outreach Queue endpoint (Step 4).
 * Pulls full contact dataset without 100/1,000-row caps, attaches latest research,
 * orders by Next Best Contact priority score, and applies strict de-duplication
 * and campaign/product/priority/confidence filters.
 */
export async function GET(req: NextRequest) {
  return withAuth(async (session) => {
    const sp = req.nextUrl.searchParams;
    const tab = sp.get('tab') || 'ALL_READY';
    const productFilter = sp.get('product')?.trim() || '';
    const priorityFilter = sp.get('priority')?.trim() || '';
    const confidenceFilter = sp.get('confidence')?.trim() || '';
    const campaignId = sp.get('campaignId')?.trim() || '';
    const limit = Math.max(1, Math.min(200, Number(sp.get('limit') || 60)));

    let enriched: EnrichedContact[] = [];
    let conversations: ConversationRecord[] = [];
    let campaignContactIds: Set<string> | null = null;
    let campaigns: Array<{ id: string; name: string; product_focus: string; status: string }> = [];

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const [cRes, clsRes, sRes, dRes, cvRes, mRes, fuRes, ipRes, rRes, campRes] = await Promise.all([
        fetchAllRows<ContactRecord>(() => supabase.from('contacts').select('*').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true })),
        fetchAllRows<ContactClassificationRecord>(() => supabase.from('contact_classifications').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<OpportunityScoreRecord>(() => supabase.from('opportunity_scores').select('*').eq('user_id', session.userId).eq('is_latest', true).order('id', { ascending: true })),
        fetchAllRows<OutreachDraftRecord>(() => supabase.from('outreach_drafts').select('*').eq('user_id', session.userId).eq('is_active', true).order('id', { ascending: true })),
        fetchAllRows<ConversationRecord>(() => supabase.from('conversations').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<ConversationMessageRecord>(() => supabase.from('conversation_messages').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<FollowUpRecord>(() => supabase.from('follow_ups').select('*').eq('user_id', session.userId).eq('status', 'PENDING').order('due_date', { ascending: true }).order('id', { ascending: true })),
        fetchAllRows<InvestorProfileRecord>(() => supabase.from('investor_profiles').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<ContactResearchRecord>(() => supabase.from('contact_research').select('*').eq('user_id', session.userId).order('researched_at', { ascending: false }).order('id', { ascending: true })),
        supabase.from('campaigns').select('id, name, product_focus, status, selected_contact_ids').eq('user_id', session.userId).order('created_at', { ascending: false }),
      ]);

      conversations = cvRes.data;
      const clsMap = new Map<string, ContactClassificationRecord[]>();
      for (const cl of clsRes.data) {
        const arr = clsMap.get(cl.contact_id) || [];
        arr.push(cl);
        clsMap.set(cl.contact_id, arr);
      }
      const scoreMap = new Map(sRes.data.map((s) => [s.contact_id, s]));
      const draftMap = new Map(dRes.data.map((d) => [d.contact_id, d]));
      const ipMap = new Map(ipRes.data.map((ip) => [ip.contact_id, ip]));
      const fuMap = new Map<string, FollowUpRecord[]>();
      for (const f of fuRes.data) {
        const arr = fuMap.get(f.contact_id) || [];
        arr.push(f);
        fuMap.set(f.contact_id, arr);
      }
      const msgCount = new Map<string, number>();
      for (const m of mRes.data) msgCount.set(m.contact_id, (msgCount.get(m.contact_id) || 0) + 1);
      const resMap = new Map<string, ContactResearchRecord>();
      if (!rRes.error) {
        for (const r of rRes.data) {
          if (!resMap.has(r.contact_id)) resMap.set(r.contact_id, r);
        }
      }

      if (!campRes.error && campRes.data) {
        const campRows = campRes.data as Array<Pick<CampaignRecord, 'id' | 'name' | 'product_focus' | 'status' | 'selected_contact_ids'>>;
        campaigns = campRows.map((c) => ({ id: c.id, name: c.name, product_focus: c.product_focus, status: c.status }));
        if (campaignId) {
          const found = campRows.find((c) => c.id === campaignId);
          campaignContactIds = found ? new Set(found.selected_contact_ids || []) : new Set();
        }
      }

      enriched = cRes.data.map((c) => ({
        ...c,
        classifications: (clsMap.get(c.id) || []).sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || b.confidence - a.confidence),
        latest_score: scoreMap.get(c.id) || null,
        active_draft: draftMap.get(c.id) || null,
        investor_profile: ipMap.get(c.id) || null,
        pending_follow_ups: fuMap.get(c.id) || [],
        conversation_count: msgCount.get(c.id) || 0,
        latest_research: resMap.get(c.id) || null,
      }));
    } else {
      const state = readLocalStore();
      conversations = state.conversations.filter((cv) => cv.user_id === session.userId);
      const campRows = state.campaigns.filter((c) => c.user_id === session.userId);
      campaigns = campRows.map((c) => ({ id: c.id, name: c.name, product_focus: c.product_focus, status: c.status }));
      if (campaignId) {
        const found = campRows.find((c) => c.id === campaignId);
        campaignContactIds = found ? new Set(found.selected_contact_ids || []) : new Set();
      }
      enriched = state.contacts
        .filter((c) => c.user_id === session.userId && !c.archived_at)
        .map((c) => buildEnrichedContact(state, session.userId, c));
    }

    // Priority scores from existing Next Best Contact engine
    const rankMap = new Map(
      computeDailyTopOpportunities({
        contacts: enriched,
        conversations,
        limit: Math.max(enriched.length, 50),
      }).map((o) => [o.contact_id, o]),
    );

    const filtered = enriched.filter((c) => {
      if (c.is_duplicate) return false;
      if (campaignContactIds && !campaignContactIds.has(c.id)) return false;

      if (tab === 'ALL_READY') {
        if (!['MESSAGE_READY', 'APPROVED'].includes(c.workflow_status)) return false;
        if (c.active_draft?.approval_status === 'REJECTED') return false;
      } else if (tab === 'REJECTED') {
        if (c.active_draft?.approval_status !== 'REJECTED') return false;
      } else if (tab === 'MANUALLY_SENT') {
        if (c.workflow_status !== 'MANUALLY_SENT' && c.active_draft?.approval_status !== 'MANUALLY_SENT') return false;
      } else {
        if (c.workflow_status !== tab) return false;
        if (tab === 'MESSAGE_READY' && c.active_draft?.approval_status === 'REJECTED') return false;
        if (tab === 'ANALYZED' && daysSince(c.last_interaction_date) !== null && (daysSince(c.last_interaction_date) as number) < 3) {
          return false;
        }
      }

      if (productFilter) {
        const prod = c.latest_score?.recommended_product || '';
        const matchesPrimary = prod.toLowerCase().includes(productFilter.toLowerCase());
        const matchesMulti = (c.latest_score?.product_matches || []).some(
          (pm) => pm.product.toLowerCase().includes(productFilter.toLowerCase()) && pm.relevance_score >= 45,
        );
        if (!matchesPrimary && !matchesMulti) return false;
      }
      if (priorityFilter && c.latest_score?.outreach_priority !== priorityFilter) return false;
      if (confidenceFilter && (c.latest_score?.confidence_level || 'Low') !== confidenceFilter) return false;

      return true;
    });

    const items: OutreachQueueItem[] = filtered
      .map((c) => {
        const rank = rankMap.get(c.id);
        return {
          ...c,
          priority_score: rank?.priority_score ?? c.latest_score?.composite_score ?? 0,
          why_it_matters:
            rank?.why_it_matters ||
            c.latest_score?.opportunity_explanation ||
            'Pending full priority scoring.',
          evidence_tags: rank?.evidence_tags || [],
          next_action: rank?.next_action || 'Review profile & draft',
        };
      })
      .sort((a, b) => b.priority_score - a.priority_score || (b.latest_score?.composite_score ?? 0) - (a.latest_score?.composite_score ?? 0));

    return NextResponse.json({
      items: items.slice(0, limit),
      total: items.length,
      campaigns,
    });
  });
}
