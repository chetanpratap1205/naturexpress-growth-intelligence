import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { enrichConversationOutput } from '@/lib/ai/phase2-enrichment';
import {
  enqueueLocalJobs,
  getLocalAutomationSettings,
  processLocalQueueBatch,
  retryFailedLocalJobs,
  updateLocalAutomationSettings,
} from '@/lib/automation/queue';
import {
  analyzeInboundConversation,
  getDashboardData,
  importContactsFromCsv,
  listContacts,
} from '@/lib/db/service';
import { readLocalStore, writeLocalStore } from '@/lib/db/local-adapter';
import { matchAccountAgainstContacts } from '@/lib/discovery/service';
import { computeDailyTopOpportunities } from '@/lib/priority-engine';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nri-phase2-'));
const STORE_PATH = path.join(TMP_DIR, 'store.json');
const USER_ID = '00000000-0000-4000-8000-000000000099';

function build100ContactCsv(): string {
  const rows: string[] = [
    'First Name,Last Name,URL,Email Address,Company,Position,Industry,Location,Connected On,Notes',
  ];

  // 20 Doctors / Clinic Owners
  for (let i = 1; i <= 20; i++) {
    rows.push(
      `Dr${i},Patel,https://linkedin.com/in/dr-patel-${i},dr${i}@clinic.in,CareClinic ${i},Founder & Medical Director,Hospital & Health Care,Pune India,2024-01-10,Runs independent outpatient clinic`,
    );
  }
  // 15 CA Partners (Decision Makers)
  for (let i = 1; i <= 15; i++) {
    rows.push(
      `CA${i},Sharma,https://linkedin.com/in/ca-partner-${i},ca${i}@firm.in,Sharma & Co ${i},Managing Partner,Accounting,Indore India,2024-03-15,SME tax and audit partner`,
    );
  }
  // 10 CA Employees / Articles (Low DM authority)
  for (let i = 1; i <= 10; i++) {
    rows.push(
      `Emp${i},Verma,https://linkedin.com/in/ca-emp-${i},,BigAudit ${i},Article Assistant,Accounting,Mumbai India,2025-01-01,Junior associate`,
    );
  }
  // 20 Agri Exporters (EUDR)
  for (let i = 1; i <= 20; i++) {
    rows.push(
      `Exp${i},Nair,https://linkedin.com/in/exporter-${i},exp${i}@exports.in,Malabar Exports ${i},Director - Exports,International Trade and Development,Kochi India,2024-06-20,Coffee and cocoa exports to Germany`,
    );
  }
  // 15 Investors
  for (let i = 1; i <= 15; i++) {
    rows.push(
      `Inv${i},Kapoor,https://linkedin.com/in/investor-${i},inv${i}@fund.vc,SeedBridge VC ${i},Partner,Venture Capital & Private Equity,Bengaluru India,2023-11-12,B2B SaaS investor`,
    );
  }
  // 15 Unrelated professionals
  for (let i = 1; i <= 15; i++) {
    rows.push(
      `Other${i},Rao,https://linkedin.com/in/other-${i},,Bakery ${i},Pastry Chef,Food & Beverages,Delhi India,2024-08-05,Artisanal bakery`,
    );
  }
  // 5 Insufficient-info rows
  for (let i = 1; i <= 5; i++) {
    rows.push(
      `Minimal${i},User,https://linkedin.com/in/minimal-${i},,,,,,,`,
    );
  }
  // 3 Intentional duplicates
  rows.push(
    `Dr1,Patel,https://linkedin.com/in/dr-patel-1,dr1@clinic.in,CareClinic 1,Founder & Medical Director,Hospital & Health Care,Pune India,2024-01-10,Duplicate`,
    `CA1,Sharma,https://linkedin.com/in/ca-partner-1,ca1@firm.in,Sharma & Co 1,Managing Partner,Accounting,Indore India,2024-03-15,Duplicate`,
    `Exp1,Nair,https://linkedin.com/in/exporter-1,exp1@exports.in,Malabar Exports 1,Director - Exports,International Trade and Development,Kochi India,2024-06-20,Duplicate`,
  );

  return rows.join('\n');
}

