'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Play,
  Pause,
  RotateCcw,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Bot,
  Activity,
  ShieldCheck,
  Database,
  Clock,
  Save,
} from 'lucide-react';
import { PageHeader } from '@/components/Badges';
import { PilotCampaignsPanel } from '@/components/PilotCampaignsPanel';
import type { AIAnalysisLogRecord, AutomationSettingsRecord, ProcessingJobRecord } from '@/lib/db/types';
import { formatShortDate } from '@/lib/utils';

interface AutomationPayload {
  storage_mode: 'supabase' | 'local';
  migration_required: boolean;
  migration_file: string | null;
  settings: AutomationSettingsRecord;
  ai_status: {
    active_provider: string;
    gemini_model: string;
    gemini_configured: boolean;
  };
  overview: {
    waiting_for_analysis: number;
    jobs_pending: number;
    jobs_processing: number;
    jobs_completed: number;
    jobs_failed: number;
    successfully_analyzed: number;
    drafts_awaiting_review: number;
    follow_ups_due: number;
    high_priority_opportunities: number;
    fallback_results_count: number;
    last_successful_run: string | null;
  };
  ai_usage: {
    total_calls: number;
    genuine_ai_calls: number;
    fallback_calls: number;
    error_calls: number;
    estimated_total_cost_usd: number;
    estimated_today_cost_usd: number;
    total_tokens_actual: number;
  };
  jobs: Array<ProcessingJobRecord & { contact_name: string }>;
  recent_errors: AIAnalysisLogRecord[];
  daily_summary: {
    date: string;
    headline: string;
    active_model: string;
  };
}

