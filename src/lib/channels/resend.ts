import crypto from 'node:crypto';

export interface ResendSendPayload {
  from: string;
  to: string | string[];
  reply_to?: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
  idempotencyKey?: string;
}

export interface ResendSendResult {
  ok: boolean;
  id: string | null;
  status: number;
  error: string | null;
  skipped_unconfigured?: boolean;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function getOutreachFromAddress(product?: string | null): string {
  const key = (product || '').toLowerCase();
  if (key.includes('doctor') && process.env.OUTREACH_FROM_DOCTOR?.trim()) {
    return process.env.OUTREACH_FROM_DOCTOR.trim();
  }
  if ((key.includes('taxo') || key.includes('ca')) && process.env.OUTREACH_FROM_TAXOBRAIN?.trim()) {
    return process.env.OUTREACH_FROM_TAXOBRAIN.trim();
  }
  if (key.includes('eudr') && process.env.OUTREACH_FROM_EUDR?.trim()) {
    return process.env.OUTREACH_FROM_EUDR.trim();
  }
  return process.env.OUTREACH_FROM_DEFAULT?.trim() || 'Chetan Pratap <chetan.pratap@mail.naturexpress.in>';
}

export function getOutreachReplyTo(): string {
  return process.env.OUTREACH_REPLY_TO?.trim() || 'reply@inbound.naturexpress.in';
}

export function plainTextToMinimalHtml(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const linked = escaped.replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" style="color:#0f5132;text-decoration:underline;">$1</a>',
  );
  return `<div style="font-family:Inter,Arial,sans-serif;font-size:14px;line-height:1.55;color:#111827;white-space:pre-wrap;">${linked}</div>`;
}

/**
 * Lightweight native-fetch Resend email sender (zero extra SDK bundle bloat).
 * Safely reports skipped_unconfigured when RESEND_API_KEY is missing.
 */
export async function sendResendEmail(payload: ResendSendPayload): Promise<ResendSendResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      id: null,
      status: 503,
      error: 'RESEND_API_KEY is not configured.',
      skipped_unconfigured: true,
    };
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (payload.idempotencyKey) {
    headers['Idempotency-Key'] = payload.idempotencyKey.slice(0, 250);
  }

  const body = {
    from: payload.from,
    to: Array.isArray(payload.to) ? payload.to : [payload.to],
    reply_to: payload.reply_to || getOutreachReplyTo(),
    subject: payload.subject,
    text: payload.text,
    html: payload.html || plainTextToMinimalHtml(payload.text),
    headers: payload.headers,
    tags: payload.tags,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string; error?: string };
    if (!res.ok) {
      return {
        ok: false,
        id: null,
        status: res.status,
        error: data.message || data.error || `Resend HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      id: data.id || null,
      status: res.status,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      id: null,
      status: 500,
      error: err instanceof Error ? err.message : 'Network error calling Resend',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verifies Svix webhook signatures used by Resend (`svix-id`, `svix-timestamp`, `svix-signature`).
 * Accepts optional tolerance window (default 5 min) to prevent replay attacks.
 */
export function verifySvixWebhookSignature(params: {
  rawBody: string;
  svixId: string | null;
  svixTimestamp: string | null;
  svixSignature: string | null;
  secret: string;
  toleranceSeconds?: number;
  nowEpochSeconds?: number;
}): boolean {
  const { rawBody, svixId, svixTimestamp, svixSignature, secret } = params;
  if (!svixId || !svixTimestamp || !svixSignature || !secret) return false;

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = params.toleranceSeconds ?? 300;
  if (Math.abs(nowSec - tsNum) > tolerance) return false;

  const cleanSecret = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  let secretBytes: Buffer;
  try {
    secretBytes = Buffer.from(cleanSecret, 'base64');
  } catch {
    return false;
  }
  if (secretBytes.length === 0) return false;

  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const expected = crypto.createHmac('sha256', secretBytes).update(signedContent).digest('base64');
  const expectedBuf = Buffer.from(expected);

  // svix-signature can contain multiple space-delimited entries like "v1,<base64>"
  const candidates = svixSignature.split(/\s+/).map((entry) => {
    const [, sig] = entry.split(',');
    return sig || '';
  });

  for (const sig of candidates) {
    if (!sig) continue;
    const actualBuf = Buffer.from(sig);
    if (actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export interface ResendReceivedEmailBody {
  id: string;
  from: string | null;
  subject: string | null;
  text: string | null;
  html: string | null;
  message_id: string | null;
}

/**
 * Fetches full body of an inbound email from Resend Receiving API.
 * Required because Resend's `email.received` webhook often sends metadata only (email_id).
 */
export async function fetchResendReceivedEmail(emailId: string): Promise<ResendReceivedEmailBody | null> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey || !emailId) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      id?: string;
      from?: string;
      subject?: string;
      text?: string;
      html?: string;
      message_id?: string;
    };
    return {
      id: data.id || emailId,
      from: data.from || null,
      subject: data.subject || null,
      text: data.text || null,
      html: data.html || null,
      message_id: data.message_id || null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
