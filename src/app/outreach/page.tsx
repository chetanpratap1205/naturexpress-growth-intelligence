'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
  XCircle,
  RefreshCw,
  Search,
  FilePlus2,
} from 'lucide-react';
import { AiSourceBadge, ConfidenceBadge, PageHeader, PriorityBadge, StatusBadge } from '@/components/Badges';
import { WhatsAppPresetButton } from '@/components/WhatsAppPresetButton';
import { MESSAGE_STRATEGY_LABELS } from '@/lib/constants';
import type { ContactResearchRecord, EnrichedContact } from '@/lib/db/types';
import { formatShortDate, todayDateStr } from '@/lib/utils';

type QueueTab = 'ALL_READY' | 'MESSAGE_READY' | 'APPROVED' | 'MANUALLY_SENT' | 'ANALYZED' | 'REJECTED';

interface QueueItem extends EnrichedContact {
  priority_score: number;
  why_it_matters: string;
  evidence_tags: string[];
  next_action: string;
  latest_research?: ContactResearchRecord | null;
}

interface CampaignOption {
  id: string;
  name: string;
  product_focus: string;
  status: string;
}

const QUEUE_TABS: Array<{ key: QueueTab; label: string }> = [
  { key: 'ALL_READY', label: 'Needs Review & Send' },
  { key: 'MESSAGE_READY', label: 'Message Ready' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'MANUALLY_SENT', label: 'Manually Sent' },
  { key: 'ANALYZED', label: 'Analyzed (No Draft)' },
  { key: 'REJECTED', label: 'Rejected Drafts' },
];

const PRODUCTS = [
  'Doctor Diary',
  'TaxoBrain',
  'EUDR Compliance',
  'Investment',
  'Strategic Partnerships',
];

