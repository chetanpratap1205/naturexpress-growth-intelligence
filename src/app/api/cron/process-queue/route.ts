import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  runDailyCityDiscoveryForUser,
  runDueOutboundEmailSequencesForUser,
} from '@/lib/automation/autonomous-runner';
import { sbProcessQueueBatch } from '@/lib/automation/queue';
import { createSupabaseAdminClient, isSupabaseServiceRoleConfigured } from '@/lib/db/supabase-admin';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { nowIso } from '@/lib/utils';

export const maxDuration = 60;

function isAuthorizedCronRequest(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;

  const authHeader = req.headers.get('authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const headerToken = req.headers.get('x-cron-secret')?.trim() || '';
  const provided = bearerToken || headerToken;
  if (!provided) return false;

  const a = Buffer.from(secret);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Unattended background worker endpoint (Step 3).
 * Triggered by Vercel Cron (vercel.json) or any external scheduler sending
 * `Authorization: Bearer <CRON_SECRET>`. Uses SUPABASE_SERVICE_ROLE_KEY to claim
 * pending and retryable FAILED jobs per non-paused workspace safely.
 */
async function handleCron(req: NextRequest) {
  if (!process.env.CRON_SECRET?.trim()) {
    return NextResponse.json(
      { error: 'CRON_SECRET is not configured on the server.' },
      { status: 503 },
    );
  }
  if (!isAuthorizedCronRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized cron request.' }, { status: 401 });
  }
  if (!isSupabaseServiceRoleConfigured()) {
    return NextResponse.json(
      {
        error: 'SUPABASE_SERVICE_ROLE_KEY is required for unattended background queue processing.',
        hint: 'Add SUPABASE_SERVICE_ROLE_KEY and CRON_SECRET in Vercel project environment variables.',
      },
      { status: 503 },
    );
  }

  const supabase = createSupabaseAdminClient();
  const now = nowIso();

  // Discover active workspace users from automation_settings + claimable jobs
  const [{ data: claimableUsers, error: qErr }, { data: activeSettings }] = await Promise.all([
    fetchAllRows<{ user_id: string }>(() =>
      supabase
        .from('processing_jobs')
        .select('user_id')
        .in('status', ['PENDING', 'FAILED'])
        .lte('run_after', now)
        .order('user_id', { ascending: true }),
    ),
    supabase.from('automation_settings').select('user_id').eq('is_paused', false).limit(20),
  ]);
  if (qErr) {
    return NextResponse.json(
      { error: `Failed to scan claimable jobs: ${qErr.message}` },
      { status: 500 },
    );
  }

  const uniqueUserIds = Array.from(
    new Set([
      ...claimableUsers.map((r) => r.user_id),
      ...((activeSettings || []) as Array<{ user_id: string }>).map((r) => r.user_id),
    ]),
  );
  if (uniqueUserIds.length === 0) {
    return NextResponse.json({
      ok: true,
      checked_at: now,
      users_checked: 0,
      total_processed: 0,
      total_succeeded: 0,
      total_failed: 0,
      results: [],
    });
  }

  const results: Array<{
    user_id: string;
    processed: number;
    succeeded: number;
    failed: number;
    skipped_reason?: string;
    discovery_inserted?: number;
    emails_sent?: number;
    emails_skipped?: number;
  }> = [];

  for (const userId of uniqueUserIds.slice(0, 20)) {
    try {
      const r = await sbProcessQueueBatch(supabase, userId, {
        claimUserId: userId,
        enforceRateLimit: true,
      });
      const discovery = await runDailyCityDiscoveryForUser(supabase, userId).catch(() => null);
      const outbound = await runDueOutboundEmailSequencesForUser(supabase, userId).catch(() => null);

      results.push({
        user_id: userId,
        processed: r.processed,
        succeeded: r.succeeded,
        failed: r.failed,
        skipped_reason: r.skipped_reason,
        discovery_inserted: discovery
          ? discovery.verticals_run.reduce((sum, v) => sum + v.inserted, 0)
          : 0,
        emails_sent: outbound?.sent ?? 0,
        emails_skipped: outbound?.skipped ?? 0,
      });
    } catch (err) {
      results.push({
        user_id: userId,
        processed: 0,
        succeeded: 0,
        failed: 0,
        skipped_reason: err instanceof Error ? err.message : 'Worker error',
      });
    }
  }

  return NextResponse.json({
    ok: true,
    checked_at: now,
    users_checked: results.length,
    total_processed: results.reduce((sum, r) => sum + r.processed, 0),
    total_succeeded: results.reduce((sum, r) => sum + r.succeeded, 0),
    total_failed: results.reduce((sum, r) => sum + r.failed, 0),
    results,
  });
}

export async function GET(req: NextRequest) {
  return handleCron(req);
}

export async function POST(req: NextRequest) {
  return handleCron(req);
}
