import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  checkReplyGuardrails,
  classifyReplyIntentDeterministic,
  runReplyAgent,
} from '@/lib/ai/reply-agent';
import { PRODUCT_BRAIN } from '@/lib/ai/product-brain';
import {
  appendUnsubscribeFooter,
  buildSequenceIdempotencyKey,
  computeStepScheduledFor,
  evaluatePreSendGuards,
  getDailyRampLimit,
} from '@/lib/automation/sequences';
import {
  plainTextToMinimalHtml,
  verifySvixWebhookSignature,
} from '@/lib/channels/resend';
import {
  buildUnsubscribeUrl,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
} from '@/lib/channels/unsubscribe';
import { verifyMetaWebhookSignature } from '@/lib/channels/whatsapp-cloud';

describe('Phase 3: Pre-Send Accuracy Guards & Ramp Limits', () => {
  const baseValid = {
    isAutomationPaused: false,
    email: 'partner@cafirm.in',
    isSuppressed: false,
    emailMxStatus: 'valid' as const,
    dailySentCount: 5,
    dailyLimit: 10,
    hasReplied: false,
    alreadySentSameKey: false,
  };

  it('allows send only when all 6 guards pass', () => {
    expect(evaluatePreSendGuards(baseValid)).toEqual({ allowed: true, reasons: [] });
  });

  it('blocks send on every individual violation', () => {
    expect(evaluatePreSendGuards({ ...baseValid, isAutomationPaused: true }).allowed).toBe(false);
    expect(evaluatePreSendGuards({ ...baseValid, email: '' }).allowed).toBe(false);
    expect(evaluatePreSendGuards({ ...baseValid, isSuppressed: true }).allowed).toBe(false);
    expect(evaluatePreSendGuards({ ...baseValid, emailMxStatus: 'invalid' }).allowed).toBe(false);
    expect(evaluatePreSendGuards({ ...baseValid, emailMxStatus: 'unchecked' }).allowed).toBe(false);
    expect(evaluatePreSendGuards({ ...baseValid, dailySentCount: 10 }).allowed).toBe(false);
    expect(evaluatePreSendGuards({ ...baseValid, hasReplied: true }).allowed).toBe(false);
    expect(evaluatePreSendGuards({ ...baseValid, alreadySentSameKey: true }).allowed).toBe(false);
  });

  it('enforces safe weekly ramp: 10 -> 25 -> 50 per SaaS/day', () => {
    expect(getDailyRampLimit(0)).toBe(10);
    expect(getDailyRampLimit(6)).toBe(10);
    expect(getDailyRampLimit(7)).toBe(25);
    expect(getDailyRampLimit(13)).toBe(25);
    expect(getDailyRampLimit(14)).toBe(50);
    expect(getDailyRampLimit(60)).toBe(50);
    expect(getDailyRampLimit(60, 30)).toBe(30);
  });

  it('generates stable idempotency keys and Day 0 / 3 / 7 schedules', () => {
    const k1 = buildSequenceIdempotencyKey('c1', 'email', 1, 'campA');
    const k2 = buildSequenceIdempotencyKey('c1', 'email', 1, 'campA');
    const k3 = buildSequenceIdempotencyKey('c1', 'email', 2, 'campA');
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);

    const base = '2026-12-23T06:00:00.000Z';
    expect(computeStepScheduledFor(base, 1)).toBe(base);
    expect(computeStepScheduledFor(base, 2)).toBe('2026-12-26T06:00:00.000Z');
    expect(computeStepScheduledFor(base, 3)).toBe('2026-12-30T06:00:00.000Z');
  });

  it('escapes HTML safely and appends unsubscribe footer', () => {
    const html = plainTextToMinimalHtml('Hi <script>alert(1)</script> https://naturexpress.in');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('href="https://naturexpress.in"');

    const withFooter = appendUnsubscribeFooter('Hello!', 'https://growth.naturexpress.in/api/unsubscribe?token=abc');
    expect(withFooter).toContain('unsubscribe here: https://growth.naturexpress.in/api/unsubscribe?token=abc');
  });
});

