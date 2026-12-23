'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Play, CheckCircle2, CalendarClock, ShieldCheck } from 'lucide-react';
import { PageHeader, PriorityBadge } from '@/components/Badges';
import type { FollowUpRecord } from '@/lib/db/types';
import { formatRelativeDue } from '@/lib/utils';

interface FollowUpItem extends FollowUpRecord {
  contact_name: string;
  company_name: string | null;
  is_overdue: boolean;
  is_due_today: boolean;
}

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
  const [runningJob, setRunningJob] = useState<string | null>(null);
  const [jobResult, setJobResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/follow-ups', { cache: 'no-store' });
    if (res.status === 401) {
      router.push('/login');
      return;
    }
    const data = await res.json();
    setItems(data.items || []);
    setSummary(data.summary || { overdue: 0, due_today: 0, upcoming: 0, completed: 0 });
  }, [router]);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function markCompleted(id: string) {
    await fetch('/api/follow-ups', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status: 'COMPLETED' }),
    });
    await load();
  }

  async function runJob(job: (typeof AUTOMATION_JOBS)[number]['job']) {
    setRunningJob(job);
    setJobResult(null);
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job, limit: 20 }),
      });
      const data = await res.json();
      setJobResult(`Job "${job}" completed: ${JSON.stringify(data)}`);
      await load();
    } finally {
      setRunningJob(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Follow-ups & Daily Operations"
        subtitle="Manage overdue relationship commitments and run safe internal workflow automations."
      />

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
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">Scheduled Follow-ups</h2>
        </div>
        <div className="divide-y divide-slate-100">
          {items.length === 0 && (
            <div className="p-10 text-center text-xs text-slate-500">
              No follow-ups scheduled yet. Add follow-ups from any contact workspace or automatically when analyzing replies.
            </div>
          )}
          {items.map((f) => {
            const rel = formatRelativeDue(f.due_date);
            return (
              <div key={f.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/contacts/${f.contact_id}`} className="font-semibold text-slate-900 hover:text-blue-700">
                      {f.contact_name}
                    </Link>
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
                {f.status === 'PENDING' && (
                  <button
                    onClick={() => markCompleted(f.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 text-xs font-medium text-slate-700 shrink-0"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Mark Complete
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
