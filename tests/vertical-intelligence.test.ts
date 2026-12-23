import { describe, expect, it } from 'vitest';
import {
  extractProfileDeterministic,
  stripLinkedInChrome,
} from '@/lib/ai/linkedin-paste-cleaner';
import { evaluateMessageQuality } from '@/lib/ai/message-quality-gate';
import { generateMessageWithRulesBaseline } from '@/lib/ai/rules-baseline';
import {
  buildBaselineChannelDrafts,
  buildBaselineConversionStrategy,
  formatReplyLearningMemoryBlock,
  getVerticalIntelligencePromptBlock,
} from '@/lib/ai/vertical-intelligence';
import { computeAnglePerformance } from '@/lib/campaigns/service';
import type {
  ContactRecord,
  OpportunityScoreRecord,
  OutreachDraftRecord,
} from '@/lib/db/types';
import { getSalutationFirstName } from '@/lib/utils';

function makeContact(overrides: Partial<ContactRecord> = {}): ContactRecord {
  const ts = '2026-12-23T06:00:00.000Z';
  return {
    id: 'c-1',
    user_id: 'u-1',
    company_id: null,
    full_name: 'CA Bhumi Savaliya',
    first_name: 'CA',
    last_name: 'Bhumi Savaliya',
    linkedin_url: 'https://www.linkedin.com/in/ca-bhumi',
    normalized_linkedin_url: 'https://www.linkedin.com/in/ca-bhumi',
    email: null,
    normalized_email: null,
    current_designation: 'Chartered Accountant',
    company_name: 'SAVALIYA B & COMPANY',
    industry: 'Accounting & CA Practice',
    location: 'Greater Surat Area',
    professional_background: 'Practicing Chartered Accountant',
    seniority: 'Individual Contributor',
    relevant_experience:
      'Chartered Accountant @ SAVALIYA B & COMPANY; Deputy Manager @ ICICI Bank; Head of Finance @ Hero Honda',
    decision_making_authority: null,
    business_category: null,
    potential_business_relevance: null,
    relationship_context: null,
    connected_on: null,
    last_interaction_date: null,
    existing_conversation_notes: null,
    workflow_status: 'NEW',
    data_source: 'manual',
    field_provenance: {},
    tags: [],
    is_investor: false,
    is_duplicate: false,
    duplicate_of_id: null,
    meeting_scheduled: false,
    deal_value_inr: null,
    archived_at: null,
    created_at: ts,
    updated_at: ts,
    ...overrides,
  };
}

function makeScore(product: string, motion: OpportunityScoreRecord['recommended_motion']): OpportunityScoreRecord {
  const ts = '2026-12-23T06:00:00.000Z';
  return {
    id: 's-1',
    user_id: 'u-1',
    contact_id: 'c-1',
    business_relevance: 80,
    decision_making_authority: 70,
    potential_buying_intent: 40,
    investment_relevance: 10,
    partnership_relevance: 30,
    composite_score: 65,
    outreach_priority: 'Medium',
    recommended_product: product,
    recommended_motion: motion,
    score_rationale: {},
    opportunity_explanation: 'Strong vertical match',
    confidence_notes: null,
    analysis_source: 'rules_baseline',
    prompt_version: '2.0.0',
    is_latest: true,
    created_at: ts,
  };
}

