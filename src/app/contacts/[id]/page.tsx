'use client';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ExternalLink,
  Sparkles,
  Send,
  Copy,
  Check,
  MessageSquareText,
  Trash2,
  CalendarPlus,
  ShieldCheck,
  AlertTriangle,
  Landmark,
  Zap,
} from 'lucide-react';
import { AiSourceBadge, ConfidenceBadge, PriorityBadge, ProvenanceTag, ScoreBar, StatusBadge } from '@/components/Badges';
import { QuickPasteWorkbench } from '@/components/QuickPasteWorkbench';
import {
  INVESTOR_STAGE_STATUSES,
  INVESTOR_TYPES,
  MESSAGE_STRATEGY_LABELS,
  WORKFLOW_STATUS_LABELS,
  WORKFLOW_STATUSES,
  type WorkflowStatus,
} from '@/lib/constants';
import type {
  AIAnalysisLogRecord,
  ConversationMessageRecord,
  ConversationRecord,
  EnrichedContact,
  OutreachActivityRecord,
} from '@/lib/db/types';
import { formatShortDate, todayDateStr } from '@/lib/utils';

interface ContactDetailPayload {
  contact: EnrichedContact;
  conversations: Array<ConversationRecord & { messages: ConversationMessageRecord[] }>;
  activities: OutreachActivityRecord[];
  ai_logs: AIAnalysisLogRecord[];
}

