import { GoogleGenAI } from '@google/genai';
import { PRODUCT_BRAIN, type ProductBrainEntry } from '@/lib/ai/product-brain';

export type ReplyIntent =
  | 'unsubscribe_or_stop'
  | 'not_interested'
  | 'interested_demo'
  | 'pricing_question'
  | 'product_faq'
  | 'objection'
  | 'negotiation_or_custom'
  | 'risky_or_angry';

export type ReplyRouteDecision =
  | 'suppress_and_stop'
  | 'close_lost'
  | 'auto_send'
  | 'approval_required';

export type ReplyAutoMode = 'APPROVAL_FIRST' | 'SAFE_AUTO_REPLY';

export interface ReplyAgentOutput {
  intent: ReplyIntent;
  confidence: number;
  decision: ReplyRouteDecision;
  should_cancel_followups: boolean;
  should_suppress_email: boolean;
  draft_reply: string;
  guardrail_violations: string[];
  reason: string;
  source: 'gemini' | 'rules_baseline';
}

export function getReplyAutoMode(): ReplyAutoMode {
  const raw = (process.env.REPLY_AUTO_MODE || '').trim().toUpperCase();
  return raw === 'SAFE_AUTO_REPLY' ? 'SAFE_AUTO_REPLY' : 'APPROVAL_FIRST';
}

export function resolveBrainForProduct(product?: string | null): ProductBrainEntry {
  const key = (product || '').toLowerCase();
  if (key.includes('doctor') || key.includes('clinic')) return PRODUCT_BRAIN['doctor-diary'];
  if (key.includes('eudr') || key.includes('export') || key.includes('coffee') || key.includes('cocoa') || key.includes('timber')) return PRODUCT_BRAIN['eudr-compliance'];
  if (key.includes('invest') || key.includes('angel') || key.includes('seed') || key.includes('vc')) return PRODUCT_BRAIN['investor'];
  return PRODUCT_BRAIN['taxobrain'];
}

/**
 * Strips quoted parent email threads (Gmail, Outlook, Apple Mail) so keyword-based
 * intent classification (especially "unsubscribe"/"stop") inspects ONLY what the
 * prospect actually wrote — never our own quoted footer.
 */
