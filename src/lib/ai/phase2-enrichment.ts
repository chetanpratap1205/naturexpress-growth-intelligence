import type {
  ClassificationOutput,
  ConversationAnalysisOutput,
  MessageGenerationOutput,
} from '@/lib/ai/schemas';
import type {
  ConfidenceLevel,
  ContactRecord,
  ConversationResponseCategory,
  OpportunityScoreRecord,
  ProductMatchRecord,
  ProductOpportunityName,
} from '@/lib/db/types';
import {
  buildBaselineChannelDrafts,
  buildBaselineConversionStrategy,
} from '@/lib/ai/vertical-intelligence';
import { clampScore } from '@/lib/utils';

export function identifyMissingContactFields(contact: Partial<ContactRecord>): string[] {
  const missing: string[] = [];
  if (!contact.current_designation?.trim()) missing.push('current_designation');
  if (!contact.company_name?.trim()) missing.push('company_name');
  if (!contact.industry?.trim()) missing.push('industry');
  if (!contact.location?.trim()) missing.push('location');
  if (!contact.email?.trim()) missing.push('email');
  if (!contact.linkedin_url?.trim()) missing.push('linkedin_url');
  if (!contact.professional_background?.trim() && !contact.relevant_experience?.trim()) {
    missing.push('professional_background');
  }
  if (!contact.relationship_context?.trim() && !contact.existing_conversation_notes?.trim()) {
    missing.push('relationship_context');
  }
  return missing;
}

export function extractVerifiedFacts(contact: ContactRecord): Record<string, string | null> {
  const prov = contact.field_provenance || {};
  const keepIfSupplied = (key: string, val: string | null | undefined) => {
    if (!val?.trim()) return null;
    if (prov[key] === 'ai_inferred') return null;
    return val.trim();
  };
  return {
    full_name: contact.full_name,
    current_designation: keepIfSupplied('current_designation', contact.current_designation),
    company_name: keepIfSupplied('company_name', contact.company_name),
    industry: keepIfSupplied('industry', contact.industry),
    location: keepIfSupplied('location', contact.location),
    email: keepIfSupplied('email', contact.email),
    linkedin_url: keepIfSupplied('linkedin_url', contact.linkedin_url),
    connected_on: keepIfSupplied('connected_on', contact.connected_on),
    last_interaction_date: keepIfSupplied('last_interaction_date', contact.last_interaction_date),
    relationship_context: keepIfSupplied('relationship_context', contact.relationship_context),
    existing_conversation_notes: keepIfSupplied(
      'existing_conversation_notes',
      contact.existing_conversation_notes,
    ),
  };
}

export function computeConfidenceLevel(contact: ContactRecord): {
  level: ConfidenceLevel;
  insufficientInfo: boolean;
} {
  const hasRole = Boolean(contact.current_designation?.trim());
  const hasCompany = Boolean(contact.company_name?.trim());
  const hasIndustry = Boolean(contact.industry?.trim());
  const hasContext = Boolean(
    contact.professional_background?.trim() ||
      contact.relevant_experience?.trim() ||
      contact.existing_conversation_notes?.trim(),
  );
  const insufficientInfo = !hasRole && !hasCompany && !hasContext;
  if (insufficientInfo) return { level: 'Low', insufficientInfo: true };
  const signals = [hasRole, hasCompany, hasIndustry, hasContext, Boolean(contact.location?.trim())].filter(
    Boolean,
  ).length;
  if (signals >= 4) return { level: 'High', insufficientInfo: false };
  if (signals >= 2) return { level: 'Medium', insufficientInfo: false };
  return { level: 'Low', insufficientInfo: !hasRole && !hasCompany };
}

function decisionMakerLikelihood(authorityScore: number, hasRole: boolean): 'High' | 'Medium' | 'Low' | 'Unknown' {
  if (!hasRole) return 'Unknown';
  if (authorityScore >= 72) return 'High';
  if (authorityScore >= 45) return 'Medium';
  return 'Low';
}

