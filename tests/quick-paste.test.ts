import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  extractProfileDeterministic,
  stripLinkedInChrome,
} from '@/lib/ai/linkedin-paste-cleaner';
import { getProductBrainPromptBlock, PRODUCT_BRAIN } from '@/lib/ai/product-brain';
import { PROMPT_REGISTRY, getCombinedClassificationPrompt } from '@/lib/ai/prompts';
import { evaluateMessageQuality } from '@/lib/ai/message-quality-gate';
import { parseLinkedInOrGenericCsv } from '@/lib/csv-import';
import { readLocalStore } from '@/lib/db/local-adapter';
import { createContactRecord, importContactsFromCsv } from '@/lib/db/service';
import { runQuickPastePipeline } from '@/lib/quick-paste/service';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nri-qp-'));
const STORE_PATH = path.join(TMP_DIR, 'store.json');
const USER_ID = '00000000-0000-4000-8000-000000000901';

const EUDR_PROFILE_RAW = `Skip to main content
Home
My Network
Jobs
Messaging
Notifications
Me
Try Premium for ₹0
Vikram Nair
· 1st
He/Him
Director - Exports & Sustainability at Malabar Origin Coffee Exports
Kochi, Kerala, India
Contact info
500+ connections
Message
More
About
Leading European export operations and farm-level traceability for Malabar Origin Coffee Exports. We ship specialty arabica coffee lots to Germany and Netherlands.
Experience
Director - Exports & Sustainability
Malabar Origin Coffee Exports · Full-time
Apr 2019 - Present · 7 yrs
Kochi, Kerala, India
Export Operations Manager
South Coast Agri Trade
Jun 2015 - Mar 2019
More profiles for you
Random Stranger
Software Intern at Nowhere Corp
Connect
People also viewed
Another Stranger
Marketing Analyst`;

const EUDR_POSTS_RAW = `Vikram Nair
1w
Just wrapped farm-plot verification across 180 smallholder coffee estates in Wayanad. Collecting clean GPS polygon boundaries before EU shipments is the real bottleneck ahead of the December 30 EUDR deadline.
42 reactions
Like
Comment
Repost
Send`;

const CA_PROFILE_RAW = `Rohan Kulkarni
· 1st
Managing Partner at Kulkarni & Associates CA | GST & Direct Tax
Mumbai, Maharashtra, India
500+ connections
About
Chartered Accountant (ICAI) leading a 28-member multi-partner CA firm advising SMEs on GST reconciliations, taxation, and statutory audits.
Experience
Managing Partner
Kulkarni & Associates CA · Full-time
Jan 2014 - Present · 12 yrs
Mumbai, Maharashtra, India
People also viewed
Unrelated Person
Intern at Random`;

const SEARCH_RESULTS_RAW = `Home
My Network
Jobs
Results for "CA Partner"
Person One
· 2nd
Connect
Person Two
· 2nd
Connect
Person Three
· 3rd+
Connect
Person Four
· 2nd
Connect
Person Five
· 3rd+
Connect`;

