import Papa from 'papaparse';
import {
  normalizeCompanyName,
  normalizeEmail,
  normalizeFullName,
  normalizeLinkedInUrl,
} from '@/lib/utils';
import type { ContactRecord, DataSource } from '@/lib/db/types';

export interface ParsedImportContact {
  full_name: string;
  first_name: string | null;
  last_name: string | null;
  linkedin_url: string | null;
  email: string | null;
  current_designation: string | null;
  company_name: string | null;
  industry: string | null;
  location: string | null;
  professional_background: string | null;
  relevant_experience: string | null;
  relationship_context: string | null;
  connected_on: string | null;
  last_interaction_date: string | null;
  existing_conversation_notes: string | null;
  tags: string[];
  data_source: DataSource;
  raw_import_data: Record<string, string>;
  review_flags: string[];
}

export interface InvalidImportRow {
  row_number: number;
  reason: string;
  raw: Record<string, string>;
}

const HEADER_ALIASES: Record<Exclude<keyof ParsedImportContact, 'raw_import_data' | 'review_flags'> | 'notes_extra', string[]> = {
  full_name: ['full name', 'fullname', 'name', 'contact name', 'person', 'profile name'],
  first_name: ['first name', 'firstname', 'first', 'given name'],
  last_name: ['last name', 'lastname', 'last', 'surname', 'family name'],
  linkedin_url: ['url', 'linkedin url', 'linkedin', 'profile url', 'linkedin profile', 'linkedin profile url', 'profile', 'linkedin link'],
  email: ['email address', 'email', 'e-mail', 'work email', 'email id'],
  current_designation: ['position', 'title', 'job title', 'designation', 'current designation', 'role', 'headline', 'current role'],
  company_name: ['company', 'company name', 'organization', 'organisation', 'firm', 'clinic', 'employer', 'org'],
  industry: ['industry', 'sector', 'vertical', 'domain'],
  location: ['location', 'city', 'country', 'region', 'geography', 'area'],
  professional_background: ['background', 'professional background', 'bio', 'about', 'summary', 'profile summary'],
  relevant_experience: ['experience', 'relevant experience'],
  relationship_context: ['relationship', 'relationship context', 'how we met', 'connection context'],
  connected_on: ['connected on', 'connection date', 'date connected'],
  last_interaction_date: ['last interaction', 'last interaction date', 'last message date', 'last contacted'],
  existing_conversation_notes: ['notes', 'conversation notes', 'existing conversation notes', 'comments', 'message history'],
  notes_extra: ['description'],
  tags: ['tags', 'labels', 'groups'],
  data_source: [],
};

function stripLinkedInPreamble(csvText: string): string {
  const lines = csvText.replace(/^\uFEFF/, '').split(/\r?\n/);
  const headerIdx = lines.findIndex((line) => {
    const l = line.toLowerCase();
    return (
      (l.includes('first name') && l.includes('last name')) ||
      (l.includes('full name') && (l.includes('company') || l.includes('url') || l.includes('linkedin'))) ||
      (l.includes('name') && l.includes('position') && l.includes('company'))
    );
  });
  if (headerIdx > 0) {
    return lines.slice(headerIdx).join('\n');
  }
  return csvText.replace(/^\uFEFF/, '');
}

function matchHeader(rawHeader: string): string | null {
  const normalized = rawHeader.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(normalized)) return field;
  }
  return null;
}

function parseDateValue(raw?: string | null): { value: string | null; invalid: boolean } {
  if (!raw) return { value: null, invalid: false };
  const t = raw.trim();
  if (!t) return { value: null, invalid: false };
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return { value: t, invalid: false };
  const parsed = new Date(t);
  if (Number.isNaN(parsed.getTime())) return { value: null, invalid: true };
  // Use local calendar parts so IST/non-UTC dates like "15 Dec 2026" never shift back to "2026-12-14"
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return { value: `${y}-${m}-${d}`, invalid: false };
}

