import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseLinkedInOrGenericCsv } from '@/lib/csv-import';
import {
  analyzeInboundConversation,
  classifyContactById,
  createContactRecord,
  generateDraftForContact,
  getDashboardData,
  importContactsFromCsv,
  listContacts,
  runDuplicateScan,
} from '@/lib/db/service';
import { normalizeEmail, normalizeLinkedInUrl } from '@/lib/utils';

const TEST_USER = '00000000-0000-4000-8000-000000000099';
let tempStore = '';

beforeEach(() => {
  tempStore = path.join(os.tmpdir(), `nri-test-${Date.now()}-${Math.random()}.json`);
  process.env.NRI_LOCAL_STORE_PATH = tempStore;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
});

afterEach(() => {
  if (tempStore && fs.existsSync(tempStore)) {
    fs.unlinkSync(tempStore);
  }
});

describe('LinkedIn CSV Import & Deduplication', () => {
  it('strips official LinkedIn Notes preamble and normalizes URLs', () => {
    const raw = `Notes:
"When exporting your connection data, you may notice that some of the email addresses are missing."

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Asha,Verma,https://linkedin.com/in/asha-verma/,,Verma Clinic,Founder & Dentist,12 Jan 2025
Rohan,Kulkarni,https://www.linkedin.com/in/rohan-kulkarni,ROHAN@CA.IN,Kulkarni LLP,Managing Partner,04 Feb 2025`;

    const parsed = parseLinkedInOrGenericCsv(raw, 'linkedin_export');
    expect(parsed.detectedFormat).toBe('linkedin_export');
    expect(parsed.contacts).toHaveLength(2);
    expect(parsed.contacts[0].linkedin_url).toBe('https://www.linkedin.com/in/asha-verma');
    expect(parsed.contacts[1].email).toBe('rohan@ca.in');
  });

  it('skips exact duplicate LinkedIn URLs on import', () => {
    const csv = `Full Name,LinkedIn URL,Company,Position
Vikram Nair,https://www.linkedin.com/in/vikram-nair,Malabar Coffee Exports,Director
Vikram Nair,https://linkedin.com/in/vikram-nair/,Malabar Coffee Exports,Director`;

    const res = importContactsFromCsv(TEST_USER, csv, { duplicateStrategy: 'skip' });
    expect(res.imported).toBe(1);
    expect(res.skipped_duplicates).toBe(1);
  });

  it('normalizes urls and emails consistently', () => {
    expect(normalizeLinkedInUrl('linkedin.com/in/Test-User/')).toBe('https://www.linkedin.com/in/test-user');
    expect(normalizeLinkedInUrl('https://evil.example/in/fake')).toBeNull();
    expect(normalizeEmail('  Founder@NatureXpress.in ')).toBe('founder@naturexpress.in');
  });
});

describe('All 4 Business Verticals Classification, Messaging, Conversation & Metrics', () => {
  it('classifies Doctor Diary, TaxoBrain, EUDR, and Investor contacts accurately without inventing cheque size', async () => {
    const doc = createContactRecord(TEST_USER, {
      full_name: 'Dr. Kavita Rao',
      current_designation: 'Founder & Clinic Owner',
      company_name: 'Rao Healthcare Clinic',
      industry: 'Hospital & Health Care',
      location: 'Bengaluru',
    }).contact;

    const ca = createContactRecord(TEST_USER, {
      full_name: 'Suresh Jain',
      current_designation: 'Managing Partner',
      company_name: 'Jain & Associates Chartered Accountants',
      industry: 'Accounting',
      location: 'Mumbai',
    }).contact;

    const eudr = createContactRecord(TEST_USER, {
      full_name: 'Marco Fernandez',
      current_designation: 'Director - Coffee Exports & Sustainability',
      company_name: 'Western Ghats Coffee Traders',
      industry: 'International Trade',
      location: 'Kochi',
    }).contact;

    const inv = createContactRecord(TEST_USER, {
      full_name: 'Priya Sethi',
      current_designation: 'Angel Investor & Venture Partner',
      company_name: 'Horizon Seed Fund',
      industry: 'Venture Capital',
      location: 'Delhi NCR',
    }).contact;

    const rDoc = await classifyContactById(TEST_USER, doc.id);
    const rCa = await classifyContactById(TEST_USER, ca.id);
    const rEudr = await classifyContactById(TEST_USER, eudr.id);
    const rInv = await classifyContactById(TEST_USER, inv.id);

    expect(rDoc?.contact.latest_score?.recommended_product).toBe('Doctor Diary');
    expect(rCa?.contact.latest_score?.recommended_product).toBe('TaxoBrain');
    expect(rEudr?.contact.latest_score?.recommended_product).toBe('EUDR Compliance');
    expect(rInv?.contact.is_investor).toBe(true);
    expect(rInv?.contact.investor_profile?.typical_cheque_size).toBeNull();
    expect(rInv?.contact.investor_profile?.cheque_size_verified).toBe(false);

    // Message generation (English + Hinglish)
    const msgEn = await generateDraftForContact(TEST_USER, ca.id, { language: 'en' });
    const msgInv = await generateDraftForContact(TEST_USER, inv.id, { language: 'hinglish' });
    expect(msgEn?.draft.strategies.relationship_first.length).toBeGreaterThan(20);
    expect(msgEn?.draft.strategies.business_opportunity.length).toBeGreaterThan(20);
    expect(msgEn?.draft.strategies.direct_collaboration.length).toBeGreaterThan(20);
    expect(msgEn?.draft.is_fallback).toBe(true);
    expect(msgEn?.draft.quality_gate?.passed).toBe(false);
    expect(msgEn?.draft.quality_gate?.score).toBeLessThanOrEqual(45);
    expect(msgEn?.contact.workflow_status).toBe('ANALYZED');
    expect(msgInv?.draft.motion).toBe('investment');

    // Conversation intelligence (multi-turn reply with meeting intent)
    const conv = await analyzeInboundConversation(TEST_USER, inv.id, {
      inbound_message: 'Interesting thesis. Can you share a brief deck and let us schedule a quick call next week?',
    });
    expect(conv?.analysis.intent_type).toBe('investment');
    expect(conv?.analysis.meeting_intent_detected).toBe(true);
    expect(conv?.contact.meeting_scheduled).toBe(true);

    // Dashboard metrics separate prepared vs sent vs paying customers vs investor convos
    const dash = getDashboardData(TEST_USER);
    expect(dash.metrics.total_imported_contacts).toBe(4);
    expect(dash.metrics.contacts_analyzed).toBe(4);
    expect(dash.metrics.doctor_diary_prospects).toBe(1);
    expect(dash.metrics.taxobrain_prospects).toBe(1);
    expect(dash.metrics.eudr_prospects).toBe(1);
    expect(dash.metrics.investor_prospects).toBe(1);
    // Fallback drafts fail the quality gate (approval_status: REJECTED), so 0 drafts are awaiting review.
    expect(dash.metrics.messages_prepared).toBe(0);
    expect(dash.metrics.messages_manually_sent).toBe(0); // Not yet confirmed sent
    expect(dash.metrics.paying_customers).toBe(0);
    expect(dash.metrics.investment_conversations).toBe(1);

    // Search + duplicate scan
    const searchRes = listContacts(TEST_USER, { search: 'TaxoBrain' });
    expect(searchRes.total).toBe(1);
    const dupScan = runDuplicateScan(TEST_USER);
    expect(dupScan.total_duplicates).toBe(0);
  });
});
