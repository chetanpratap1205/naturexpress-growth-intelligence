import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAIStatus } from '@/lib/ai/engine';
import { withAuth } from '@/lib/api-helpers';
import {
  enqueueLocalJobs,
  getLocalAutomationSettings,
  processLocalQueueBatch,
  retryFailedLocalJobs,
  sbEnqueueJobs,
  sbGetAutomationSettings,
  sbProcessQueueBatch,
  sbUpdateAutomationSettings,
  updateLocalAutomationSettings,
} from '@/lib/automation/queue';
import { readLocalStore } from '@/lib/db/local-adapter';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { todayDateStr } from '@/lib/utils';

const settingsPatchSchema = z.object({
  is_paused: z.boolean().optional(),
  auto_analyze_on_import: z.boolean().optional(),
  auto_draft_high_priority: z.boolean().optional(),
  auto_dedupe_on_import: z.boolean().optional(),
  auto_followup_suggestions: z.boolean().optional(),
  daily_priority_refresh: z.boolean().optional(),
  strict_ai_mode: z.boolean().optional(),
  batch_size: z.number().int().min(1).max(25).optional(),
  concurrency: z.number().int().min(1).max(5).optional(),
  max_jobs_per_minute: z.number().int().min(1).max(60).optional(),
  daily_ai_cost_limit_usd: z.number().min(0.1).max(500).optional(),
});

const actionSchema = z.object({
  action: z.enum([
    'run_batch',
    'enqueue_unprocessed',
    'enqueue_missing_drafts',
    'enqueue_duplicate_scan',
    'retry_failed',
    'retry_job',
    'pause',
    'resume',
  ]),
  limit: z.number().int().min(1).max(25).optional(),
  job_id: z.string().optional(),
  force: z.boolean().optional(),
});