describe('Vertical Sales Intelligence & Quick Paste Fixes', () => {
  it('strips honorifics when computing salutation first name', () => {
    expect(getSalutationFirstName('CA Bhumi Savaliya', 'CA')).toBe('Bhumi');
    expect(getSalutationFirstName('Dr. Ananya Rao', 'Dr.')).toBe('Ananya');
    expect(getSalutationFirstName('Adv. Rajesh Verma', null)).toBe('Rajesh');
    expect(getSalutationFirstName('Vikram Nair', 'Vikram')).toBe('Vikram');
  });

  it('drops third-party comment noise from extracted Activity posts', () => {
    const raw = `CA Bhumi Savaliya
Chartered Accountant at SAVALIYA B & COMPANY
Greater Surat Area

Activity
Practicing Chartered Accountant | Dhanpunji Advisory | Financial Planning & Advisory
Absolutely ! My pleasure #PartnersinNationbuilding Commented on CA NIKITA SAVALIYA's post 1 reaction1 11
Show all`;
    const cleaned = stripLinkedInChrome(raw);
    const extracted = extractProfileDeterministic({ cleanedProfile: cleaned });
    expect(extracted.recent_posts.length).toBe(0);
    expect(extracted.post_hooks.length).toBe(0);
  });

  it('blocks fallback templates and bare title greetings in the message quality gate', () => {
    const contact = makeContact();
    const score = makeScore('TaxoBrain', 'sales');

    const fallbackGate = evaluateMessageQuality({
      message:
        'Hi Bhumi, quick question — how are you handling GSTR-2B and fee clearance across staff today? — Founder, NatureXpress',
      contact,
      score,
      motion: 'sales',
      previousOutbound: [],
      isFallback: true,
    });
    expect(fallbackGate.passed).toBe(false);
    expect(fallbackGate.should_send).toBe(false);
    expect(fallbackGate.score).toBeLessThanOrEqual(45);

    const badTitleGate = evaluateMessageQuality({
      message:
        "Hi CA, quick question — how does your team track GSTR-2B mismatches and signed deliverables before fees clear? — Founder, NatureXpress",
      contact,
      score,
      motion: 'sales',
      previousOutbound: [],
      isFallback: false,
    });
    expect(badTitleGate.passed).toBe(false);
    expect(badTitleGate.issues.some((i) => /bare title/i.test(i))).toBe(true);

    const goodGate = evaluateMessageQuality({
      message:
        'Hi Bhumi, quick question — in growing CA practices like SAVALIYA B & COMPANY, the two quietest leaks are GSTR-2B WhatsApp follow-ups and sending signed reports before fees clear. How are you controlling both today? — Founder, NatureXpress',
      contact,
      score,
      motion: 'sales',
      previousOutbound: [],
      isFallback: false,
    });
    expect(goodGate.passed).toBe(true);
    expect(goodGate.should_send).toBe(true);
  });

  it('selects vertical-specific blind-spot angles and generates all 4 channel drafts without "Hi CA"', () => {
    const caContact = makeContact();
    const caScore = makeScore('TaxoBrain', 'sales');
    const caMsg = generateMessageWithRulesBaseline(
      caContact,
      caScore,
      { founder_name: 'Founder', company_name: 'NatureXpress', signature_line: 'Founder, NatureXpress' },
      'en',
    );
    expect(caMsg.recommended_message).toContain('Hi Bhumi');
    expect(caMsg.recommended_message).not.toMatch(/^Hi CA,/);

    const caStrategy = buildBaselineConversionStrategy(caContact, caScore);
    expect(caStrategy.vertical).toBe('taxobrain');
    expect(caStrategy.angle_id).toBe('tb-corporate-to-practice');

    const caChannels = buildBaselineChannelDrafts({
      contact: caContact,
      strategy: caStrategy,
      linkedinMessage: caMsg.recommended_message,
      language: 'en',
      signature: 'Founder, NatureXpress',
    });
    expect(caChannels.whatsapp).toContain('Hi Bhumi');
    expect(caChannels.email).toContain('Subject:');
    expect(caChannels.call).toContain('OPENER:');

    const eudrContact = makeContact({
      id: 'c-2',
      full_name: 'Vikram Nair',
      first_name: 'Vikram',
      current_designation: 'Director - Exports',
      company_name: 'Malabar Origin Coffee Exports',
      relevant_experience: 'Coffee arabica exports from Wayanad to EU roasters',
    });
    const eudrStrategy = buildBaselineConversionStrategy(eudrContact, makeScore('EUDR Compliance', 'sales'));
    expect(eudrStrategy.vertical).toBe('eudr-compliance');
    expect(eudrStrategy.angle_id).toBe('eudr-shade-coffee');
  });

  it('rolls up real conversion outcomes per angle_id', () => {
    const c1 = makeContact({ id: 'c-1', workflow_status: 'CONVERTED', deal_value_inr: 100000, meeting_scheduled: true });
    const c2 = makeContact({ id: 'c-2', workflow_status: 'MANUALLY_SENT' });
    const d1 = {
      id: 'd-1',
      contact_id: 'c-1',
      product_id: 'taxobrain',
      approval_status: 'MANUALLY_SENT',
      angle_id: 'tb-fee-gatekeeper',
      persuasion_dimension: 'financial_pain',
    } as OutreachDraftRecord;
    const d2 = {
      id: 'd-2',
      contact_id: 'c-2',
      product_id: 'taxobrain',
      approval_status: 'MANUALLY_SENT',
      angle_id: 'tb-fee-gatekeeper',
      persuasion_dimension: 'financial_pain',
    } as OutreachDraftRecord;

    const rollup = computeAnglePerformance({
      contacts: [c1, c2],
      drafts: [d1, d2],
      conversations: [],
    });
    expect(rollup).toHaveLength(1);
    expect(rollup[0].angle_id).toBe('tb-fee-gatekeeper');
    expect(rollup[0].sent).toBe(2);
    expect(rollup[0].positive_replies).toBe(1);
    expect(rollup[0].meetings).toBe(1);
    expect(rollup[0].converted).toBe(1);
    expect(rollup[0].revenue_inr).toBe(100000);
    expect(rollup[0].positive_reply_rate_pct).toBe(50);
  });

  it('enforces Crocodile Voice DNA, blocks low-status phrases, and strictly segregates reply-learning memory per vertical', () => {
    const tbBlock = getVerticalIntelligencePromptBlock('taxobrain');
    expect(tbBlock).toContain('THE CROCODILE');
    expect(tbBlock).toContain('pib.gov.in');
    expect(tbBlock).not.toContain('NMC Oct 6, 2026');
    expect(tbBlock).not.toContain('Reg. (EU) 2025/2650');

    const contact = makeContact();
    const score = makeScore('TaxoBrain', 'sales');
    const weakGate = evaluateMessageQuality({
      message:
        'Hi Bhumi, sorry to bother you — just checking in if you have a spare minute to talk about TaxoBrain?',
      contact,
      score,
      motion: 'sales',
      previousOutbound: [],
      isFallback: false,
    });
    expect(weakGate.passed).toBe(false);
    expect(weakGate.checks.no_flattery_cliches).toBe(false);

    const mixedRows = [
      {
        angle_id: 'tb-fee-gatekeeper',
        persuasion_dimension: 'financial_pain',
        product_id: 'taxobrain',
        sent: 10,
        replies: 4,
        positive_replies: 3,
        meetings: 2,
        converted: 1,
        positive_reply_rate_pct: 30,
      },
      {
        angle_id: 'dd-patient-ownership',
        persuasion_dimension: 'financial_pain',
        product_id: 'doctor-diary',
        sent: 12,
        replies: 5,
        positive_replies: 4,
        meetings: 2,
        converted: 1,
        positive_reply_rate_pct: 33,
      },
      {
        angle_id: 'eudr-market-access',
        persuasion_dimension: 'regulatory_urgency',
        product_id: 'eudr-compliance',
        sent: 8,
        replies: 3,
        positive_replies: 2,
        meetings: 1,
        converted: 0,
        positive_reply_rate_pct: 25,
      },
    ];

    const tbMemory = formatReplyLearningMemoryBlock({ vertical: 'taxobrain', rows: mixedRows });
    expect(tbMemory).toContain('tb-fee-gatekeeper');
    expect(tbMemory).not.toContain('dd-patient-ownership');
    expect(tbMemory).not.toContain('eudr-market-access');
  });
});
