'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Play, CheckCircle2, CalendarClock, ShieldCheck, Search, RefreshCw, Trash2, ExternalLink, Clock, AlertTriangle } from 'lucide-react';
import { PageHeader, PriorityBadge } from '@/components/Badges';
import type { FollowUpRecord } from '@/lib/db/types';
import { formatRelativeDue } from '@/lib/utils';

interface FollowUpItem extends FollowUpRecord {
  contact_name: string;
  company_name: string | null;
  linkedin_url?: string | null;
  is_overdue: boolean;
  is_due_today: boolean;
}

type FilterKey = 'ALL' | 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING' | 'COMPLETED';

const AUTOMATION_JOBS = [
  {
    job: 'classify_unprocessed',
    title: 'Classify Unprocessed Contacts',
    desc: 'Runs multi-category classification and 5-dimension scoring on newly imported contacts.',
  },
  {
    job: 'generate_missing_drafts',
    title: 'Generate Missing Message Drafts',
    desc: 'Prepares human-reviewable LinkedIn drafts for High/Medium contacts without an active draft.',
  },
  {
    job: 'scan_duplicates',
    title: 'Detect Duplicate Contacts',
    desc: 'Flags exact LinkedIn URL, email, or name+company matches across your database.',
  },
  {
    job: 'refresh_scores',
    title: 'Refresh Opportunity Scores',
    desc: 'Re-evaluates contacts using updated notes, context, and latest prompt versions.',
  },
  {
    job: 'daily_priority_report',
    title: 'Generate Daily Priority Report',
    desc: 'Compiles today’s actionable summary of unclassified, ready-to-approve, and overdue items.',
  },
] as const;