export async function GET() {
  return withAuth(async (session) => {
    const today = todayDateStr();
    const aiStatus = getAIStatus();

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const { settings, migrationRequired } = await sbGetAutomationSettings(supabase, session.userId);
      const todayStartIso = `${today}T00:00:00.000Z`;
      const [
        contactsRes,
        scoresRes,
        draftsRes,
        fuRes,
        logsRes,
        todayLogsRes,
        jobsRes,
        pendingCountRes,
        processingCountRes,
        completedCountRes,
        failedCountRes,
      ] = await Promise.all([
        fetchAllRows<{ id: string; full_name: string; workflow_status: string; processing_status: string | null }>(() =>
          supabase.from('contacts').select('id, full_name, workflow_status, processing_status').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true }),
        ),
        fetchAllRows<{ contact_id: string; outreach_priority: string; is_fallback: boolean | null }>(() =>
          supabase.from('opportunity_scores').select('contact_id, outreach_priority, is_fallback').eq('user_id', session.userId).eq('is_latest', true).order('id', { ascending: true }),
        ),
        fetchAllRows<{ contact_id: string; approval_status: string }>(() =>
          supabase.from('outreach_drafts').select('contact_id, approval_status').eq('user_id', session.userId).eq('is_active', true).order('id', { ascending: true }),
        ),
        fetchAllRows<{ id: string; due_date: string; status: string }>(() =>
          supabase.from('follow_ups').select('id, due_date, status').eq('user_id', session.userId).eq('status', 'PENDING').order('id', { ascending: true }),
        ),
        supabase.from('ai_analysis_logs').select('*').eq('user_id', session.userId).order('created_at', { ascending: false }).limit(80),
        fetchAllRows<{ estimated_cost_usd: number | null }>(() =>
          supabase.from('ai_analysis_logs').select('estimated_cost_usd').eq('user_id', session.userId).gte('created_at', todayStartIso).order('id', { ascending: true }),
        ),
        migrationRequired
          ? Promise.resolve({ data: [], error: null })
          : supabase.from('processing_jobs').select('*').eq('user_id', session.userId).order('created_at', { ascending: false }).limit(100),
        migrationRequired
          ? Promise.resolve({ count: 0 })
          : supabase.from('processing_jobs').select('id', { count: 'exact', head: true }).eq('user_id', session.userId).eq('status', 'PENDING'),
        migrationRequired
          ? Promise.resolve({ count: 0 })
          : supabase.from('processing_jobs').select('id', { count: 'exact', head: true }).eq('user_id', session.userId).eq('status', 'PROCESSING'),
        migrationRequired
          ? Promise.resolve({ count: 0 })
          : supabase.from('processing_jobs').select('id', { count: 'exact', head: true }).eq('user_id', session.userId).eq('status', 'COMPLETED'),
        migrationRequired
          ? Promise.resolve({ count: 0 })
          : supabase.from('processing_jobs').select('id', { count: 'exact', head: true }).eq('user_id', session.userId).in('status', ['FAILED', 'DEAD_LETTER']),
      ]);

      const contacts = contactsRes.data;
      const contactIds = new Set(contacts.map((c) => c.id));
      const contactMap = new Map(contacts.map((c) => [c.id, c.full_name]));
      const scores = scoresRes.data.filter((s) => contactIds.has(s.contact_id));
      const scoredSet = new Set(scores.map((s) => s.contact_id));
      const drafts = draftsRes.data.filter((d) => contactIds.has(d.contact_id));
      const logs = logsRes.data || [];
      const jobs = (jobsRes.data || []) as Array<Record<string, unknown>>;
      const fus = fuRes.data;

      const jobsPending = pendingCountRes.count ?? jobs.filter((j) => j.status === 'PENDING').length;
      const jobsProcessing = processingCountRes.count ?? jobs.filter((j) => j.status === 'PROCESSING').length;
      const jobsCompleted = completedCountRes.count ?? jobs.filter((j) => j.status === 'COMPLETED').length;
      const jobsFailed = failedCountRes.count ?? jobs.filter((j) => j.status === 'FAILED' || j.status === 'DEAD_LETTER').length;

      const totalCost = logs.reduce((acc, l) => acc + Number(l.estimated_cost_usd || 0), 0);
      const todayCost = todayLogsRes.data.reduce((acc, l) => acc + Number(l.estimated_cost_usd || 0), 0);

      return NextResponse.json({
        storage_mode: 'supabase',
        migration_required: migrationRequired,
        migration_file: migrationRequired ? 'supabase/migrations/003_phase2_automation_discovery.sql' : null,
        settings,
        ai_status: aiStatus,
        overview: {
          waiting_for_analysis: contacts.filter((c) => !scoredSet.has(c.id)).length,
          jobs_pending: jobsPending,
          jobs_processing: jobsProcessing,
          jobs_completed: jobsCompleted,
          jobs_failed: jobsFailed,
          successfully_analyzed: scoredSet.size,
          drafts_awaiting_review: drafts.filter((d) => d.approval_status === 'DRAFT' || d.approval_status === 'EDITED').length,
          follow_ups_due: fus.filter((f) => f.due_date <= today).length,
          high_priority_opportunities: scores.filter((s) => s.outreach_priority === 'High').length,
          fallback_results_count: scores.filter((s) => s.is_fallback).length,
          last_successful_run: settings.last_run_at,
        },
        ai_usage: {
          total_calls: logs.length,
          genuine_ai_calls: logs.filter((l) => l.status === 'success').length,
          fallback_calls: logs.filter((l) => l.status === 'fallback').length,
          error_calls: logs.filter((l) => l.status === 'error').length,
          estimated_total_cost_usd: Number(totalCost.toFixed(6)),
          estimated_today_cost_usd: Number(todayCost.toFixed(6)),
          total_tokens_actual: logs.reduce((acc, l) => acc + Number(l.input_tokens_actual || 0) + Number(l.output_tokens_actual || 0) + Number(l.thought_tokens_actual || 0), 0),
        },
        jobs: jobs.map((j) => ({
          ...j,
          contact_name: j.contact_id ? contactMap.get(String(j.contact_id)) || 'Unknown' : 'Workspace',
        })),
        recent_errors: logs.filter((l) => l.status === 'error' || (l.status === 'fallback' && l.error_message)).slice(0, 15),
        daily_summary: {
          date: today,
          headline: migrationRequired
            ? 'Apply Migration 003 in Supabase SQL Editor to activate persistent job queuing.'
            : `${scoredSet.size} analyzed · ${contacts.filter((c) => !scoredSet.has(c.id)).length} waiting · ${jobsFailed} failed · ${drafts.filter((d) => d.approval_status === 'DRAFT').length} drafts awaiting review`,
          active_model: `${aiStatus.active_provider} / ${aiStatus.gemini_model}`,
        },
      });
    }

    const state = readLocalStore();
    const settings = getLocalAutomationSettings(session.userId);
    const contacts = state.contacts.filter((c) => c.user_id === session.userId && !c.archived_at);
    const contactMap = new Map(contacts.map((c) => [c.id, c.full_name]));
    const scores = state.opportunity_scores.filter((s) => s.user_id === session.userId && s.is_latest);
    const scoredSet = new Set(scores.map((s) => s.contact_id));
    const drafts = state.outreach_drafts.filter((d) => d.user_id === session.userId && d.is_active);
    const jobs = state.processing_jobs.filter((j) => j.user_id === session.userId);
    const logs = state.ai_analysis_logs.filter((l) => l.user_id === session.userId);
    const fus = state.follow_ups.filter((f) => f.user_id === session.userId && f.status === 'PENDING');

    const totalCost = logs.reduce((acc, l) => acc + (l.estimated_cost_usd || 0), 0);
    const todayCost = logs.filter((l) => l.created_at.slice(0, 10) === today).reduce((acc, l) => acc + (l.estimated_cost_usd || 0), 0);

    return NextResponse.json({
      storage_mode: 'local',
      migration_required: false,
      migration_file: null,
      settings,
      ai_status: aiStatus,
      overview: {
        waiting_for_analysis: contacts.filter((c) => !scoredSet.has(c.id)).length,
        jobs_pending: jobs.filter((j) => j.status === 'PENDING').length,
        jobs_processing: jobs.filter((j) => j.status === 'PROCESSING').length,
        jobs_completed: jobs.filter((j) => j.status === 'COMPLETED').length,
        jobs_failed: jobs.filter((j) => j.status === 'FAILED' || j.status === 'DEAD_LETTER').length,
        successfully_analyzed: scoredSet.size,
        drafts_awaiting_review: drafts.filter((d) => d.approval_status === 'DRAFT' || d.approval_status === 'EDITED').length,
        follow_ups_due: fus.filter((f) => f.due_date <= today).length,
        high_priority_opportunities: scores.filter((s) => s.outreach_priority === 'High').length,
        fallback_results_count: scores.filter((s) => s.is_fallback || s.analysis_source === 'rules_baseline').length,
        last_successful_run: settings.last_run_at,
      },
      ai_usage: {
        total_calls: logs.length,
        genuine_ai_calls: logs.filter((l) => l.status === 'success').length,
        fallback_calls: logs.filter((l) => l.status === 'fallback').length,
        error_calls: logs.filter((l) => l.status === 'error').length,
        estimated_total_cost_usd: Number(totalCost.toFixed(6)),
        estimated_today_cost_usd: Number(todayCost.toFixed(6)),
        total_tokens_actual: logs.reduce((acc, l) => acc + (l.input_tokens_actual || 0) + (l.output_tokens_actual || 0) + (l.thought_tokens_actual || 0), 0),
      },
      jobs: jobs.slice(0, 100).map((j) => ({
        ...j,
        contact_name: j.contact_id ? contactMap.get(j.contact_id) || 'Unknown' : 'Workspace',
      })),
      recent_errors: logs.filter((l) => l.status === 'error' || (l.status === 'fallback' && l.error_message)).slice(0, 15),
      daily_summary: {
        date: today,
        headline: `${scoredSet.size} analyzed · ${contacts.filter((c) => !scoredSet.has(c.id)).length} waiting · ${jobs.filter((j) => j.status === 'FAILED' || j.status === 'DEAD_LETTER').length} failed · ${drafts.filter((d) => d.approval_status === 'DRAFT').length} drafts awaiting review`,
        active_model: `${aiStatus.active_provider} / ${aiStatus.gemini_model}`,
      },
    });
  });
}