export function buildAllFiveProductMatches(
  contact: ContactRecord,
  classification: ClassificationOutput,
): ProductMatchRecord[] {
  const existingMap = new Map<ProductOpportunityName, ProductMatchRecord>();
  for (const pm of classification.product_matches || []) {
    // Normalize accidental 0-1 decimal scores from LLM to 0-100 scale
    const normalizedScore = pm.relevance_score > 0 && pm.relevance_score <= 1
      ? Math.round(pm.relevance_score * 100)
      : clampScore(pm.relevance_score);
    existingMap.set(pm.product, { ...pm, relevance_score: normalizedScore });
  }

  const { level: dataConfidence, insufficientInfo } = computeConfidenceLevel(contact);
  const hasRole = Boolean(contact.current_designation?.trim());
  const dmLikelihood = decisionMakerLikelihood(classification.scores.decision_making_authority, hasRole);
  const text = [
    contact.current_designation,
    contact.company_name,
    contact.industry,
    contact.professional_background,
    contact.relevant_experience,
    contact.existing_conversation_notes,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const catScore = (catName: string) =>
    classification.categories.find((c) => c.category === catName)?.confidence ?? 0;

  const baseEvidence = [
    contact.current_designation ? `Role: ${contact.current_designation}` : null,
    contact.company_name ? `Company: ${contact.company_name}` : null,
    contact.industry ? `Industry: ${contact.industry}` : null,
    contact.location ? `Location: ${contact.location}` : null,
  ].filter((x): x is string => Boolean(x));

  const specs: Array<{
    product: ProductOpportunityName;
    keywordRe: RegExp;
    cat: string;
    scoreHint: number;
    missingIfLow: string[];
    outreachAngle: string;
  }> = [
    {
      product: 'Doctor Diary',
      keywordRe: /\b(doctor|dr\.|clinic|hospital|medical|dental|physician|surgeon|healthcare|ayurveda|polyclinic|diagnostic)\b/i,
      cat: 'Doctor Diary Sales',
      scoreHint: text.match(/\b(clinic|doctor|dr\.|hospital|medical|dental|healthcare)\b/i) ? 72 : 8,
      missingIfLow: ['Whether they own/manage a clinic vs salaried role', 'Number of doctors/patients managed'],
      outreachAngle: 'Acknowledge clinical practice context and ask how patient follow-ups and clinic scheduling are currently handled.',
    },
    {
      product: 'TaxoBrain',
      keywordRe: /\b(chartered accountant|\bca\b|tax|audit|accounting|icai|gst|bookkeeping|advisory firm|cfo)\b/i,
      cat: 'TaxoBrain Sales',
      scoreHint: text.match(/\b(chartered accountant|\bca\b|tax|audit|accounting|icai|gst)\b/i) ? 76 : 10,
      missingIfLow: ['Whether they are Partner/Owner vs article/associate', 'Firm size and compliance workload'],
      outreachAngle: 'Reference their practice/tax focus and ask how their firm streamlines recurring compliance workflows.',
    },
    {
      product: 'EUDR Compliance',
      keywordRe: /\b(export|coffee|cocoa|rubber|wood|timber|soy|palm|agri|commodity|supply chain|traceability|eudr|sustainability|esg|importer)\b/i,
      cat: 'EUDR Sales',
      scoreHint: text.match(/\b(export|coffee|cocoa|rubber|wood|agri|commodity|eudr|sustainability|esg)\b/i) ? 74 : 6,
      missingIfLow: ['Confirmed EU export exposure', 'Covered commodities and supplier count'],
      outreachAngle: 'Ask whether EU Deforestation Regulation traceability affects their current buyer/shipment documentation.',
    },
    {
      product: 'Investment',
      keywordRe: /\b(investor|angel|venture|vc|seed fund|family office|capital|private equity|fund manager|incubator|accelerator)\b/i,
      cat: 'Investor',
      scoreHint: classification.scores.investment_relevance,
      missingIfLow: ['Verified cheque size', 'Investment stage mandate', 'B2B vertical SaaS thesis fit'],
      outreachAngle: 'Peer-level founder update introducing NatureXpress multi-vertical SaaS traction — never a product sales pitch.',
    },
    {
      product: 'Strategic Partnerships',
      keywordRe: /\b(partner|director|founder|ecosystem|association|channel|distributor|reseller|consultant|advisor|head of|vp|chief)\b/i,
      cat: 'Strategic Partnership',
      scoreHint: classification.scores.partnership_relevance,
      missingIfLow: ['Overlap with Doctor/CA/Exporter networks', 'Mutual incentive for collaboration'],
      outreachAngle: 'Explore ecosystem synergy, warm introductions, or referral partnership without pitching a subscription.',
    },
  ];

  return specs.map((spec) => {
    const existing = existingMap.get(spec.product);
    if (existing) {
      return {
        ...existing,
        recommend_outreach:
          !insufficientInfo && existing.relevance_score >= 45 && existing.confidence !== 'Low',
      };
    }

    const hit = spec.keywordRe.test(text);
    const cConf = catScore(spec.cat);
    const relScore = insufficientInfo
      ? 10
      : clampScore(Math.max(cConf, hit ? spec.scoreHint : Math.min(spec.scoreHint, 25)));
    const confidence: ConfidenceLevel = insufficientInfo
      ? 'Low'
      : relScore >= 68 && dataConfidence !== 'Low'
        ? 'High'
        : relScore >= 40
          ? 'Medium'
          : 'Low';

    return {
      product: spec.product,
      relevance_score: relScore,
      confidence,
      supporting_evidence: hit || cConf >= 35 ? baseEvidence : [],
      decision_maker_likelihood: dmLikelihood,
      missing_information: insufficientInfo
        ? ['Current designation', 'Company / organization', 'Industry / vertical focus']
        : spec.missingIfLow,
      reason_for_outreach: insufficientInfo
        ? `Insufficient profile data to recommend ${spec.product} outreach.`
        : relScore >= 45
          ? `Profile signals align with ${spec.product} (${relScore}/100 relevance).`
          : `Low current evidence of fit for ${spec.product}; do not prioritize outreach.`,
      recommended_approach: insufficientInfo
        ? 'Do not pitch — enrich role and company facts first.'
        : spec.outreachAngle,
      recommend_outreach: !insufficientInfo && relScore >= 45 && confidence !== 'Low',
    };
  });
}

export function enrichClassificationOutput(
  contact: ContactRecord,
  cls: ClassificationOutput,
): ClassificationOutput {
  const { level, insufficientInfo } = computeConfidenceLevel(contact);
  const matches = buildAllFiveProductMatches(contact, cls);
  return {
    ...cls,
    confidence_level: cls.confidence_level || level,
    insufficient_info: cls.insufficient_info ?? insufficientInfo,
    product_matches: matches,
    recommended_motion: insufficientInfo ? 'skip' : cls.recommended_motion,
  };
}

export function enrichMessageOutput(
  contact: ContactRecord,
  score: OpportunityScoreRecord | null,
  msg: MessageGenerationOutput,
  language: 'en' | 'hinglish' = 'en',
  signature = 'Founder, NatureXpress',
): MessageGenerationOutput {
  const conversionStrategy =
    msg.conversion_strategy ?? buildBaselineConversionStrategy(contact, score);

  const channelDrafts =
    msg.channel_drafts ??
    buildBaselineChannelDrafts({
      contact,
      strategy: conversionStrategy,
      linkedinMessage: msg.recommended_message,
      language,
      signature,
    });

  const evidence = (msg.supporting_evidence && msg.supporting_evidence.length > 0)
    ? msg.supporting_evidence
    : conversionStrategy.evidence_used.length > 0
      ? conversionStrategy.evidence_used
      : [
          contact.current_designation ? `Designation: ${contact.current_designation}` : null,
          contact.company_name ? `Company: ${contact.company_name}` : null,
          contact.location ? `Location: ${contact.location}` : null,
          contact.existing_conversation_notes ? 'Prior conversation note referenced' : null,
          score?.recommended_product ? `Matched product: ${score.recommended_product}` : null,
        ].filter((x): x is string => Boolean(x));

  const potentialObjection = msg.potential_objection ?? conversionStrategy.likely_objection;
  const suggestedNextStep = msg.suggested_next_step ?? conversionStrategy.next_best_action;

  return {
    ...msg,
    supporting_evidence: evidence,
    potential_objection: potentialObjection,
    suggested_next_step: suggestedNextStep,
    conversion_strategy: conversionStrategy,
    channel_drafts: channelDrafts,
  };
}

const POLITE_ONLY_RE =
  /^\s*(thanks?( you)?|thank u|ty|great|nice to (meet|connect)|appreciate it|sounds good|all the best|good luck|best wishes|will keep (you |this |it )?in mind|happy to connect|thanks for connecting|noted|sure|okay|ok|cool|awesome|cheers)[\s!.,🙏😊👍]*$/i;

export function enrichConversationOutput(
  inboundMessage: string,
  analysis: ConversationAnalysisOutput,
): ConversationAnalysisOutput {
  const lower = inboundMessage.toLowerCase().trim();
  const isPoliteOnly =
    POLITE_ONLY_RE.test(inboundMessage.trim()) ||
    (lower.length < 48 &&
      /\b(thanks? for connecting|all the best|good luck|keep in mind|nice connecting)\b/i.test(lower) &&
      !/\b(demo|price|pricing|cost|call|meet|invest|partner|refer|intro|send|deck|share)\b/i.test(lower));

  let category: ConversationResponseCategory = analysis.response_category || 'Ambiguous response';
  if (!analysis.response_category) {
    if (isPoliteOnly) category = 'Ambiguous response';
    else if (/\b(not interested|no thanks|unsubscribe|stop|remove me|don'?t reach|not looking)\b/i.test(lower))
      category = 'Negative response';
    else if (/\b(price|pricing|cost|charge|fee|how much|plan|subscription|budget)\b/i.test(lower))
      category = 'Pricing question';
    else if (/\b(demo|walkthrough|show me|screen share|trial|see the product)\b/i.test(lower))
      category = 'Demo request';
    else if (/\b(invest|fund|round|deck|valuation|cheque|check size|pitch|angel|vc)\b/i.test(lower))
      category = 'Investment discussion';
    else if (/\b(partner|collab|resell|channel|white.?label|affiliate|integrate)\b/i.test(lower))
      category = 'Partnership enquiry';
    else if (/\b(refer|intro|connect you with|my colleague|reach out to|talk to)\b/i.test(lower))
      category = 'Referral';
    else if (/\b(next month|next quarter|later|busy right now|follow up|circle back|after \w+)\b/i.test(lower))
      category = 'Follow-up request';
    else if (/\b(already using|too expensive|not now|don'?t need|small team|competitor|concern|worry)\b/i.test(lower))
      category = 'Objection';
    else if (analysis.interest_level === 'High' || analysis.interest_level === 'Medium')
      category = 'Positive response';
  }

  const politeWarning = Boolean(analysis.polite_only_warning || isPoliteOnly);
  const interestLevel = politeWarning && (analysis.interest_level === 'High' || analysis.interest_level === 'Medium')
    ? 'Low'
    : analysis.interest_level;
  const recommendedStage = politeWarning && analysis.recommended_stage === 'QUALIFIED'
    ? 'REPLIED'
    : analysis.recommended_stage;

  const whatTheyMean =
    analysis.what_they_mean ||
    (politeWarning
      ? 'Simple polite acknowledgement — NOT genuine buying or investment intent. Keep the door open gently without pitching.'
      : analysis.summary);

  const whatNotToSay =
    analysis.what_not_to_say && analysis.what_not_to_say.length > 0
      ? analysis.what_not_to_say
      : politeWarning
        ? [
            'Do not treat politeness as buying intent or ask for a demo immediately.',
            'Do not send a long product pitch or pricing sheet unprompted.',
          ]
        : category === 'Negative response'
          ? [
              'Do not argue, push back, or ask them to reconsider.',
              'Do not schedule automated future follow-ups.',
            ]
          : category === 'Pricing question'
            ? [
                'Do not immediately offer discounts before understanding scope.',
                'Do not hide behind vague answers — share a clear starting range or qualify size.',
              ]
            : ['Do not repeat your previous outbound message verbatim.', 'Do not over-promise unverified features.'];

  const followUpTiming =
    analysis.follow_up_timing ||
    (category === 'Negative response'
      ? 'No follow-up (close gracefully)'
      : category === 'Demo request' || category === 'Pricing question' || category === 'Investment discussion'
        ? 'Reply within 4–24 hours'
        : category === 'Follow-up request'
          ? `Follow up in ${analysis.follow_up_in_days ?? 14} days`
          : politeWarning
            ? 'Optional light check-in in 21–30 days (no pitch)'
            : analysis.follow_up_in_days !== null
              ? `Follow up in ${analysis.follow_up_in_days} day(s)`
              : 'No follow-up scheduled');

  return {
    ...analysis,
    response_category: category,
    interest_level: interestLevel,
    recommended_stage: recommendedStage,
    what_they_mean: whatTheyMean,
    what_not_to_say: whatNotToSay,
    follow_up_timing: followUpTiming,
    polite_only_warning: politeWarning,
  };
}