describe('Quick Paste — LinkedIn Cleaner, Deterministic Extractor & Pipeline', () => {
  beforeEach(() => {
    process.env.NRI_LOCAL_STORE_PATH = STORE_PATH;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  });

  afterAll(() => {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  });

  it('strips LinkedIn nav chrome and truncates sidebar ("More profiles for you" / "People also viewed")', () => {
    const cleaned = stripLinkedInChrome(EUDR_PROFILE_RAW);
    expect(cleaned.truncated_sidebar).toBe(true);
    expect(cleaned.removed_lines).toBeGreaterThan(8);
    expect(cleaned.cleaned_text).toContain('Vikram Nair');
    expect(cleaned.cleaned_text).toContain('Malabar Origin Coffee Exports');
    expect(cleaned.cleaned_text).not.toContain('Random Stranger');
    expect(cleaned.cleaned_text).not.toContain('Another Stranger');
    expect(cleaned.cleaned_text).not.toContain('Try Premium');
    expect(cleaned.detected_sections).toContain('about');
    expect(cleaned.detected_sections).toContain('experience');
  });

  it('detects when user pasted a LinkedIn search results page instead of a single profile', () => {
    const cleaned = stripLinkedInChrome(SEARCH_RESULTS_RAW);
    expect(cleaned.looks_like_search_results).toBe(true);
  });

  it('extracts EUDR exporter role, company, experience, industry, and verified post hooks', () => {
    const cleanedProfile = stripLinkedInChrome(EUDR_PROFILE_RAW);
    const cleanedPosts = stripLinkedInChrome(EUDR_POSTS_RAW);
    const extracted = extractProfileDeterministic({ cleanedProfile, cleanedPosts });

    expect(extracted.full_name).toBe('Vikram Nair');
    expect(extracted.current_designation).toContain('Director - Exports');
    expect(extracted.company_name).toBe('Malabar Origin Coffee Exports');
    expect(extracted.location).toContain('Kochi');
    expect(extracted.industry).toContain('Agriculture');
    expect(extracted.relevant_experience).toContain('Malabar Origin Coffee Exports');
    expect(extracted.recent_posts.length).toBeGreaterThanOrEqual(1);
    expect(extracted.recent_posts[0].date_label).toBe('1w');
    expect(extracted.post_hooks.length).toBeGreaterThanOrEqual(1);
    expect(extracted.extraction_confidence).toBe('High');
    expect(extracted.source_warnings.some((w) => /sidebar/i.test(w))).toBe(true);
  });

  it('runs end-to-end Quick Paste pipeline for a new contact: extract -> classify -> draft -> log', async () => {
    const result = await runQuickPastePipeline({
      userId: USER_ID,
      input: {
        raw_profile_text: EUDR_PROFILE_RAW,
        raw_posts_text: EUDR_POSTS_RAW,
        explicit_linkedin_url: 'https://www.linkedin.com/in/vikram-nair-eudr/',
        language: 'en',
        focus_angle: 'EUDR mandatory application hits Dec 30, 2026.',
      },
    });

    expect(result.matched_existing).toBe(false);
    expect(result.contact.full_name).toBe('Vikram Nair');
    expect(result.contact.company_name).toBe('Malabar Origin Coffee Exports');
    expect(result.contact.existing_conversation_notes).toContain('[Verified Pasted Posts]');
    expect(result.contact.latest_score?.recommended_product).toContain('EUDR');
    expect(result.contact.active_draft?.recommended_message.length).toBeGreaterThan(40);
    expect(result.contact.active_draft?.strategies.relationship_first.length).toBeGreaterThan(20);
    expect(result.contact.active_draft?.strategies.business_opportunity.length).toBeGreaterThan(20);
    expect(result.contact.active_draft?.strategies.direct_collaboration.length).toBeGreaterThan(20);

    const store = readLocalStore();
    expect(store.contacts.length).toBe(1);
    expect(store.ai_analysis_logs.some((l) => l.operation === 'extract_linkedin_profile')).toBe(true);
    expect(store.outreach_activities.some((a) => a.activity_type === 'quick_paste_processed')).toBe(true);
  });

  it('auto-merges into a bare Dec 2026 4-column Connections.csv contact without duplicating', async () => {
    // Dec 20, 2026 slimmed-down LinkedIn export format
    const slimCsv = `First Name,Last Name,URL,Connected On
Rohan,Kulkarni,https://www.linkedin.com/in/rohan-kulkarni-ca,15 Dec 2026`;
    await importContactsFromCsv(USER_ID, slimCsv);

    const before = readLocalStore().contacts;
    expect(before.length).toBe(1);
    expect(before[0].company_name).toBeNull();
    expect(before[0].current_designation).toBeNull();

    const result = await runQuickPastePipeline({
      userId: USER_ID,
      input: {
        raw_profile_text: CA_PROFILE_RAW,
        explicit_linkedin_url: 'https://www.linkedin.com/in/rohan-kulkarni-ca/',
        language: 'en',
      },
    });

    expect(result.matched_existing).toBe(true);
    expect(result.contact.id).toBe(before[0].id);
    expect(result.contact.connected_on).toBe(before[0].connected_on);
    expect(result.contact.current_designation).toBe('Managing Partner');
    expect(result.contact.company_name).toBe('Kulkarni & Associates CA');
    expect(result.contact.latest_score?.recommended_product).toContain('TaxoBrain');
    expect(result.contact.active_draft?.recommended_message.length).toBeGreaterThan(30);

    const after = readLocalStore().contacts;
    expect(after.length).toBe(1);
  });

  it('preserves existing verified email when enriching by explicit contact_id', async () => {
    const created = createContactRecord(USER_ID, {
      full_name: 'Rohan Kulkarni',
      email: 'rohan@kulkarnica.example',
      linkedin_url: 'https://www.linkedin.com/in/rohan-kulkarni-ca',
      data_source: 'linkedin_export',
    });

    const result = await runQuickPastePipeline({
      userId: USER_ID,
      input: {
        contact_id: created.contact.id,
        raw_profile_text: CA_PROFILE_RAW,
      },
    });

    expect(result.matched_existing).toBe(true);
    expect(result.contact.email).toBe('rohan@kulkarnica.example');
    expect(result.contact.company_name).toBe('Kulkarni & Associates CA');
  });

  it('skips drafting when skip_draft_if_low_signal is true and paste looks like search results', async () => {
    const result = await runQuickPastePipeline({
      userId: USER_ID,
      input: {
        raw_profile_text: SEARCH_RESULTS_RAW,
        explicit_name: 'Test Contact',
        skip_draft_if_low_signal: true,
      },
    });

    expect(result.cleaned_stats.looks_like_search_results).toBe(true);
    expect(result.draft_skipped_reason).toBeTruthy();
    expect(result.contact.active_draft).toBeNull();
  });

  it('parses grouped multi-role Experience and inline "· 1st" / "Founder | Clinic" headline formats', () => {
    const groupedRaw = `Dr. Ananya Deshmukh (She/Her) · 1st
Founder | CarePlus Multispeciality Clinic | Healthcare Ops
Greater Bengaluru Area
About
Building patient-first clinic operations across 4 outpatient centres in Bengaluru.
Experience
CarePlus Multispeciality Clinic
Full-time · 6 yrs 4 mos
Medical Director & Founder
Jan 2022 - Present · 4 yrs 11 mos
Lead Physician
Sep 2020 - Dec 2021 · 1 yr 4 mos`;

    const cleanedProfile = stripLinkedInChrome(groupedRaw);
    const extracted = extractProfileDeterministic({ cleanedProfile });

    expect(extracted.full_name).toBe('Dr. Ananya Deshmukh');
    expect(extracted.current_designation).toBe('Medical Director & Founder');
    expect(extracted.company_name).toBe('CarePlus Multispeciality Clinic');
    expect(extracted.location).toBe('Greater Bengaluru Area');
    expect(extracted.industry).toContain('Health');
  });

  it('protects existing LinkedIn URL and warns when wrong tab is pasted during enrichment', async () => {
    const created = createContactRecord(USER_ID, {
      full_name: 'Rohan Kulkarni',
      linkedin_url: 'https://www.linkedin.com/in/rohan-kulkarni-real',
      data_source: 'linkedin_export',
    });

    const wrongTabPaste = `${EUDR_PROFILE_RAW}\nhttps://www.linkedin.com/in/someone-else-profile`;
    const result = await runQuickPastePipeline({
      userId: USER_ID,
      input: {
        contact_id: created.contact.id,
        raw_profile_text: wrongTabPaste,
      },
    });

    expect(result.contact.linkedin_url).toBe('https://www.linkedin.com/in/rohan-kulkarni-real');
    expect(result.extracted.source_warnings.some((w) => /different linkedin url/i.test(w))).toBe(true);
  });

  it('does not claim "since we last spoke" when only [Verified Pasted Posts] exist in notes', async () => {
    const result = await runQuickPastePipeline({
      userId: USER_ID,
      input: {
        raw_profile_text: EUDR_PROFILE_RAW,
        raw_posts_text: EUDR_POSTS_RAW,
        language: 'en',
      },
    });

    const msg = result.contact.active_draft?.recommended_message || '';
    expect(msg.toLowerCase()).not.toContain('since we last spoke');

    const store = readLocalStore();
    const log = store.ai_analysis_logs.find((l) => l.operation === 'extract_linkedin_profile');
    expect(log).toBeTruthy();
    expect(log?.usage_source).toBe('estimated');
    expect(typeof log?.estimated_cost_usd).toBe('number');
  });

  it('wires code-verified Product Brain, white-label USP, DO NOT PROMISE guards & privacy rules into AI prompts', () => {
    const classPrompt = getCombinedClassificationPrompt();
    const msgPrompt = PROMPT_REGISTRY['message-generation'].systemPrompt;
    const convPrompt = PROMPT_REGISTRY['conversation-analysis'].systemPrompt;
    const brainMsg = getProductBrainPromptBlock('messaging');

    expect(PRODUCT_BRAIN['eudr-compliance'].verified_capabilities.some((c) => /Sentinel-2/i.test(c))).toBe(true);
    expect(PRODUCT_BRAIN.taxobrain.do_not_promise.some((c) => /GSTN/i.test(c))).toBe(true);
    expect(PRODUCT_BRAIN['doctor-diary'].do_not_promise.some((c) => /ABDM|ABHA/i.test(c))).toBe(true);
    expect(classPrompt).toContain('Managed White-Label');
    expect(msgPrompt).toContain('STRICT CONFIDENTIALITY');
    expect(msgPrompt).toContain('CUSTOM-BRANDED, MANAGED VERTICAL SaaS');
    expect(convPrompt).toContain('Tech Transfer');
    expect(convPrompt).toContain('₹10,00,000 for 10%');
    expect(brainMsg).toContain('₹10L pre-seed round for 10%');
  });

  it('hard-blocks customer-count leaks, unbuilt feature promises, and fake social proof in message quality gate', () => {
    const dummyContact = createContactRecord(USER_ID, {
      full_name: 'Dr. Test',
      current_designation: 'Clinic Owner',
      company_name: 'Test Clinic',
    }).contact;

    const leakCheck = evaluateMessageQuality({
      message: 'Hi Dr. Test, we currently have zero customers and no case studies, want to see Doctor Diary?',
      contact: dummyContact,
      score: null,
      motion: 'sales',
      previousOutbound: [],
    });
    expect(leakCheck.passed).toBe(false);
    expect(leakCheck.issues.some((i) => /confidential/i.test(i))).toBe(true);

    const abdmCheck = evaluateMessageQuality({
      message: 'Hi Dr. Test, our Doctor Diary platform is ABDM certified for clinics. Open to a quick call?',
      contact: dummyContact,
      score: null,
      motion: 'sales',
      previousOutbound: [],
    });
    expect(abdmCheck.passed).toBe(false);
    expect(abdmCheck.issues.some((i) => /ABDM/i.test(i))).toBe(true);

    const gstnCheck = evaluateMessageQuality({
      message: 'Hi CA Test, TaxoBrain auto-files directly to GSTN and MCA portals. Worth a chat?',
      contact: dummyContact,
      score: null,
      motion: 'sales',
      previousOutbound: [],
    });
    expect(gstnCheck.passed).toBe(false);
    expect(gstnCheck.issues.some((i) => /portal auto-filing/i.test(i))).toBe(true);

    const fakeProof = evaluateMessageQuality({
      message: 'Hi Dr. Test, 100+ clinics trust us for daily booking workflows. Open to a quick chat?',
      contact: dummyContact,
      score: null,
      motion: 'sales',
      previousOutbound: [],
    });
    expect(fakeProof.passed).toBe(false);
    expect(fakeProof.issues.some((i) => /fabricated/i.test(i))).toBe(true);
  });

  it('preserves exact calendar date in Connected On without IST off-by-one shift', () => {
    const csv = `First Name,Last Name,URL,Connected On
Priya,Mehta,https://www.linkedin.com/in/priya-mehta-test,15 Dec 2026`;
    const parsed = parseLinkedInOrGenericCsv(csv, 'linkedin_export');
    expect(parsed.contacts.length).toBe(1);
    expect(parsed.contacts[0].connected_on).toBe('2026-12-15');
  });
});