function JobStatusPill({ status }: { status: string }) {
  const map: Record<string, string> = {
    PENDING: 'bg-slate-50 text-slate-600 border-slate-200',
    PROCESSING: 'bg-blue-50 text-blue-700 border-blue-200',
    COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    FAILED: 'bg-amber-50 text-amber-700 border-amber-200',
    DEAD_LETTER: 'bg-rose-50 text-rose-700 border-rose-200',
    CANCELLED: 'bg-slate-50 text-slate-500 border-slate-200',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border whitespace-nowrap ${map[status] || map.PENDING}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export default function AutomationPage() {
  const router = useRouter();
  const [data, setData] = useState<AutomationPayload | null>(null);
  const [draftSettings, setDraftSettings] = useState<Partial<AutomationSettingsRecord>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/automation', { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const json: AutomationPayload = await res.json();
      setData(json);
      setDraftSettings(json.settings);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  async function trigger(action: string, extra?: Record<string, unknown>) {
    setBusy(action);
    setNotice(null);
    try {
      const res = await fetch('/api/automation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed');
      const summaryParts: string[] = [];
      if (typeof json.enqueued === 'number') summaryParts.push(`${json.enqueued} enqueued`);
      if (typeof json.processed === 'number') summaryParts.push(`${json.processed} processed`);
      if (typeof json.succeeded === 'number') summaryParts.push(`${json.succeeded} succeeded`);
      if (typeof json.failed === 'number' && json.failed > 0) summaryParts.push(`${json.failed} failed`);
      if (typeof json.retried === 'number') summaryParts.push(`${json.retried} retried`);
      if (action === 'pause') summaryParts.push('engine paused');
      if (action === 'resume') summaryParts.push('engine resumed');
      setNotice({
        type: json.skipped_reason ? 'err' : 'ok',
        text:
          json.skipped_reason ||
          (summaryParts.length > 0
            ? `Action "${action.replace(/_/g, ' ')}" completed: ${summaryParts.join(' · ')}.`
            : `Action "${action.replace(/_/g, ' ')}" completed successfully.`),
      });
      await load();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Action failed' });
    } finally {
      setBusy(null);
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy('save');
    setNotice(null);
    try {
      const res = await fetch('/api/automation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batch_size: Number(draftSettings.batch_size || 5),
          concurrency: Number(draftSettings.concurrency || 2),
          max_jobs_per_minute: Number(draftSettings.max_jobs_per_minute || 12),
          daily_ai_cost_limit_usd: Number(draftSettings.daily_ai_cost_limit_usd || 2),
          auto_analyze_on_import: Boolean(draftSettings.auto_analyze_on_import),
          auto_draft_high_priority: Boolean(draftSettings.auto_draft_high_priority),
          auto_dedupe_on_import: Boolean(draftSettings.auto_dedupe_on_import),
          auto_followup_suggestions: Boolean(draftSettings.auto_followup_suggestions),
          daily_priority_refresh: Boolean(draftSettings.daily_priority_refresh),
          strict_ai_mode: Boolean(draftSettings.strict_ai_mode),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save settings');
      setNotice({ type: 'ok', text: 'Automation controls saved.' });
      await load();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save settings' });
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-16 bg-white border border-slate-200 rounded-md animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="h-20 bg-white border border-slate-200 rounded-md animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!data) return null;

  const ov = data.overview;
  const usage = data.ai_usage;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Automation Control Centre"
        subtitle="Durable background processing queue, workflow toggles, rate limits, Gemini usage tracking, and failure recovery."
        actions={
          <>
            <button
              onClick={() => load()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              disabled={busy !== null}
              onClick={() => trigger(data.settings.is_paused ? 'resume' : 'pause')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border text-xs font-semibold ${
                data.settings.is_paused
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  : 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100'
              }`}
            >
              {data.settings.is_paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {data.settings.is_paused ? 'Resume Engine' : 'Pause Engine'}
            </button>
            <button
              disabled={busy !== null}
              onClick={() => trigger('run_batch', { force: true })}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
            >
              <Bot className="h-3.5 w-3.5" />
              {busy === 'run_batch' ? 'Processing Batch...' : 'Run Queue Batch'}
            </button>
          </>
        }
      />

      {data.migration_required && (
        <div className="p-4 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-3">
          <Database className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold">Supabase Migration Required for Persistent Queue</div>
            <p>
              Core tables are live, but <code>processing_jobs</code>, <code>automation_settings</code>, and <code>target_accounts</code> have not been created yet. Run{' '}
              <code>{data.migration_file}</code> in the Supabase SQL Editor to enable atomic job locking and retries.
            </p>
          </div>
        </div>
      )}

      {notice && (
        <div className={`p-3 rounded-md border text-xs flex items-start gap-2 ${
          notice.type === 'err' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-800'
        }`}>
          {notice.type === 'err' ? <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" /> : <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />}
          <span className="break-words">{notice.text}</span>
        </div>
      )}

      {/* Daily Summary Banner */}
      <div className="enterprise-card p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-600 flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            Daily Automation Summary · {data.daily_summary.date}
          </div>
          <div className="text-sm font-medium text-slate-800">{data.daily_summary.headline}</div>
          <div className="text-xs text-slate-500">
            Active Model: <strong className="text-slate-700">{data.daily_summary.active_model}</strong> · Storage: <strong className="text-slate-700">{data.storage_mode === 'supabase' ? 'Supabase PostgreSQL' : 'Local Store'}</strong>
            {ov.last_successful_run ? ` · Last Run: ${formatShortDate(ov.last_successful_run)}` : ' · No batch run yet'}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy !== null}
            onClick={() => trigger('enqueue_unprocessed')}
            className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            Enqueue Unprocessed ({ov.waiting_for_analysis})
          </button>
          <button
            disabled={busy !== null}
            onClick={() => trigger('enqueue_missing_drafts')}
            className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            Enqueue Missing Drafts
          </button>
          <button
            disabled={busy !== null}
            onClick={() => trigger('enqueue_duplicate_scan')}
            className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            Scan Duplicates
          </button>
          {ov.jobs_failed > 0 && (
            <button
              disabled={busy !== null}
              onClick={() => trigger('retry_failed')}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry Failed ({ov.jobs_failed})
            </button>
          )}
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
        {[
          { label: 'Waiting for Analysis', value: ov.waiting_for_analysis, cls: 'text-slate-900' },
          { label: 'Jobs Pending', value: ov.jobs_pending, cls: 'text-blue-700' },
          { label: 'Currently Processing', value: ov.jobs_processing, cls: 'text-blue-600' },
          { label: 'Successfully Analyzed', value: ov.successfully_analyzed, cls: 'text-emerald-700' },
          { label: 'Failed / Dead Letter', value: ov.jobs_failed, cls: ov.jobs_failed > 0 ? 'text-rose-700' : 'text-slate-700' },
          { label: 'Drafts Awaiting Review', value: ov.drafts_awaiting_review, cls: 'text-blue-700' },
          { label: 'Follow-ups Due', value: ov.follow_ups_due, cls: ov.follow_ups_due > 0 ? 'text-amber-700' : 'text-slate-700' },
          { label: 'High-Priority Opps', value: ov.high_priority_opportunities, cls: 'text-emerald-700' },
          { label: 'Gemini AI Calls (Success)', value: usage.genuine_ai_calls, cls: 'text-blue-700' },
          { label: 'Est. Cost (USD)', value: `$${usage.estimated_total_cost_usd.toFixed(4)}`, cls: 'text-slate-900' },
        ].map((k) => (
          <div key={k.label} className="enterprise-card p-3.5">
            <div className="text-[11px] font-medium text-slate-500">{k.label}</div>
            <div className={`text-xl font-semibold tabular-nums mt-1 ${k.cls}`}>{k.value}</div>
          </div>
        ))}
      </div>

      {/* Usage + Fallback Transparency Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
        <div className="enterprise-card p-4 space-y-1.5">
          <div className="font-semibold text-slate-800">Gemini Token &amp; Cost Telemetry</div>
          <div className="flex justify-between text-slate-600">
            <span>Today&apos;s spend:</span>
            <strong className="tabular-nums">${usage.estimated_today_cost_usd.toFixed(5)} / ${Number(data.settings.daily_ai_cost_limit_usd).toFixed(2)}</strong>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Actual measured tokens:</span>
            <strong className="tabular-nums">{usage.total_tokens_actual.toLocaleString('en-IN')}</strong>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Rules-baseline fallbacks:</span>
            <strong className={usage.fallback_calls > 0 ? 'text-amber-700' : 'text-emerald-700'}>{usage.fallback_calls}</strong>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Error executions:</span>
            <strong className={usage.error_calls > 0 ? 'text-rose-700' : 'text-slate-700'}>{usage.error_calls}</strong>
          </div>
        </div>

        {/* Settings Form */}
        <form onSubmit={saveSettings} className="enterprise-card p-4 lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-semibold text-slate-800">Processing Controls &amp; Workflow Toggles</span>
            <button
              type="submit"
              disabled={busy !== null}
              className="inline-flex items-center gap-1 px-3 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold"
            >
              <Save className="h-3 w-3" />
              Save Controls
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Batch Size</label>
              <input
                type="number" min={1} max={25}
                value={draftSettings.batch_size ?? 5}
                onChange={(e) => setDraftSettings({ ...draftSettings, batch_size: Number(e.target.value) })}
                className="w-full rounded border border-slate-200 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Concurrency</label>
              <input
                type="number" min={1} max={5}
                value={draftSettings.concurrency ?? 2}
                onChange={(e) => setDraftSettings({ ...draftSettings, concurrency: Number(e.target.value) })}
                className="w-full rounded border border-slate-200 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Max Jobs / Min</label>
              <input
                type="number" min={1} max={60}
                value={draftSettings.max_jobs_per_minute ?? 12}
                onChange={(e) => setDraftSettings({ ...draftSettings, max_jobs_per_minute: Number(e.target.value) })}
                className="w-full rounded border border-slate-200 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Daily Cost Cap ($)</label>
              <input
                type="number" step="0.1" min={0.1} max={500}
                value={draftSettings.daily_ai_cost_limit_usd ?? 2}
                onChange={(e) => setDraftSettings({ ...draftSettings, daily_ai_cost_limit_usd: Number(e.target.value) })}
                className="w-full rounded border border-slate-200 px-2.5 py-1.5"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            {[
              { key: 'auto_analyze_on_import', label: 'Auto-analyze on CSV import' },
              { key: 'auto_draft_high_priority', label: 'Auto-draft High/Med priority' },
              { key: 'auto_dedupe_on_import', label: 'Auto-detect duplicates' },
              { key: 'auto_followup_suggestions', label: 'Auto follow-up suggestions' },
              { key: 'daily_priority_refresh', label: 'Daily priority refresh' },
              { key: 'strict_ai_mode', label: 'Strict AI (no silent fallback)' },
            ].map((item) => (
              <label key={item.key} className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draftSettings[item.key as keyof AutomationSettingsRecord])}
                  onChange={(e) => setDraftSettings({ ...draftSettings, [item.key]: e.target.checked })}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </form>
      </div>

      {/* Pilot Campaigns & Funnel Tracking (Step 6) */}
      <PilotCampaignsPanel onChanged={load} />

      {/* Job Queue Logs */}
      <section className="enterprise-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-900">Processing Job Queue ({data.jobs.length})</h2>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
            <ShieldCheck className="h-3.5 w-3.5" /> Idempotent &amp; Locked
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-[#F8FAFC] border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 pl-4 pr-3">Job Type</th>
                <th className="py-2.5 pr-3">Target</th>
                <th className="py-2.5 pr-3">Status</th>
                <th className="py-2.5 pr-3">Attempts</th>
                <th className="py-2.5 pr-3">Model / Cost</th>
                <th className="py-2.5 pr-3">Duration</th>
                <th className="py-2.5 pr-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.jobs.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    No jobs queued yet. Import contacts or click &ldquo;Enqueue Unprocessed&rdquo; above.
                  </td>
                </tr>
              )}
              {data.jobs.map((j) => (
                <tr key={j.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 pl-4 pr-3 font-medium text-slate-800">{j.job_type.replace(/_/g, ' ')}</td>
                  <td className="py-2.5 pr-3">
                    {j.contact_id ? (
                      <Link href={`/contacts/${j.contact_id}`} className="text-blue-600 hover:underline font-medium">
                        {j.contact_name}
                      </Link>
                    ) : (
                      <span className="text-slate-500">Workspace</span>
                    )}
                    {j.last_error && (
                      <div className="text-[10px] text-rose-600 truncate max-w-[260px]" title={j.last_error}>
                        {j.last_error}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3"><JobStatusPill status={j.status} /></td>
                  <td className="py-2.5 pr-3 tabular-nums text-slate-600">{j.attempts}/{j.max_attempts}</td>
                  <td className="py-2.5 pr-3 text-slate-600">
                    {j.ai_model ? `${j.ai_model} · $${Number(j.estimated_cost_usd || 0).toFixed(5)}` : '—'}
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-slate-500">{j.duration_ms ? `${j.duration_ms} ms` : '—'}</td>
                  <td className="py-2.5 pr-4 text-right">
                    {(j.status === 'FAILED' || j.status === 'DEAD_LETTER') && (
                      <button
                        onClick={() => trigger('retry_job', { job_id: j.id })}
                        className="text-blue-600 hover:underline font-medium"
                      >
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Processing Errors */}
      {data.recent_errors.length > 0 && (
        <section className="enterprise-card overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 bg-rose-50/50 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-600" />
            <h2 className="text-sm font-semibold text-rose-800">Recent AI Processing Errors &amp; Fallback Events</h2>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {data.recent_errors.map((e) => (
              <div key={e.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-800">{e.operation} · {e.provider}/{e.model}</div>
                  <div className="text-rose-700 text-[11px]">{e.error_message || 'No error detail recorded'}</div>
                </div>
                <span className="text-[10px] text-slate-500 whitespace-nowrap">{formatShortDate(e.created_at)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