export default function OutreachPage() {
  const router = useRouter();
  const [tab, setTab] = useState<QueueTab>('ALL_READY');
  const [productFilter, setProductFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [confidenceFilter, setConfidenceFilter] = useState('');
  const [campaignId, setCampaignId] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('campaignId') || '';
  });
  const [campaigns, setCampaigns] = useState<CampaignOption[]>([]);
  const [contacts, setContacts] = useState<QueueItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [showAltMap, setShowAltMap] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [regenId, setRegenId] = useState<string | null>(null);
  const [regenNote, setRegenNote] = useState('');
  const [bioId, setBioId] = useState<string | null>(null);
  const [bioText, setBioText] = useState('');
  const [followUpDaysOnSend, setFollowUpDaysOnSend] = useState<Record<string, number>>({});

  const [replyContact, setReplyContact] = useState<QueueItem | null>(null);
  const [replyText, setReplyText] = useState('');
  const [followUpContact, setFollowUpContact] = useState<QueueItem | null>(null);
  const [fuTitle, setFuTitle] = useState('');
  const [fuDate, setFuDate] = useState(todayDateStr());

  const fetchQueue = useCallback(async () => {
    const qs = new URLSearchParams({ tab, limit: '80' });
    if (productFilter) qs.set('product', productFilter);
    if (priorityFilter) qs.set('priority', priorityFilter);
    if (confidenceFilter) qs.set('confidence', confidenceFilter);
    if (campaignId) qs.set('campaignId', campaignId);
    const res = await fetch(`/api/outreach/queue?${qs.toString()}`, { cache: 'no-store' });
    if (res.status === 401) {
      router.push('/login');
      return null;
    }
    if (!res.ok) throw new Error('Failed to load outreach queue');
    return (await res.json()) as { items: QueueItem[]; total: number; campaigns: CampaignOption[] };
  }, [tab, productFilter, priorityFilter, confidenceFilter, campaignId, router]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchQueue();
      if (!data) return;
      setContacts(data.items || []);
      setTotal(data.total || 0);
      setCampaigns(data.campaigns || []);
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to load queue' });
    } finally {
      setLoading(false);
    }
  }, [fetchQueue]);

  useEffect(() => {
    let active = true;
    fetchQueue()
      .then((data) => {
        if (!active || !data) return;
        setContacts(data.items || []);
        setTotal(data.total || 0);
        setCampaigns(data.campaigns || []);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to load queue' });
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchQueue]);

  async function copyMessage(id: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  async function generateDraft(id: string, customContext?: string) {
    setBusyId(id);
    setNotice(null);
    const res = await fetch(`/api/contacts/${id}/draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(customContext?.trim() ? { custom_context: customContext.trim() } : {}),
    });
    const json = await res.json();
    if (!res.ok) setNotice({ type: 'err', text: json.error || 'Draft generation failed.' });
    else setNotice({ type: 'ok', text: customContext ? 'Message regenerated with your guidance.' : 'Message draft generated and queued for your review.' });
    setRegenId(null);
    setRegenNote('');
    setBusyId(null);
    await load();
  }

  async function requestResearch(c: QueueItem) {
    setBusyId(c.id);
    setNotice(null);
    const res = await fetch(`/api/contacts/${c.id}/research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'run_now',
        product_focus: c.latest_score?.recommended_product || undefined,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice({ type: 'err', text: json.error || 'Public research request failed.' });
    } else {
      const fCount = json.research?.findings?.length ?? 0;
      setNotice({
        type: 'ok',
        text: `Public research saved for ${c.full_name} (${fCount} finding(s), confidence: ${json.research?.confidence_level || 'Low'}).`,
      });
    }
    setBusyId(null);
    await load();
  }

  async function saveBioAndReanalyze(c: QueueItem) {
    if (!bioText.trim()) return;
    setBusyId(c.id);
    setNotice(null);
    const mergedBg = [c.professional_background, bioText.trim()].filter(Boolean).join('\n\n');
    const patchRes = await fetch(`/api/contacts/${c.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ professional_background: mergedBg }),
    });
    if (!patchRes.ok) {
      setNotice({ type: 'err', text: 'Failed to save pasted profile context.' });
      setBusyId(null);
      return;
    }
    await fetch(`/api/contacts/${c.id}/classify`, { method: 'POST' });
    setNotice({
      type: 'ok',
      text: `Saved supplied context for ${c.full_name} and re-analyzed opportunity.`,
    });
    setBioId(null);
    setBioText('');
    setBusyId(null);
    await load();
  }

  async function setDraftStatus(
    c: QueueItem,
    approval_status: 'APPROVED' | 'MANUALLY_SENT' | 'EDITED' | 'REJECTED',
    text?: string,
  ) {
    setBusyId(c.id);
    setNotice(null);
    const selectedFollowUpDays =
      approval_status === 'MANUALLY_SENT' ? followUpDaysOnSend[c.id] ?? 7 : null;
    const activeCamp = campaigns.find((cp) => cp.id === campaignId);
    const res = await fetch(`/api/contacts/${c.id}/draft`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        approval_status,
        ...(text !== undefined ? { recommended_message: text } : {}),
        ...(selectedFollowUpDays && selectedFollowUpDays > 0
          ? { schedule_follow_up_days: selectedFollowUpDays }
          : {}),
        ...(activeCamp ? { campaign_id: activeCamp.id, campaign_label: activeCamp.name } : {}),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice({ type: 'err', text: json.error || 'Update blocked by quality gate or duplicate lock.' });
    } else {
      const fuNote = json.follow_up ? ` Follow-up scheduled for ${json.follow_up.due_date}.` : '';
      setNotice({
        type: 'ok',
        text:
          approval_status === 'MANUALLY_SENT'
            ? `Recorded as manually sent on LinkedIn. Duplicate outreach locked.${fuNote}`
            : approval_status === 'APPROVED'
              ? 'Draft approved. Open LinkedIn, paste manually, then confirm sent.'
              : approval_status === 'REJECTED'
                ? 'Draft rejected and moved out of the approval queue.'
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
        title="Outreach Workspace (Copilot Inbox)"
        subtitle="Priority-ranked approval inbox with public research evidence, manual LinkedIn handoff, context paste, and 1-click follow-up scheduling."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/playbook"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Playbook
            </Link>
            <Link
              href="/quick-paste"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Quick Paste
            </Link>
            <button
              onClick={() => load()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        }
      />

      <div className="mb-4 p-3.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2.5">
        <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
        <div>
          <strong>Human-Operated LinkedIn Policy:</strong> Copy and Open Profile never mark a message as sent. Paste manually on LinkedIn, then confirm <em>Mark Manually Sent</em>.
        </div>
      </div>

      {/* Tabs + Filters */}
      <div className="enterprise-card p-3.5 mb-5 space-y-3">
        <div className="flex flex-wrap gap-1.5">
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

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-2 border-t border-slate-100">
          <select value={productFilter} onChange={(e) => setProductFilter(e.target.value)} className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
            <option value="">All Products / Tracks</option>
            {PRODUCTS.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
            <option value="">All Priorities</option>
            <option value="High">High Priority</option>
            <option value="Medium">Medium Priority</option>
            <option value="Low">Low Priority</option>
          </select>
          <select value={confidenceFilter} onChange={(e) => setConfidenceFilter(e.target.value)} className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
            <option value="">All Confidence</option>
            <option value="High">High Confidence</option>
            <option value="Medium">Medium Confidence</option>
            <option value="Low">Low Confidence</option>
          </select>
          <select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
            <option value="">All Campaigns</option>
            {campaigns.map((cp) => (
              <option key={cp.id} value={cp.id}>{cp.name} ({cp.status})</option>
            ))}
          </select>
        </div>
        <div className="text-[11px] text-slate-500">
          Showing <strong className="text-slate-700">{contacts.length}</strong> of <strong className="text-slate-700">{total}</strong> eligible contacts, ordered by Next Best Contact priority score.
        </div>
      </div>

      {notice && (
        <div className={`mb-4 p-3 rounded-md border text-xs flex items-center gap-2 ${
          notice.type === 'err' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-800'
        }`}>
          {notice.type === 'err' && <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {loading && <div className="py-10 text-center text-sm text-slate-500">Loading Copilot approval queue...</div>}

      {!loading && contacts.length === 0 && (
        <div className="enterprise-card p-10 text-center space-y-2">
          <div className="text-sm font-medium text-slate-700">No contacts match this queue filter.</div>
          <p className="text-xs text-slate-500">
            Launch a pilot batch or process queued contacts in the{' '}
            <Link href="/automation" className="text-blue-600 hover:underline">Automation Centre</Link>.
          </p>
        </div>
      )}

      <div className="space-y-4">
        {contacts.map((c) => {
          const d = c.active_draft;
          const s = c.latest_score;
          const r = c.latest_research;
          const showingAlt = Boolean(showAltMap[c.id]);
          const isEditing = editingId === c.id;
          const isRegenOpen = regenId === c.id;
          const isBioOpen = bioId === c.id;
          const alreadySent = d?.approval_status === 'MANUALLY_SENT' || c.workflow_status === 'MANUALLY_SENT';
          const fuDays = followUpDaysOnSend[c.id] ?? 7;

          return (
            <div key={c.id} className="enterprise-card p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/contacts/${c.id}`} className="text-sm font-semibold text-slate-900 hover:text-blue-600">
                      {c.full_name}
                    </Link>
                    <span className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-semibold tabular-nums">
                      Next Best: {c.priority_score}
                    </span>
                    <StatusBadge status={c.workflow_status} />
                    {s && <PriorityBadge priority={s.outreach_priority} />}
                    {s?.confidence_level && <ConfidenceBadge level={s.confidence_level} />}
                    {d && <AiSourceBadge isFallback={d.is_fallback} provider={d.ai_provider} />}
                  </div>
                  <div className="text-xs text-slate-500">
                    {[c.current_designation, c.company_name, c.location].filter(Boolean).join(' · ') || 'No role supplied'}
                    {s ? ` · ${s.recommended_product} (Fit ${s.composite_score})` : ''}
                    {d?.campaign_label ? ` · Campaign: ${d.campaign_label}` : ''}
                  </div>
                  <div className="text-[11px] text-slate-700">
                    <strong>Why selected:</strong> {c.why_it_matters}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                    disabled={busyId === c.id}
                    onClick={() => requestResearch(c)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                  >
                    <Search className="h-3.5 w-3.5 text-indigo-600" />
                    Research
                  </button>
                  <button
                    onClick={() => { setBioId(isBioOpen ? null : c.id); setBioText(''); }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                    Paste Bio
                  </button>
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
                    Reply
                  </button>
                </div>
              </div>

              {/* Inline Paste Public Bio / Context Drawer */}
              {isBioOpen && (
                <div className="p-3 rounded-md border border-indigo-200 bg-indigo-50/40 space-y-2 text-xs">
                  <div className="font-semibold text-indigo-900">Paste verified bio, company summary, or role notes</div>
                  <textarea
                    rows={3}
                    value={bioText}
                    onChange={(e) => setBioText(e.target.value)}
                    placeholder="Paste relevant public details you saw on their profile or company website..."
                    className="w-full rounded border border-indigo-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <div className="flex gap-2">
                    <button
                      disabled={busyId === c.id || !bioText.trim()}
                      onClick={() => saveBioAndReanalyze(c)}
                      className="px-3 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                    >
                      Save Context &amp; Re-Analyze
                    </button>
                    <button onClick={() => setBioId(null)} className="px-3 py-1 rounded border border-slate-200 bg-white text-slate-600">
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Research Evidence Summary + Missing Info */}
              {(r || (c.missing_fields && c.missing_fields.length > 0)) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2.5 rounded border border-slate-200 bg-[#F8FAFC] space-y-1">
                    <div className="font-semibold text-slate-700">
                      Public Research {r ? `(${r.confidence_level} · ${formatShortDate(r.researched_at)})` : '(not run yet)'}
                    </div>
                    {r ? (
                      <>
                        {r.company_summary && <div className="text-slate-600">{r.company_summary}</div>}
                        {r.findings.slice(0, 3).map((f, idx) => (
                          <div key={idx} className="text-slate-600">
                            • [{f.verification_status}] {f.claim}{' '}
                            {f.source_url && (
                              <a href={f.source_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                                source
                              </a>
                            )}
                          </div>
                        ))}
                      </>
                    ) : (
                      <div className="text-slate-400">Click &ldquo;Research&rdquo; to run selective public web lookup (zero LinkedIn scraping).</div>
                    )}
                  </div>
                  <div className="p-2.5 rounded border border-amber-100 bg-amber-50/40 space-y-1">
                    <div className="font-semibold text-amber-800">Missing Information to Verify</div>
                    <div className="text-slate-600">
                      {r?.missing_information?.length
                        ? r.missing_information.join(' · ')
                        : c.missing_fields?.length
                          ? c.missing_fields.map((f) => f.replace(/_/g, ' ')).join(' · ')
                          : 'No major missing fields flagged.'}
                    </div>
                  </div>
                </div>
              )}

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
                          onClick={() => setDraftStatus(c, 'EDITED', editText)}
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

                  {isRegenOpen && (
                    <div className="flex flex-col sm:flex-row gap-2 p-2.5 rounded border border-blue-200 bg-blue-50/40">
                      <input
                        value={regenNote}
                        onChange={(e) => setRegenNote(e.target.value)}
                        placeholder="Optional instruction (e.g. shorter, mention GST filing, ask for feedback)..."
                        className="flex-1 rounded border border-blue-200 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <button
                        disabled={busyId === c.id}
                        onClick={() => generateDraft(c.id, regenNote)}
                        className="px-3 py-1.5 rounded bg-blue-600 text-white font-semibold whitespace-nowrap"
                      >
                        Regenerate Now
                      </button>
                      <button onClick={() => setRegenId(null)} className="px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-600">
                        Cancel
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      onClick={() => copyMessage(c.id, showingAlt ? d.alternative_message : d.recommended_message)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 font-medium text-slate-700"
                    >
                      {copiedId === c.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedId === c.id ? 'Copied!' : 'Copy Message'}
                    </button>
                    <WhatsAppPresetButton
                      contactId={c.id}
                      fullName={c.full_name}
                      companyName={c.company_name}
                      product={c.latest_score?.recommended_product}
                      notes={c.existing_conversation_notes}
                      onNotice={(msg) => setNotice(msg)}
                    />
                    {!alreadySent && (
                      <>
                        <button
                          onClick={() => { setEditingId(c.id); setEditText(d.recommended_message); }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 font-medium text-slate-700"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          onClick={() => { setRegenId(isRegenOpen ? null : c.id); setRegenNote(''); }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 font-medium text-slate-700"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                          Regenerate
                        </button>
                      </>
                    )}
                    {c.workflow_status === 'MESSAGE_READY' && d.approval_status !== 'REJECTED' && (
                      <button
                        disabled={busyId === c.id}
                        onClick={() => setDraftStatus(c, 'APPROVED')}
                        className="px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                      >
                        Approve Draft
                      </button>
                    )}
                    {!alreadySent && d.approval_status !== 'REJECTED' && (
                      <button
                        disabled={busyId === c.id}
                        onClick={() => setDraftStatus(c, 'REJECTED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-medium"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    )}
                    {!alreadySent && ['MESSAGE_READY', 'APPROVED'].includes(c.workflow_status) && (
                      <div className="inline-flex items-center gap-1.5 ml-auto">
                        <select
                          aria-label="Schedule follow-up days on send"
                          value={fuDays}
                          onChange={(e) => setFollowUpDaysOnSend({ ...followUpDaysOnSend, [c.id]: Number(e.target.value) })}
                          className="rounded border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-700"
                        >
                          <option value={5}>F/U +5d</option>
                          <option value={7}>F/U +7d</option>
                          <option value={14}>F/U +14d</option>
                          <option value={0}>No F/U</option>
                        </select>
                        <button
                          disabled={busyId === c.id}
                          onClick={() => setDraftStatus(c, 'MANUALLY_SENT')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Mark Manually Sent
                        </button>
                      </div>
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
