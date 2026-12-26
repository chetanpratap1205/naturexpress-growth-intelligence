import { createHash, randomUUID } from 'node:crypto';

export function newId(): string {
  return randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function normalizeLinkedInUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProto);
    if (!url.hostname.toLowerCase().includes('linkedin.com')) {
      return null;
    }
    const cleanPath = url.pathname.replace(/\/+$/, '').toLowerCase();
    return `https://www.linkedin.com${cleanPath}`;
  } catch {
    return null;
  }
}

export function isValidExternalUrl(raw?: string | null): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeCompanyName(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/\b(pvt|private|ltd|limited|llp|inc|llc|corp|corporation|co|technologies|solutions)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeEmail(raw?: string | null): string | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (!clean || !clean.includes('@')) return null;
  return clean;
}

export function normalizeFullName(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NAME_HONORIFIC_RE = /^(ca|dr|adv|cs|cma|prof|mr|ms|mrs|shri|smt|er)\.?$/i;

/**
 * Returns a clean first name suitable for human salutations (e.g. "CA Bhumi Savaliya" -> "Bhumi",
 * "Dr. Ananya Rao" -> "Ananya"). Never returns a bare title like "CA" or "Dr".
 */
export function getSalutationFirstName(fullName?: string | null, firstName?: string | null): string {
  const fromFirst = (firstName || '').trim();
  if (fromFirst && !NAME_HONORIFIC_RE.test(fromFirst)) {
    return fromFirst;
  }
  const tokens = (fullName || '')
    .replace(/[,|•·]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const tok of tokens) {
    if (!NAME_HONORIFIC_RE.test(tok) && tok.length >= 2) {
      return tok;
    }
  }
  return fromFirst || tokens[0] || 'there';
}

export function sha256Short(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 16);
}

export function csvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str.trimStart()) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function wordCount(text?: string | null): number {
  if (!text) return 0;
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function tokenSimilarity(a: string, b: string): number {
  const tok = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2),
    );
  const sa = tok(a);
  const sb = tok(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let intersect = 0;
  for (const w of sa) {
    if (sb.has(w)) intersect += 1;
  }
  return intersect / new Set([...sa, ...sb]).size;
}

export function formatShortDate(isoOrDate?: string | null): string {
  if (!isoOrDate) return '—';
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatRelativeDue(dateStr: string): { label: string; isOverdue: boolean; isToday: boolean } {
  const today = todayDateStr();
  if (dateStr < today) {
    const diffDays = Math.round((new Date(today).getTime() - new Date(dateStr).getTime()) / 86_400_000);
    return {
      label: diffDays === 1 ? '1 day overdue' : `${diffDays} days overdue`,
      isOverdue: true,
      isToday: false,
    };
  }
  if (dateStr === today) {
    return { label: 'Due today', isOverdue: false, isToday: true };
  }
  const diffDays = Math.round((new Date(dateStr).getTime() - new Date(today).getTime()) / 86_400_000);
  return {
    label: diffDays === 1 ? 'Tomorrow' : `In ${diffDays} days`,
    isOverdue: false,
    isToday: false,
  };
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export function clampScore(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val)));
}

export function priorityFromComposite(score: number): 'High' | 'Medium' | 'Low' {
  if (score >= 70) return 'High';
  if (score >= 42) return 'Medium';
  return 'Low';
}

export function sanitizeCsvDownloadFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-');
}

/**
 * Matches a product filter query (slug like "doctor-diary" or label like "Doctor Diary" / "eudr")
 * against a contact's recommended_product and classification product_id/category.
 */
export function matchesProductQuery(
  query: string,
  recommendedProduct?: string | null,
  classifications?: Array<{ product_id?: string | null; category?: string | null }>,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const norm = (v?: string | null) =>
    (v || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const nq = norm(q);
  const aliases: string[] = [nq];
  if (nq === 'doctor diary') aliases.push('doctor diary sales');
  else if (nq === 'taxobrain') aliases.push('taxobrain sales');
  else if (nq === 'eudr compliance' || nq === 'eudr') aliases.push('eudr compliance', 'eudr sales', 'eudr');
  else if (nq === 'investment partnerships' || nq === 'investment') {
    aliases.push('investment', 'investment strategic partnerships', 'investor');
  }

  const rp = norm(recommendedProduct);
  if (rp && aliases.some((a) => rp === a || rp.includes(a) || a.includes(rp))) {
    return true;
  }

  if (classifications?.length) {
    for (const cl of classifications) {
      const pid = norm(cl.product_id);
      const cat = norm(cl.category);
      if (pid && (pid === nq || aliases.some((a) => pid === a))) return true;
      if (cat && aliases.some((a) => cat === a || cat.includes(a))) return true;
    }
  }
  return false;
}