export default function ContactDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const [data, setData] = useState<ContactDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [language, setLanguage] = useState<'en' | 'hinglish'>('en');
  const [customContext, setCustomContext] = useState('');
  const [editedMessage, setEditedMessage] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [inboundReply, setInboundReply] = useState('');
  const [outboundCtx, setOutboundCtx] = useState('');
  const [notesDraft, setNotesDraft] = useState('');

  const [fuTitle, setFuTitle] = useState('');
  const [fuDate, setFuDate] = useState(todayDateStr());
  const [showQuickPaste, setShowQuickPaste] = useState(false);
  const [dealValueDraft, setDealValueDraft] = useState('');
  const [meetingDraft, setMeetingDraft] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/contacts/${id}`, { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      if (res.status === 404) {
        setData(null);
        return;
      }
      const json: ContactDetailPayload = await res.json();
      setData(json);
      setEditedMessage(json.contact.active_draft?.recommended_message || '');
      setNotesDraft(json.contact.existing_conversation_notes || '');
      setDealValueDraft(json.contact.deal_value_inr != null ? String(json.contact.deal_value_inr) : '');
      setMeetingDraft(Boolean(json.contact.meeting_scheduled));
    } finally {
      setLoading(false);
    }
  }, [id, router]);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function copyText(text: string, key: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function classify() {
    setBusy('classify');
    setNotice(null);
    try {
      const res = await fetch(`/api/contacts/${id}/classify`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Classification failed');
      setNotice(
        `Classified via ${json.meta.provider} (${json.meta.model}, prompt v${json.meta.prompt_version}).`,
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Classification failed');
    } finally {
      setBusy(null);
    }
  }

  async function generateDraft(strategy?: 'relationship_first' | 'business_opportunity' | 'direct_collaboration') {
    setBusy('draft');
    setNotice(null);
    try {
      const res = await fetch(`/api/contacts/${id}/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language,
          custom_context: customContext,
          strategy,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Draft generation failed');
      const gateStatus = json.draft?.quality_gate?.passed ? 'Quality Gate PASSED' : 'Quality Gate FLAGGED issues';
      setNotice(`Draft generated (${json.meta.provider}, ${language.toUpperCase()}) · ${gateStatus}. Review before sending manually on LinkedIn.`);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Draft failed');
    } finally {
      setBusy(null);
    }
  }

  async function updateDraftStatus(approval_status: 'APPROVED' | 'MANUALLY_SENT' | 'EDITED') {
    setBusy(approval_status);
    setNotice(null);
    try {
      const res = await fetch(`/api/contacts/${id}/draft`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recommended_message: editedMessage,
          approval_status,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Update failed');
      setNotice(
        approval_status === 'MANUALLY_SENT'
          ? 'Logged as manually sent on LinkedIn and saved to conversation history.'
          : approval_status === 'APPROVED'
            ? 'Draft approved. Open LinkedIn, paste manually, then click "Mark Manually Sent".'
            : 'Draft edits saved.',
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy(null);
    }
  }

  async function updateStage(workflow_status: WorkflowStatus) {
    setNotice(null);
    try {
      const res = await fetch(`/api/contacts/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflow_status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update stage');
      setNotice(`Stage updated to ${WORKFLOW_STATUS_LABELS[workflow_status]}.`);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to update stage.');
    }
  }

  async function saveNotes() {
    setBusy('notes');
    setNotice(null);
    try {
      const numericDeal = dealValueDraft.trim() ? Number(dealValueDraft.replace(/,/g, '')) : null;
      const res = await fetch(`/api/contacts/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          existing_conversation_notes: notesDraft,
          deal_value_inr: numericDeal !== null && Number.isFinite(numericDeal) && numericDeal >= 0 ? numericDeal : null,
          meeting_scheduled: meetingDraft,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save contact updates');
      setNotice('Notes, deal value & meeting status saved.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to save contact updates.');
    } finally {
      setBusy(null);
    }
  }

  async function analyzeReply(e: React.FormEvent) {
    e.preventDefault();
    if (!inboundReply.trim()) return;
    setBusy('reply');
    setNotice(null);
    try {
      const res = await fetch(`/api/contacts/${id}/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inbound_message: inboundReply,
          outbound_context: outboundCtx || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Reply analysis failed');
      setInboundReply('');
      setOutboundCtx('');
      setNotice(
        `Reply analyzed (${json.analysis.intent_type} / ${json.analysis.interest_level} interest). Stage updated to ${json.analysis.recommended_stage}.`,
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Reply analysis failed');
    } finally {
      setBusy(null);
    }
  }

  async function addFollowUp(e: React.FormEvent) {
    e.preventDefault();
    if (!fuTitle.trim()) return;
    setNotice(null);
    try {
      const res = await fetch('/api/follow-ups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: id,
          title: fuTitle,
          due_date: fuDate,
          priority: data?.contact.latest_score?.outreach_priority || 'Medium',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to schedule follow-up');
      setFuTitle('');
      setNotice('Follow-up scheduled.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to schedule follow-up.');
    }
  }

  async function deleteContact() {
    if (!confirm('Permanently delete this contact and all associated scores, drafts, and conversations?')) {
      return;
    }
    await fetch(`/api/contacts/${id}`, { method: 'DELETE' });
    router.push('/contacts');
  }

  if (loading && !data) {
    return <div className="p-8 text-sm text-slate-500">Loading intelligence workspace...</div>;
  }
  if (!data) {
    return (
      <div className="p-8 space-y-3">
        <p className="text-sm text-slate-700">Contact not found.</p>
        <Link href="/contacts" className="text-sm text-blue-700 hover:underline">
          ← Back to Connections
        </Link>
      </div>
    );
  }

  const c = data.contact;
  const s = c.latest_score;
  const d = c.active_draft;
  const ip = c.investor_profile;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 pb-5 border-b border-slate-200">
        <div className="space-y-2">
          <Link
            href="/contacts"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-blue-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Connections
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              {c.full_name}
            </h1>
            <StatusBadge status={c.workflow_status} />
            {s && <PriorityBadge priority={s.outreach_priority} />}
          </div>
          <p className="text-sm text-slate-600">
            {[c.current_designation, c.company_name].filter(Boolean).join(' · ') || 'No role supplied'}
            {c.location ? ` — ${c.location}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={c.workflow_status}
            onChange={(e) => updateStage(e.target.value as WorkflowStatus)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
          >
            {WORKFLOW_STATUSES.map((st) => (
              <option key={st} value={st}>{WORKFLOW_STATUS_LABELS[st]}</option>
            ))}
          </select>
          {c.linkedin_url && (
            <a
              href={c.linkedin_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-900"
            >
              <ExternalLink className="h-3.5 w-3.5 text-blue-700" />
              Open LinkedIn
            </a>
          )}
          <button
            type="button"
            onClick={() => setShowQuickPaste((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-semibold text-blue-700"
          >
            <Zap className="h-3.5 w-3.5" />
            {showQuickPaste ? 'Hide Quick Paste' : 'Quick Paste Profile'}
          </button>
          <button
            onClick={classify}
            disabled={busy === 'classify'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 text-white text-xs font-semibold"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {busy === 'classify' ? 'Analyzing...' : s ? 'Re-Analyze' : 'Analyze Contact'}
          </button>
          <button
            onClick={deleteContact}
            className="p-2 rounded-md border border-slate-300 bg-white hover:bg-rose-50 hover:border-rose-300 text-slate-500 hover:text-rose-700"
            title="Delete contact"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-blue-700" />
          <span>{notice}</span>
        </div>
      )}

      {showQuickPaste && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/30 p-3 space-y-2">
          <div className="text-xs text-blue-900 font-medium">
            Paste {c.full_name}&rsquo;s raw LinkedIn profile text (Ctrl+A → Copy) to extract role, company, experience &amp; posts, re-classify, and draft a personalized message.
          </div>
          <QuickPasteWorkbench
            key={c.id}
            compact
            initialContact={{
              id: c.id,
              full_name: c.full_name,
              linkedin_url: c.linkedin_url,
              company_name: c.company_name,
              current_designation: c.current_designation,
            }}
            onCompleted={() => {
              void load();
            }}
          />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Profile & Scores */}
        <div className="lg:col-span-5 space-y-5">
          {/* Verified vs Inferred Profile */}
          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
              Profile &amp; Provenance
            </h2>
            <dl className="space-y-2.5 text-xs">
              {[
                { label: 'Designation', key: 'current_designation', value: c.current_designation },
                { label: 'Company', key: 'company_name', value: c.company_name },
                { label: 'Industry', key: 'industry', value: c.industry },
                { label: 'Location', key: 'location', value: c.location },
                { label: 'Seniority', key: 'seniority', value: c.seniority },
                { label: 'Email', key: 'email', value: c.email },
                { label: 'Connected On', key: 'connected_on', value: c.connected_on ? formatShortDate(c.connected_on) : null },
                { label: 'Last Interaction', key: 'last_interaction_date', value: c.last_interaction_date ? formatShortDate(c.last_interaction_date) : null },
              ].map((row) => (
                <div key={row.key} className="flex items-start justify-between gap-3">
                  <dt className="text-slate-500 shrink-0">{row.label}</dt>
                  <dd className="text-right flex flex-col items-end gap-0.5">
                    <span className="font-medium text-slate-900">{row.value || '—'}</span>
                    <ProvenanceTag value={c.field_provenance[row.key]} />
                  </dd>
                </div>
              ))}
            </dl>
            {c.professional_background && (
              <div className="pt-2 border-t border-slate-100 text-xs">
                <div className="text-slate-500 font-medium mb-1">Background</div>
                <p className="text-slate-700 leading-relaxed">{c.professional_background}</p>
              </div>
            )}
            {c.raw_import_data && (
              <details className="pt-2 border-t border-slate-100 text-xs">
                <summary className="text-slate-500 font-medium cursor-pointer hover:text-slate-700">
                  Original imported source data (provenance)
                </summary>
                <pre className="mt-2 p-2.5 rounded bg-slate-50 border border-slate-200 text-[10px] overflow-x-auto max-h-40 text-slate-700">
                  {JSON.stringify(c.raw_import_data, null, 2)}
                </pre>
              </details>
            )}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <label className="block text-xs font-medium text-slate-600">
                Conversation / Relationship Notes
              </label>
              <textarea
                rows={3}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Add verified context or past interaction notes..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-blue-600"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Deal Value (₹ INR — counts toward ₹10L when Converted)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={dealValueDraft}
                    onChange={(e) => setDealValueDraft(e.target.value)}
                    placeholder="e.g., 150000"
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:border-blue-600"
                  />
                </div>
                <label className="flex items-center gap-2 pt-5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={meetingDraft}
                    onChange={(e) => setMeetingDraft(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Meeting / Live Demo Scheduled
                </label>
              </div>
              <button
                onClick={saveNotes}
                disabled={busy === 'notes'}
                className="px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
              >
                {busy === 'notes' ? 'Saving...' : 'Save Notes & Deal'}
              </button>
            </div>
          </div>

          {/* Classification & Scores */}
          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="text-sm font-semibold text-slate-900">AI Classification &amp; Scores</h2>
              {s && (
                <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                  {s.analysis_source === 'rules_baseline' ? 'Rules Baseline' : 'AI Analyzed'}
                </span>
              )}
            </div>

            {!s ? (
              <div className="py-6 text-center space-y-2">
                <p className="text-xs text-slate-500">Not classified yet.</p>
                <button
                  onClick={classify}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-blue-700 text-white text-xs font-semibold"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Run Classification
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {c.classifications.map((cl) => (
                    <span
                      key={cl.id}
                      className={`px-2 py-1 rounded text-[11px] font-medium border ${
                        cl.is_primary
                          ? 'bg-blue-50 text-blue-800 border-blue-200'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {cl.category} ({Math.round(cl.confidence)}%)
                    </span>
                  ))}
                </div>

                <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      Recommended: {s.recommended_product}
                    </span>
                    <span className="text-slate-600 font-semibold tabular-nums">
                      Composite {s.composite_score}/100
                    </span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">{s.opportunity_explanation}</p>
                </div>

                <div className="space-y-3">
                  <ScoreBar label="Business Relevance" value={s.business_relevance} rationale={s.score_rationale.business_relevance} />
                  <ScoreBar label="Decision-Making Authority" value={s.decision_making_authority} rationale={s.score_rationale.decision_making_authority} />
                  <ScoreBar label="Potential Buying Intent" value={s.potential_buying_intent} rationale={s.score_rationale.potential_buying_intent} />
                  <ScoreBar label="Investment Relevance" value={s.investment_relevance} rationale={s.score_rationale.investment_relevance} />
                  <ScoreBar label="Partnership Relevance" value={s.partnership_relevance} rationale={s.score_rationale.partnership_relevance} />
                </div>

                {s.score_rationale.caution_note && (
                  <div className="flex items-start gap-2 p-2.5 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>{s.score_rationale.caution_note}</span>
                  </div>
                )}

                {/* 5-Product Automatic Matching Matrix */}
                {s.product_matches && s.product_matches.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900">5-Opportunity Product Match Matrix</h3>
                      <div className="flex items-center gap-1.5">
                        <ConfidenceBadge level={s.confidence_level} />
                        <AiSourceBadge isFallback={s.is_fallback} provider={s.analysis_source} />
                      </div>
                    </div>
                    {s.insufficient_info && (
                      <div className="p-2 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                        Insufficient profile information — no confident recommendation generated. Enrich role and company first.
                      </div>
                    )}
                    <div className="space-y-2">
                      {s.product_matches.map((pm) => (
                        <div key={pm.product} className={`p-3 rounded-md border text-[11px] space-y-1.5 ${
                          pm.recommend_outreach ? 'bg-blue-50/40 border-blue-200' : 'bg-[#F8FAFC] border-slate-200'
                        }`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{pm.product}</span>
                            <div className="flex items-center gap-1.5">
                              <span className="tabular-nums font-semibold text-slate-800">{pm.relevance_score}/100</span>
                              <ConfidenceBadge level={pm.confidence} />
                            </div>
                          </div>
                          <div className="text-slate-600">{pm.reason_for_outreach}</div>
                          <div className="text-slate-500"><strong>DM Likelihood:</strong> {pm.decision_maker_likelihood} · <strong>Approach:</strong> {pm.recommended_approach}</div>
                          {pm.supporting_evidence.length > 0 && (
                            <div className="text-emerald-700"><strong>Evidence:</strong> {pm.supporting_evidence.join(' · ')}</div>
                          )}
                          {pm.missing_information.length > 0 && (
                            <div className="text-amber-700"><strong>Missing Info:</strong> {pm.missing_information.join(' · ')}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Investor Profile (when flagged) */}
          {(c.is_investor || ip) && (
            <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                <Landmark className="h-4 w-4 text-blue-700" />
                <h2 className="text-sm font-semibold text-slate-900">Investor Intelligence Profile</h2>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="text-slate-500 block mb-1">Type</label>
                  <select
                    value={ip?.investor_type || 'Angel Investor'}
                    onChange={async (e) => {
                      await fetch(`/api/contacts/${id}/investor`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ investor_type: e.target.value }),
                      });
                      await load();
                    }}
                    className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                  >
                    {INVESTOR_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-slate-500 block mb-1">Investor Stage</label>
                  <select
                    value={ip?.stage_status || 'IDENTIFIED'}
                    onChange={async (e) => {
                      await fetch(`/api/contacts/${id}/investor`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ stage_status: e.target.value }),
                      });
                      await load();
                    }}
                    className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                  >
                    {INVESTOR_STAGE_STATUSES.map((st) => (
                      <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="text-xs space-y-1 text-slate-600">
                <div><strong>Cheque Size:</strong> {ip?.typical_cheque_size || 'Not verified (never inferred)'}</div>
                <div><strong>Stage Focus:</strong> {ip?.investment_stage || 'Not verified'}</div>
                <div><strong>Accessibility:</strong> {ip?.founder_accessibility || 'Unknown'}</div>
                {ip?.fit_rationale && <p className="text-[11px] text-slate-500 pt-1">{ip.fit_rationale}</p>}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Outreach Workspace + Conversation Intelligence + Follow-ups */}
        <div className="lg:col-span-7 space-y-5">
          {/* Human-Approved LinkedIn Outreach Workspace */}
          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Human-Approved LinkedIn Outreach
                </h2>
                <p className="text-xs text-slate-500">
                  Generates 3 internal strategies and selects the best concise founder message. Manual send only.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as 'en' | 'hinglish')}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="en">English</option>
                  <option value="hinglish">Hindi-English (Hinglish)</option>
                </select>
                <button
                  onClick={() => generateDraft()}
                  disabled={busy === 'draft'}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
                >
                  <Send className="h-3.5 w-3.5" />
                  {busy === 'draft' ? 'Drafting...' : d ? 'Regenerate' : 'Generate Message'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-500 mr-1">Try strategy:</span>
              {(['relationship_first', 'business_opportunity', 'direct_collaboration'] as const).map((strat) => (
                <button
                  key={strat}
                  disabled={busy === 'draft'}
                  onClick={() => generateDraft(strat)}
                  className="px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-800 text-slate-600 font-medium"
                >
                  {MESSAGE_STRATEGY_LABELS[strat]}
                </button>
              ))}
            </div>

            {d?.quality_gate && (
              <div
                className={`p-3 rounded-md border text-xs space-y-1 ${
                  d.quality_gate.passed
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>
                    Message Quality Gate: {d.quality_gate.passed ? 'PASSED' : 'BLOCKED'} ({d.quality_gate.score}/100)
                  </span>
                  <span className="text-[11px] font-medium">{d.quality_gate.word_count} words</span>
                </div>
                {d.quality_gate.issues.map((issue, idx) => (
                  <div key={idx} className="text-[11px]">• {issue}</div>
                ))}
                {d.quality_gate.warnings.map((w, idx) => (
                  <div key={idx} className="text-[11px] text-amber-800">⚠ {w}</div>
                ))}
              </div>
            )}

            <input
              value={customContext}
              onChange={(e) => setCustomContext(e.target.value)}
              placeholder="Optional guidance for this message (e.g., 'Reference our clinic referral model' or 'Keep founder-to-angel tone')..."
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:border-blue-600"
            />

            {d && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
                  <span>
                    Selected strategy:{' '}
                    <strong className="text-blue-800">
                      {MESSAGE_STRATEGY_LABELS[d.selected_strategy]}
                    </strong>
                    {' · '}
                    <span className="text-slate-500">prompt v{d.prompt_version} ({d.ai_provider})</span>
                  </span>
                  <span className="font-semibold text-slate-700">{d.approval_status}</span>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-900">
                      Recommended Message (editable before approval)
                    </label>
                    <button
                      onClick={() => copyText(editedMessage, 'rec')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                    >
                      {copiedKey === 'rec' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKey === 'rec' ? 'Copied' : 'Copy Message'}
                    </button>
                  </div>
                  <textarea
                    rows={5}
                    value={editedMessage}
                    onChange={(e) => setEditedMessage(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm leading-relaxed focus:outline-none focus:border-blue-600"
                  />
                  <div className="text-[11px] text-slate-500 mt-1">
                    <strong>Objective:</strong> {d.conversational_objective}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => updateDraftStatus('EDITED')}
                    disabled={busy !== null}
                    className="px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                  >
                    Save Edit
                  </button>
                  <button
                    onClick={() => updateDraftStatus('APPROVED')}
                    disabled={busy !== null}
                    className="px-3.5 py-2 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold"
                  >
                    Approve Draft
                  </button>
                  {c.linkedin_url && (
                    <a
                      href={c.linkedin_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open on LinkedIn
                    </a>
                  )}
                  <button
                    onClick={() => updateDraftStatus('MANUALLY_SENT')}
                    disabled={busy !== null}
                    className="px-3.5 py-2 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                  >
                    Confirm Manually Sent
                  </button>
                </div>

                {/* Alternative + 3 internal strategies */}
                <details className="border border-slate-200 rounded-md">
                  <summary className="px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer bg-slate-50">
                    View alternative message &amp; all 3 internal strategies
                  </summary>
                  <div className="p-3 space-y-3 text-xs">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-slate-700">Alternative Message</span>
                        <button
                          onClick={() => copyText(d.alternative_message, 'alt')}
                          className="text-blue-700 hover:underline"
                        >
                          {copiedKey === 'alt' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <p className="text-slate-600 bg-slate-50 p-2.5 rounded border border-slate-200 whitespace-pre-wrap">
                        {d.alternative_message}
                      </p>
                    </div>
                    {(['relationship_first', 'business_opportunity', 'direct_collaboration'] as const).map((k) => (
                      <div key={k}>
                        <div className="font-semibold text-slate-600 mb-1">
                          {MESSAGE_STRATEGY_LABELS[k]}
                          {d.selected_strategy === k && ' (selected)'}
                        </div>
                        <p className="text-slate-600 whitespace-pre-wrap border-l-2 border-slate-200 pl-2.5">
                          {d.strategies[k]}
                        </p>
                      </div>
                    ))}
                    <p className="text-[11px] text-slate-500">
                      <strong>Selection rationale:</strong> {d.strategy_selection_reason}
                    </p>
                  </div>
                </details>
              </div>
            )}
          </div>

          {/* Multi-turn AI Conversation Intelligence */}
          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <MessageSquareText className="h-4 w-4 text-blue-700" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  AI Conversation Intelligence
                </h2>
                <p className="text-xs text-slate-500">
                  Paste any incoming LinkedIn reply to extract intent, objections, next stage, and a tailored response.
                </p>
              </div>
            </div>

            {data.conversations.length > 0 && (
              <div className="space-y-3">
                {data.conversations.map((cv) => (
                  <div key={cv.id} className="space-y-2.5">
                    {cv.latest_summary && (
                      <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">Latest Analysis:</span>
                          {cv.intent_type && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 font-medium">
                              Intent: {cv.intent_type}
                            </span>
                          )}
                          {cv.interest_level && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-800 font-medium">
                              Interest: {cv.interest_level}
                            </span>
                          )}
                        </div>
                        <p className="text-slate-700">{cv.latest_summary}</p>
                        {cv.objections.length > 0 && (
                          <div className="text-rose-700">
                            <strong>Objections:</strong> {cv.objections.join('; ')}
                          </div>
                        )}
                        {cv.recommended_next_action && (
                          <div className="text-slate-700">
                            <strong>Next Action:</strong> {cv.recommended_next_action}
                          </div>
                        )}
                        {cv.recommended_reply && (
                          <div className="mt-2 p-2.5 rounded bg-white border border-blue-200">
                            <div className="flex items-center justify-between mb-1">
                              <span className="font-semibold text-blue-800">Recommended Reply</span>
                              <button
                                onClick={() => copyText(cv.recommended_reply!, 'reply')}
                                className="text-blue-700 hover:underline font-medium"
                              >
                                {copiedKey === 'reply' ? 'Copied' : 'Copy Reply'}
                              </button>
                            </div>
                            <p className="text-slate-700 whitespace-pre-wrap">{cv.recommended_reply}</p>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                      {cv.messages.map((m) => (
                        <div
                          key={m.id}
                          className={`p-2.5 rounded-md text-xs border ${
                            m.direction === 'outbound'
                              ? 'bg-blue-50/60 border-blue-100 ml-6'
                              : 'bg-white border-slate-200 mr-6'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[10px] text-slate-500 mb-1">
                            <span className="font-semibold uppercase">
                              {m.direction === 'outbound' ? 'You (Outbound)' : `${c.full_name} (Reply)`}
                            </span>
                            <span>{formatShortDate(m.sent_at)}</span>
                          </div>
                          <p className="text-slate-700 whitespace-pre-wrap">{m.body}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={analyzeReply} className="space-y-2.5 pt-2 border-t border-slate-100">
              <textarea
                rows={2}
                value={outboundCtx}
                onChange={(e) => setOutboundCtx(e.target.value)}
                placeholder="Optional: paste the previous outbound message you sent (if not already logged above)..."
                className="w-full rounded-md border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:border-blue-600"
              />
              <textarea
                rows={3}
                required
                value={inboundReply}
                onChange={(e) => setInboundReply(e.target.value)}
                placeholder="Paste the LinkedIn reply you received from this contact..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={busy === 'reply'}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 text-white text-xs font-semibold"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {busy === 'reply' ? 'Analyzing Reply...' : 'Analyze Reply & Draft Response'}
              </button>
            </form>
          </div>

          {/* Follow-ups & Audit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <CalendarPlus className="h-3.5 w-3.5" />
                Follow-ups
              </h3>
              <form onSubmit={addFollowUp} className="space-y-2">
                <input
                  value={fuTitle}
                  onChange={(e) => setFuTitle(e.target.value)}
                  placeholder="Follow-up action..."
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={fuDate}
                    onChange={(e) => setFuDate(e.target.value)}
                    className="flex-1 rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded bg-blue-600 text-white text-xs font-medium"
                  >
                    Add
                  </button>
                </div>
              </form>
              <div className="space-y-1.5 text-xs">
                {c.pending_follow_ups.map((f) => (
                  <div key={f.id} className="p-2 rounded bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-700">{f.title}</span>
                    <span className="text-[10px] text-slate-500 whitespace-nowrap">{f.due_date}</span>
                  </div>
                ))}
                {c.pending_follow_ups.length === 0 && (
                  <p className="text-slate-400 text-[11px]">No pending follow-ups.</p>
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-4 space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Activity Audit Log
              </h3>
              <ul className="space-y-2 max-h-48 overflow-y-auto pr-1 text-xs">
                {data.activities.map((a) => (
                  <li key={a.id} className="border-l-2 border-slate-200 pl-2 py-0.5">
                    <div className="text-slate-700 leading-snug">{a.description}</div>
                    <div className="text-[10px] text-slate-400">{formatShortDate(a.created_at)}</div>
                  </li>
                ))}
                {data.activities.length === 0 && (
                  <li className="text-slate-400 text-[11px]">No activities logged yet.</li>
                )}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
