import type { ConfidenceLevel, ProductOpportunityName } from '@/lib/db/types';

export interface DiscoveredCandidate {
  company_name: string;
  website: string | null;
  public_contact_info: string | null;
  source_url: string;
  source_type: 'public_directory' | 'company_website' | 'authorized_api' | 'ai_research_grounded';
  target_roles: Array<{
    role: string;
    rationale: string;
    verification_status: 'unverified' | 'sourced';
  }>;
  sourced_summary: string;
  inferred_fit_note: string;
  unverified_gaps: string[];
  confidence: ConfidenceLevel;
}

interface NominatimResult {
  boundingbox?: [string, string, string, string];
  display_name?: string;
  lat?: string;
  lon?: string;
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

const USER_AGENT = 'NatureXpress-Relationship-Intelligence/1.0 (compliant-public-directory-lookup)';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

function escapeOverpassRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/"/g, '');
}

export function buildOverpassQuery(params: {
  south: number;
  west: number;
  north: number;
  east: number;
  product: ProductOpportunityName;
  industry: string;
  businessType: string;
  limit: number;
}): string {
  const bbox = `${params.south.toFixed(5)},${params.west.toFixed(5)},${params.north.toFixed(5)},${params.east.toFixed(5)}`;
  const combined = `${params.product} ${params.industry} ${params.businessType}`.toLowerCase();
  const clauses: string[] = [];

  if (/taxobrain|\bca\b|chartered|accountant|audit|tax/.test(combined)) {
    clauses.push(`nwr["office"="accountant"](${bbox});`);
    clauses.push(`nwr["office"="tax_advisor"](${bbox});`);
    clauses.push(`nwr["name"~"(chartered accountant|tax consultant|tax advisor|audit firm|accountants|^CA | CA |^C[.]A[.] | C[.]A[.] )",i](${bbox});`);
  } else if (/doctor|clinic|hospital|dental|health|medical|pharma/.test(combined)) {
    clauses.push(`nwr["amenity"="clinic"](${bbox});`);
    clauses.push(`nwr["amenity"="doctors"](${bbox});`);
    clauses.push(`nwr["amenity"="hospital"](${bbox});`);
    clauses.push(`nwr["amenity"="dentist"](${bbox});`);
  } else if (/eudr|export|agri|agro|coffee|cocoa|timber|wood|soy|rubber|spice|palm|commodity/.test(combined)) {
    clauses.push(`nwr["office"~"company|export|trade|agro",i]["name"~"(export|agro|agri|coffee|cocoa|timber|wood|spice|soy|rubber|commodit|trading|impex)",i](${bbox});`);
    clauses.push(`nwr["industrial"~"warehouse|export",i]["name"~"(export|agro|agri|coffee|cocoa|timber|wood|spice|impex)",i](${bbox});`);
  } else if (/invest|venture|\bvc\b|angel|seed|fund|incubator|accelerator/.test(combined)) {
    clauses.push(`nwr["office"~"financial|venture_capital|company",i]["name"~"(venture|capital|fund|incubator|accelerator|invest)",i](${bbox});`);
  } else {
    const keyword = params.businessType
      .split(/\s+/)
      .map((w) => w.trim())
      .find((w) => w.length >= 3);
    if (keyword) {
      const safeKw = escapeOverpassRegex(keyword);
      clauses.push(`nwr["office"]["name"~"${safeKw}",i](${bbox});`);
      clauses.push(`nwr["amenity"]["name"~"${safeKw}",i](${bbox});`);
    } else {
      clauses.push(`nwr["office"="company"](${bbox});`);
    }
  }

  return `[out:json][timeout:18];(\n${clauses.join('\n')}\n);out tags center ${Math.max(10, Math.min(params.limit * 4, 120))};`;
}

function buildAddress(tags: Record<string, string>): string | null {
  const parts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'],
    tags['addr:city'],
    tags['addr:state'],
    tags['addr:postcode'],
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(', ');
  return tags['addr:full'] || null;
}

