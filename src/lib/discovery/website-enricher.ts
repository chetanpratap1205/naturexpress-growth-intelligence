export interface WebsiteEnrichmentResult {
  website_url: string;
  pages_checked: string[];
  title: string | null;
  meta_description: string | null;
  emails: string[];
  phones: string[];
  team_hints: string[];
  public_contact_info: string | null;
  error: string | null;
}

const USER_AGENT = 'NatureXpress-Relationship-Intelligence/1.0 (public-contact-enrichment)';
const MAX_BYTES = 250_000;
const FETCH_TIMEOUT_MS = 6_000;

const BLOCKED_EMAIL_DOMAINS = [
  'example.com',
  'example.org',
  'sentry.io',
  'wixpress.com',
  'googleapis.com',
  'schema.org',
  'w3.org',
  'wordpress.org',
  'gravatar.com',
];

const BLOCKED_EMAIL_EXT = /\.(png|jpg|jpeg|gif|svg|webp|css|js|woff|woff2|ttf)$/i;

export function isSafePublicUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withProto);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  const host = url.hostname.toLowerCase();
  if (!host || !host.includes('.')) return null;
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (host.includes('linkedin.com')) return null;

  // Block IPv4 loopback, private, link-local, metadata ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return null;
    if (a === 169 && b === 254) return null;
    if (a === 172 && b >= 16 && b <= 31) return null;
    if (a === 192 && b === 168) return null;
  }
  // Block IPv6 literals for simplicity and safety
  if (host.includes('[') || host.includes(':')) return null;

  return url;
}

export function normalizePhoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function extractPublicContactsFromHtml(html: string): {
  title: string | null;
  meta_description: string | null;
  emails: string[];
  phones: string[];
  team_hints: string[];
} {
  // Title
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? titleMatch[1].replace(/\s+/g, ' ').replace(/&amp;/g, '&').trim().slice(0, 140) || null
    : null;

  // Meta description
  const metaMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{10,300})["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']{10,300})["'][^>]+name=["']description["']/i);
  const metaDescription = metaMatch
    ? metaMatch[1].replace(/\s+/g, ' ').replace(/&amp;/g, '&').trim() || null
    : null;

  // Extract structured JSON-LD hints (email, telephone) BEFORE stripping scripts
  const emailSet = new Set<string>();
  const phoneMap = new Map<string, string>();
  const addPhone = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    const digits = cleaned.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 13) {
      const key = normalizePhoneKey(cleaned);
      if (key.length === 10 && !phoneMap.has(key)) {
        phoneMap.set(key, cleaned);
      }
    }
  };

  for (const m of html.matchAll(/"email"\s*:\s*"([^"]{1,64}@[^"]{3,60})"/gi)) {
    emailSet.add(m[1].trim().toLowerCase());
  }
  for (const m of html.matchAll(/"telephone"\s*:\s*"([+\d][\d\s\-()]{7,18})"/gi)) {
    addPhone(m[1]);
  }

  // Strip scripts and styles before scanning for text contacts
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  // Emails from mailto: links and body text
  const mailtoRe = /mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi;
  for (const m of stripped.matchAll(mailtoRe)) {
    emailSet.add(m[1].toLowerCase());
  }
  const textEmailRe = /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g;
  for (const m of stripped.matchAll(textEmailRe)) {
    emailSet.add(m[1].toLowerCase());
  }

  const emails = Array.from(emailSet)
    .filter((e) => {
      if (BLOCKED_EMAIL_EXT.test(e)) return false;
      const domain = e.split('@')[1] || '';
      if (BLOCKED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return false;
      return e.length <= 80;
    })
    .slice(0, 5);

  // Phones from tel: links and Indian/international patterns
  const telRe = /tel:([+\d][\d\s\-()]{7,18})/gi;
  for (const m of stripped.matchAll(telRe)) {
    addPhone(m[1]);
  }
  const indiaPhoneRe = /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b|(?:\+91[\s-]?)?0?\d{2,4}[\s-]\d{6,8}\b/g;
  const plainText = stripped.replace(/<[^>]+>/g, ' ');
  for (const m of plainText.matchAll(indiaPhoneRe)) {
    addPhone(m[0]);
  }

  // Light team/leader name hints from official website text (e.g. "CA Rajesh Sharma", "Dr. Priya Patel")
  const teamHintSet = new Set<string>();
  const leaderRe = /\b((?:CA|Dr\.?)\s+[A-Z][a-z]{2,18}(?:\s+[A-Z][a-z]{2,18}){1,2})\b/g;
  for (const m of plainText.matchAll(leaderRe)) {
    const candidate = m[1].replace(/\s+/g, ' ').trim();
    if (!/\b(And|Associates|Clinic|Hospital|Firm|India|Road|Street|Nagar|Solutions|Services)\b/i.test(candidate)) {
      teamHintSet.add(candidate);
    }
    if (teamHintSet.size >= 4) break;
  }

  return {
    title,
    meta_description: metaDescription,
    emails,
    phones: Array.from(phoneMap.values()).slice(0, 4),
    team_hints: Array.from(teamHintSet),
  };
}

