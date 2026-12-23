import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  analyzeConversationWithRulesBaseline,
  classifyWithRulesBaseline,
  generateMessageWithRulesBaseline,
} from '@/lib/ai/rules-baseline';
import { evaluateMessageQuality } from '@/lib/ai/message-quality-gate';
import {
  createSignedLocalSessionToken,
  verifySignedLocalSessionToken,
} from '@/lib/auth';
import { parseLinkedInOrGenericCsv } from '@/lib/csv-import';
import { readLocalStore, writeLocalStore } from '@/lib/db/local-adapter';
import {
  analyzeInboundConversation,
  classifyContactById,
  createContactRecord,
  generateDraftForContact,
  getDashboardData,
  getFounderCommandCentre,
  importContactsFromCsv,
  listContacts,
} from '@/lib/db/service';
import type { ContactRecord } from '@/lib/db/types';
import { assertLocalStoreAllowed } from '@/lib/env';
import { csvCell } from '@/lib/utils';

const USER_A = '00000000-0000-4000-8000-0000000000aa';
const USER_B = '00000000-0000-4000-8000-0000000000bb';
let tempStore = '';

function makeContact(overrides: Partial<ContactRecord> & { full_name: string }): ContactRecord {
  return {
    id: crypto.randomUUID(),
    user_id: USER_A,
    company_id: null,
    first_name: overrides.full_name.split(/\s+/)[0] || null,
    last_name: overrides.full_name.split(/\s+/).slice(1).join(' ') || null,
    linkedin_url: null,
    normalized_linkedin_url: null,
    email: null,
    normalized_email: null,
    current_designation: null,
    company_name: null,
    industry: null,
    location: null,
    professional_background: null,
    seniority: null,
    relevant_experience: null,
    decision_making_authority: null,
    business_category: null,
    potential_business_relevance: null,
    relationship_context: null,
    connected_on: null,
    last_interaction_date: null,
    existing_conversation_notes: null,
    workflow_status: 'NEW',
    data_source: 'manual',
    field_provenance: {},
    tags: [],
    is_investor: false,
    is_duplicate: false,
    duplicate_of_id: null,
    meeting_scheduled: false,
    deal_value_inr: null,
    raw_import_data: null,
    archived_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  tempStore = path.join(os.tmpdir(), `nri-audit-${Date.now()}-${Math.random()}.json`);
  process.env.NRI_LOCAL_STORE_PATH = tempStore;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.VERCEL;
  process.env.NRI_ADMIN_PASSCODE = 'test-passcode-strong-123';
});

afterEach(() => {
  if (tempStore && fs.existsSync(tempStore)) fs.unlinkSync(tempStore);
  delete process.env.NRI_ADMIN_PASSCODE;
  delete process.env.VERCEL;
});

