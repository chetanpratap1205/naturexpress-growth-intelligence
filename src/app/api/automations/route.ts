import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import {
  enqueueLocalJobs,
  processLocalQueueBatch,
  sbEnqueueJobs,
  sbProcessQueueBatch,
} from '@/lib/automation/queue';
import { readLocalStore } from '@/lib/db/local-adapter';
import { getDashboardData } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { sbGetDashboardData } from '@/lib/db/supabase-service';
import { todayDateStr } from '@/lib/utils';

const automationSchema = z.object({
  job: z.enum([
    'classify_unprocessed',
    'generate_missing_drafts',
    'refresh_scores',
    'scan_duplicates',
    'daily_priority_report',
  ]),
  limit: z.number().int().min(1).max(25).default(15),
});

const DEPRECATION_HEADERS = {
  Deprecation: 'true',
  Link: '</api/automation>; rel="successor-version"',
};

function deprecatedJson(body: Record<string, unknown>) {
  return NextResponse.json(body, { headers: DEPRECATION_HEADERS });
}

/**
 * Legacy Phase 1 endpoint retained for backwards compatibility.
 * All processing now routes through the durable, idempotent queue in /api/automation
 * so retries, cost caps, rate limits, and concurrency controls are never bypassed.
 */
export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const body = automationSchema.parse(await req.json());

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();

      if (body.job === 'daily_priority_report') {
        const dash = await sbGetDashboardData(supabase, session.userId);
        return deprecatedJson({ job: body.job, daily_report: dash.daily_report, metrics: dash.metrics });
      }

      if (body.job === 'scan_duplicates') {
        await sbEnqueueJobs(supabase, session.userId, [
          { job_type: 'scan_duplicates', priority: 80, version_tag: todayDateStr() },
        ]);
        const run = await sbProcessQueueBatch(supabase, session.userId, { limit: 1, force: true });
        return deprecatedJson({ job: body.job, processed: run.processed, succeeded: run.succeeded, failed: run.failed, delegated_to_queue: true });
      }

      if (body.job === 'classify_unprocessed') {
        const [cRes, sRes] = await Promise.all([
          fetchAllRows<{ id: string }>(() =>
            supabase.from('contacts').select('id').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true }),
          ),
          fetchAllRows<{ contact_id: string }>(() =>
            supabase.from('opportunity_scores').select('contact_id').eq('user_id', session.userId).eq('is_latest', true).order('id', { ascending: true }),
          ),
        ]);
        const scoredIds = new Set(sRes.data.map((s) => s.contact_id));
        const targets = cRes.data.filter((c) => !scoredIds.has(c.id)).slice(0, body.limit);
        const eq = await sbEnqueueJobs(
          supabase,
          session.userId,
          targets.map((t) => ({ contact_id: t.id, job_type: 'analyze_contact' as const, priority: 60 })),
        );
        const run = await sbProcessQueueBatch(supabase, session.userId, { limit: body.limit });
        return deprecatedJson({ job: body.job, enqueued: eq.enqueued, processed: run.processed, succeeded: run.succeeded, failed: run.failed, delegated_to_queue: true });
      }

      if (body.job === 'refresh_scores') {
        const { data: contacts } = await fetchAllRows<{ id: string }>(() =>
          supabase.from('contacts').select('id').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true }),
        );
        const targets = contacts.slice(0, body.limit);
        const eq = await sbEnqueueJobs(
          supabase,
          session.userId,
          targets.map((t) => ({ contact_id: t.id, job_type: 'refresh_score' as const, priority: 50, version_tag: todayDateStr() })),
        );
        const run = await sbProcessQueueBatch(supabase, session.userId, { limit: body.limit });
        return deprecatedJson({ job: body.job, enqueued: eq.enqueued, processed: run.processed, succeeded: run.succeeded, failed: run.failed, delegated_to_queue: true });
      }

      if (body.job === 'generate_missing_drafts') {
        const [contactsRes, draftsRes, scoresRes] = await Promise.all([
          fetchAllRows<{ id: string; workflow_status: string }>(() =>
            supabase.from('contacts').select('id, workflow_status').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true }),
          ),
          fetchAllRows<{ contact_id: string }>(() =>
            supabase.from('outreach_drafts').select('contact_id').eq('user_id', session.userId).eq('is_active', true).order('id', { ascending: true }),
          ),
          fetchAllRows<{ contact_id: string; outreach_priority: string; recommended_motion: string }>(() =>
            supabase.from('opportunity_scores').select('contact_id, outreach_priority, recommended_motion').eq('user_id', session.userId).eq('is_latest', true).order('id', { ascending: true }),
          ),
        ]);
        const draftIds = new Set(draftsRes.data.map((d) => d.contact_id));
        const eligibleIds = new Set(
          scoresRes.data
            .filter((s) => s.recommended_motion !== 'skip' && (s.outreach_priority === 'High' || s.outreach_priority === 'Medium'))
            .map((s) => s.contact_id),
        );
        const targets = contactsRes.data
          .filter((c) => eligibleIds.has(c.id) && !draftIds.has(c.id) && c.workflow_status !== 'NOT_INTERESTED')
          .slice(0, Math.min(body.limit, 15));
        const eq = await sbEnqueueJobs(
          supabase,
          session.userId,
          targets.map((t) => ({ contact_id: t.id, job_type: 'generate_draft' as const, priority: 70 })),
        );
        const run = await sbProcessQueueBatch(supabase, session.userId, { limit: Math.min(body.limit, 15) });
        return deprecatedJson({
          job: body.job,
          enqueued: eq.enqueued,
          processed: run.processed,
          succeeded: run.succeeded,
          failed: run.failed,
          delegated_to_queue: true,
          note: 'All generated drafts require explicit human review and manual LinkedIn send.',
        });
      }
    }

    if (body.job === 'daily_priority_report') {
      const dashboard = getDashboardData(session.userId);
      return deprecatedJson({ job: body.job, daily_report: dashboard.daily_report, metrics: dashboard.metrics });
    }

    if (body.job === 'scan_duplicates') {
      enqueueLocalJobs(session.userId, [
        { job_type: 'scan_duplicates', priority: 80, version_tag: todayDateStr() },
      ]);
      const run = await processLocalQueueBatch(session.userId, { limit: 1, force: true });
      return deprecatedJson({ job: body.job, processed: run.processed, succeeded: run.succeeded, failed: run.failed, delegated_to_queue: true });
    }

    const state = readLocalStore();
    const activeContacts = state.contacts.filter((c) => c.user_id === session.userId && !c.archived_at);

    if (body.job === 'classify_unprocessed') {
      const scoredIds = new Set(state.opportunity_scores.filter((s) => s.user_id === session.userId && s.is_latest).map((s) => s.contact_id));
      const targets = activeContacts.filter((c) => !scoredIds.has(c.id)).slice(0, body.limit);
      const eq = enqueueLocalJobs(
        session.userId,
        targets.map((t) => ({ contact_id: t.id, job_type: 'analyze_contact' as const, priority: 60 })),
      );
      const run = await processLocalQueueBatch(session.userId, { limit: body.limit });
      return deprecatedJson({ job: body.job, enqueued: eq.enqueued, processed: run.processed, succeeded: run.succeeded, failed: run.failed, delegated_to_queue: true });
    }

    if (body.job === 'refresh_scores') {
      const targets = activeContacts.slice(0, body.limit);
      const eq = enqueueLocalJobs(
        session.userId,
        targets.map((t) => ({ contact_id: t.id, job_type: 'refresh_score' as const, priority: 50, version_tag: todayDateStr() })),
      );
      const run = await processLocalQueueBatch(session.userId, { limit: body.limit });
      return deprecatedJson({ job: body.job, enqueued: eq.enqueued, processed: run.processed, succeeded: run.succeeded, failed: run.failed, delegated_to_queue: true });
    }

    if (body.job === 'generate_missing_drafts') {
      const draftIds = new Set(state.outreach_drafts.filter((d) => d.user_id === session.userId && d.is_active).map((d) => d.contact_id));
      const eligibleIds = new Set(
        state.opportunity_scores
          .filter((s) => s.user_id === session.userId && s.is_latest && s.recommended_motion !== 'skip' && (s.outreach_priority === 'High' || s.outreach_priority === 'Medium'))
          .map((s) => s.contact_id),
      );
      const targets = activeContacts
        .filter((c) => eligibleIds.has(c.id) && !draftIds.has(c.id) && c.workflow_status !== 'NOT_INTERESTED')
        .slice(0, Math.min(body.limit, 15));
      const eq = enqueueLocalJobs(
        session.userId,
        targets.map((t) => ({ contact_id: t.id, job_type: 'generate_draft' as const, priority: 70 })),
      );
      const run = await processLocalQueueBatch(session.userId, { limit: Math.min(body.limit, 15) });
      return deprecatedJson({ job: body.job, enqueued: eq.enqueued, processed: run.processed, succeeded: run.succeeded, failed: run.failed, delegated_to_queue: true });
    }

    return NextResponse.json({ error: 'Unknown automation job' }, { status: 400 });
  }, req);
}