export default function FollowUpsPage() {
  const router = useRouter();
  const [items, setItems] = useState<FollowUpItem[]>([]);
  const [summary, setSummary] = useState({ overdue: 0, due_today: 0, upcoming: 0, completed: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [runningJob, setRunningJob] = useState<string | null>(null);
  const [jobResult, setJobResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/follow-ups', { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load follow-ups');
      setItems(data.items || []);
      setSummary(data.summary || { overdue: 0, due_today: 0, upcoming: 0, completed: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load follow-ups');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function markCompleted(id: string) {
    setBusyId(id);
    try {
      const res = await fetch('/api/follow-ups', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status: 'COMPLETED' }),
      });
      if (!res.ok) throw new Error('Failed to mark follow-up complete');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusyId(null);
    }
  }

  async function snooze(id: string, days: number) {
    setBusyId(id);
    try {
      const dueDate = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
      const res = await fetch('/api/follow-ups', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, due_date: dueDate, status: 'PENDING' }),
      });
      if (!res.ok) throw new Error('Failed to reschedule follow-up');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reschedule failed');
    } finally {
      setBusyId(null);
    }
  }

  async function removeFollowUp(id: string) {
    if (!confirm('Delete this follow-up?')) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/follow-ups?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete follow-up');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setBusyId(null);
    }
  }

  async function runJob(job: (typeof AUTOMATION_JOBS)[number]['job']) {
    setRunningJob(job);
    setJobResult(null);
    setError(null);
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job, limit: 20 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Job "${job}" failed`);
      const parts: string[] = [];
      if (typeof data.enqueued === 'number') parts.push(`${data.enqueued} enqueued`);
      if (typeof data.processed === 'number') parts.push(`${data.processed} processed`);
      if (typeof data.succeeded === 'number') parts.push(`${data.succeeded} succeeded`);
      if (typeof data.failed === 'number' && data.failed > 0) parts.push(`${data.failed} failed`);
      setJobResult(
        parts.length > 0
          ? `Job "${job.replace(/_/g, ' ')}" completed: ${parts.join(' · ')}.`
          : `Job "${job.replace(/_/g, ' ')}" completed successfully.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Automation job failed');
    } finally {
      setRunningJob(null);
    }
  }

  const filteredItems = items.filter((f) => {
    if (filter === 'OVERDUE' && !f.is_overdue) return false;
    if (filter === 'DUE_TODAY' && !f.is_due_today) return false;
    if (filter === 'UPCOMING' && !(f.status === 'PENDING' && !f.is_overdue && !f.is_due_today)) return false;
    if (filter === 'COMPLETED' && f.status !== 'COMPLETED') return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return [f.contact_name, f.company_name, f.title, f.notes]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Follow-ups & Daily Operations"
        subtitle="Manage overdue relationship commitments and run safe internal workflow automations."
        actions={
          <button
            onClick={() => load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      {error && (
        <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 border-t-2 border-t-rose-600 rounded-md p-4">
          <div className="text-[11px] uppercase font-semibold text-slate-500">Overdue</div>
          <div className="text-2xl font-semibold tabular-nums text-rose-700 mt-1">{summary.overdue}</div>
        </div>
        <div className="bg-white border border-slate-200 border-t-2 border-t-amber-500 rounded-md p-4">
          <div className="text-[11px] uppercase font-semibold text-slate-500">Due Today</div>
          <div className="text-2xl font-semibold tabular-nums text-amber-700 mt-1">{summary.due_today}</div>
        </div>
        <div className="bg-white border border-slate-200 border-t-2 border-t-blue-700 rounded-md p-4">
          <div className="text-[11px] uppercase font-semibold text-slate-500">Upcoming</div>
          <div className="text-2xl font-semibold tabular-nums mt-1">{summary.upcoming}</div>
        </div>
        <div className="bg-white border border-slate-200 border-t-2 border-t-emerald-600 rounded-md p-4">
          <div className="text-[11px] uppercase font-semibold text-slate-500">Completed</div>
          <div className="text-2xl font-semibold tabular-nums text-emerald-700 mt-1">{summary.completed}</div>
        </div>
      </div>

      {/* Internal Automations */}
      <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Internal Workflow Automations</h2>
            <p className="text-xs text-slate-500">Processes authorized workspace data only. Never sends LinkedIn messages.</p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded">
            <ShieldCheck className="h-3.5 w-3.5" /> Safe Internal Ops
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {AUTOMATION_JOBS.map((item) => (
            <div key={item.job} className="p-3.5 rounded-md border border-slate-200 flex flex-col justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                <p className="text-[11px] text-slate-500 mt-1 leading-snug">{item.desc}</p>
              </div>
              <button
                disabled={runningJob !== null}
                onClick={() => runJob(item.job)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-medium"
              >
                <Play className="h-3 w-3" />
                {runningJob === item.job ? 'Running...' : 'Run Now'}
              </button>
            </div>
          ))}
        </div>

        {jobResult && (
          <div className="p-3 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-900 font-mono break-all">
            {jobResult}
          </div>
        )}
      </section>

      {/* Follow-up list */}
      <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900">Scheduled Follow-ups ({filteredItems.length})</h2>
            <div className="flex flex-wrap gap-1 ml-0 sm:ml-2">
              {(
                [
                  { key: 'ALL', label: `All (${items.length})` },
                  { key: 'OVERDUE', label: `Overdue (${summary.overdue})` },
                  { key: 'DUE_TODAY', label: `Today (${summary.due_today})` },
                  { key: 'UPCOMING', label: `Upcoming (${summary.upcoming})` },
                  { key: 'COMPLETED', label: `Done (${summary.completed})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setFilter(tab.key)}
                  className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                    filter === tab.key
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <div className="relative w-full lg:w-64">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contact or title..."
              className="w-full rounded border border-slate-300 pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-600"
            />
          </div>
        </div>
        <div className="divide-y divide-slate-100">
          {loading && items.length === 0 && (
            <div className="p-10 text-center text-xs text-slate-500">Loading follow-ups...</div>
          )}
          {!loading && filteredItems.length === 0 && (
            <div className="p-10 text-center text-xs text-slate-500">
              {items.length === 0
                ? 'No follow-ups scheduled yet. Add follow-ups from any contact workspace or automatically when analyzing replies.'
                : 'No follow-ups match the current filter.'}
            </div>
          )}
          {filteredItems.map((f) => {
            const rel = formatRelativeDue(f.due_date);
            const busy = busyId === f.id;
            return (
              <div key={f.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/contacts/${f.contact_id}`} className="font-semibold text-slate-900 hover:text-blue-700">
                      {f.contact_name}
                    </Link>
                    {f.linkedin_url && (
                      <a
                        href={f.linkedin_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-slate-400 hover:text-blue-600"
                        title="Open LinkedIn profile"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <PriorityBadge priority={f.priority} />
                    {f.status === 'PENDING' ? (
                      <span
                        className={`text-[10px] font-semibold ${
                          rel.isOverdue ? 'text-rose-700' : rel.isToday ? 'text-amber-700' : 'text-slate-500'
                        }`}
                      >
                        {rel.label} ({f.due_date})
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold text-emerald-700">{f.status}</span>
                    )}
                  </div>
                  <div className="text-slate-700 font-medium">{f.title}</div>
                  {f.notes && <div className="text-slate-500">{f.notes}</div>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {f.status === 'PENDING' && (
                    <>
                      <button
                        disabled={busy}
                        onClick={() => snooze(f.id, 3)}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-600"
                        title="Reschedule +3 days"
                      >
                        <Clock className="h-3 w-3" /> +3d
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => snooze(f.id, 7)}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-600"
                        title="Reschedule +7 days"
                      >
                        +7d
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => markCompleted(f.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 text-xs font-medium text-slate-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Done
                      </button>
                    </>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => removeFollowUp(f.id)}
                    className="p-1.5 rounded border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-slate-400"
                    title="Delete follow-up"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