function cleanWebsite(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withProto);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.hostname.toLowerCase().includes('linkedin.com')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function mapOverpassElementToCandidate(
  el: OverpassElement,
  params: {
    product: ProductOpportunityName;
    geography: string;
    businessType: string;
    desiredDesignation: string;
  },
): DiscoveredCandidate | null {
  const tags = el.tags || {};
  const name = (tags.name || tags['name:en'] || '').trim();
  if (name.length < 2) return null;

  const website = cleanWebsite(tags.website || tags['contact:website'] || tags.url);
  const phone = (tags.phone || tags['contact:phone'] || '').trim() || null;
  const email = (tags.email || tags['contact:email'] || '').trim() || null;
  const address = buildAddress(tags);
  const categoryTag =
    tags.office || tags.amenity || tags.healthcare || tags.industrial || tags.shop || 'business';

  const contactBits = [email, phone].filter(Boolean);
  const publicContactInfo = contactBits.length > 0 ? contactBits.join(' · ') : null;

  const summaryBits = [`Listed in OpenStreetMap as ${categoryTag.replace(/_/g, ' ')}`];
  if (address) summaryBits.push(`at ${address}`);
  else summaryBits.push(`in ${params.geography}`);
  if (tags.opening_hours) summaryBits.push(`(Hours: ${tags.opening_hours})`);

  const gaps: string[] = [];
  if (!website) gaps.push('Official website not listed in OpenStreetMap');
  if (!email) gaps.push('Public email not listed — verify via website or directory');
  if (!phone) gaps.push('Office phone number not listed');
  gaps.push(`Confirm active ${params.desiredDesignation} name before outreach`);

  const confidence: ConfidenceLevel =
    website && publicContactInfo ? 'High' : website || publicContactInfo ? 'Medium' : 'Low';

  const osmUrl = `https://www.openstreetmap.org/${el.type}/${el.id}`;

  return {
    company_name: name,
    website,
    public_contact_info: publicContactInfo,
    source_url: osmUrl,
    source_type: 'public_directory',
    target_roles: [
      {
        role: params.desiredDesignation,
        rationale: `Target decision-maker role for ${params.product} (${params.businessType})`,
        verification_status: 'unverified',
      },
    ],
    sourced_summary: `${summaryBits.join(' ')}.`,
    inferred_fit_note: `Matches "${params.businessType}" in ${params.geography} for ${params.product} based on public OpenStreetMap directory category (${categoryTag.replace(/_/g, ' ')}).`,
    unverified_gaps: gaps,
    confidence,
  };
}

async function fetchJsonWithTimeout<T>(url: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverViaOpenStreetMap(params: {
  product: ProductOpportunityName;
  industry: string;
  geography: string;
  businessType: string;
  desiredDesignation: string;
  limit?: number;
}): Promise<{
  accounts: DiscoveredCandidate[];
  resolved_location: string;
  total_raw_elements: number;
  query_note: string;
}> {
  const limit = Math.max(1, Math.min(params.limit ?? 20, 50));

  // 1. Geocode geography using OpenStreetMap Nominatim (free, no key)
  const geoUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(params.geography)}`;
  const geoResults = await fetchJsonWithTimeout<NominatimResult[]>(
    geoUrl,
    { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
    10_000,
  );

  if (!geoResults || geoResults.length === 0 || !geoResults[0].boundingbox) {
    throw new Error(`Could not locate "${params.geography}" in OpenStreetMap. Try a simpler city name like "Indore, India" or "Pune, India".`);
  }

  const bboxRaw = geoResults[0].boundingbox;
  let south = Number(bboxRaw[0]);
  let north = Number(bboxRaw[1]);
  let west = Number(bboxRaw[2]);
  let east = Number(bboxRaw[3]);

  // Clamp very large bounding boxes (e.g. entire country) to ~0.45 deg radius around center so Overpass stays fast
  const MAX_SPAN = 0.9;
  if (north - south > MAX_SPAN || east - west > MAX_SPAN) {
    const lat = Number(geoResults[0].lat || (south + north) / 2);
    const lon = Number(geoResults[0].lon || (west + east) / 2);
    south = lat - 0.35;
    north = lat + 0.35;
    west = lon - 0.35;
    east = lon + 0.35;
  }

  const query = buildOverpassQuery({
    south,
    west,
    north,
    east,
    product: params.product,
    industry: params.industry,
    businessType: params.businessType,
    limit,
  });

  // 2. Query Overpass API with mirror fallback
  let payload: OverpassResponse | null = null;
  let lastErr: unknown;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      payload = await fetchJsonWithTimeout<OverpassResponse>(
        endpoint,
        {
          method: 'POST',
          headers: {
            'User-Agent': USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: `data=${encodeURIComponent(query)}`,
        },
        20_000,
      );
      break;
    } catch (err) {
      lastErr = err;
    }
  }

  if (!payload) {
    throw new Error(
      `OpenStreetMap Overpass mirrors are currently busy (${lastErr instanceof Error ? lastErr.message : 'timeout'}). Please retry in a moment or import a CSV.`,
    );
  }

  const elements = payload.elements || [];
  const seen = new Set<string>();
  const candidates: DiscoveredCandidate[] = [];

  for (const el of elements) {
    const mapped = mapOverpassElementToCandidate(el, {
      product: params.product,
      geography: params.geography,
      businessType: params.businessType,
      desiredDesignation: params.desiredDesignation,
    });
    if (!mapped) continue;
    const key = mapped.company_name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    candidates.push(mapped);
  }

  // Prioritize records that have website or public contact info
  const rank = (c: DiscoveredCandidate) =>
    (c.website ? 2 : 0) + (c.public_contact_info ? 1 : 0);
  candidates.sort((a, b) => rank(b) - rank(a));

  const trimmed = candidates.slice(0, limit);
  const resolvedLocation = geoResults[0].display_name || params.geography;

  return {
    accounts: trimmed,
    resolved_location: resolvedLocation,
    total_raw_elements: elements.length,
    query_note:
      trimmed.length === 0
        ? `No matching OpenStreetMap entries found in ${resolvedLocation}. For smaller Indian cities, use the CSV Import with the included local Google Maps/directory collector script for much higher coverage.`
        : `Found ${trimmed.length} verified public listing(s) from OpenStreetMap (₹0 cost, no API key).`,
  };
}
