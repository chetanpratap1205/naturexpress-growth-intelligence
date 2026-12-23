'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MessageSquareText, Copy, Check, ArrowRight, AlertTriangle, Ban, Clock } from 'lucide-react';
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

export default function ConversationsPage() {
  const router = useRouter();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/conversations', { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const data = await res.json();
      setThreads(data.threads || []);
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

  return (
    <div>
      <PageHeader
        title="Conversation Intelligence"
        subtitle="Multi-turn reply decoding across 10 response categories — separating polite acknowledgements from real buying intent."
      />

      {loading && <div className="py-10 text-center text-sm text-slate-500">Loading conversations...</div>}

      {!loading && threads.length === 0 && (
        <div className="enterprise-card p-10 text-center space-y-2">
          <MessageSquareText className="h-6 w-6 text-slate-400 mx-auto" />
          <div className="text-sm font-medium text-slate-700">No conversations logged yet.</div>
          <p className="text-xs text-slate-500">
            Record a LinkedIn reply from the Outreach Workspace or any contact detail page to decode intent, objections, and what not to say.
          </p>
          <Link href="/outreach" className="inline-block pt-2 text-xs font-semibold text-blue-600 hover:underline">
            Open Outreach Workspace →
          </Link>
        </div>
      )}

      <div className="space-y-4">
        {threads.map((t) => (
          <div key={t.id} className="enterprise-card p-5 space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/contacts/${t.contact_id}`} className="text-sm font-semibold text-slate-900 hover:text-blue-600">
                    {t.contact_name}
                  </Link>
                  <StatusBadge status={t.workflow_status} />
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

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-md bg-[#F8FAFC] border border-slate-100 space-y-1">
                <div className="font-semibold text-slate-800">What This Person Means</div>
                <p className="text-slate-600 leading-snug">{t.what_they_mean || t.latest_summary || '—'}</p>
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
        ))}
      </div>
    </div>
  );
}
