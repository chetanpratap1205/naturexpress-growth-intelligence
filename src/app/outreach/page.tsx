'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  Send,
  Sparkles,
  Edit3,
  MessageSquarePlus,
  CalendarPlus,
  AlertTriangle,
} from 'lucide-react';
import { AiSourceBadge, PageHeader, PriorityBadge, StatusBadge } from '@/components/Badges';
import { MESSAGE_STRATEGY_LABELS, type WorkflowStatus } from '@/lib/constants';
import type { EnrichedContact } from '@/lib/db/types';
import { todayDateStr } from '@/lib/utils';

const QUEUE_TABS: Array<{ key: WorkflowStatus | 'ALL_READY'; label: string }> = [
  { key: 'ALL_READY', label: 'Needs Review & Send' },
  { key: 'MESSAGE_READY', label: 'Message Ready' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'MANUALLY_SENT', label: 'Manually Sent' },
  { key: 'ANALYZED', label: 'Analyzed (No Draft)' },
];

export default function OutreachPage() {
  const [tab, setTab] = useState<WorkflowStatus | 'ALL_READY'>('ALL_READY');
  const [contacts, setContacts] = useState<EnrichedContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showAltMap, setShowAltMap] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  const [replyContact, setReplyContact] = useState<EnrichedContact | null>(null);
  const [replyText, setReplyText] = useState('');
  const [followUpContact, setFollowUpContact] = useState<EnrichedContact | null>(null);
  const [fuTitle, setFuTitle] = useState('');
  const [fuDate, setFuDate] = useState(todayDateStr());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ pageSize: '100', sortBy: 'composite_score', sortDir: 'desc' });
      if (tab !== 'ALL_READY') qs.set('status', tab);
      const res = await fetch(`/api/contacts?${qs.toString()}`, { cache: 'no-store' });
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      const data = await res.json();
      let list: EnrichedContact[] = data.items || [];
      if (tab === 'ALL_READY') {
        list = list.filter((c) => ['MESSAGE_READY', 'APPROVED'].includes(c.workflow_status));
      }
      setContacts(list);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    load();
  }, [load]);

  async function copyMessage(id: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  async function generateDraft(id: string) {
    setBusyId(id);
    setNotice(null);
    const res = await fetch(`/api/contacts/${id}/draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const json = await res.json();
    if (!res.ok) setNotice({ type: 'err', text: json.error || 'Draft generation failed.' });
    else setNotice({ type: 'ok', text: 'Message draft generated and queued for your review.' });
    setBusyId(null);
    await load();
  }

  async function setDraftStatus(id: string, approval_status: 'APPROVED' | 'MANUALLY_SENT' | 'EDITED', text?: string) {
    setBusyId(id);
    setNotice(null);
    const res = await fetch(`/api/contacts/${id}/draft`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approval_status, ...(text !== undefined ? { recommended_message: text } : {}) }),
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice({ type: 'err', text: json.error || 'Update blocked by quality gate or duplicate lock.' });
    } else {
      setNotice({
        type: 'ok',
        text:
          approval_status === 'MANUALLY_SENT'
            ? 'Recorded as manually sent on LinkedIn. Duplicate outreach is now locked.'
            : approval_status === 'APPROVED'
              ? 'Draft approved. Open LinkedIn, paste manually, then confirm sent.'
              : 'Draft edits saved.',
      });
      setEditingId(null);
    }
    setBusyId(null);
    await load();
  }

  async function submitReply(e: React.FormEvent) {
    e.preventDefault();
    if (!replyContact || !replyText.trim()) return;
    setBusyId(replyContact.id);
    const res = await fetch(`/api/contacts/${replyContact.id}/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inbound_message: replyText }),
    });
    const json = await res.json();
    if (!res.ok) setNotice({ type: 'err', text: json.error || 'Failed to analyze reply' });
    else setNotice({ type: 'ok', text: `Reply analyzed: ${json.analysis.response_category || json.analysis.intent_type} (${json.analysis.interest_level} interest).` });
    setReplyContact(null);
    setReplyText('');
    setBusyId(null);
    await load();
  }

  async function submitFollowUp(e: React.FormEvent) {
    e.preventDefault();
    if (!followUpContact || !fuTitle.trim()) return;
    setBusyId(followUpContact.id);
    const res = await fetch('/api/follow-ups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contact_id: followUpContact.id,
        title: fuTitle,
        due_date: fuDate,
        priority: followUpContact.latest_score?.outreach_priority || 'Medium',
      }),
    });
    const json = await res.json();
    if (!res.ok) setNotice({ type: 'err', text: json.error || 'Failed to schedule follow-up' });
    else setNotice({ type: 'ok', text: `Follow-up scheduled for ${followUpContact.full_name} on ${fuDate}.` });
    setFollowUpContact(null);
    setFuTitle('');
    setBusyId(null);
    await load();
  }

  return (
    <div>
      <PageHeader
        title="Outreach Workspace"
        subtitle="Human-approved messaging with personalization evidence, objection prep, duplicate locks, and inline response logging."
      />

      <div className="mb-5 p-3.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2.5">
        <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
        <div>
          <strong>Human-Operated LinkedIn Policy:</strong> NRI never uses bots, scraping, or unattended sending. Review, copy, paste manually on LinkedIn, then click <em>Mark Manually Sent</em>.
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 mb-5 border-b border-slate-200 pb-3">
        {QUEUE_TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              tab === t.key
                ? 'bg-blue-600 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className={`mb-4 p-3 rounded-md border text-xs flex items-center gap-2 ${
          notice.type === 'err' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-800'
        }`}>
          {notice.type === 'err' && <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {loading && <div className="py-10 text-center text-sm text-slate-500">Loading outreach workspace...</div>}

      {!loading && contacts.length === 0 && (
        <div className="enterprise-card p-10 text-center space-y-2">
          <div className="text-sm font-medium text-slate-700">No contacts in this queue view.</div>
          <p className="text-xs text-slate-500">
            Process imported contacts inside the{' '}
            <Link href="/automation" className="text-blue-600 hover:underline">Automation Centre</Link>{' '}
            or pick contacts from{' '}
            <Link href="/contacts" className="text-blue-600 hover:underline">Connections</Link>.
          </p>
        </div>
      )}

      <div className="space-y-4">
        {contacts.map((c) => {
          const d = c.active_draft;
          const s = c.latest_score;
          const showingAlt = Boolean(showAltMap[c.id]);
          const isEditing = editingId === c.id;
          const alreadySent = d?.approval_status === 'MANUALLY_SENT' || c.workflow_status === 'MANUALLY_SENT';
          return (
            <div key={c.id} className="enterprise-card p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/contacts/${c.id}`} className="text-sm font-semibold text-slate-900 hover:text-blue-600">
                      {c.full_name}
                    </Link>
                    <StatusBadge status={c.workflow_status} />
                    {s && <PriorityBadge priority={s.outreach_priority} />}
                    {d && <AiSourceBadge isFallback={d.is_fallback} provider={d.ai_provider} />}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {[c.current_designation, c.company_name].filter(Boolean).join(' · ') || 'No role supplied'}
                    {s ? ` · ${s.recommended_product} (Score ${s.composite_score})` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {c.linkedin_url && (
                    <a
                      href={c.linkedin_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-blue-600" />
                      Open Profile
                    </a>
                  )}
                  <button
                    onClick={() => { setFollowUpContact(c); setFuTitle(`Follow up: ${c.full_name}`); }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                  >
                    <CalendarPlus className="h-3.5 w-3.5" />
                    Follow-up
                  </button>
                  <button
                    onClick={() => setReplyContact(c)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    Record Reply
                  </button>
                </div>
              </div>

              {d ? (
                <div className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <div className="flex flex-wrap gap-2">
                      <span>Strategy: <strong className="text-slate-700">{MESSAGE_STRATEGY_LABELS[d.selected_strategy]}</strong></span>
                      <span>·</span>
                      <span>Objective: <strong className="text-slate-700">{d.conversational_objective}</strong></span>
                    </div>
                    <button
                      onClick={() => setShowAltMap({ ...showAltMap, [c.id]: !showingAlt })}
                      className="text-blue-600 hover:underline font-medium"
                    >
                      {showingAlt ? 'Show Primary Draft' : 'View Alternative Approach'}
                    </button>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        rows={4}
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        className="w-full rounded-md border border-blue-300 px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-100"
                      />
                      <div className="flex gap-2">
                        <button
                          onClick={() => setDraftStatus(c.id, 'EDITED', editText)}
                          className="px-3 py-1.5 rounded bg-blue-600 text-white font-semibold"
                        >
                          Save Edit
                        </button>
                        <button onClick={() => setEditingId(null)} className="px-3 py-1.5 rounded border border-slate-200 text-slate-600">
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-md bg-[#F8FAFC] border border-slate-200 text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                      {showingAlt ? d.alternative_message : d.recommended_message}
                    </div>
                  )}

                  {/* Evidence / Objection / Next Step */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
                    <div className="p-2.5 rounded border border-slate-100 bg-white">
                      <div className="font-semibold text-slate-700 mb-0.5">Supporting Evidence</div>
                      <div className="text-slate-500">
                        {d.supporting_evidence && d.supporting_evidence.length > 0
                          ? d.supporting_evidence.join(' · ')
                          : 'Verified profile context only'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded border border-amber-100 bg-amber-50/40">
                      <div className="font-semibold text-amber-800 mb-0.5">Potential Objection</div>
                      <div className="text-slate-600">{d.potential_objection || 'Timing or existing workflow preference.'}</div>
                    </div>
                    <div className="p-2.5 rounded border border-blue-100 bg-blue-50/40">
                      <div className="font-semibold text-blue-800 mb-0.5">Suggested Next Step</div>
                      <div className="text-slate-600">{d.suggested_next_step || 'Qualify need before booking a call.'}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      onClick={() => copyMessage(c.id, showingAlt ? d.alternative_message : d.recommended_message)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 font-medium text-slate-700"
                    >
                      {copiedId === c.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedId === c.id ? 'Copied!' : 'Copy Message'}
                    </button>
                    {!alreadySent && (
                      <button
                        onClick={() => { setEditingId(c.id); setEditText(d.recommended_message); }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 font-medium text-slate-700"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit Draft
                      </button>
                    )}
                    {c.workflow_status === 'MESSAGE_READY' && (
                      <button
                        disabled={busyId === c.id}
                        onClick={() => setDraftStatus(c.id, 'APPROVED')}
                        className="px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                      >
                        Approve Draft
                      </button>
                    )}
                    {!alreadySent && ['MESSAGE_READY', 'APPROVED'].includes(c.workflow_status) && (
                      <button
                        disabled={busyId === c.id}
                        onClick={() => setDraftStatus(c.id, 'MANUALLY_SENT')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Mark Manually Sent
                      </button>
                    )}
                    {alreadySent && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 text-slate-600 font-medium">
                        Duplicate outreach locked (already sent)
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span>No outreach message drafted yet for this contact.</span>
                  <button
                    disabled={busyId === c.id}
                    onClick={() => generateDraft(c.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {busyId === c.id ? 'Drafting...' : 'Generate Draft'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Record Response Modal */}
      {replyContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/25 p-4">
          <form onSubmit={submitReply} className="bg-white border border-slate-200 rounded-md shadow-lg w-full max-w-lg p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-slate-900">Record LinkedIn Response — {replyContact.full_name}</h3>
            <p className="text-slate-500">Paste their exact reply. Conversation Intelligence will classify intent, warn against politeness traps, and suggest the best response.</p>
            <textarea
              required rows={4}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Paste their LinkedIn message here..."
              className="w-full rounded-md border border-slate-200 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReplyContact(null)} className="px-3 py-1.5 rounded border border-slate-200 text-slate-600">Cancel</button>
              <button type="submit" disabled={busyId !== null} className="px-4 py-1.5 rounded bg-blue-600 text-white font-semibold">Analyze Reply</button>
            </div>
          </form>
        </div>
      )}

      {/* Schedule Follow-up Modal */}
      {followUpContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/25 p-4">
          <form onSubmit={submitFollowUp} className="bg-white border border-slate-200 rounded-md shadow-lg w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-slate-900">Schedule Follow-up — {followUpContact.full_name}</h3>
            <input required value={fuTitle} onChange={(e) => setFuTitle(e.target.value)} placeholder="Follow-up action" className="w-full rounded-md border border-slate-200 px-3 py-2" />
            <input required type="date" value={fuDate} onChange={(e) => setFuDate(e.target.value)} className="w-full rounded-md border border-slate-200 px-3 py-2" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setFollowUpContact(null)} className="px-3 py-1.5 rounded border border-slate-200 text-slate-600">Cancel</button>
              <button type="submit" disabled={busyId !== null} className="px-4 py-1.5 rounded bg-blue-600 text-white font-semibold">Save Follow-up</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
