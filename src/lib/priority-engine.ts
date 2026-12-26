import { MESSAGE_STRATEGY_LABELS, type OutreachPriority } from '@/lib/constants';
import type {
  ConfidenceLevel,
  ConversationRecord,
  DailyPriorityOpportunity,
  EnrichedContact,
} from '@/lib/db/types';
import { clampScore, todayDateStr } from '@/lib/utils';

/**
 * Multi-factor Daily Priority Engine.
 * Ranks contacts using real relationship context, conversation status, follow-ups,
 * data quality, urgency, authority, and business relevance — NOT arbitrary AI scores alone.
 */
export function computeDailyTopOpportunities(params: {
  contacts: EnrichedContact[];
  conversations: ConversationRecord[];
  limit?: number;
}): DailyPriorityOpportunity[] {
  const today = todayDateStr();
  const convByContact = new Map<string, ConversationRecord>();
  for (const cv of params.conversations) {
    const prev = convByContact.get(cv.contact_id);
    if (!prev || (cv.last_message_at || cv.updated_at) > (prev.last_message_at || prev.updated_at)) {
      convByContact.set(cv.contact_id, cv);
    }
  }

  const scored: DailyPriorityOpportunity[] = [];

  for (const c of params.contacts) {
    if (c.archived_at || c.is_duplicate) continue;
    if (c.workflow_status === 'NOT_INTERESTED' || c.workflow_status === 'CONVERTED') continue;
    if (!c.latest_score) continue;
    if (c.latest_score.recommended_motion === 'skip' && c.workflow_status !== 'REPLIED') continue;

    const s = c.latest_score;
    const conv = convByContact.get(c.id);
    const evidenceTags: string[] = [];

    // 1. Business relevance (0-25 pts)
    const bizRaw = Math.max(s.business_relevance, s.investment_relevance, s.partnership_relevance);
    const businessRelevance = Math.round((bizRaw / 100) * 25);
    if (bizRaw >= 70) evidenceTags.push(`Strong ${s.recommended_product} fit (${bizRaw})`);

    // 2. Decision-making authority (0-18 pts)
    const decisionAuthority = Math.round((s.decision_making_authority / 100) * 18);
    if (s.decision_making_authority >= 70) evidenceTags.push('Likely decision-maker');

    // 3. Relationship history (0-14 pts)
    let relationshipHistory = 2;
    if (c.relationship_context?.toLowerCase().includes('1st-degree')) relationshipHistory += 4;
    if (c.existing_conversation_notes?.trim()) {
      relationshipHistory += 5;
      evidenceTags.push('Prior notes on file');
    }
    if (c.connected_on) {
      const years = Math.max(
        0,
        (Date.now() - new Date(c.connected_on).getTime()) / (1000 * 60 * 60 * 24 * 365),
      );
      if (years >= 1) relationshipHistory += 3;
      else relationshipHistory += 2;
    }
    relationshipHistory = Math.min(14, relationshipHistory);

    // 4. Conversation status (0-15 pts)
    let conversationStatus = 0;
    if (c.workflow_status === 'REPLIED' || conv?.interest_level === 'High') {
      conversationStatus = 15;
      evidenceTags.push('Active warm reply');
    } else if (c.workflow_status === 'QUALIFIED') {
      conversationStatus = 14;
      evidenceTags.push('Qualified opportunity');
    } else if (conv?.interest_level === 'Medium') {
      conversationStatus = 10;
      evidenceTags.push('Moderate reply interest');
    } else if (conv?.interest_level === 'Negative') {
      conversationStatus = -20;
    } else if (c.workflow_status === 'APPROVED') {
      conversationStatus = 7;
      evidenceTags.push('Draft approved — ready to send');
    } else if (c.workflow_status === 'MESSAGE_READY') {
      conversationStatus = 5;
      evidenceTags.push('Draft ready for review');
    }

    // 5. Previous outreach recency penalty/boost (-10 to +8 pts)
    let outreachRecency = 4; // Never contacted yet -> ready for clean first touch
    if (c.workflow_status === 'MANUALLY_SENT' && c.last_interaction_date) {
      const daysSince = Math.floor(
        (Date.now() - new Date(c.last_interaction_date).getTime()) / (1000 * 60 * 60 * 24),
      );
      if (daysSince < 3) {
        outreachRecency = -10; // Too recent — prevent spamming
        evidenceTags.push(`Sent ${daysSince}d ago (wait)`);
      } else if (daysSince >= 7) {
        outreachRecency = 6;
        evidenceTags.push(`Follow-up window (${daysSince}d since send)`);
      } else {
        outreachRecency = 0;
      }
    }

    // 6. Opportunity urgency (0-10 pts)
    let opportunityUrgency = 2;
    if (s.recommended_product === 'EUDR Compliance') opportunityUrgency = 8; // Regulatory deadline urgency
    else if (conv?.response_category === 'Demo request' || conv?.response_category === 'Pricing question') {
      opportunityUrgency = 10;
      evidenceTags.push(conv.response_category);
    } else if (conv?.response_category === 'Investment discussion') {
      opportunityUrgency = 9;
      evidenceTags.push('Active investor thread');
    } else if (s.recommended_motion === 'sales' && s.decision_making_authority >= 70) {
      opportunityUrgency = 6;
    }

    // 7. Existing follow-ups (0-10 pts)
    let followUpBonus = 0;
    const overdue = c.pending_follow_ups.filter((f) => f.due_date < today);
    const dueToday = c.pending_follow_ups.filter((f) => f.due_date === today);
    if (overdue.length > 0) {
      followUpBonus = 10;
      evidenceTags.push(`${overdue.length} overdue follow-up`);
    } else if (dueToday.length > 0) {
      followUpBonus = 8;
      evidenceTags.push(`${dueToday.length} follow-up due today`);
    }

    // 8. Data quality (0-8 pts)
    const qualitySignals = [
      Boolean(c.current_designation?.trim()),
      Boolean(c.company_name?.trim()),
      Boolean(c.industry?.trim()),
      Boolean(c.location?.trim()),
      Boolean(c.linkedin_url?.trim() || c.email?.trim()),
    ].filter(Boolean).length;
    const dataQuality = Math.round((qualitySignals / 5) * 8);
    if (s.insufficient_info) {
      evidenceTags.push('Limited profile data');
    }

    const total = clampScore(
      businessRelevance +
        decisionAuthority +
        relationshipHistory +
        conversationStatus +
        outreachRecency +
        opportunityUrgency +
        followUpBonus +
        dataQuality,
    );

    const priorityBand: OutreachPriority = total >= 65 ? 'High' : total >= 42 ? 'Medium' : 'Low';
    const confidence: ConfidenceLevel = s.confidence_level || (qualitySignals >= 4 ? 'High' : qualitySignals >= 2 ? 'Medium' : 'Low');

    // Explain WHY this person matters
    const whyParts: string[] = [];
    if (overdue.length > 0) whyParts.push(`Overdue commitment: "${overdue[0].title}".`);
    if (c.workflow_status === 'REPLIED' && conv?.what_they_mean) whyParts.push(conv.what_they_mean);
    else if (s.opportunity_explanation) whyParts.push(s.opportunity_explanation);
    const whyItMatters = whyParts.join(' ').trim() || `Relevant for ${s.recommended_product}.`;

    // Best conversation strategy
    const bestStrategy =
      c.active_draft?.selected_strategy
        ? MESSAGE_STRATEGY_LABELS[c.active_draft.selected_strategy]
        : c.workflow_status === 'REPLIED'
          ? 'Direct contextual reply'
          : s.recommended_motion === 'investment'
            ? 'Founder-to-Investor thesis intro'
            : c.existing_conversation_notes
              ? 'Warm continuation from prior notes'
              : 'Relationship-first value check';

    // Next concrete action
    let nextAction = 'Open profile & verify facts';
    if (c.workflow_status === 'REPLIED') nextAction = 'Review AI reply analysis & respond on LinkedIn';
    else if (overdue.length > 0) nextAction = `Complete overdue follow-up: ${overdue[0].title}`;
    else if (dueToday.length > 0) nextAction = `Handle today's follow-up: ${dueToday[0].title}`;
    else if (c.workflow_status === 'APPROVED') nextAction = 'Copy approved draft & send manually on LinkedIn';
    else if (c.workflow_status === 'MESSAGE_READY') nextAction = 'Review draft, verify quality gate & approve';
    else if (c.workflow_status === 'MANUALLY_SENT') nextAction = 'Monitor for reply or schedule light check-in';
    else if (!c.active_draft) nextAction = 'Generate personalized outreach draft';

    scored.push({
      contact_id: c.id,
      full_name: c.full_name,
      company_name: c.company_name,
      current_designation: c.current_designation,
      linkedin_url: c.linkedin_url,
      recommended_product: s.recommended_product,
      priority_score: total,
      priority_band: priorityBand,
      why_it_matters: whyItMatters,
      best_conversation_strategy: bestStrategy,
      recommended_message: conv?.recommended_reply || c.active_draft?.recommended_message || null,
      next_action: nextAction,
      workflow_status: c.workflow_status,
      confidence_level: confidence,
      is_fallback: Boolean(s.is_fallback || s.analysis_source === 'rules_baseline'),
      analysis_source: s.analysis_source ?? null,
      raw_composite_score: s.composite_score,
      factors: {
        business_relevance: businessRelevance,
        decision_authority: decisionAuthority,
        relationship_history: relationshipHistory,
        conversation_status: conversationStatus,
        outreach_recency: outreachRecency,
        opportunity_urgency: opportunityUrgency,
        follow_up_bonus: followUpBonus,
        data_quality: dataQuality,
      },
      evidence_tags: evidenceTags.slice(0, 4),
    });
  }

  return scored
    .sort((a, b) => b.priority_score - a.priority_score)
    .slice(0, params.limit ?? 15);
}
