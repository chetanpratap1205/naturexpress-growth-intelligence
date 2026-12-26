import { isRoleBasedEmail, normalizeEmailForSend } from '@/lib/discovery/email-verifier';
import { sha256Short } from '@/lib/utils';

export type SequenceChannel = 'email' | 'whatsapp_manual' | 'whatsapp_api';

export interface PreSendGuardInput {
  isAutomationPaused: boolean;
  email: string | null | undefined;
  isSuppressed: boolean;
  emailMxStatus: 'valid' | 'invalid' | 'unknown' | 'unchecked';
  dailySentCount: number;
  dailyLimit: number;
  hasReplied: boolean;
  alreadySentSameKey: boolean;
  /** Block generic role inboxes (info@, contact@, reception@, etc.) from automated cold sends */
  blockRoleBasedEmails?: boolean;
  /** Optional message body + recipient name to block accidental sender self-greetings (e.g. "Hi Chetan,") */
  body?: string | null;
  recipientName?: string | null;
  senderFirstName?: string | null;
}

export interface PreSendGuardResult {
  allowed: boolean;
  reasons: string[];
}

/**
 * Detects when an outbound email accidentally greets the sender instead of the prospect
 * (e.g. "Hi Chetan," sent to John P John).
 */
export function hasSenderSelfGreeting(
  body: string | null | undefined,
  recipientName?: string | null,
  senderFirstName = 'Chetan',
): boolean {
  if (!body || !senderFirstName) return false;
  const senderToken = senderFirstName.trim().toLowerCase();
  if (!senderToken) return false;
  const recipientLower = (recipientName || '').trim().toLowerCase();
  if (recipientLower.split(/\s+/).includes(senderToken)) return false;

  const escaped = senderToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^\\s*(?:hi|hello|hey|dear)\\s+${escaped}\\b`, 'i');
  return re.test(body.trim());
}

/**
 * Hard pre-send safety gate. EVERY condition must pass before any
 * automated email leaves NatureXpress.
 */
export function evaluatePreSendGuards(input: PreSendGuardInput): PreSendGuardResult {
  const reasons: string[] = [];

  if (input.isAutomationPaused) {
    reasons.push('Automation is paused for this workspace.');
  }
  if (!input.email || !input.email.includes('@')) {
    reasons.push('Contact has no valid email address.');
  } else if (input.blockRoleBasedEmails && isRoleBasedEmail(normalizeEmailForSend(input.email))) {
    reasons.push(
      `Generic role inbox (${input.email}) blocked from automated cold sends — use a named decision-maker or manual outreach.`,
    );
  }
  if (input.isSuppressed) {
    reasons.push('Email is on the hard suppression / unsubscribe list.');
  }
  if (input.emailMxStatus !== 'valid') {
    reasons.push(`Email MX status must be valid (currently: ${input.emailMxStatus}).`);
  }
  if (input.dailySentCount >= input.dailyLimit) {
    reasons.push(`Daily ramp limit reached (${input.dailySentCount}/${input.dailyLimit}).`);
  }
  if (input.hasReplied) {
    reasons.push('Contact has already replied — cold follow-ups halted.');
  }
  if (input.alreadySentSameKey) {
    reasons.push('Duplicate send blocked by idempotency key.');
  }
  if (hasSenderSelfGreeting(input.body, input.recipientName, input.senderFirstName || 'Chetan')) {
    reasons.push(
      `Sender self-greeting detected ("Hi ${input.senderFirstName || 'Chetan'},") — fix salutation before sending.`,
    );
  }

  return {
    allowed: reasons.length === 0,
    reasons,
  };
}

/**
 * Safe daily sending ramp per SaaS product to protect domain reputation:
 *   Week 1 (days 0–6):  10 / SaaS / day  (30 total)
 *   Week 2 (days 7–13): 25 / SaaS / day  (75 total)
 *   Week 3+ (days 14+): 50 / SaaS / day (150 total)
 */
export function getDailyRampLimit(daysSinceWarmupStart: number, hardCap = 50): number {
  const safeDays = Math.max(0, Math.floor(daysSinceWarmupStart));
  let limit = 10;
  if (safeDays >= 14) limit = 50;
  else if (safeDays >= 7) limit = 25;
  return Math.min(limit, Math.max(1, hardCap));
}

export function buildSequenceIdempotencyKey(
  contactId: string,
  channel: SequenceChannel,
  step: number,
  campaignTag = 'default',
): string {
  return sha256Short(`seq:${contactId}:${channel}:step${step}:${campaignTag}`);
}

export function computeStepScheduledFor(baseIso: string, step: number): string {
  const baseMs = Date.parse(baseIso) || Date.now();
  const offsetDays = step === 1 ? 0 : step === 2 ? 3 : step === 3 ? 7 : 12;
  return new Date(baseMs + offsetDays * 86_400_000).toISOString();
}

export function appendUnsubscribeFooter(body: string, unsubscribeUrl: string): string {
  return `${body.trim()}\n\n--\nIf you prefer not to hear from me, unsubscribe here: ${unsubscribeUrl}`;
}
