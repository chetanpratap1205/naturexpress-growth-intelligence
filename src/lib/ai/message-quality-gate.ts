import type {
  ContactRecord,
  ConversationMessageRecord,
  MessageQualityGateResult,
  OpportunityScoreRecord,
} from '@/lib/db/types';
import { clampScore, tokenSimilarity, wordCount } from '@/lib/utils';

const FLATTERY_CLICHES = [
  'hope this finds you well',
  'i hope this email finds you',
  'truly impressed',
  'stellar journey',
  'inspiring journey',
  'game-changer',
  'game changer',
  'revolutionary',
  'synergy',
  'unlock massive',
  'skyrocket',
  '10x your',
  'cutting-edge',
  'world-class',
  'best-in-class',
  'sorry to bother',
  'hope you don\'t mind',
  'if you have a spare minute',
  'would love to pick your brain',
  'just checking in',
];

const UNSUPPORTED_CLAIM_PATTERNS = [
  { pattern: /\b(loved|enjoyed|saw)\s+your\s+(recent\s+)?(post|article|interview|podcast|talk)\b/i, label: 'References an unverified post/article/talk' },
  { pattern: /\bmutual\s+(friend|connection|colleague)\b/i, label: 'Claims an unverified mutual connection' },
  { pattern: /\bwe\s+both\s+(attended|went\s+to|worked\s+at)\b/i, label: 'Claims an unverified shared background' },
  { pattern: /\bcongrats\s+on\s+(your\s+)?(recent\s+)?(funding|raise|round|award|promotion)\b/i, label: 'Claims an unverified funding/award/promotion event' },
  { pattern: /\bi\s+(heard|noticed)\s+you('re|\s+are)\s+(looking\s+for|hiring|expanding\s+to\s+europe)\b/i, label: 'Claims an unverified buying/expansion signal' },
];

const STRICT_GUARDRAIL_BLOCKS = [
  { pattern: /\b(zero|0)\s+(paying\s+)?(customers?|clients?|users?|clinics?|ca\s+firms?|exporters?)\b/i, label: 'Leaks internal customer count (strictly confidential)' },
  { pattern: /\bonly\s+(one|1)\s+(live\s+)?(clinic|customer|client|firm)\b/i, label: 'Leaks internal customer count (strictly confidential)' },
  { pattern: /\bno\s+case\s+stud(y|ies)\b/i, label: 'Discloses missing case studies unnecessarily' },
  { pattern: /\b(abdm|abha)\s+(certified|compliant|integrated)\b/i, label: 'Promises unbuilt ABDM/ABHA certification' },
  { pattern: /\bauto-?fil(e|es|ing)\s+(directly\s+)?(to|into|with)\s+(gstn|itba|mca|income\s+tax\s+portal)\b/i, label: 'Promises unbuilt government portal auto-filing' },
  { pattern: /\b(50|100|200|500|1000)\+?\s+(happy\s+)?(clinics?|ca\s+firms?|exporters?)\s+(trust|use|using|onboarded)\b/i, label: 'Contains fabricated customer count / social proof' },
];

const TITLE_ONLY_GREETING_RE =
  /^\s*(hi|hello|hey|dear)\s+(ca|dr|adv|cs|cma|prof|mr|ms|mrs|sir|madam)\.?\s*(?:[,!]|$)/i;

const SENDER_SELF_GREETING_RE = /^\s*(hi|hello|hey|dear)\s+chetan\b/i;

export function evaluateMessageQuality(params: {
  message: string;
  contact: ContactRecord;
  score: OpportunityScoreRecord | null;
  motion: string;
  previousOutbound: ConversationMessageRecord[];
  conversationalObjective?: string;
  isFallback?: boolean;
}): MessageQualityGateResult {
  const text = params.message.trim();
  const lower = text.toLowerCase();
  const issues: string[] = [];
  const warnings: string[] = [];
  const wc = wordCount(text);

  // 1. Contact eligibility guard
  const contactEligible =
    params.contact.workflow_status !== 'NOT_INTERESTED' &&
    params.score?.recommended_motion !== 'skip';
  if (params.contact.workflow_status === 'NOT_INTERESTED') {
    issues.push('Contact is marked NOT_INTERESTED — do not send unsolicited follow-up.');
  } else if (params.score?.recommended_motion === 'skip') {
    warnings.push('AI/triage recommended skipping outreach (low relevance or insufficient info).');
  }

  // 2. Flattery & cliché filter
  const clicheHits = FLATTERY_CLICHES.filter((c) => lower.includes(c));
  const noFlattery = clicheHits.length === 0;
  if (!noFlattery) {
    issues.push(`Contains generic/flattery phrasing: ${clicheHits.map((c) => `"${c}"`).join(', ')}`);
  }

  // 3. Unsupported claim detection (check against supplied notes/background!)
  const verifiedContext = [
    params.contact.existing_conversation_notes,
    params.contact.relationship_context,
    params.contact.professional_background,
    params.contact.relevant_experience,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  let noUnsupported = true;
  for (const rule of UNSUPPORTED_CLAIM_PATTERNS) {
    if (rule.pattern.test(text)) {
      const m = text.match(rule.pattern)?.[0].toLowerCase() || '';
      const keyWord = m.split(/\s+/).pop() || '';
      if (!verifiedContext.includes(keyWord)) {
        noUnsupported = false;
        issues.push(`${rule.label} (not found in verified notes/background).`);
      }
    }
  }
  for (const rule of STRICT_GUARDRAIL_BLOCKS) {
    if (rule.pattern.test(text)) {
      noUnsupported = false;
      issues.push(rule.label);
    }
  }

  // 4. Brevity check
  const brevityOk = wc >= 15 && wc <= 145;
  if (wc < 15) {
    issues.push(`Message too short (${wc} words) to establish clear context.`);
  } else if (wc > 145) {
    warnings.push(`Message is long (${wc} words). LinkedIn founder notes perform best under 115 words.`);
  }

  // 5. Clear conversational objective
  const hasQuestionOrAsk =
    text.includes('?') ||
    /\b(open to|worth a|happy to share|would you|let me know|shall i|can i)\b/i.test(text);
  const hasClearObjective = hasQuestionOrAsk;
  if (!hasClearObjective) {
    issues.push('Missing a single clear, low-pressure question or conversational objective.');
  }

  // 6. Investor vs customer motion consistency
  let motionConsistent = true;
  if (params.motion === 'investment' || params.contact.is_investor) {
    if (/\b(book a demo|free trial|pricing plan|per month|subscription cost|buy our software)\b/i.test(text)) {
      motionConsistent = false;
      issues.push('Investor message sounds like a customer sales pitch (demo/trial/pricing language).');
    }
  } else if (params.motion === 'sales') {
    if (/\b(cheque size|check size|pitch deck|raising our|seed round|investment thesis|valuation)\b/i.test(text)) {
      motionConsistent = false;
      issues.push('Customer sales message contains investor fundraising language.');
    }
  }

  // 7. Repetition guard vs previous outbound messages
  let notRepetitive = true;
  for (const prev of params.previousOutbound) {
    const sim = tokenSimilarity(text, prev.body);
    if (sim >= 0.65) {
      notRepetitive = false;
      issues.push(`Too similar (${Math.round(sim * 100)}% overlap) to a previous outbound message in this thread.`);
      break;
    }
  }

  // 8. Title-only greeting guard (e.g. "Hi CA," instead of "Hi Bhumi,")
  const hasTitleOnlyGreeting = TITLE_ONLY_GREETING_RE.test(text);
  if (hasTitleOnlyGreeting) {
    issues.push('Greeting uses a bare title (e.g. "Hi CA,") instead of the person’s actual first name.');
  }

  // 8b. Sender self-greeting guard (e.g. "Hi Chetan," sent to a prospect not named Chetan)
  const recipientIsChetan = /\bchetan\b/i.test(
    `${params.contact.first_name || ''} ${params.contact.full_name || ''}`,
  );
  const hasSenderSelfGreeting = !recipientIsChetan && SENDER_SELF_GREETING_RE.test(text);
  if (hasSenderSelfGreeting) {
    issues.push('Greeting addresses the sender ("Hi Chetan,") instead of the prospect.');
  }

  // 9. Cold Message #1 anti-brochure warning (never dump tech jargon on first touch)
  const isFirstTouchSales =
    params.motion === 'sales' && params.previousOutbound.length === 0;
  if (isFirstTouchSales) {
    const jargonHits = text.match(/\b(pwa|practice\s+os|clinic\s+os|white-label|soap\s*1\.1|geojson|saas\s+platform)\b/gi);
    if (jargonHits && jargonHits.length > 0) {
      warnings.push(
        `First-touch message contains product/tech jargon (${Array.from(new Set(jargonHits.map((j) => j.toLowerCase()))).join(', ')}) — save product details for Message #2 after they reply.`,
      );
    }
    if (wc > 70) {
      warnings.push(`First-touch sales message is ${wc} words — aim for 35–55 words focused on money, stress, and one sharp question.`);
    }
  }

  // 10. Fallback / non-AI draft guard — NEVER pass a fallback template as 100/100 ready!
  if (params.isFallback) {
    warnings.push('Generated by deterministic rules fallback (AI unavailable) — review and sharpen before sending.');
  }

  const checks = {
    no_flattery_cliches: noFlattery,
    no_unsupported_claims: noUnsupported,
    brevity_ok: brevityOk,
    has_clear_objective: hasClearObjective,
    motion_consistent: motionConsistent,
    not_repetitive: notRepetitive,
    contact_eligible: contactEligible,
  };

  let score = 100;
  score -= issues.length * 22;
  score -= warnings.length * 8;
  if (params.isFallback) {
    score = Math.min(score, 45);
  }
  score = clampScore(score);

  const passed =
    !params.isFallback &&
    !hasTitleOnlyGreeting &&
    !hasSenderSelfGreeting &&
    noFlattery &&
    noUnsupported &&
    hasClearObjective &&
    motionConsistent &&
    notRepetitive &&
    params.contact.workflow_status !== 'NOT_INTERESTED' &&
    wc >= 15;

  return {
    passed,
    score,
    should_send: passed && contactEligible,
    issues,
    warnings,
    checks,
    word_count: wc,
  };
}
