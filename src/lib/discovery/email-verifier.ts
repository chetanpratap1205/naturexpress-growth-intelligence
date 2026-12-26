import dns from 'node:dns/promises';

export type EmailMxStatus = 'valid' | 'invalid' | 'unknown' | 'unchecked';

export interface EmailVerificationResult {
  email: string;
  normalized_email: string;
  domain: string | null;
  syntax_valid: boolean;
  is_disposable: boolean;
  is_role_based: boolean;
  mx_status: EmailMxStatus;
  mx_records: string[];
  reason: string;
  /** 0-100 score favoring named, valid-MX business emails over generic role addresses */
  quality_score: number;
}

export type MxResolverFn = (domain: string) => Promise<Array<{ exchange: string; priority: number }>>;

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'tempmail.com',
  '10minutemail.com',
  'yopmail.com',
  'trashmail.com',
  'sharklasers.com',
  'getnada.com',
  'throwawaymail.com',
  'fakeinbox.com',
]);

const BLOCKED_NOISE_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'sentry.io',
  'wixpress.com',
  'googleapis.com',
  'schema.org',
  'w3.org',
  'wordpress.org',
  'gravatar.com',
  'domain.com',
  'yourdomain.com',
]);

const ROLE_PREFIXES = new Set([
  'info',
  'contact',
  'reception',
  'frontdesk',
  'desk',
  'support',
  'help',
  'admin',
  'sales',
  'office',
  'hello',
  'enquiry',
  'enquiries',
  'inquiry',
  'inquiries',
  'noreply',
  'no-reply',
  'careers',
  'hr',
  'jobs',
  'billing',
  'accounts',
  'marketing',
  'media',
  'press',
  'webmaster',
  'mail',
  'general',
  'care',
  'customercare',
  'booking',
  'bookings',
  'appointment',
  'appointments',
  'feedback',
]);

const HARD_SKIP_PREFIXES = new Set(['noreply', 'no-reply', 'mailer-daemon', 'postmaster', 'abuse']);

const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'yahoo.co.in',
  'outlook.com',
  'hotmail.com',
  'rediffmail.com',
  'icloud.com',
]);

const MX_TIMEOUT_MS = 4_000;

async function defaultResolveMx(domain: string) {
  return Promise.race([
    dns.resolveMx(domain),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('MX lookup timeout')), MX_TIMEOUT_MS),
    ),
  ]);
}

export function normalizeEmailForSend(raw: string): string {
  return raw.trim().toLowerCase().replace(/^mailto:/i, '');
}

export function extractEmailDomain(normalizedEmail: string): string | null {
  const idx = normalizedEmail.lastIndexOf('@');
  if (idx <= 0 || idx === normalizedEmail.length - 1) return null;
  return normalizedEmail.slice(idx + 1).toLowerCase();
}

export function isRoleBasedEmail(normalizedEmail: string): boolean {
  const local = normalizedEmail.split('@')[0] || '';
  return ROLE_PREFIXES.has(local);
}

export async function verifyEmailMx(
  rawEmail: string,
  options?: {
    resolver?: MxResolverFn;
    cache?: Map<string, { status: EmailMxStatus; records: string[]; reason: string }>;
  },
): Promise<EmailVerificationResult> {
  const normalized = normalizeEmailForSend(rawEmail);
  const localPart = normalized.split('@')[0] || '';
  const domain = extractEmailDomain(normalized);

  if (!normalized || !domain || !EMAIL_REGEX.test(normalized)) {
    return {
      email: rawEmail,
      normalized_email: normalized,
      domain,
      syntax_valid: false,
      is_disposable: false,
      is_role_based: false,
      mx_status: 'invalid',
      mx_records: [],
      reason: 'Invalid email syntax',
      quality_score: 0,
    };
  }

  if (HARD_SKIP_PREFIXES.has(localPart)) {
    return {
      email: rawEmail,
      normalized_email: normalized,
      domain,
      syntax_valid: true,
      is_disposable: false,
      is_role_based: true,
      mx_status: 'invalid',
      mx_records: [],
      reason: `Non-replyable address prefix (${localPart}@)`,
      quality_score: 0,
    };
  }

  if (DISPOSABLE_DOMAINS.has(domain) || BLOCKED_NOISE_DOMAINS.has(domain)) {
    return {
      email: rawEmail,
      normalized_email: normalized,
      domain,
      syntax_valid: true,
      is_disposable: DISPOSABLE_DOMAINS.has(domain),
      is_role_based: isRoleBasedEmail(normalized),
      mx_status: 'invalid',
      mx_records: [],
      reason: DISPOSABLE_DOMAINS.has(domain) ? 'Disposable email domain' : 'Placeholder/noise domain',
      quality_score: 0,
    };
  }

  const isRole = isRoleBasedEmail(normalized);
  const resolver = options?.resolver ?? defaultResolveMx;
  const cached = options?.cache?.get(domain);

  let mxStatus: EmailMxStatus = 'unknown';
  let mxRecords: string[] = [];
  let reason = 'MX check pending';

  if (cached) {
    mxStatus = cached.status;
    mxRecords = cached.records;
    reason = cached.reason;
  } else {
    try {
      const records = await resolver(domain);
      const validHosts = (records || [])
        .filter((r) => r.exchange && r.exchange.trim() !== '.' && r.exchange.trim().length > 0)
        .sort((a, b) => a.priority - b.priority)
        .map((r) => r.exchange.toLowerCase());

      if (validHosts.length > 0) {
        mxStatus = 'valid';
        mxRecords = validHosts.slice(0, 5);
        reason = `Active MX (${validHosts[0]})`;
      } else {
        mxStatus = 'invalid';
        mxRecords = [];
        reason = 'Domain has no mail exchange (MX) records';
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : String(err);
      if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN') {
        mxStatus = 'invalid';
        reason = `DNS lookup failed (${code})`;
      } else {
        mxStatus = 'unknown';
        reason = `Temporary DNS error: ${msg}`;
      }
    }
    options?.cache?.set(domain, { status: mxStatus, records: mxRecords, reason });
  }

  let qualityScore = 0;
  if (mxStatus === 'valid') {
    qualityScore = FREE_WEBMAIL_DOMAINS.has(domain) ? 72 : 90;
    if (isRole) qualityScore -= 20;
  } else if (mxStatus === 'unknown') {
    qualityScore = isRole ? 30 : 45;
  } else {
    qualityScore = 0;
  }

  return {
    email: rawEmail,
    normalized_email: normalized,
    domain,
    syntax_valid: true,
    is_disposable: false,
    is_role_based: isRole,
    mx_status: mxStatus,
    mx_records: mxRecords,
    reason,
    quality_score: Math.max(0, Math.min(100, qualityScore)),
  };
}

/**
 * Picks the highest-accuracy email from a list of candidates extracted from a website.
 * Prefers named business addresses with verified active MX records.
 */
export async function pickBestVerifiedEmail(
  candidates: string[],
  resolver?: MxResolverFn,
): Promise<EmailVerificationResult | null> {
  const unique = Array.from(new Set(candidates.map(normalizeEmailForSend).filter(Boolean)));
  if (unique.length === 0) return null;

  const cache = new Map<string, { status: EmailMxStatus; records: string[]; reason: string }>();
  const results: EmailVerificationResult[] = [];
  for (const email of unique.slice(0, 8)) {
    results.push(await verifyEmailMx(email, { resolver, cache }));
  }

  results.sort((a, b) => b.quality_score - a.quality_score);
  return results[0] || null;
}
