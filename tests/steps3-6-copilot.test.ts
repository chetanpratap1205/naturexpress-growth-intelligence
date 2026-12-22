import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as cronGet } from '@/app/api/cron/process-queue/route';
import { runContactPublicResearch } from '@/lib/ai/engine';
import {
  enqueueLocalJobs,
  processLocalQueueBatch,
  updateLocalAutomationSettings,
} from '@/lib/automation/queue';
import {
  createAndLaunchCampaign,
  listLocalCampaigns,
  updateCampaignStatus,
} from '@/lib/campaigns/service';
import { readLocalStore, writeLocalStore } from '@/lib/db/local-adapter';
import { importContactsFromCsv } from '@/lib/db/service';
import { listLocalContactResearch, researchAndSaveContact } from '@/lib/research/service';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nri-s36-'));
const STORE_PATH = path.join(TMP_DIR, 'store.json');
const USER_ID = '00000000-0000-4000-8000-000000000306';

describe('Steps 3–6 — Cron Auth, Selective Research, Campaigns & Funnel Metrics', () => {
  beforeEach(() => {
    process.env.NRI_LOCAL_STORE_PATH = STORE_PATH;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.CRON_SECRET;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  });

  afterAll(() => {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  });

  it('Step 3: cron endpoint fails closed when CRON_SECRET is missing or mismatched', async () => {
    const req1 = new NextRequest('http://localhost:3000/api/cron/process-queue');
    const res1 = await cronGet(req1);
    expect(res1.status).toBe(503);

    process.env.CRON_SECRET = 'super-secret-cron-token-123';
    const req2 = new NextRequest('http://localhost:3000/api/cron/process-queue', {
      headers: { authorization: 'Bearer wrong-token' },
    });
    const res2 = await cronGet(req2);
    expect(res2.status).toBe(401);

    // Valid token but missing service role key returns 503 with clear error
    const req3 = new NextRequest('http://localhost:3000/api/cron/process-queue', {
      headers: { authorization: 'Bearer super-secret-cron-token-123' },
    });
    const res3 = await cronGet(req3);
    expect(res3.status).toBe(503);
    const body3 = await res3.json();
    expect(body3.error).toMatch(/SUPABASE_SERVICE_ROLE_KEY/i);
  });

  it('Step 5: research never fabricates web facts and never overwrites CSV-verified fields', async () => {
    const csv = [
      'First Name,Last Name,URL,Email Address,Company,Position,Industry,Location',
      'CA1,Mehta,https://linkedin.com/in/ca-mehta,ca1@mehta.in,Mehta Associates,Managing Partner,Accounting,Indore India',
      'Minimal,Only,https://linkedin.com/in/minimal-only,,,,,',
    ].join('\n');
    const imp = importContactsFromCsv(USER_ID, csv);
    const [caId, minimalId] = imp.created_ids;

    const minContact = readLocalStore().contacts.find((c) => c.id === minimalId)!;
    const minRes = await runContactPublicResearch({ contact: minContact });
    expect(minRes.data.insufficient_info).toBe(true);
    expect(minRes.data.findings).toHaveLength(0);

    const saved = await researchAndSaveContact({
      userId: USER_ID,
      contactId: caId,
      productFocus: 'TaxoBrain',
      userSuppliedNotes: '12-partner audit & GST practice serving SME manufacturers.',
    });
    expect(saved.record.confidence_level).toBe('Low'); // honestly Low without live web grounding
    expect(saved.record.findings.some((f) => f.source_type === 'user_supplied')).toBe(true);
    expect(listLocalContactResearch(USER_ID, caId)).toHaveLength(1);

    // Verified CSV fields remain untouched
    const afterContact = readLocalStore().contacts.find((c) => c.id === caId)!;
    expect(afterContact.company_name).toBe('Mehta Associates');
    expect(afterContact.current_designation).toBe('Managing Partner');
    expect(afterContact.last_researched_at).toBeTruthy();

    // Queue handles research_contact cleanly
    enqueueLocalJobs(USER_ID, [
      { contact_id: caId, job_type: 'research_contact', priority: 75, version_tag: 'q-test' },
    ]);
    updateLocalAutomationSettings(USER_ID, { strict_ai_mode: false, auto_draft_high_priority: false });
    const qRun = await processLocalQueueBatch(USER_ID, { limit: 5 });
    expect(qRun.processed).toBe(1);
    expect(qRun.succeeded).toBe(1);
  });

  it('Step 6: pilot campaign excludes ineligible contacts and computes honest funnel metrics', async () => {
    const csv = [
      'First Name,Last Name,URL,Email Address,Company,Position,Industry,Location',
      'CA1,Partner,https://linkedin.com/in/ca-p1,p1@f.in,Firm 1,Managing Partner,Accounting,Indore India',
      'CA2,Partner,https://linkedin.com/in/ca-p2,p2@f.in,Firm 2,Managing Partner,Accounting,Pune India',
      'CA3,Declined,https://linkedin.com/in/ca-p3,p3@f.in,Firm 3,Managing Partner,Accounting,Mumbai India',
      'Dr1,Clinic,https://linkedin.com/in/dr-c1,d1@c.in,Clinic 1,Founder & Doctor,Healthcare,Pune India',
    ].join('\n');
    const imp = importContactsFromCsv(USER_ID, csv);
    const [ca1, ca2, ca3] = imp.created_ids;

    // Mark CA3 as NOT_INTERESTED and CA2 as CONVERTED with deal revenue
    const s = readLocalStore();
    const c3 = s.contacts.find((c) => c.id === ca3)!;
    c3.workflow_status = 'NOT_INTERESTED';
    const c2 = s.contacts.find((c) => c.id === ca2)!;
    c2.workflow_status = 'CONVERTED';
    c2.deal_value_inr = 48000;
    writeLocalStore(s);

    const launch = await createAndLaunchCampaign({
      userId: USER_ID,
      name: 'TaxoBrain Pilot 1',
      productFocus: 'TaxoBrain',
      minScoreThreshold: 40,
      dailyResearchLimit: 5,
      dailyDraftLimit: 25,
    });

    // Only CA1 should be selected (CA2 converted, CA3 not interested, Dr1 wrong vertical)
    expect(launch.selected_count).toBe(1);
    expect(launch.campaign.selected_contact_ids).toEqual([ca1]);
    expect(launch.enqueued_analyze).toBe(1);

    // Manually attach CA2 to verify revenue & sample_size_warning calculation
    const s2 = readLocalStore();
    const camp = s2.campaigns.find((c) => c.id === launch.campaign.id)!;
    camp.selected_contact_ids = [ca1, ca2];
    writeLocalStore(s2);

    const list = listLocalCampaigns(USER_ID);
    expect(list).toHaveLength(1);
    expect(list[0].metrics.selected_contacts).toBe(2);
    expect(list[0].metrics.converted).toBe(1);
    expect(list[0].metrics.revenue_inr).toBe(48000);
    expect(list[0].metrics.sample_size_warning).toMatch(/low sample size/i);

    const paused = await updateCampaignStatus({
      userId: USER_ID,
      campaignId: launch.campaign.id,
      status: 'PAUSED',
    });
    expect(paused?.status).toBe('PAUSED');
  });
});
