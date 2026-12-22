import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  enqueueLocalJobs,
  processLocalQueueBatch,
  sbEnqueueJobs,
  sbProcessQueueBatch,
  updateLocalAutomationSettings,
} from '@/lib/automation/queue';
import { chunkArray, fetchAllRows } from '@/lib/db/supabase-pagination';
import { importContactsFromCsv } from '@/lib/db/service';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nri-step2-'));
const STORE_PATH = path.join(TMP_DIR, 'store.json');
const USER_ID = '00000000-0000-4000-8000-000000000202';

describe('Step 2 — 2,400-Row Scale & Queue Hardening', () => {
  beforeEach(() => {
    process.env.NRI_LOCAL_STORE_PATH = STORE_PATH;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  });

  afterAll(() => {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  });

  it('fetchAllRows paginates past PostgREST 1,000-row cap to retrieve all 2,400 rows', async () => {
    const dataset = Array.from({ length: 2400 }, (_, i) => ({ id: `row-${i}` }));
    const ranges: Array<[number, number]> = [];

    const result = await fetchAllRows<{ id: string }>(() => ({
      range: async (from: number, to: number) => {
        ranges.push([from, to]);
        return { data: dataset.slice(from, to + 1), error: null };
      },
    }));

    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(2400);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it('fetchAllRows surfaces database errors cleanly', async () => {
    const result = await fetchAllRows<{ id: string }>(() => ({
      range: async () => ({
        data: null,
        error: { code: '42P01', message: 'relation does not exist' },
      }),
    }));

    expect(result.error?.code).toBe('42P01');
    expect(result.data).toEqual([]);
  });

  it('chunkArray splits 2,400 IDs into 12 chunks of 200', () => {
    const ids = Array.from({ length: 2400 }, (_, i) => i);
    const chunks = chunkArray(ids, 200);
    expect(chunks).toHaveLength(12);
    expect(chunks.every((c) => c.length === 200)).toBe(true);
  });

  it('sbEnqueueJobs chunks large imports into 200-row upserts and contact status updates', async () => {
    const upsertSizes: number[] = [];
    const updateInSizes: number[] = [];

    const mockSupabase = {
      from: (table: string) => {
        if (table === 'processing_jobs') {
          return {
            upsert: (batch: Array<{ contact_id: string; job_type: string }>) => {
              upsertSizes.push(batch.length);
              return {
                select: async () => ({
                  data: batch.map((b, idx) => ({
                    id: `job-${upsertSizes.length}-${idx}`,
                    contact_id: b.contact_id,
                    job_type: b.job_type,
                  })),
                  error: null,
                }),
              };
            },
          };
        }
        if (table === 'contacts') {
          return {
            update: () => ({
              eq: () => ({
                in: async (_col: string, ids: string[]) => {
                  updateInSizes.push(ids.length);
                  return { error: null };
                },
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    } as unknown as SupabaseClient;

    const jobs = Array.from({ length: 550 }, (_, i) => ({
      contact_id: `contact-${i}`,
      job_type: 'analyze_contact' as const,
      priority: 60,
    }));

    const res = await sbEnqueueJobs(mockSupabase, USER_ID, jobs);
    expect(res.migrationRequired).toBe(false);
    expect(res.enqueued).toBe(550);
    expect(upsertSizes).toEqual([200, 200, 150]);
    expect(updateInSizes).toEqual([200, 200, 150]);
  });

  it('enforces max_jobs_per_minute when enforceRateLimit is enabled', async () => {
    const csv = [
      'First Name,Last Name,URL,Email Address,Company,Position',
      'A,One,https://linkedin.com/in/a-one,a1@x.in,Clinic 1,Doctor',
      'B,Two,https://linkedin.com/in/b-two,b2@x.in,Clinic 2,Doctor',
      'C,Three,https://linkedin.com/in/c-three,c3@x.in,Clinic 3,Doctor',
      'D,Four,https://linkedin.com/in/d-four,d4@x.in,Clinic 4,Doctor',
    ].join('\n');

    const imported = importContactsFromCsv(USER_ID, csv);
    enqueueLocalJobs(
      USER_ID,
      imported.created_ids.map((id) => ({ contact_id: id, job_type: 'analyze_contact' as const })),
    );
    updateLocalAutomationSettings(USER_ID, {
      strict_ai_mode: false,
      auto_draft_high_priority: false,
      max_jobs_per_minute: 2,
      batch_size: 10,
    });

    const first = await processLocalQueueBatch(USER_ID, { limit: 10, enforceRateLimit: true });
    expect(first.processed).toBe(2);

    const second = await processLocalQueueBatch(USER_ID, { limit: 10, enforceRateLimit: true });
    expect(second.processed).toBe(0);
    expect(second.skipped_reason).toMatch(/rate limit/i);
  });

  it('sbProcessQueueBatch blocks execution when daily AI cost limit is reached', async () => {
    process.env.GEMINI_API_KEY = 'test-key-never-called';
    let rpcCalled = false;

    const mockSupabase = {
      from: (table: string) => {
        if (table === 'automation_settings') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 's1',
                    user_id: USER_ID,
                    is_paused: false,
                    auto_analyze_on_import: true,
                    auto_draft_high_priority: true,
                    auto_dedupe_on_import: true,
                    auto_followup_suggestions: true,
                    daily_priority_refresh: true,
                    strict_ai_mode: true,
                    batch_size: 5,
                    concurrency: 2,
                    max_jobs_per_minute: 12,
                    daily_ai_cost_limit_usd: 1.0,
                    last_run_at: null,
                    last_run_summary: null,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'ai_analysis_logs') {
          return {
            select: () => ({
              eq: () => ({
                gte: () => ({
                  order: () => ({
                    range: async () => ({
                      data: [{ estimated_cost_usd: 0.75 }, { estimated_cost_usd: 0.5 }],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc: async () => {
        rpcCalled = true;
        return { data: [], error: null };
      },
    } as unknown as SupabaseClient;

    const res = await sbProcessQueueBatch(mockSupabase, USER_ID, { limit: 5 });
    expect(res.processed).toBe(0);
    expect(res.skipped_reason).toMatch(/daily ai cost limit/i);
    expect(rpcCalled).toBe(false);
    delete process.env.GEMINI_API_KEY;
  });
});