describe('Phase 3: HMAC Unsubscribe & Svix Webhook Signatures', () => {
  it('signs and verifies tamper-proof unsubscribe tokens', () => {
    const token = createUnsubscribeToken(
      { userId: 'u-1', contactId: 'c-1', email: 'DR@Clinic.IN' },
      'test-secret-123',
    );
    const decoded = verifyUnsubscribeToken(token, 'test-secret-123');
    expect(decoded).toEqual({ userId: 'u-1', contactId: 'c-1', email: 'dr@clinic.in' });

    // Tampered token or wrong secret fails
    expect(verifyUnsubscribeToken(`${token}x`, 'test-secret-123')).toBeNull();
    expect(verifyUnsubscribeToken(token, 'wrong-secret')).toBeNull();

    const url = buildUnsubscribeUrl(
      { userId: 'u-1', contactId: 'c-1', email: 'dr@clinic.in' },
      'https://growth.naturexpress.in',
      'test-secret-123',
    );
    expect(url).toContain('https://growth.naturexpress.in/api/unsubscribe?token=');
  });

  it('verifies Resend Svix webhook signatures and rejects stale/forged requests', () => {
    const rawSecret = Buffer.from('super-secret-webhook-key').toString('base64');
    const svixSecret = `whsec_${rawSecret}`;
    const svixId = 'msg_123';
    const svixTimestamp = '1700000000';
    const rawBody = JSON.stringify({ type: 'email.bounced' });
    const sig = crypto
      .createHmac('sha256', Buffer.from(rawSecret, 'base64'))
      .update(`${svixId}.${svixTimestamp}.${rawBody}`)
      .digest('base64');

    expect(
      verifySvixWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature: `v1,${sig}`,
        secret: svixSecret,
        nowEpochSeconds: 1700000060,
      }),
    ).toBe(true);

    // Expired timestamp (>5 min) rejected
    expect(
      verifySvixWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature: `v1,${sig}`,
        secret: svixSecret,
        nowEpochSeconds: 1700001000,
      }),
    ).toBe(false);

    // Tampered body rejected
    expect(
      verifySvixWebhookSignature({
        rawBody: rawBody + ' ',
        svixId,
        svixTimestamp,
        svixSignature: `v1,${sig}`,
        secret: svixSecret,
        nowEpochSeconds: 1700000060,
      }),
    ).toBe(false);
  });
});

describe('Phase 4: Inbound Reply Agent & Product Guardrails', () => {
  it('classifies key reply intents accurately', () => {
    expect(classifyReplyIntentDeterministic('Please unsubscribe me from this list').intent).toBe('unsubscribe_or_stop');
    expect(classifyReplyIntentDeterministic('This is spam, stop or I will report you').intent).toBe('risky_or_angry');
    expect(classifyReplyIntentDeterministic('Can we get a 40% discount and source code?').intent).toBe('negotiation_or_custom');
    expect(classifyReplyIntentDeterministic('No thanks, not interested right now.').intent).toBe('not_interested');
    expect(classifyReplyIntentDeterministic('Sure, let us schedule a demo call tomorrow').intent).toBe('interested_demo');
    expect(classifyReplyIntentDeterministic('What is the pricing per year?').intent).toBe('pricing_question');
  });

  it('catches forbidden over-promises for all 3 SaaS products', () => {
    expect(
      checkReplyGuardrails(PRODUCT_BRAIN.taxobrain, 'Yes, we auto-file directly to GSTN and ITBA portals.').length,
    ).toBeGreaterThan(0);
    expect(
      checkReplyGuardrails(PRODUCT_BRAIN['eudr-compliance'], 'We guarantee 100% legal immunity on EUDR.').length,
    ).toBeGreaterThan(0);
    expect(
      checkReplyGuardrails(PRODUCT_BRAIN['doctor-diary'], 'Our app is ABDM certified with full TPA claim processing.').length,
    ).toBeGreaterThan(0);
  });

  it('routes unsubscribe, negotiation, and safe FAQ properly based on mode', async () => {
    const unsub = await runReplyAgent({
      incomingMessage: 'Please unsubscribe me',
      senderName: 'Dr. Rao',
      product: 'Doctor Diary',
      mode: 'SAFE_AUTO_REPLY',
      disableLlm: true,
    });
    expect(unsub.decision).toBe('suppress_and_stop');
    expect(unsub.should_suppress_email).toBe(true);
    expect(unsub.should_cancel_followups).toBe(true);

    const approvalMode = await runReplyAgent({
      incomingMessage: 'Can we book a quick demo?',
      senderName: 'CA Mehta',
      product: 'TaxoBrain',
      mode: 'APPROVAL_FIRST',
      bookingUrl: 'https://cal.com/chetan/15min',
      disableLlm: true,
    });
    expect(approvalMode.decision).toBe('approval_required');
    expect(approvalMode.draft_reply).toContain('https://cal.com/chetan/15min');

    const safeAuto = await runReplyAgent({
      incomingMessage: 'Can we book a quick demo?',
      senderName: 'CA Mehta',
      product: 'TaxoBrain',
      mode: 'SAFE_AUTO_REPLY',
      bookingUrl: 'https://cal.com/chetan/15min',
      disableLlm: true,
    });
    expect(safeAuto.decision).toBe('auto_send');

    const customDeal = await runReplyAgent({
      incomingMessage: 'We need a custom enterprise contract with source code and discount',
      senderName: 'Director',
      product: 'EUDR Compliance',
      mode: 'SAFE_AUTO_REPLY',
      disableLlm: true,
    });
    expect(customDeal.decision).toBe('approval_required');
  });
});

describe('Phase 5: Meta WhatsApp Cloud API Signature Check', () => {
  it('verifies X-Hub-Signature-256 correctly', () => {
    const secret = 'meta-app-secret';
    const rawBody = JSON.stringify({ entry: [] });
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    expect(verifyMetaWebhookSignature(rawBody, sig, secret)).toBe(true);
    expect(verifyMetaWebhookSignature(rawBody, 'sha256=deadbeef', secret)).toBe(false);
    expect(verifyMetaWebhookSignature(rawBody, null, secret)).toBe(false);
  });
});