describe('NRI Phase 2 — Full System Verification', () => {
  beforeEach(() => {
    process.env.NRI_LOCAL_STORE_PATH = STORE_PATH;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  });

  afterAll(() => {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  });

  it('prevents polite-only replies from being marked as buying intent', () => {
    const out = enrichConversationOutput('Thanks for connecting!', {
      summary: 'Contact thanked founder for connecting.',
      interest_level: 'High',
      intent_type: 'sales',
      objections: [],
      recommended_next_action: 'Book a demo call',
      recommended_stage: 'QUALIFIED',
      recommended_reply: 'Glad to connect!',
      follow_up_in_days: 7,
      meeting_intent_detected: false,
    });
    expect(out.polite_only_warning).toBe(true);
    expect(out.response_category).toBe('Ambiguous response');
    expect(out.interest_level).toBe('Low');
    expect(out.recommended_stage).toBe('REPLIED');
    expect(out.what_not_to_say && out.what_not_to_say.length).toBeGreaterThan(0);
  });

  it('classifies all key conversation response categories accurately', () => {
    const pricing = enrichConversationOutput('What is the pricing per clinic per month?', {
      summary: 'Asked pricing',
      interest_level: 'Medium',
      intent_type: 'sales',
      objections: [],
      recommended_next_action: 'Share pricing range',
      recommended_stage: 'QUALIFIED',
      recommended_reply: 'Happy to share.',
      follow_up_in_days: 1,
      meeting_intent_detected: false,
    });
    expect(pricing.response_category).toBe('Pricing question');

    const demo = enrichConversationOutput('Can you show me a quick demo next Tuesday?', {
      summary: 'Requested demo',
      interest_level: 'High',
      intent_type: 'sales',
      objections: [],
      recommended_next_action: 'Schedule demo',
      recommended_stage: 'QUALIFIED',
      recommended_reply: 'Sure!',
      follow_up_in_days: 0,
      meeting_intent_detected: true,
    });
    expect(demo.response_category).toBe('Demo request');
  });

  it('runs durable 100-contact lifecycle with dedupe, queue idempotency, pause/resume, 5-product matches, priority ranking, and discovery match', async () => {
    const csv = build100ContactCsv();
    const summary = importContactsFromCsv(USER_ID, csv, {
      source: 'linkedin_export',
      duplicateStrategy: 'skip',
    });

    expect(summary.imported).toBe(100);
    expect(summary.skipped_duplicates).toBe(3);

    // Enqueue 100 contacts for background analysis + verify idempotency prevents duplicate jobs
    const q1 = enqueueLocalJobs(
      USER_ID,
      summary.created_ids.map((id) => ({ contact_id: id, job_type: 'analyze_contact' as const, priority: 60 })),
    );
    expect(q1.enqueued).toBe(100);

    const q2 = enqueueLocalJobs(
      USER_ID,
      summary.created_ids.map((id) => ({ contact_id: id, job_type: 'analyze_contact' as const, priority: 60 })),
    );
    expect(q2.enqueued).toBe(0);
    expect(q2.skipped_existing).toBe(100);

    // Pause blocks processing unless forced
    updateLocalAutomationSettings(USER_ID, { is_paused: true, batch_size: 25, concurrency: 5 });
    const pausedRes = await processLocalQueueBatch(USER_ID);
    expect(pausedRes.processed).toBe(0);
    expect(pausedRes.skipped_reason).toMatch(/paused/i);

    // Resume & process all 100 contacts in controlled batches
    updateLocalAutomationSettings(USER_ID, { is_paused: false, strict_ai_mode: false, batch_size: 25, concurrency: 5 });
    let totalProcessed = 0;
    for (let round = 0; round < 10; round++) {
      const r = await processLocalQueueBatch(USER_ID, { limit: 25 });
      if (r.processed === 0) break;
      totalProcessed += r.processed;
    }
    expect(totalProcessed).toBeGreaterThanOrEqual(100);

    const list = listContacts(USER_ID, { page: 1, pageSize: 200 });
    expect(list.total).toBe(100);

    // Verify 5-product matches populated and insufficient-info gated
    const dr = list.items.find((c) => c.full_name === 'Dr1 Patel');
    expect(dr?.latest_score?.product_matches?.length).toBe(5);
    expect(dr?.latest_score?.recommended_product).toBe('Doctor Diary');
    expect(dr?.processing_status).toBe('READY_FOR_REVIEW');

    const caPartner = list.items.find((c) => c.full_name === 'CA1 Sharma');
    expect(caPartner?.latest_score?.recommended_product).toBe('TaxoBrain');
    expect((caPartner?.latest_score?.decision_making_authority || 0)).toBeGreaterThan(
      list.items.find((c) => c.full_name === 'Emp1 Verma')?.latest_score?.decision_making_authority || 0,
    );

    const exp = list.items.find((c) => c.full_name === 'Exp1 Nair');
    expect(exp?.latest_score?.recommended_product).toBe('EUDR Compliance');

    const minimal = list.items.find((c) => c.full_name === 'Minimal1 User');
    expect(minimal?.latest_score?.insufficient_info).toBe(true);
    expect(minimal?.latest_score?.recommended_motion).toBe('skip');

    // Verify conversation intelligence + follow-up creation
    const replyRes = await analyzeInboundConversation(USER_ID, caPartner!.id, {
      inbound_message: 'Interested — can you share pricing and schedule a demo next week?',
    });
    expect(replyRes?.analysis.response_category).toBeDefined();

    // Verify Daily Priority Engine surfaces warm replied CA Partner at or near the very top
    const state = readLocalStore();
    const topOpps = computeDailyTopOpportunities({
      contacts: listContacts(USER_ID, { page: 1, pageSize: 200 }).items,
      conversations: state.conversations,
      limit: 10,
    });
    expect(topOpps.length).toBe(10);
    expect(topOpps[0].contact_id).toBe(caPartner!.id);
    expect(topOpps[0].evidence_tags.some((t) => /reply/i.test(t))).toBe(true);

    // Verify Target Account Discovery matching finds existing connection at Sharma & Co 1
    const matched = matchAccountAgainstContacts(
      {
        id: 'acct-1',
        user_id: USER_ID,
        company_name: 'Sharma & Co 1',
        normalized_name: 'sharma co 1',
        product_focus: 'TaxoBrain',
        industry: 'Accounting',
        geography: 'Indore',
        business_type: 'CA Firm',
        desired_designation: 'Managing Partner',
        website: null,
        public_contact_info: null,
        target_roles: [],
        source_type: 'user_supplied',
        source_url: null,
        sourced_facts: {},
        inferred_notes: {},
        unverified_gaps: [],
        existing_contact_ids: [],
        research_status: 'IDENTIFIED',
        confidence: 'Medium',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      state.contacts,
    );
    expect(matched.existing_connections.length).toBe(1);
    expect(matched.existing_connections[0].full_name).toBe('CA1 Sharma');

    // Verify Failure Recovery (simulate failed job -> retry resets cleanly to PENDING)
    const s2 = readLocalStore();
    s2.processing_jobs[0].status = 'DEAD_LETTER';
    s2.processing_jobs[0].attempts = 3;
    writeLocalStore(s2);
    const retried = retryFailedLocalJobs(USER_ID);
    expect(retried).toBe(1);
    expect(readLocalStore().processing_jobs[0].status).toBe('PENDING');

    // Verify dashboard metrics consistency
    const dash = getDashboardData(USER_ID);
    expect(dash.metrics.total_imported_contacts).toBe(100);
    expect(dash.metrics.contacts_analyzed).toBe(100);
    expect(dash.metrics.doctor_diary_prospects).toBe(20);
    expect(dash.metrics.eudr_prospects).toBe(20);
    expect(dash.metrics.investor_prospects).toBe(15);
    expect(getLocalAutomationSettings(USER_ID).last_run_at).toBeTruthy();
  }, 60_000);
});
