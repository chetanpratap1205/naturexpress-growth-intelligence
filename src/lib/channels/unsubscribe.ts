import crypto from 'node:crypto';

function getUnsubscribeSecret(): string {
  return (
    process.env.UNSUBSCRIBE_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    'dev-insecure-unsubscribe-secret-change-in-prod'
  );
}

export interface UnsubscribePayload {
  userId: string;
  contactId: string;
  email: string;
}

/**
 * Generates a tamper-proof HMAC-SHA256 unsubscribe token (no login required to opt out).
 */
export function createUnsubscribeToken(payload: UnsubscribePayload, secret?: string): string {
  const key = secret || getUnsubscribeSecret();
  const data = Buffer.from(
    JSON.stringify({
      u: payload.userId,
      c: payload.contactId,
      e: payload.email.trim().toLowerCase(),
    }),
    'utf8',
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyUnsubscribeToken(token: string, secret?: string): UnsubscribePayload | null {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;

  const key = secret || getUnsubscribeSecret();
  const expected = crypto.createHmac('sha256', key).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as {
      u?: string;
      c?: string;
      e?: string;
    };
    if (!parsed.u || !parsed.c || !parsed.e || !parsed.e.includes('@')) return null;
    return {
      userId: parsed.u,
      contactId: parsed.c,
      email: parsed.e.trim().toLowerCase(),
    };
  } catch {
    return null;
  }
}

export function buildUnsubscribeUrl(payload: UnsubscribePayload, baseUrl?: string, secret?: string): string {
  const candidate = (
    baseUrl ||
    process.env.APP_PUBLIC_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(candidate);
  const root = !candidate || isLocal ? 'https://growth.naturexpress.in' : candidate;
  const token = createUnsubscribeToken(payload, secret);
  return `${root}/api/unsubscribe?token=${encodeURIComponent(token)}`;
}