async function fetchHtmlLimited(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!/html|text/i.test(contentType)) return null;

    // Validate final URL after redirect is still safe
    if (res.url && !isSafePublicUrl(res.url)) return null;

    const text = await res.text();
    return text.slice(0, MAX_BYTES);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function enrichFromOfficialWebsite(rawWebsite: string): Promise<WebsiteEnrichmentResult> {
  const safeUrl = isSafePublicUrl(rawWebsite);
  if (!safeUrl) {
    return {
      website_url: rawWebsite,
      pages_checked: [],
      title: null,
      meta_description: null,
      emails: [],
      phones: [],
      team_hints: [],
      public_contact_info: null,
      error: 'Invalid or non-public website URL (skipped for security).',
    };
  }

  const origin = safeUrl.origin;
  const candidateUrls = Array.from(
    new Set([
      safeUrl.toString(),
      `${origin}/contact`,
      `${origin}/contact-us`,
      `${origin}/about`,
      `${origin}/team`,
    ]),
  ).slice(0, 5);

  const pagesChecked: string[] = [];
  const emailSet = new Set<string>();
  const phoneMap = new Map<string, string>();
  const teamHintSet = new Set<string>();
  let title: string | null = null;
  let metaDescription: string | null = null;

  for (const pageUrl of candidateUrls) {
    const html = await fetchHtmlLimited(pageUrl);
    if (!html) continue;
    pagesChecked.push(pageUrl);
    const extracted = extractPublicContactsFromHtml(html);
    if (!title && extracted.title) title = extracted.title;
    if (!metaDescription && extracted.meta_description) metaDescription = extracted.meta_description;
    for (const e of extracted.emails) emailSet.add(e);
    for (const p of extracted.phones) {
      const k = normalizePhoneKey(p);
      if (k.length === 10 && !phoneMap.has(k)) phoneMap.set(k, p);
    }
    for (const t of extracted.team_hints) teamHintSet.add(t);
    // Stop early once we have email, phone, and at least one team hint
    if (emailSet.size > 0 && phoneMap.size > 0 && teamHintSet.size > 0) break;
  }

  const emails = Array.from(emailSet).slice(0, 5);
  const phones = Array.from(phoneMap.values()).slice(0, 4);
  const teamHints = Array.from(teamHintSet).slice(0, 4);
  const contactParts = [...emails.slice(0, 2), ...phones.slice(0, 2)];

  return {
    website_url: safeUrl.toString(),
    pages_checked: pagesChecked,
    title,
    meta_description: metaDescription,
    emails,
    phones,
    team_hints: teamHints,
    public_contact_info: contactParts.length > 0 ? contactParts.join(' · ') : null,
    error: pagesChecked.length === 0 ? 'Could not reach website (timeout, blocked, or offline).' : null,
  };
}
