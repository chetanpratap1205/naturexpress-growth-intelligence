'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MessageSquareText, Copy, Check, ArrowRight, AlertTriangle, Ban, Clock, Search, RefreshCw } from 'lucide-react';
import { PageHeader, StatusBadge } from '@/components/Badges';
import type { ConversationMessageRecord, ConversationRecord } from '@/lib/db/types';
import type { WorkflowStatus } from '@/lib/constants';
import { formatShortDate } from '@/lib/utils';

interface Thread extends ConversationRecord {
  contact_name: string;
  company_name: string | null;
  designation: string | null;
  workflow_status: WorkflowStatus;
  linkedin_url: string | null;
  is_investor: boolean;
  messages: ConversationMessageRecord[];
}

type ThreadFilter = 'ALL' | 'INBOUND' | 'OUTBOUND_ONLY';

export default function ConversationsPage() {
  const router = useRouter();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ThreadFilter>('ALL');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/conversations', { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load conversations');
      setThreads(data.threads || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load conversations');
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

  async function copy(id: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  const inboundThreads = threads.filter((t) => t.messages.some((m) => m.direction === 'inbound'));
  const outboundOnlyThreads = threads.filter((t) => !t.messages.some((m) => m.direction === 'inbound'));

  const filteredThreads = threads.filter((t) => {
    const hasInbound = t.messages.some((m) => m.direction === 'inbound');
    if (filter === 'INBOUND' && !hasInbound) return false;
    if (filter === 'OUTBOUND_ONLY' && hasInbound) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = [
        t.contact_name,
        t.company_name,
        t.designation,
        t.latest_summary,
        t.what_they_mean,
        ...t.messages.map((m) => m.body),
      ];
      return hay.filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
    }
    return true;
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Conversation Intelligence"
        subtitle="Separates outbound sends awaiting reply from real inbound replies decoded across intent and objections."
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

      {/* Filter & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-md p-3 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: 'ALL', label: `All Threads (${threads.length})` },
              { key: 'INBOUND', label: `Inbound Replies (${inboundThreads.length})` },
              { key: 'OUTBOUND_ONLY', label: `Awaiting Reply (${outboundOnlyThreads.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
                filter === tab.key
                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="relative w-full md:w-72">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search contact, company, or message..."
            className="w-full rounded border border-slate-300 pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-600"
          />
        </div>
      </div>

      {loading && <div className="py-10 text-center text-sm text-slate-500">Loading conversations...</div>}

      {!loading && filteredThreads.length === 0 && (
        <div className="enterprise-card p-10 text-center space-y-2">
          <MessageSquareText className="h-6 w-6 text-slate-400 mx-auto" />
          <div className="text-sm font-medium text-slate-700">
            {threads.length === 0
              ? 'No conversations logged yet.'
              : filter === 'INBOUND'
                ? 'No inbound replies logged yet.'
                : 'No conversations match your filter.'}
          </div>
          <p className="text-xs text-slate-500">
            Record a LinkedIn reply from the Outreach Workspace or any contact detail page to decode intent, objections, and what not to say.
          </p>
          <Link href="/outreach" className="inline-block pt-2 text-xs font-semibold text-blue-600 hover:underline">
            Open Outreach Workspace →
          </Link>
        </div>
      )}

      <div className="space-y-4">
        {filteredThreads.map((t) => {
          const outCount = t.messages.filter((m) => m.direction === 'outbound').length;
          const inCount = t.messages.filter((m) => m.direction === 'inbound').length;
          const latestMsg = t.messages[t.messages.length - 1];
          return (
          <div key={t.id} className="enterprise-card p-5 space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/contacts/${t.contact_id}`} className="text-sm font-semibold text-slate-900 hover:text-blue-600">
                    {t.contact_name}
                  </Link>
                  <StatusBadge status={t.workflow_status} />
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                      inCount > 0
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    {inCount > 0 ? `${inCount} Inbound · ${outCount} Outbound` : `Outbound Only (${outCount}) — Awaiting Reply`}
                  </span>
                  {t.response_category && (
                    <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold">
                      {t.response_category}
                    </span>
                  )}
                  {t.interest_level && (
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                      t.interest_level === 'High'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : t.interest_level === 'Negative'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}>
                      Interest: {t.interest_level}
                    </span>
                  )}
                  {t.polite_only_warning && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                      <AlertTriangle className="h-3 w-3" /> Polite Only ≠ Buying Intent
                    </span>
                  )}
                </div>
                <div className="text-slate-500 mt-0.5">
                  {[t.designation, t.company_name].filter(Boolean).join(' · ') || '—'} · {t.messages.length} message(s)
                  {t.last_message_at ? ` · Updated ${formatShortDate(t.last_message_at)}` : ''}
                </div>
              </div>
              <Link href={`/contacts/${t.contact_id}`} className="inline-flex items-center gap-1 font-semibold text-blue-600 hover:underline">
                Full Thread <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {latestMsg && (
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-slate-700">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Latest {latestMsg.direction === 'inbound' ? 'Inbound Reply' : 'Outbound Message'}
                </div>
                <p className="line-clamp-3 leading-relaxed whitespace-pre-wrap">{latestMsg.body}</p>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-md bg-[#F8FAFC] border border-slate-100 space-y-1">
                <div className="font-semibold text-slate-800">What This Person Means</div>
                <p className="text-slate-600 leading-snug">{t.what_they_mean || t.latest_summary || (inCount === 0 ? 'No inbound reply logged yet.' : '—')}</p>
              </div>
              <div className="p-3 rounded-md bg-rose-50/50 border border-rose-100 space-y-1">
                <div className="font-semibold text-rose-800 flex items-center gap-1">
                  <Ban className="h-3.5 w-3.5" /> What NOT to Say
                </div>
                <ul className="list-disc list-inside text-rose-700 space-y-0.5">
                  {(t.what_not_to_say && t.what_not_to_say.length > 0
                    ? t.what_not_to_say
                    : ['Avoid pitching immediately before addressing their actual message.']
                  ).map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>

            {t.objections.length > 0 && (
              <div className="text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">
                <strong>Objections Detected:</strong> {t.objections.join(' · ')}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
              {t.recommended_next_action && (
                <span><strong className="text-slate-800">Next Action:</strong> {t.recommended_next_action}</span>
              )}
              {t.follow_up_timing && (
                <span className="inline-flex items-center gap-1 text-blue-700 font-medium">
                  <Clock className="h-3.5 w-3.5" /> {t.follow_up_timing}
                </span>
              )}
            </div>

            {t.recommended_reply && (
              <div className="p-3 rounded-md bg-blue-50/40 border border-blue-100 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Best Recommended Response</span>
                  <button
                    onClick={() => copy(t.id, t.recommended_reply!)}
                    className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium"
                  >
                    {copiedId === t.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedId === t.id ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{t.recommended_reply}</p>
              </div>
            )}
          </div>
          );
        })}
      </div>
    </div>
  );
}
