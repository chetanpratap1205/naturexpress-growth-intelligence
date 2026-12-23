import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildOverpassQuery, mapOverpassElementToCandidate } from '@/lib/discovery/osm-overpass';
import { extractPublicContactsFromHtml, isSafePublicUrl } from '@/lib/discovery/website-enricher';
import {
  importTargetAccountsFromCsv,
  listLocalTargetAccounts,
  mergeContactStrings,
  normalizePublicWebsite,
  promoteTargetAccountToContact,
  updateTargetAccount,
} from '@/lib/discovery/service';
import { readLocalStore, writeLocalStore } from '@/lib/db/local-adapter';
import { newId, nowIso } from '@/lib/utils';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nri-free-discovery-'));
const STORE_PATH = path.join(TMP_DIR, 'store.json');
const USER_ID = '00000000-0000-4000-8000-000000000077';

describe('Free Target Account Discovery (OSM + Website Enricher + CSV Import)', () => {
  beforeEach(() => {
    process.env.NRI_LOCAL_STORE_PATH = STORE_PATH;
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  });

  afterAll(() => {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  });

  it('builds vertical-specific Overpass queries accurately', () => {
    const caQuery = buildOverpassQuery({
      south: 22.6,
      west: 75.7,
      north: 22.8,
      east: 76.0,
      product: 'TaxoBrain',
      industry: 'Chartered Accountancy / Tax & Audit',
      businessType: 'CA Firms',
      limit: 20,
    });
    expect(caQuery).toContain('"office"="accountant"');
    expect(caQuery).toContain('"office"="tax_advisor"');

    const clinicQuery = buildOverpassQuery({
      south: 22.6,
      west: 75.7,
      north: 22.8,
      east: 76.0,
      product: 'Doctor Diary',
      industry: 'Healthcare',
      businessType: 'Clinics',
      limit: 20,
    });
    expect(clinicQuery).toContain('"amenity"="clinic"');
    expect(clinicQuery).toContain('"amenity"="doctors"');

    const eudrQuery = buildOverpassQuery({
      south: 9.8,
      west: 76.1,
      north: 10.1,
      east: 76.4,
      product: 'EUDR Compliance',
      industry: 'Agri Exports',
      businessType: 'Coffee Exporters',
      limit: 20,
    });
    expect(eudrQuery).toContain('export|agro');
  });

  it('maps OpenStreetMap elements cleanly and strips LinkedIn URLs', () => {
    const mapped = mapOverpassElementToCandidate(
      {
        type: 'node',
        id: 123456,
        tags: {
          name: 'Mehta & Associates CA',
          office: 'accountant',
          website: 'https://www.linkedin.com/company/mehta-ca',
          phone: '+91 731 400 1234',
          email: 'office@mehtaca.in',
          'addr:city': 'Indore',
          'addr:street': 'MG Road',
        },
      },
      {
        product: 'TaxoBrain',
        geography: 'Indore, India',
        businessType: 'CA Firms',
        desiredDesignation: 'Managing Partner',
      },
    );

    expect(mapped).not.toBeNull();
    expect(mapped!.company_name).toBe('Mehta & Associates CA');
    expect(mapped!.website).toBeNull(); // linkedin.com rejected
    expect(mapped!.public_contact_info).toBe('office@mehtaca.in · +91 731 400 1234');
    expect(mapped!.source_url).toBe('https://www.openstreetmap.org/node/123456');
    expect(mapped!.source_type).toBe('public_directory');
    expect(mapped!.confidence).toBe('Medium');
    expect(mapped!.target_roles[0].verification_status).toBe('unverified');
  });

  it('blocks private/SSRF and LinkedIn URLs in website enricher', () => {
    expect(isSafePublicUrl('http://localhost:3000')).toBeNull();
    expect(isSafePublicUrl('http://127.0.0.1/admin')).toBeNull();
    expect(isSafePublicUrl('http://169.254.169.254/latest/meta-data')).toBeNull();
    expect(isSafePublicUrl('http://192.168.1.1')).toBeNull();
    expect(isSafePublicUrl('https://www.linkedin.com/in/someone')).toBeNull();
    expect(isSafePublicUrl('ftp://example.com')).toBeNull();
    expect(isSafePublicUrl('https://mehtaca.in/contact')?.hostname).toBe('mehtaca.in');
  });

  it('extracts public emails and phones from HTML while ignoring junk assets', () => {
    const html = `
      <html>
        <head>
          <title>Mehta CA &amp; Associates — Indore</title>
          <meta name="description" content="Full service chartered accountancy, GST, and statutory audit firm in Indore.">
        </head>
        <body>
          <img src="logo@2x.png" />
          <a href="mailto:info@mehtaca.in">Email Us</a>
          <p>Reach us at partner@mehtaca.in or call +91 98260 12345 / 0731-4001234.</p>
          <p>Ignore tracking@sentry.io and test@example.com</p>
        </body>
      </html>
    `;
    const out = extractPublicContactsFromHtml(html);
    expect(out.title).toBe('Mehta CA & Associates — Indore');
    expect(out.meta_description).toContain('chartered accountancy');
    expect(out.emails).toEqual(['info@mehtaca.in', 'partner@mehtaca.in']);
    expect(out.phones.length).toBeGreaterThanOrEqual(1);
    expect(out.phones.some((p) => p.includes('98260'))).toBe(true);
  });

  it('imports target accounts CSV, deduplicates, and cross-matches existing connections', async () => {
    const ts = nowIso();
    const store = readLocalStore();
    store.contacts.push({
      id: newId(),
      user_id: USER_ID,
      company_id: null,
      full_name: 'CA Ritu Verma',
      first_name: 'Ritu',
      last_name: 'Verma',
      linkedin_url: 'https://www.linkedin.com/in/ritu-verma',
      normalized_linkedin_url: 'https://www.linkedin.com/in/ritu-verma',
      email: 'ritu@vermaassociates.in',
      normalized_email: 'ritu@vermaassociates.in',
      current_designation: 'Senior Associate',
      company_name: 'Verma Associates LLP',
      industry: 'Accounting',
      location: 'Indore, India',
      professional_background: null,
      seniority: 'Individual Contributor',
      relevant_experience: null,
      decision_making_authority: null,
      business_category: null,
      potential_business_relevance: null,
      relationship_context: null,
      connected_on: '2024-05-01',
      last_interaction_date: null,
      existing_conversation_notes: null,
      workflow_status: 'NEW',
      data_source: 'linkedin_export',
      field_provenance: {},
      tags: [],
      is_investor: false,
      is_duplicate: false,
      duplicate_of_id: null,
      meeting_scheduled: false,
      deal_value_inr: null,
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    });
    writeLocalStore(store);

    const csv = [
      'company_name,website,email,phone,source_url,notes',
      '"Verma Associates","https://vermaassociates.in","office@vermaassociates.in","+91 98260 11111","https://icai.org","Indore tax firm"',
      '"verma associates","https://vermaassociates.in","","","https://icai.org","Duplicate row"',
      '"","https://empty.in","","","","Empty name"',
      '"Malwa Clinic","","hello@malwaclinic.in","","https://openstreetmap.org","Clinic in Indore"',
    ].join('\n');

    const res = await importTargetAccountsFromCsv({
      userId: USER_ID,
      csvText: csv,
      product: 'TaxoBrain',
      industry: 'Chartered Accountancy / Tax & Audit',
      geography: 'Indore, India',
      businessType: 'CA Firms',
      desiredDesignation: 'Managing Partner',
    });

    expect(res.imported).toBe(2);
    expect(res.skipped_duplicates).toBe(1);
    expect(res.skipped_empty).toBe(1);

    const saved = listLocalTargetAccounts(USER_ID);
    expect(saved.length).toBe(2);

    const verma = saved.find((a) => a.company_name === 'Verma Associates');
    expect(verma?.existing_connections.length).toBe(1);
    expect(verma?.existing_connections[0].full_name).toBe('CA Ritu Verma');
    expect(verma?.intro_opportunities[0]).toContain('warm intro');
    expect(verma?.confidence).toBe('High');
  });

  it('normalizes websites, deduplicates Indian phones, extracts JSON-LD & leader hints', () => {
    expect(normalizePublicWebsite('mehtaca.in')).toBe('https://mehtaca.in/');
    expect(normalizePublicWebsite('https://linkedin.com/company/foo')).toBeNull();

    const merged = mergeContactStrings('+91 98260 12345 · office@firm.in', [
      '9826012345',
      'OFFICE@firm.in',
      '0731-4001234',
    ]);
    expect(merged).toBe('+91 98260 12345 · office@firm.in · 0731-4001234');

    const html = `
      <html>
        <head>
          <script type="application/ld+json">
            {"@type":"AccountingService","email":"desk@sharmaca.in","telephone":"+91 98260 99999"}
          </script>
        </head>
        <body>
          <p>Founded by CA Rajesh Sharma and CA Priya Jain in Indore.</p>
        </body>
      </html>
    `;
    const out = extractPublicContactsFromHtml(html);
    expect(out.emails).toContain('desk@sharmaca.in');
    expect(out.phones.some((p) => p.includes('98260'))).toBe(true);
    expect(out.team_hints).toContain('CA Rajesh Sharma');
    expect(out.team_hints).toContain('CA Priya Jain');
  });

  it('updates target account status/details and promotes to Connections', async () => {
    const csv = [
      'company_name,website,email,phone,source_url,notes',
      '"Apex Tax LLP","apextax.in","hello@apextax.in","+91 98260 55555","https://icai.org","Tax & GST"',
    ].join('\n');

    const imp = await importTargetAccountsFromCsv({
      userId: USER_ID,
      csvText: csv,
      product: 'TaxoBrain',
      industry: 'Chartered Accountancy / Tax & Audit',
      geography: 'Indore, India',
      businessType: 'CA Firms',
      desiredDesignation: 'Managing Partner',
    });

    const id = imp.accounts[0].id;
    const updated = await updateTargetAccount({
      userId: USER_ID,
      accountId: id,
      updates: {
        research_status: 'VERIFIED',
        notes: 'Verified GST & audit firm in Vijay Nagar',
      },
    });
    expect(updated.research_status).toBe('VERIFIED');
    expect(updated.website).toBe('https://apextax.in/');

    const promoted = await promoteTargetAccountToContact({
      userId: USER_ID,
      accountId: id,
    });
    expect(promoted.already_existed).toBe(false);

    const dupPromote = await promoteTargetAccountToContact({
      userId: USER_ID,
      accountId: id,
    });
    expect(dupPromote.already_existed).toBe(true);

    const after = listLocalTargetAccounts(USER_ID).find((a) => a.id === id);
    expect(after?.research_status).toBe('CONTACT_LINKED');
    expect(after?.existing_connections.length).toBe(1);
    expect(after?.existing_connections[0].id).toBe(promoted.contact_id);
  });
});