describe('PHASE 2 — Security, Auth Signing, Isolation & Production Guard', () => {
  it('rejects forged static "authenticated" cookie and accepts valid HMAC token', () => {
    expect(verifySignedLocalSessionToken('authenticated')).toBe(false);
    expect(verifySignedLocalSessionToken('foo.bar')).toBe(false);
    const valid = createSignedLocalSessionToken();
    expect(verifySignedLocalSessionToken(valid)).toBe(true);
    expect(verifySignedLocalSessionToken(`${valid}x`)).toBe(false);
  });

  it('prevents cross-user leakage across listContacts and dashboard', () => {
    createContactRecord(USER_A, { full_name: 'Alice Private Contact', company_name: 'Alpha Clinic', current_designation: 'Clinic Owner' });
    createContactRecord(USER_B, { full_name: 'Bob Private Contact', company_name: 'Beta CA LLP', current_designation: 'Managing Partner' });
    expect(listContacts(USER_A).items.map((c) => c.full_name)).toEqual(['Alice Private Contact']);
    expect(listContacts(USER_B).items.map((c) => c.full_name)).toEqual(['Bob Private Contact']);
    expect(getDashboardData(USER_A).metrics.total_imported_contacts).toBe(1);
    expect(getDashboardData(USER_B).metrics.total_imported_contacts).toBe(1);
  });

  it('escapes formula injection including leading whitespace in CSV exports', () => {
    expect(csvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(csvCell('  =1+1')).toBe('"\'  =1+1"');
    expect(csvCell('+919999999999')).toBe('"\'+919999999999"');
  });

  it('blocks silent local JSON persistence on Vercel serverless production', () => {
    process.env.VERCEL = '1';
    expect(() => assertLocalStoreAllowed()).toThrow(/Local JSON file storage is disabled/);
  });

  it('backs up corrupt JSON file instead of silently overwriting data', () => {
    fs.writeFileSync(tempStore, '{invalid-json', 'utf-8');
    expect(() => readLocalStore()).toThrow(/could not be parsed/);
    const dir = path.dirname(tempStore);
    const backups = fs.readdirSync(dir).filter((f) => f.includes('.corrupt.'));
    expect(backups.length).toBeGreaterThanOrEqual(1);
    backups.forEach((b) => fs.unlinkSync(path.join(dir, b)));
  });
});

describe('PHASE 3 — AI Intelligence Persona Audit (24 Cases + Edge Traps)', () => {
  const cases = [
    // DOCTOR DIARY
    { name: 'Clinic Owner', c: { full_name: 'Dr. Ananya Rao', current_designation: 'Founder & Clinic Owner', company_name: 'CarePlus Clinic', industry: 'Healthcare' }, expectProd: 'Doctor Diary', maxAuth: 100, minAuth: 75 },
    { name: 'Hospital-employed doctor', c: { full_name: 'Dr. Vivek Shah', current_designation: 'Consultant Doctor at Apollo Hospital', company_name: 'Apollo Hospital', professional_background: 'Salaried hospital-employed physician' }, expectProd: 'Doctor Diary', maxAuth: 60, minAuth: 0 },
    { name: 'Hospital administrator', c: { full_name: 'Neha Verma', current_designation: 'Hospital Administrator', company_name: 'Metro Hospital' }, expectProd: 'Doctor Diary', maxAuth: 80, minAuth: 55 },
    { name: 'Healthcare consultant', c: { full_name: 'Arun Pillai', current_designation: 'Healthcare Consultant', company_name: 'MedOps Advisory' }, expectProd: 'Doctor Diary', maxAuth: 65, minAuth: 35 },
    { name: 'Medical student (must skip)', c: { full_name: 'Riya Gupta', current_designation: 'MBBS Student', company_name: 'KEM Medical College' }, expectProd: 'Not Relevant', maxAuth: 15, minAuth: 0 },
    // TAXOBRAIN
    { name: 'CA managing partner', c: { full_name: 'Rohan Kulkarni', current_designation: 'Managing Partner', company_name: 'Kulkarni & Co Chartered Accountants' }, expectProd: 'TaxoBrain', maxAuth: 100, minAuth: 75 },
    { name: 'Practicing CA', c: { full_name: 'CA Meenakshi Iyer', current_designation: 'Practicing CA & Founder', company_name: 'Iyer Tax Practice' }, expectProd: 'TaxoBrain', maxAuth: 100, minAuth: 75 },
    { name: 'CA article assistant / employee', c: { full_name: 'Karan Joshi', current_designation: 'Article Assistant', company_name: 'Deloitte India Tax' }, expectProd: 'Not Relevant', maxAuth: 15, minAuth: 0 },
    { name: 'Tax consultant', c: { full_name: 'Deepak Nair', current_designation: 'Senior Tax Consultant', company_name: 'GST Advisory LLP' }, expectProd: 'TaxoBrain', maxAuth: 70, minAuth: 30 },
    { name: 'Accounting software reseller -> Distribution', c: { full_name: 'Sanjay Agrawal', current_designation: 'Owner', company_name: 'Tally Partner & Accounting Software Reseller' }, expectCat: 'Distribution / Channel Partner', maxAuth: 100, minAuth: 70 },
    // EUDR
    { name: 'Coffee exporter', c: { full_name: 'Vikram Nair', current_designation: 'Director - Exports', company_name: 'Malabar Coffee Exports' }, expectProd: 'EUDR Compliance', maxAuth: 100, minAuth: 70 },
    { name: 'Commodity trader', c: { full_name: 'Imran Khan', current_designation: 'Managing Director', company_name: 'Global Commodity Traders' }, expectProd: 'EUDR Compliance', maxAuth: 100, minAuth: 70 },
    { name: 'Sustainability consultant', c: { full_name: 'Elena Costa', current_designation: 'Sustainability Consultant', company_name: 'GreenChain Advisory' }, expectProd: 'EUDR Compliance', maxAuth: 70, minAuth: 35 },
    { name: 'EU Importer', c: { full_name: 'Lukas Weber', current_designation: 'Head of Procurement', company_name: 'Weber Cocoa EU Importer' }, expectProd: 'EUDR Compliance', maxAuth: 90, minAuth: 55 },
    { name: 'General environmental professional (must NOT force EUDR)', c: { full_name: 'Maya Das', current_designation: 'Environmental Analyst', company_name: 'Urban Waste & Recycling NGO' }, expectProd: 'Not Relevant', maxAuth: 45, minAuth: 0 },
    // TRAPS
    { name: 'Domestic coffee cafe trap', c: { full_name: 'Kabir Sen', current_designation: 'Founder', company_name: 'Bean Street Cafe & Roastery', industry: 'Restaurants' }, expectProd: 'Not Relevant', maxAuth: 95, minAuth: 70 },
    { name: 'California "CA" location trap', c: { full_name: 'John Smith', current_designation: 'Product Manager', company_name: 'CloudApp', location: 'San Francisco, CA', professional_background: 'SaaS PM based in California' }, expectProd: 'Not Relevant', maxAuth: 60, minAuth: 30 },
    { name: 'Medical MD degree != Managing Director', c: { full_name: 'Dr. Smita Patel', current_designation: 'MD Physician, Staff', company_name: 'City Hospital' }, expectProd: 'Doctor Diary', maxAuth: 50, minAuth: 10 },
    { name: 'Insufficient blank profile', c: { full_name: 'Unknown Person' }, expectProd: 'Insufficient Information', maxAuth: 0, minAuth: 0 },
    // INVESTORS
    { name: 'Active angel investor', c: { full_name: 'Siddharth Rao', current_designation: 'Angel Investor', company_name: 'Independent' }, expectCat: 'Investor', maxAuth: 85, minAuth: 55 },
    { name: 'VC Partner', c: { full_name: 'Meera Kapoor', current_designation: 'General Partner', company_name: 'SeedBridge Venture Capital' }, expectCat: 'Investor', maxAuth: 95, minAuth: 70 },
    { name: 'VC Associate (lower authority than partner)', c: { full_name: 'Nikhil Rao', current_designation: 'Investment Associate', company_name: 'Apex VC Fund' }, expectCat: 'Investor', maxAuth: 50, minAuth: 25 },
    { name: 'Startup mentor', c: { full_name: 'Rajesh Sharma', current_designation: 'Startup Mentor', company_name: 'Founder Circle' }, expectCat: 'Incubator / Government Ecosystem', maxAuth: 80, minAuth: 55 },
    { name: 'Incubator representative', c: { full_name: 'Pooja Menon', current_designation: 'Program Manager', company_name: 'T-Hub Incubator' }, expectCat: 'Incubator / Government Ecosystem', maxAuth: 65, minAuth: 35 },
    { name: 'Strategic corporate investor', c: { full_name: 'Arvind Menon', current_designation: 'Head of CVC', company_name: 'Strategic Corporate Investor Group' }, expectCat: 'Investor', maxAuth: 85, minAuth: 55 },
  ];

  for (const tc of cases) {
    it(`classifies persona accurately: ${tc.name}`, () => {
      const res = classifyWithRulesBaseline(makeContact(tc.c));
      if ('expectProd' in tc && tc.expectProd) {
        expect(res.recommended_product).toBe(tc.expectProd);
      }
      if ('expectCat' in tc && tc.expectCat) {
        expect(res.categories.some((cat) => cat.category === tc.expectCat)).toBe(true);
      }
      expect(res.scores.decision_making_authority).toBeGreaterThanOrEqual(tc.minAuth);
      expect(res.scores.decision_making_authority).toBeLessThanOrEqual(tc.maxAuth);
      if (res.investor_assessment) {
        expect(res.investor_assessment.typical_cheque_size_verified).toBeNull();
      }
    });
  }
});

describe('PHASE 4 — 50-Scenario Message Quality Evaluation & Quality Gate', () => {
  it('passes quality gate across 50 generated outreach scenarios (all verticals, languages, strategies)', () => {
    const personas = [
      { full_name: 'Dr. Kavita Rao', current_designation: 'Founder & Clinic Owner', company_name: 'CarePlus Clinic' },
      { full_name: 'Rohan Kulkarni', current_designation: 'Managing Partner', company_name: 'Kulkarni CA LLP' },
      { full_name: 'Vikram Nair', current_designation: 'Director - Exports', company_name: 'Malabar Coffee Exports' },
      { full_name: 'Meera Kapoor', current_designation: 'General Partner', company_name: 'SeedBridge Venture Capital' },
      { full_name: 'Sanjay Agrawal', current_designation: 'Owner', company_name: 'Accounting Software Reseller' },
      { full_name: 'Neha Verma', current_designation: 'Hospital Administrator', company_name: 'Metro Hospital' },
      { full_name: 'CA Deepak Nair', current_designation: 'Practicing CA', company_name: 'Nair Tax Advisory' },
      { full_name: 'Lukas Weber', current_designation: 'Procurement Head', company_name: 'EU Cocoa Importer' },
      { full_name: 'Siddharth Rao', current_designation: 'Angel Investor', company_name: 'Angel Network' },
      { full_name: 'Pooja Menon', current_designation: 'Program Manager', company_name: 'NSRCEL Incubator' },
    ];
    const strategies = ['relationship_first', 'business_opportunity', 'direct_collaboration'] as const;
    const languages = ['en', 'hinglish'] as const;
    const prefs = { founder_name: 'Founder', company_name: 'NatureXpress', signature_line: 'Founder, NatureXpress' };

    let scenarioCount = 0;
    let passedCount = 0;

    for (const p of personas) {
      const contact = makeContact(p);
      const cls = classifyWithRulesBaseline(contact);
      const score = {
        id: 's1',
        user_id: USER_A,
        contact_id: contact.id,
        ...cls.scores,
        composite_score: cls.composite_score,
        outreach_priority: cls.outreach_priority,
        recommended_product: cls.recommended_product,
        recommended_motion: cls.recommended_motion,
        score_rationale: cls.score_rationale,
        opportunity_explanation: cls.opportunity_explanation,
        confidence_notes: cls.confidence_notes,
        analysis_source: 'rules_baseline' as const,
        prompt_version: '1.0.0',
        is_latest: true,
        created_at: new Date().toISOString(),
      };
      for (const strat of strategies) {
        for (const lang of languages) {
          if (scenarioCount >= 50) break;
          const draft = generateMessageWithRulesBaseline(contact, score, prefs, lang, strat);
          const qg = evaluateMessageQuality({
            message: draft.recommended_message,
            contact,
            score,
            motion: score.recommended_motion === 'skip' ? 'nurture' : score.recommended_motion,
            previousOutbound: [],
          });
          scenarioCount += 1;
          if (qg.passed) passedCount += 1;
          expect(qg.checks.no_flattery_cliches).toBe(true);
          expect(qg.checks.no_unsupported_claims).toBe(true);
          expect(qg.checks.motion_consistent).toBe(true);
        }
      }
    }
    expect(scenarioCount).toBe(50);
    expect(passedCount).toBe(50);
  });

  it('blocks flattery, hallucinated references, wrong motion, repetition, and NOT_INTERESTED sends', () => {
    const inv = makeContact({ full_name: 'Priya Investor', is_investor: true, workflow_status: 'ANALYZED' });
    const bad = evaluateMessageQuality({
      message: 'Hope this finds you well! Loved your recent post about SaaS. Book a demo of our pricing plan today!',
      contact: inv,
      score: null,
      motion: 'investment',
      previousOutbound: [],
    });
    expect(bad.passed).toBe(false);
    expect(bad.checks.no_flattery_cliches).toBe(false);
    expect(bad.checks.no_unsupported_claims).toBe(false);
    expect(bad.checks.motion_consistent).toBe(false);

    const repeat = evaluateMessageQuality({
      message: 'Hi Priya, building NatureXpress vertical SaaS across clinics, CA firms, and EUDR compliance. Worth a quick chat?',
      contact: inv,
      score: null,
      motion: 'investment',
      previousOutbound: [
        {
          id: 'm1',
          user_id: USER_A,
          conversation_id: 'c1',
          contact_id: inv.id,
          direction: 'outbound',
          body: 'Hi Priya, building NatureXpress vertical SaaS across clinics, CA firms, and EUDR compliance. Worth a quick chat?',
          sent_at: new Date().toISOString(),
          ai_analysis: null,
          created_at: new Date().toISOString(),
        },
      ],
    });
    expect(repeat.checks.not_repetitive).toBe(false);
    expect(repeat.passed).toBe(false);
  });
});

describe('PHASE 5 — All 11 Conversation Intelligence Scenarios', () => {
  const c = makeContact({ full_name: 'Anil Sharma', current_designation: 'Managing Partner', company_name: 'Sharma CA LLP' });
  const inv = makeContact({ full_name: 'Meera VC', current_designation: 'Partner', company_name: 'VC Fund', is_investor: true });

  const cases = [
    { name: 'Positive', contact: c, text: 'Sounds good, tell me more about it.', expectInterest: 'Medium' },
    { name: 'Negative / No interest', contact: c, text: 'Not interested, please stop messaging.', expectStage: 'NOT_INTERESTED' },
    { name: 'Pricing request', contact: c, text: 'What is your pricing per user?', expectIntent: 'sales', expectInterest: 'High' },
    { name: 'Demo request', contact: c, text: 'Can we schedule a product demo next week?', expectMeeting: true, expectInterest: 'High' },
    { name: 'Proposal request', contact: c, text: 'Please share a formal proposal and commercials.', expectIntent: 'sales', expectInterest: 'High' },
    { name: 'Investor requesting traction', contact: inv, text: 'Share your pitch deck and current ARR traction metrics.', expectIntent: 'investment', expectInterest: 'High' },
    { name: 'Investor declining', contact: inv, text: 'Thanks, we are passing on this as it is outside our mandate.', expectStage: 'NOT_INTERESTED' },
    { name: 'Referral offer', contact: c, text: 'Please reach out to my partner who handles software decisions.', expectIntent: 'partnership' },
    { name: 'Polite only (must NOT inflate)', contact: c, text: 'Thanks, nice connecting!', expectInterest: 'Unknown' },
    { name: 'Follow up later', contact: c, text: 'Very busy right now, check back next quarter.', expectInterest: 'Low' },
    { name: 'Ambiguous reply', contact: c, text: 'Interesting timing.', expectInterest: 'Unknown' },
  ];

  for (const tc of cases) {
    it(`handles conversation scenario: ${tc.name}`, () => {
      const res = analyzeConversationWithRulesBaseline(tc.contact, [], tc.text);
      if ('expectInterest' in tc && tc.expectInterest) expect(res.interest_level).toBe(tc.expectInterest);
      if ('expectStage' in tc && tc.expectStage) expect(res.recommended_stage).toBe(tc.expectStage);
      if ('expectIntent' in tc && tc.expectIntent) expect(res.intent_type).toBe(tc.expectIntent);
      if ('expectMeeting' in tc && tc.expectMeeting) expect(res.meeting_intent_detected).toBe(true);
    });
  }
});

describe('PHASE 6 & 7 — CSV Stress Test + 100-Contact End-to-End Lifecycle', () => {
  it('handles Unicode, invalid URLs, invalid emails, empty rows, blank names, and preserves raw rows', () => {
    const messyCsv = `First Name,Last Name,URL,Email Address,Company,Position,Connected On
"आरव","शर्मा",javascript:alert(1),bad-email,Sharma Clinic,Clinic Owner,not-a-date
, ,https://linkedin.com/in/no-name,,NoName Co,Director,12 Jan 2025
Asha,Verma,https://linkedin.com/in/asha-1,asha1@clinic.in,Verma Clinic,Founder,12 Jan 2025
Asha,Verma,https://linkedin.com/in/asha-2,asha2@clinic.in,Verma Clinic,Founder,13 Jan 2025`;

    const res = parseLinkedInOrGenericCsv(messyCsv, 'linkedin_export');
    expect(res.invalidRecords).toHaveLength(1);
    expect(res.contacts).toHaveLength(3);
    expect(res.contacts[0].linkedin_url).toBeNull();
    expect(res.contacts[0].email).toBeNull();
    expect(res.contacts[0].review_flags.length).toBeGreaterThanOrEqual(3);
    expect(res.contacts[0].raw_import_data['First Name']).toBe('आरव');

    // Duplicate detection by name + company even with different emails!
    const imported = importContactsFromCsv(USER_A, messyCsv, { duplicateStrategy: 'skip' });
    expect(imported.imported).toBe(2);
    expect(imported.skipped_duplicates).toBe(1);
    expect(imported.invalid_count).toBe(1);
  });

  it('executes full 100-contact lifecycle with Founder Command Centre consistency', async () => {
    const rows = ['Full Name,LinkedIn URL,Company,Position,Industry,Location'];
    for (let i = 1; i <= 100; i += 1) {
      if (i <= 25) rows.push(`Dr. Clinic ${i},https://linkedin.com/in/doc-${i},Clinic ${i},Founder & Clinic Owner,Healthcare,Pune`);
      else if (i <= 50) rows.push(`CA Partner ${i},https://linkedin.com/in/ca-${i},Firm ${i} Chartered Accountants,Managing Partner,Accounting,Mumbai`);
      else if (i <= 75) rows.push(`Exporter ${i},https://linkedin.com/in/exp-${i},Coffee Exports ${i},Director - Exports,International Trade,Kochi`);
      else rows.push(`Investor ${i},https://linkedin.com/in/inv-${i},SeedBridge VC ${i},General Partner,Venture Capital,Bengaluru`);
    }
    const imp = importContactsFromCsv(USER_A, rows.join('\n'), { duplicateStrategy: 'skip' });
    expect(imp.imported).toBe(100);

    // Classify all 100
    for (const id of imp.created_ids) {
      await classifyContactById(USER_A, id);
    }

    // Generate drafts, approve, mark sent, log reply, and convert one customer
    const sampleDocId = imp.created_ids[0];
    const sampleInvId = imp.created_ids[99];
    const draft = await generateDraftForContact(USER_A, sampleDocId, { language: 'en' });
    expect(draft?.draft.is_fallback).toBe(true);
    expect(draft?.draft.quality_gate?.passed).toBe(false);
    expect(draft?.draft.quality_gate?.score).toBeLessThanOrEqual(45);
    expect(draft?.contact.workflow_status).toBe('ANALYZED');

    // Simulate reply + investor meeting
    await analyzeInboundConversation(USER_A, sampleInvId, {
      inbound_message: 'Please share your deck and let us schedule a call next week.',
    });

    // Mark doc converted paying customer
    const st = readLocalStore();
    const docRec = st.contacts.find((c) => c.id === sampleDocId)!;
    docRec.workflow_status = 'CONVERTED';
    docRec.deal_value_inr = 24000;
    writeLocalStore(st);

    const dash = getDashboardData(USER_A);
    expect(dash.metrics.total_imported_contacts).toBe(100);
    expect(dash.metrics.contacts_analyzed).toBe(100);
    expect(dash.metrics.doctor_diary_prospects).toBe(25);
    expect(dash.metrics.taxobrain_prospects).toBe(25);
    expect(dash.metrics.eudr_prospects).toBe(25);
    expect(dash.metrics.investor_prospects).toBe(25);
    expect(dash.metrics.paying_customers).toBe(1);
    expect(dash.metrics.investment_conversations).toBe(1);

    const cc = getFounderCommandCentre(USER_A);
    expect(cc.contact_today).toHaveLength(10);
    expect(cc.top_ca_taxobrain.length).toBe(5);
    expect(cc.clinic_owners.length).toBe(5);
    expect(cc.eudr_introducers.length).toBe(5);
    expect(cc.top_investors.length).toBe(5);
    expect(cc.highest_converting_product).toBe('Doctor Diary');
    expect(cc.next_three_hours.length).toBeGreaterThanOrEqual(2);
  });
});