export function stripQuotedEmailReply(raw: string): string {
  const normalized = (raw || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';

  const splitPatterns = [
    /\n\s*On\s+.+?\s+wrote:\s*$/im,
    /\n\s*On\s+.+?wrote:\s*\n/i,
    /\n\s*-{2,}\s*Original Message\s*-{2,}/i,
    /\n\s*_{10,}\s*\n/,
    /\n\s*From:\s+.+\n\s*(?:Sent|Date):\s+.+/i,
  ];

  let cut = normalized;
  for (const re of splitPatterns) {
    const m = cut.match(re);
    if (m && typeof m.index === 'number' && m.index > 0) {
      cut = cut.slice(0, m.index).trim();
    }
  }

  // Drop leading/trailing quoted lines (`> ...`) while keeping real reply text
  const unquotedLines = cut.split('\n').filter((line) => !line.trimStart().startsWith('>'));
  const result = unquotedLines.join('\n').trim();

  // Safety fallback: if stripping removed everything, return original so a bare reply still classifies
  return result || normalized;
}

export function classifyReplyIntentDeterministic(text: string): { intent: ReplyIntent; confidence: number } {
  const t = stripQuotedEmailReply(text).toLowerCase();

  if (/\b(unsubscribe|remove me|stop emailing|do not contact|don't email|opt out|take me off)\b/.test(t)) {
    return { intent: 'unsubscribe_or_stop', confidence: 0.98 };
  }
  if (/\b(spam|scam|report you|legal action|lawyer|harass|fraud|fuck|idiot|rubbish|nonsense)\b/.test(t)) {
    return { intent: 'risky_or_angry', confidence: 0.95 };
  }
  if (/\b(discount|custom deal|enterprise contract|source code|white.?label ownership|tech transfer|guarantee|sla|indemnit|legal immunity)\b/.test(t)) {
    return { intent: 'negotiation_or_custom', confidence: 0.9 };
  }
  if (/\b(not interested|no thanks|no thank you|not relevant|already have|don't need|not looking)\b/.test(t)) {
    return { intent: 'not_interested', confidence: 0.9 };
  }
  if (/\b(demo|call|walkthrough|schedule|meeting|zoom|google meet|slot|calendar|book|let's talk|lets talk)\b/.test(t)) {
    return { intent: 'interested_demo', confidence: 0.88 };
  }
  if (/\b(price|pricing|cost|how much|fees|charge|quote|subscription|plan|budget|rates)\b/.test(t)) {
    return { intent: 'pricing_question', confidence: 0.88 };
  }
  if (/\b(auto.?file|gstn|traces|abdm|abha|insurance|tpa|ipd|hospital bed|razorpay)\b/.test(t)) {
    return { intent: 'objection', confidence: 0.85 };
  }
  return { intent: 'product_faq', confidence: 0.72 };
}

/**
 * Checks a drafted reply against product-specific forbidden promises so the AI
 * can NEVER over-promise unsupported certifications or live portal filings.
 */
export function checkReplyGuardrails(brain: ProductBrainEntry, reply: string): string[] {
  const lower = reply.toLowerCase();
  const violations: string[] = [];

  if (brain.id === 'taxobrain') {
    if (/(yes|we).{0,25}(auto.?file|directly file).{0,25}(gstn|itba|mca)/i.test(lower)) {
      violations.push('TaxoBrain must not promise direct automated GSTN/ITBA/MCA portal e-filing.');
    }
  } else if (brain.id === 'eudr-compliance') {
    if (/(guarantee|100%).{0,25}(legal immunity|government certif|traces filing)/i.test(lower)) {
      violations.push('EUDR must not promise government certification, legal immunity, or unconditional TRACES filing.');
    }
  } else if (brain.id === 'doctor-diary') {
    if (/(abdm certified|abha certified|tpa claim|insurance claim processing|ipd bed)/i.test(lower)) {
      violations.push('Doctor Diary must not promise ABDM/ABHA certification, TPA claims, or full IPD ERP.');
    }
  }

  return violations;
}

function buildBaselineReply(
  brain: ProductBrainEntry,
  intent: ReplyIntent,
  senderName: string,
  bookingUrl?: string | null,
): string {
  const firstName = senderName.split(/\s+/)[0] || 'there';
  const calLine = bookingUrl?.trim()
    ? `You can pick a quick 15-minute slot here: ${bookingUrl.trim()}`
    : `Let me know a convenient time this week for a 15-minute walkthrough.`;

  if (intent === 'unsubscribe_or_stop') {
    return `Understood, ${firstName}. I've removed your email from our outreach list right away. Apologies for any inconvenience.`;
  }
  if (intent === 'not_interested') {
    return `Thanks for letting me know, ${firstName}. I won't follow up again — wishing you and the team a great quarter ahead.`;
  }
  if (intent === 'interested_demo') {
    return `Glad to hear that, ${firstName}! ${calLine}\n\nHappy to tailor the walkthrough around ${brain.name} (${brain.domain}).`;
  }
  if (intent === 'pricing_question') {
    return `Hi ${firstName},\n\nHere's the transparent pricing for ${brain.name}:\n${brain.recommended_pricing}\n\n${calLine}`;
  }
  if (intent === 'objection') {
    const firstObj = brain.top_objection_answers[0];
    const objText = firstObj ? `${firstObj.answer}\n\n` : '';
    return `Great question, ${firstName}.\n\n${objText}${calLine}`;
  }
  return `Thanks for replying, ${firstName}. ${brain.usp}\n\nYou can preview ${brain.domain} anytime. ${calLine}`;
}

export async function runReplyAgent(params: {
  incomingMessage: string;
  senderName: string;
  product?: string | null;
  conversationHistory?: string;
  bookingUrl?: string | null;
  mode?: ReplyAutoMode;
  disableLlm?: boolean;
}): Promise<ReplyAgentOutput> {
  const mode = params.mode || getReplyAutoMode();
  const brain = resolveBrainForProduct(params.product);
  const cleanedIncoming = stripQuotedEmailReply(params.incomingMessage);
  const { intent, confidence } = classifyReplyIntentDeterministic(cleanedIncoming);

  // Hard deterministic routing for stop/unsubscribe/not interested/angry/negotiation
  if (intent === 'unsubscribe_or_stop') {
    return {
      intent,
      confidence,
      decision: 'suppress_and_stop',
      should_cancel_followups: true,
      should_suppress_email: true,
      draft_reply: buildBaselineReply(brain, intent, params.senderName, params.bookingUrl),
      guardrail_violations: [],
      reason: 'Prospect requested unsubscribe/stop — suppressed immediately.',
      source: 'rules_baseline',
    };
  }

  if (intent === 'not_interested') {
    return {
      intent,
      confidence,
      decision: 'close_lost',
      should_cancel_followups: true,
      should_suppress_email: false,
      draft_reply: buildBaselineReply(brain, intent, params.senderName, params.bookingUrl),
      guardrail_violations: [],
      reason: 'Prospect declined — follow-ups cancelled cleanly.',
      source: 'rules_baseline',
    };
  }

  let draft = buildBaselineReply(brain, intent, params.senderName, params.bookingUrl);
  let source: 'gemini' | 'rules_baseline' = 'rules_baseline';

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const safeToDraftWithLlm = !params.disableLlm && Boolean(geminiKey) && intent !== 'risky_or_angry';

  if (safeToDraftWithLlm) {
    try {
      const ai = new GoogleGenAI({ apiKey: geminiKey });
      const model = process.env.NRI_GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
      const prompt = [
        `You are Chetan Pratap replying concisely for NatureXpress (${brain.name} - ${brain.domain}).`,
        `Verified capabilities: ${brain.verified_capabilities.join('; ')}`,
        `Pricing: ${brain.recommended_pricing}`,
        `STRICT DO NOT PROMISE: ${brain.do_not_promise.join('; ')}`,
        `Booking link: ${params.bookingUrl || 'ask for a 15-min slot'}`,
        params.conversationHistory ? `Previous thread:\n${params.conversationHistory.slice(0, 1200)}` : '',
        `Prospect (${params.senderName}) just wrote:\n"${params.incomingMessage.slice(0, 1200)}"`,
        `Write a helpful, honest, concise email reply (under 110 words). Do not invent features or discounts.`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const res = await ai.models.generateContent({ model, contents: prompt });
      const text = res.text?.trim();
      if (text && text.length >= 20) {
        draft = text;
        source = 'gemini';
      }
    } catch {
      // Fallback cleanly to deterministic baseline reply
    }
  }

  const violations = checkReplyGuardrails(brain, draft);
  const safeIntents = new Set<ReplyIntent>(['interested_demo', 'pricing_question', 'product_faq', 'objection']);
  const canAutoSend =
    mode === 'SAFE_AUTO_REPLY' &&
    safeIntents.has(intent) &&
    confidence >= 0.8 &&
    violations.length === 0;

  let decision: ReplyRouteDecision = canAutoSend ? 'auto_send' : 'approval_required';
  let reason = canAutoSend
    ? `Safe intent (${intent}) with high confidence and zero guardrail violations.`
    : violations.length > 0
      ? `Blocked by guardrail check: ${violations.join(' ')}`
      : mode === 'APPROVAL_FIRST'
        ? 'Approval-first mode enabled — queued for 1-click founder review.'
        : `Sensitive intent (${intent}) escalated for human review.`;

  return {
    intent,
    confidence,
    decision,
    should_cancel_followups: true,
    should_suppress_email: false,
    draft_reply: draft,
    guardrail_violations: violations,
    reason,
    source,
  };
}