export async function PATCH(req: NextRequest) {
  return withAuth(async (session) => {
    const patch = settingsPatchSchema.parse(await req.json());
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const updated = await sbUpdateAutomationSettings(supabase, session.userId, patch);
      return NextResponse.json({ settings: updated });
    }
    const updated = updateLocalAutomationSettings(session.userId, patch);
    return NextResponse.json({ settings: updated });
  }, req);
}

export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const body = actionSchema.parse(await req.json());
    const useSb = isSupabaseConfigured();

    if (useSb) {
      const supabase = await createSupabaseServerClient();
      if (body.action === 'pause') {
        const settings = await sbUpdateAutomationSettings(supabase, session.userId, { is_paused: true });
        return NextResponse.json({ ok: true, settings });
      }
      if (body.action === 'resume') {
        const settings = await sbUpdateAutomationSettings(supabase, session.userId, { is_paused: false });
        return NextResponse.json({ ok: true, settings });
      }
      if (body.action === 'run_batch') {
        const res = await sbProcessQueueBatch(supabase, session.userId, { limit: body.limit, force: body.force });
        return NextResponse.json(res);
      }
      if (body.action === 'enqueue_unprocessed') {
        const [cRes, sRes] = await Promise.all([
          fetchAllRows<{ id: string }>(() =>
            supabase.from('contacts').select('id').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true }),
          ),
          fetchAllRows<{ contact_id: string }>(() =>
            supabase.from('opportunity_scores').select('contact_id').eq('user_id', session.userId).eq('is_latest', true).order('id', { ascending: true }),
          ),
        ]);
        const scored = new Set(sRes.data.map((s) => s.contact_id));
        const targets = cRes.data.filter((c) => !scored.has(c.id));
        const res = await sbEnqueueJobs(
          supabase,
          session.userId,
          targets.map((t) => ({ contact_id: t.id, job_type: 'analyze_contact' as const, priority: 60 })),
        );
        return NextResponse.json(res);
      }
      if (body.action === 'enqueue_missing_drafts') {
        const [sRes, dRes] = await Promise.all([
          fetchAllRows<{ contact_id: string; outreach_priority: string; recommended_motion: string }>(() =>
            supabase.from('opportunity_scores').select('contact_id, outreach_priority, recommended_motion').eq('user_id', session.userId).eq('is_latest', true).order('id', { ascending: true }),
          ),
          fetchAllRows<{ contact_id: string }>(() =>
            supabase.from('outreach_drafts').select('contact_id').eq('user_id', session.userId).eq('is_active', true).order('id', { ascending: true }),
          ),
        ]);
        const drafted = new Set(dRes.data.map((d) => d.contact_id));
        const targets = sRes.data.filter((s) => !drafted.has(s.contact_id) && s.recommended_motion !== 'skip' && (s.outreach_priority === 'High' || s.outreach_priority === 'Medium'));
        const res = await sbEnqueueJobs(
          supabase,
          session.userId,
          targets.map((t) => ({ contact_id: t.contact_id, job_type: 'generate_draft' as const, priority: t.outreach_priority === 'High' ? 75 : 50 })),
        );
        return NextResponse.json(res);
      }
      if (body.action === 'enqueue_duplicate_scan') {
        const res = await sbEnqueueJobs(supabase, session.userId, [{ job_type: 'scan_duplicates', priority: 80, version_tag: todayDateStr() }]);
        return NextResponse.json(res);
      }
      if (body.action === 'retry_failed' || body.action === 'retry_job') {
        let q = supabase.from('processing_jobs').update({ status: 'PENDING', attempts: 0, locked_by: null, locked_at: null, run_after: new Date().toISOString() }, { count: 'exact' }).eq('user_id', session.userId);
        if (body.action === 'retry_job' && body.job_id) q = q.eq('id', body.job_id);
        else q = q.in('status', ['FAILED', 'DEAD_LETTER']);
        const { count } = await q.select('id');
        return NextResponse.json({ retried: count || 0 });
      }
    }

    if (body.action === 'pause') return NextResponse.json({ ok: true, settings: updateLocalAutomationSettings(session.userId, { is_paused: true }) });
    if (body.action === 'resume') return NextResponse.json({ ok: true, settings: updateLocalAutomationSettings(session.userId, { is_paused: false }) });
    if (body.action === 'run_batch') return NextResponse.json(await processLocalQueueBatch(session.userId, { limit: body.limit, force: body.force }));
    if (body.action === 'retry_failed') return NextResponse.json({ retried: retryFailedLocalJobs(session.userId) });
    if (body.action === 'retry_job') return NextResponse.json({ retried: retryFailedLocalJobs(session.userId, body.job_id) });
    if (body.action === 'enqueue_duplicate_scan') return NextResponse.json(enqueueLocalJobs(session.userId, [{ job_type: 'scan_duplicates', priority: 80, version_tag: todayDateStr() }]));

    const state = readLocalStore();
    if (body.action === 'enqueue_unprocessed') {
      const scored = new Set(state.opportunity_scores.filter((s) => s.user_id === session.userId && s.is_latest).map((s) => s.contact_id));
      const targets = state.contacts.filter((c) => c.user_id === session.userId && !c.archived_at && !scored.has(c.id));
      return NextResponse.json(
        enqueueLocalJobs(
          session.userId,
          targets.map((t) => ({ contact_id: t.id, job_type: 'analyze_contact' as const, priority: 60 })),
        ),
      );
    }
    if (body.action === 'enqueue_missing_drafts') {
      const drafted = new Set(state.outreach_drafts.filter((d) => d.user_id === session.userId && d.is_active).map((d) => d.contact_id));
      const targets = state.opportunity_scores.filter((s) => s.user_id === session.userId && s.is_latest && !drafted.has(s.contact_id) && s.recommended_motion !== 'skip' && (s.outreach_priority === 'High' || s.outreach_priority === 'Medium'));
      return NextResponse.json(
        enqueueLocalJobs(
          session.userId,
          targets.map((t) => ({ contact_id: t.contact_id, job_type: 'generate_draft' as const, priority: t.outreach_priority === 'High' ? 75 : 50 })),
        ),
      );
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }, req);
}