export function parseLinkedInOrGenericCsv(
  csvText: string,
  source: DataSource = 'linkedin_export',
): {
  contacts: ParsedImportContact[];
  invalidRecords: InvalidImportRow[];
  headers: string[];
  detectedFormat: 'linkedin_export' | 'generic_csv';
  skippedRows: number;
  warnings: string[];
} {
  const cleaned = stripLinkedInPreamble(csvText);
  const warnings: string[] = [];

  const parsed = Papa.parse<Record<string, string>>(cleaned, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
  });

  if (parsed.errors.length > 0) {
    for (const err of parsed.errors.slice(0, 5)) {
      warnings.push(`Row ${(err.row ?? 0) + 1}: ${err.message}`);
    }
    if (parsed.errors.length > 5) {
      warnings.push(`...and ${parsed.errors.length - 5} additional CSV parser warning(s).`);
    }
  }

  const headers = parsed.meta.fields || [];
  const lowerHeaders = headers.map((h) => h.toLowerCase());
  const detectedFormat =
    lowerHeaders.includes('first name') &&
    lowerHeaders.includes('last name') &&
    lowerHeaders.includes('connected on')
      ? 'linkedin_export'
      : 'generic_csv';

  const headerMap = new Map<string, string>();
  for (const h of headers) {
    const mapped = matchHeader(h);
    if (mapped) headerMap.set(h, mapped);
  }

  const contacts: ParsedImportContact[] = [];
  const invalidRecords: InvalidImportRow[] = [];
  let skippedRows = 0;

  parsed.data.forEach((row, idx) => {
    const rowNumber = idx + 2; // 1-indexed including header
    const hasAnyValue = Object.values(row).some((v) => v && v.trim().length > 0);
    if (!hasAnyValue) {
      skippedRows += 1;
      return;
    }

    const bucket: Record<string, string> = {};
    const rawSnapshot: Record<string, string> = {};
    for (const [rawKey, value] of Object.entries(row)) {
      if (value !== undefined && value !== null) {
        rawSnapshot[rawKey] = String(value);
      }
      const target = headerMap.get(rawKey);
      if (target && value && value.trim()) {
        bucket[target] = bucket[target]
          ? `${bucket[target]} | ${value.trim()}`
          : value.trim();
      }
    }

    const firstName = bucket.first_name || null;
    const lastName = bucket.last_name || null;
    const fullName = (
      bucket.full_name || [firstName, lastName].filter(Boolean).join(' ')
    ).trim();

    if (!fullName) {
      invalidRecords.push({
        row_number: rowNumber,
        reason: 'Missing full name (or First Name / Last Name).',
        raw: rawSnapshot,
      });
      return;
    }

    const reviewFlags: string[] = [];

    // Validate LinkedIn URL without keeping non-LinkedIn malicious URLs (e.g., javascript:)
    const linkedinRaw = bucket.linkedin_url || null;
    let safeLinkedinUrl: string | null = null;
    if (linkedinRaw) {
      const normalizedUrl = normalizeLinkedInUrl(linkedinRaw);
      if (normalizedUrl) {
        safeLinkedinUrl = normalizedUrl;
      } else {
        reviewFlags.push(`Invalid or non-LinkedIn URL ignored: "${linkedinRaw.slice(0, 80)}"`);
      }
    }

    // Validate email
    const emailRaw = bucket.email || null;
    let safeEmail: string | null = null;
    if (emailRaw) {
      const normalizedEmail = normalizeEmail(emailRaw);
      if (normalizedEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        safeEmail = normalizedEmail;
      } else {
        reviewFlags.push(`Invalid email format ignored: "${emailRaw.slice(0, 80)}"`);
      }
    }

    const connDate = parseDateValue(bucket.connected_on);
    if (connDate.invalid) {
      reviewFlags.push(`Unparseable Connected On date: "${bucket.connected_on}"`);
    }
    const lastIntDate = parseDateValue(bucket.last_interaction_date);
    if (lastIntDate.invalid) {
      reviewFlags.push(`Unparseable Last Interaction date: "${bucket.last_interaction_date}"`);
    }

    if (!bucket.current_designation && !bucket.company_name) {
      reviewFlags.push('Missing both designation and company — insufficient context for classification.');
    }

    contacts.push({
      full_name: fullName,
      first_name: firstName || fullName.split(/\s+/)[0] || null,
      last_name:
        lastName ||
        (fullName.split(/\s+/).length > 1 ? fullName.split(/\s+/).slice(1).join(' ') : null),
      linkedin_url: safeLinkedinUrl,
      email: safeEmail,
      current_designation: bucket.current_designation || null,
      company_name: bucket.company_name || null,
      industry: bucket.industry || null,
      location: bucket.location || null,
      professional_background: bucket.professional_background || bucket.notes_extra || null,
      relevant_experience: bucket.relevant_experience || null,
      relationship_context:
        bucket.relationship_context ||
        (detectedFormat === 'linkedin_export' ? 'Existing 1st-degree LinkedIn connection' : null),
      connected_on: connDate.value,
      last_interaction_date: lastIntDate.value,
      existing_conversation_notes: bucket.existing_conversation_notes || null,
      tags: bucket.tags
        ? bucket.tags.split(/[,;|]/).map((t) => t.trim()).filter(Boolean)
        : [],
      data_source: detectedFormat === 'linkedin_export' ? 'linkedin_export' : source,
      raw_import_data: rawSnapshot,
      review_flags: reviewFlags,
    });
  });

  return {
    contacts,
    invalidRecords,
    headers,
    detectedFormat,
    skippedRows,
    warnings,
  };
}

export function findDuplicateMatch(
  candidate: {
    full_name: string;
    linkedin_url?: string | null;
    email?: string | null;
    company_name?: string | null;
  },
  existing: ContactRecord[],
): { match: ContactRecord; reason: 'linkedin_url' | 'email' | 'name_and_company' | 'possible_same_name' } | null {
  const normUrl = normalizeLinkedInUrl(candidate.linkedin_url);
  const normEmail = normalizeEmail(candidate.email);
  const normName = normalizeFullName(candidate.full_name);
  const normCompany = normalizeCompanyName(candidate.company_name);

  for (const c of existing) {
    if (c.archived_at) continue;
    if (normUrl && c.normalized_linkedin_url && normUrl === c.normalized_linkedin_url) {
      return { match: c, reason: 'linkedin_url' };
    }
    if (normEmail && c.normalized_email && normEmail === c.normalized_email) {
      return { match: c, reason: 'email' };
    }
    if (
      normName &&
      normCompany &&
      normalizeFullName(c.full_name) === normName &&
      normalizeCompanyName(c.company_name) === normCompany
    ) {
      return { match: c, reason: 'name_and_company' };
    }
  }
  return null;
}
