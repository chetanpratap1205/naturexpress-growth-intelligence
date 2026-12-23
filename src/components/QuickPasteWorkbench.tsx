'use client';

import { useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ClipboardPaste,
  Sparkles,
  Copy,
  Check,
  ExternalLink,
  Send,
  ArrowRight,
  AlertTriangle,
  ShieldCheck,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Zap,
  FileText,
  Newspaper,
  CheckCircle2,
  Trash2,
  Save,
} from 'lucide-react';
import { AiSourceBadge, ConfidenceBadge, PriorityBadge, ScoreBar, StatusBadge } from '@/components/Badges';
import { MESSAGE_STRATEGY_LABELS, type MessageStrategy } from '@/lib/constants';
import {
  EVIDENCE_TIER_LABELS,
  PERSUASION_DIMENSION_LABELS,
} from '@/lib/ai/vertical-intelligence';
import type { QuickPasteResult } from '@/lib/quick-paste/service';
import { cn } from '@/lib/utils';

const FOCUS_PRESETS: Array<{ id: string; label: string; angle: string; hint: string }> = [
  { id: 'auto', label: 'Auto (Best Fit)', angle: '', hint: 'Let AI pick the sharpest vertical' },
  {
    id: 'eudr',
    label: 'EUDR White-Label',
    angle: 'EUDR mandatory application for large/medium operators hits Dec 30, 2026. Lead with custom-branded managed EUDR portal + Sentinel-2/SAR agroforestry check + EU Buyer Passport (offer a 5-plot live check; Founding Sprint ₹1L–₹2.5L upfront if asked). Never claim customer count.',
    hint: 'Coffee, cocoa, timber, rubber exporters & ESG consultants',
  },
  {
    id: 'taxobrain',
    label: 'TaxoBrain Branded CA',
    angle: 'Custom-branded CA firm OS & client PWA deployed under their own firm name & domain, managed by us (GSTR-2B, 3CD, Tally Connector, Pay-to-Release fee control). Never claim GSTN auto-filing or customer count. Offer 10-min live branded preview.',
    hint: 'Managing Partners / FCA Partners of 5–50 member CA firms',
  },
  {
    id: 'doctor',
    label: 'Doctor Diary Chain',
    angle: 'White-label Digital Clinic OS under their own clinic/hospital brand with 0% commission booking PWA, live TV queue & QR standee kit — run by us. Never claim ABDM/IPD ERP or customer count. Offer 10-min live branded preview.',
    hint: 'Polyclinics, specialty chains, OPD hospitals & pharma partners',
  },
  {
    id: 'investor',
    label: 'Investor ₹10L / 10%',
    angle: 'Pre-seed founder-to-investor note (NEVER a customer pitch). Raising ₹10L for 10% equity (₹1 Cr post-money) across 3 production-built vertical SaaS codebases with high-ACV custom-branded managed SaaS pricing. Never fabricate MRR or user counts.',
    hint: 'Angels, micro-VCs, strategic SaaS investors',
  },
];

const SAMPLE_PROFILES = {
  eudr: {
    label: 'Sample: Coffee Exporter (EUDR)',
    url: 'https://www.linkedin.com/in/vikram-nair-example',
    profile: `Home
My Network
Jobs
Messaging
Notifications
Vikram Nair
· 1st
Director - Exports & Sustainability at Malabar Origin Coffee Exports | Specialty Arabica & Robusta to EU
Kochi, Kerala, India
Contact info
500+ connections
Message
More
About
Leading European export operations and farm-level traceability for Malabar Origin Coffee Exports. We ship single-estate arabica and washed robusta lots directly to roasters in Germany, Netherlands, and Italy.
Experience
Director - Exports & Sustainability
Malabar Origin Coffee Exports · Full-time
Apr 2019 - Present · 7 yrs 9 mos
Kochi, Kerala, India
Overseeing EU buyer compliance, supplier plot mapping, and sustainability documentation.
Export Operations Manager
South Coast Agri Trade
Jun 2015 - Mar 2019
More profiles for you
Random Person You Should Ignore
Software Engineer at Some Corp`,
    posts: `Vikram Nair
1w
Just wrapped farm-plot verification across 180 smallholder coffee estates in Wayanad. Collecting clean GPS polygon boundaries before EU shipments is turning into the real bottleneck ahead of the December 30 EUDR deadline.
42 reactions · 9 comments
Like
Comment
Repost`,
  },
  ca: {
    label: 'Sample: CA Managing Partner',
    url: 'https://www.linkedin.com/in/rohan-kulkarni-example',
    profile: `Rohan Kulkarni
· 1st
Managing Partner at Kulkarni & Associates CA | GST, Direct Tax & Statutory Audit
Mumbai, Maharashtra, India
500+ connections
About
Chartered Accountant (ICAI) running a 28-member multi-partner CA firm advising SMEs and mid-market manufacturers across Mumbai and Pune on tax compliance, GST reconciliations, and statutory audits.
Experience
Managing Partner
Kulkarni & Associates CA · Full-time
Jan 2014 - Present · 12 yrs
Mumbai, Maharashtra, India
People also viewed
Unrelated Stranger
Marketing Intern`,
    posts: `Rohan Kulkarni
3d
Peak compliance season reminds me how much senior partner time gets lost chasing missing client documents and repetitive GST reconciliation checks. Our team needs sharper workflows, not just more headcount.`,
  },
};

interface SessionItem {
  id: string;
  full_name: string;
  company_name: string | null;
  product: string;
  priority: string;
  total_ms: number;
  sent: boolean;
  result: QuickPasteResult;
}

export function QuickPasteWorkbench({
  initialContact,
  compact = false,
  onCompleted,
}: {
  initialContact?: {
    id: string;
    full_name: string;
    linkedin_url?: string | null;
    company_name?: string | null;
    current_designation?: string | null;
  } | null;
  compact?: boolean;
  onCompleted?: (result: QuickPasteResult) => void;
}) {
  const router = useRouter();
  const profileInputRef = useRef<HTMLTextAreaElement>(null);

  const [rawProfile, setRawProfile] = useState('');
  const [rawPosts, setRawPosts] = useState('');
  const [showPostsBox, setShowPostsBox] = useState(false);
  const [explicitUrl, setExplicitUrl] = useState(initialContact?.linkedin_url || '');
  const [explicitName, setExplicitName] = useState(initialContact?.full_name || '');
  const [relationshipCtx, setRelationshipCtx] = useState('');
  const [language, setLanguage] = useState<'en' | 'hinglish'>('en');
  const [presetId, setPresetId] = useState<string>('auto');
  const [customAngle, setCustomAngle] = useState('');
  const [strategyOverride, setStrategyOverride] = useState<MessageStrategy | ''>('');

  const [processing, setProcessing] = useState(false);
  const [stageIdx, setStageIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [result, setResult] = useState<QuickPasteResult | null>(null);
  const [activeStrategyTab, setActiveStrategyTab] = useState<'recommended' | MessageStrategy>('recommended');
  const [activeChannelTab, setActiveChannelTab] = useState<'linkedin_manual' | 'whatsapp' | 'email' | 'call'>('linkedin_manual');
  const [editedMessage, setEditedMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [followUpDays, setFollowUpDays] = useState(3);

  // Inline editable profile fields
  const [editingFields, setEditingFields] = useState(false);
  const [fieldDraft, setFieldDraft] = useState({
    full_name: '',
    current_designation: '',
    company_name: '',
    industry: '',
    location: '',
    linkedin_url: '',
  });

  // Session progress (SSR-safe, persisted per day in sessionStorage so refreshes keep today's count)
  const sessionKey = `nri_qp_session_${new Date().toISOString().slice(0, 10)}`;
  const rawSessionJson = useSyncExternalStore(
    (onStoreChange) => {
      if (compact || typeof window === 'undefined') return () => {};
      const handler = (e: Event) => {
        if (e.type === 'nri-qp-session' || (e instanceof StorageEvent && e.key === sessionKey)) {
          onStoreChange();
        }
      };
      window.addEventListener('nri-qp-session', handler);
      window.addEventListener('storage', handler);
      return () => {
        window.removeEventListener('nri-qp-session', handler);
        window.removeEventListener('storage', handler);
      };
    },
    () => {
      if (compact || typeof window === 'undefined') return '[]';
      try {
        return window.sessionStorage.getItem(sessionKey) || '[]';
      } catch {
        return '[]';
      }
    },
    () => '[]',
  );
  const [localCompactItems, setLocalCompactItems] = useState<SessionItem[]>([]);
  let sessionItems: SessionItem[] = localCompactItems;
  if (!compact) {
    try {
      sessionItems = JSON.parse(rawSessionJson) as SessionItem[];
    } catch {
      sessionItems = [];
    }
  }
  function updateSessionItems(updater: (prev: SessionItem[]) => SessionItem[]) {
    if (compact) {
      setLocalCompactItems((prev) => updater(prev).slice(0, 25));
      return;
    }
    if (typeof window === 'undefined') return;
    try {
      const current = JSON.parse(window.sessionStorage.getItem(sessionKey) || '[]') as SessionItem[];
      const next = updater(current).slice(0, 25);
      window.sessionStorage.setItem(sessionKey, JSON.stringify(next));
      window.dispatchEvent(new Event('nri-qp-session'));
    } catch {
      // ignore storage quota errors
    }
  }
  const sentCount = sessionItems.filter((s) => s.sent).length;
  const avgSec =
    sessionItems.length > 0
      ? (sessionItems.reduce((sum, s) => sum + s.total_ms, 0) / sessionItems.length / 1000).toFixed(1)
      : null;

  function hydrateResult(res: QuickPasteResult) {
    setResult(res);
    setActiveStrategyTab('recommended');
    setActiveChannelTab('linkedin_manual');
    setEditedMessage(res.contact.active_draft?.recommended_message || '');
    setEditingFields(false);
    setFieldDraft({
      full_name: res.contact.full_name || '',
      current_designation: res.contact.current_designation || '',
      company_name: res.contact.company_name || '',
      industry: res.contact.industry || '',
      location: res.contact.location || '',
      linkedin_url: res.contact.linkedin_url || '',
    });
  }

  async function pasteFromClipboard(target: 'profile' | 'posts') {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setError('Clipboard is empty. Copy text from LinkedIn (Ctrl+A, Ctrl+C) first.');
        return;
      }
      setError(null);
      if (target === 'profile') {
        setRawProfile(text);
        if (!explicitUrl) {
          const urlHit = text.match(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-zA-Z0-9-%_]+/i);
          if (urlHit) setExplicitUrl(urlHit[0]);
        }
      } else {
        setShowPostsBox(true);
        setRawPosts(text);
      }
    } catch {
      setError('Browser blocked clipboard read. Click inside the box and press Ctrl+V.');
    }
  }

  function loadSample(key: 'eudr' | 'ca') {
    const sample = SAMPLE_PROFILES[key];
    setRawProfile(sample.profile);
    setRawPosts(sample.posts);
    setShowPostsBox(true);
    setExplicitUrl(sample.url);
    setExplicitName('');
    setPresetId(key === 'eudr' ? 'eudr' : 'taxobrain');
    setCustomAngle(FOCUS_PRESETS.find((p) => p.id === (key === 'eudr' ? 'eudr' : 'taxobrain'))?.angle || '');
    setError(null);
  }

  function selectPreset(id: string) {
    setPresetId(id);
    const p = FOCUS_PRESETS.find((x) => x.id === id);
    setCustomAngle(p?.angle || '');
  }

  async function runPipeline() {
    if (rawProfile.trim().length < 20) {
      setError('Paste at least a few lines from the LinkedIn profile (Ctrl+A → Ctrl+C on the profile tab).');
      profileInputRef.current?.focus();
      return;
    }

    setProcessing(true);
    setError(null);
    setNotice(null);
    setStageIdx(1);

    const timer1 = setTimeout(() => setStageIdx(2), 900);
    const timer2 = setTimeout(() => setStageIdx(3), 2400);

    try {
      const res = await fetch('/api/quick-paste', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          raw_profile_text: rawProfile,
          raw_posts_text: rawPosts.trim() || null,
          contact_id: initialContact?.id || null,
          explicit_name: explicitName.trim() || null,
          explicit_linkedin_url: explicitUrl.trim() || null,
          relationship_context: relationshipCtx.trim() || null,
          language,
          strategy: strategyOverride || undefined,
          focus_angle: customAngle.trim() || null,
          preserve_existing_verified: true,
        }),
      });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Quick Paste processing failed.');

      const data = json as QuickPasteResult;
      setStageIdx(4);
      hydrateResult(data);

      updateSessionItems((prev) => {
        const filtered = prev.filter((item) => item.id !== data.contact.id);
        return [
          {
            id: data.contact.id,
            full_name: data.contact.full_name,
            company_name: data.contact.company_name,
            product: data.contact.latest_score?.recommended_product || 'General',
            priority: data.contact.latest_score?.outreach_priority || 'Low',
            total_ms: data.timings_ms.total_ms,
            sent: data.contact.workflow_status === 'MANUALLY_SENT',
            result: data,
          },
          ...filtered,
        ].slice(0, 25);
      });

      onCompleted?.(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Processing failed.');
    } finally {
      clearTimeout(timer1);
      clearTimeout(timer2);
      setProcessing(false);
    }
  }

  function switchStrategy(tab: 'recommended' | MessageStrategy) {
    if (!result?.contact.active_draft) return;
    setActiveStrategyTab(tab);
    setActiveChannelTab('linkedin_manual');
    const d = result.contact.active_draft;
    if (tab === 'recommended') setEditedMessage(d.recommended_message);
    else setEditedMessage(d.strategies[tab]);
  }

  function switchChannel(ch: 'linkedin_manual' | 'whatsapp' | 'email' | 'call') {
    if (!result?.contact.active_draft) return;
    setActiveChannelTab(ch);
    const d = result.contact.active_draft;
    if (ch === 'linkedin_manual') {
      if (activeStrategyTab === 'recommended') setEditedMessage(d.recommended_message);
      else setEditedMessage(d.strategies[activeStrategyTab]);
    } else if (d.channel_drafts?.[ch]) {
      setEditedMessage(d.channel_drafts[ch]);
    }
  }

  async function copyDraft(markCopiedOnly = true) {
    if (!editedMessage.trim()) return;
    await navigator.clipboard.writeText(editedMessage);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
    if (markCopiedOnly) {
      setNotice('Message copied — open LinkedIn, paste manually, then click "Mark Sent".');
    }
  }

  async function saveDraftAction(approval_status?: 'APPROVED' | 'MANUALLY_SENT' | 'EDITED') {
    if (!result?.contact.active_draft) return;
    setActionBusy(approval_status || 'save');
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(`/api/contacts/${result.contact.id}/draft`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recommended_message: editedMessage,
          approval_status,
          schedule_follow_up_days: approval_status === 'MANUALLY_SENT' ? followUpDays : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not update draft.');

      const updated: QuickPasteResult = {
        ...result,
        contact: {
          ...result.contact,
          workflow_status: approval_status === 'MANUALLY_SENT'
            ? 'MANUALLY_SENT'
            : approval_status === 'APPROVED' && ['NEW', 'ANALYZED', 'MESSAGE_READY'].includes(result.contact.workflow_status)
              ? 'APPROVED'
              : result.contact.workflow_status,
          active_draft: json.draft,
        },
      };
      setResult(updated);
      updateSessionItems((prev) =>
        prev.map((s) =>
          s.id === result.contact.id
            ? { ...s, sent: s.sent || approval_status === 'MANUALLY_SENT', result: updated }
            : s,
        ),
      );

      if (approval_status === 'MANUALLY_SENT') {
        setNotice(
          `Logged as manually sent${json.follow_up ? ` · Follow-up auto-scheduled for ${json.follow_up.due_date}` : ''}. Ready for Next Profile!`,
        );
      } else if (approval_status === 'APPROVED') {
        await navigator.clipboard.writeText(editedMessage);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
        setNotice('Draft approved & copied to clipboard. Paste on LinkedIn and click "Mark Sent".');
      } else {
        setNotice('Draft edits saved.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Draft action failed.');
    } finally {
      setActionBusy(null);
    }
  }

  async function saveProfileFieldEdits(andRedraft = false) {
    if (!result) return;
    setActionBusy('fields');
    setError(null);
    try {
      const res = await fetch(`/api/contacts/${result.contact.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fieldDraft.full_name.trim() || result.contact.full_name,
          current_designation: fieldDraft.current_designation.trim() || null,
          company_name: fieldDraft.company_name.trim() || null,
          industry: fieldDraft.industry.trim() || null,
          location: fieldDraft.location.trim() || null,
          linkedin_url: fieldDraft.linkedin_url.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update contact fields.');
      const nextResult: QuickPasteResult = {
        ...result,
        contact: {
          ...result.contact,
          ...json.contact,
        },
      };
      setResult(nextResult);
      setEditingFields(false);
      updateSessionItems((prev) =>
        prev.map((s) =>
          s.id === result.contact.id
            ? { ...s, full_name: nextResult.contact.full_name, company_name: nextResult.contact.company_name, result: nextResult }
            : s,
        ),
      );
      if (andRedraft) {
        await regenerateMessage(nextResult);
      } else {
        setNotice('Verified fields saved. Click "Re-draft" if you want the message updated with the new role/company.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setActionBusy(null);
    }
  }

  async function regenerateMessage(overrideBase?: QuickPasteResult) {
    const target = overrideBase || result;
    if (!target) return;
    setActionBusy('regen');
    setError(null);
    try {
      const classifyRes = await fetch(`/api/contacts/${target.contact.id}/classify`, { method: 'POST' });
      if (!classifyRes.ok) {
        const errJson = await classifyRes.json().catch(() => ({}));
        throw new Error(errJson.error || 'Re-classification failed.');
      }
      const res = await fetch(`/api/contacts/${target.contact.id}/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language,
          strategy: strategyOverride || undefined,
          custom_context: [
            customAngle.trim() ? `PRIORITY CAMPAIGN / OFFER ANGLE: ${customAngle.trim()}` : '',
            target.extracted.post_hooks.length
              ? `VERIFIED RECENT POSTS:\n${target.extracted.post_hooks.map((h) => `- ${h}`).join('\n')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n\n') || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Regeneration failed.');
      const detailRes = await fetch(`/api/contacts/${target.contact.id}`, { cache: 'no-store' });
      if (!detailRes.ok) throw new Error('Failed to reload updated contact.');
      const detailJson = await detailRes.json();
      const updated: QuickPasteResult = {
        ...target,
        contact: detailJson.contact,
      };
      hydrateResult(updated);
      updateSessionItems((prev) =>
        prev.map((s) =>
          s.id === target.contact.id
            ? {
                ...s,
                full_name: updated.contact.full_name,
                company_name: updated.contact.company_name,
                product: updated.contact.latest_score?.recommended_product || s.product,
                priority: updated.contact.latest_score?.outreach_priority || s.priority,
                result: updated,
              }
            : s,
        ),
      );
      setNotice('Re-classified and drafted a fresh personalized message.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Regeneration failed.');
    } finally {
      setActionBusy(null);
    }
  }

  function resetForNextProfile() {
    setRawProfile('');
    setRawPosts('');
    setExplicitUrl('');
    setExplicitName('');
    setRelationshipCtx('');
    setResult(null);
    setError(null);
    setNotice(null);
    setStageIdx(0);
    setTimeout(() => profileInputRef.current?.focus(), 60);
  }

  const draft = result?.contact.active_draft || null;
  const score = result?.contact.latest_score || null;
  const qg = draft?.quality_gate || null;
  const topMatches = (score?.product_matches || [])
    .slice()
    .sort((a, b) => b.relevance_score - a.relevance_score)
    .slice(0, 3);

  return (
    <div className="space-y-4">
      {/* Compact Session Speed Strip */}
      {!compact && (
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div className="flex items-center gap-1.5 text-slate-700">
              <Zap className="h-3.5 w-3.5 text-blue-600" />
              <span className="font-semibold">1.</span> Open profile → <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-[11px]">Ctrl+A</kbd> <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-[11px]">Ctrl+C</kbd>
            </div>
            <ArrowRight className="h-3.5 w-3.5 text-slate-300 hidden sm:block" />
            <div className="flex items-center gap-1.5 text-slate-700">
              <span className="font-semibold">2.</span> Paste & press <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-[11px]">Ctrl+Enter</kbd>
            </div>
            <ArrowRight className="h-3.5 w-3.5 text-slate-300 hidden sm:block" />
            <div className="flex items-center gap-1.5 text-slate-700">
              <span className="font-semibold">3.</span> Review, Copy & Send manually
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="px-2 py-1 rounded bg-slate-50 border border-slate-200 text-slate-700">
              Processed: <strong className="text-slate-900">{sessionItems.length}</strong>
            </span>
            <span className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
              Sent: <strong>{sentCount}</strong>
            </span>
            {avgSec && (
              <span className="px-2 py-1 rounded bg-blue-50 border border-blue-200 text-blue-800">
                Avg: <strong>{avgSec}s</strong>
              </span>
            )}
            <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" /> Zero Scraping
            </span>
          </div>
        </div>
      )}

      {/* Alerts */}
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 flex items-start gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {/* Main Split Cockpit */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT: INPUT PANEL */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-3.5">
          {initialContact && (
            <div className="rounded-md bg-blue-50 border border-blue-200 px-3 py-2 text-xs text-blue-900">
              Enriching existing contact: <strong>{initialContact.full_name}</strong>
              {initialContact.company_name ? ` (${initialContact.company_name})` : ''}
            </div>
          )}

          {/* Profile URL + Name hint */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                LinkedIn URL <span className="font-normal text-slate-400">(auto-detected if present)</span>
              </label>
              <input
                type="url"
                value={explicitUrl}
                onChange={(e) => setExplicitUrl(e.target.value)}
                placeholder="https://linkedin.com/in/..."
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Name Hint <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                type="text"
                value={explicitName}
                onChange={(e) => setExplicitName(e.target.value)}
                placeholder="Auto-extracted from paste"
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          </div>

          {/* Primary Ctrl+A Profile Textarea */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-blue-600" />
                LinkedIn Profile Paste (Ctrl+A → Copy) *
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => pasteFromClipboard('profile')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[11px] font-medium text-blue-700 transition-colors"
                >
                  <ClipboardPaste className="h-3 w-3" />
                  Paste Clipboard
                </button>
                {rawProfile && (
                  <button
                    type="button"
                    onClick={() => setRawProfile('')}
                    className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    title="Clear profile text"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
            <textarea
              ref={profileInputRef}
              value={rawProfile}
              onChange={(e) => {
                setRawProfile(e.target.value);
                if (error) setError(null);
              }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void runPipeline();
                }
              }}
              rows={compact ? 7 : 10}
              placeholder={`Open their LinkedIn profile → press Ctrl+A then Ctrl+C → click "Paste Clipboard" above.\n\nNo need to clean anything! Sidebar noise ("People also viewed", nav bar, footer) is stripped automatically.`}
              className="w-full px-3 py-2 text-xs font-mono leading-relaxed rounded-md border border-slate-300 bg-slate-50/40 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 resize-y"
            />
            <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
              <span>{rawProfile.length.toLocaleString()} / 60,000 chars</span>
              <span>Tip: Scroll past Experience before pressing Ctrl+A</span>
            </div>
          </div>

          {/* Optional Posts Box */}
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <button
              type="button"
              onClick={() => setShowPostsBox((v) => !v)}
              className="w-full px-3 py-2 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-medium text-slate-700"
            >
              <span className="flex items-center gap-1.5">
                <Newspaper className="h-3.5 w-3.5 text-slate-500" />
                Recent Posts / Activity Tab <span className="text-slate-400 font-normal">(optional — for post hooks)</span>
                {rawPosts.trim() && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                    Added
                  </span>
                )}
              </span>
              {showPostsBox ? <ChevronUp className="h-3.5 w-3.5 text-slate-400" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-400" />}
            </button>
            {showPostsBox && (
              <div className="p-2.5 bg-white space-y-1.5 border-t border-slate-200">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => pasteFromClipboard('posts')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700"
                  >
                    <ClipboardPaste className="h-3 w-3" />
                    Paste Posts Clipboard
                  </button>
                </div>
                <textarea
                  value={rawPosts}
                  onChange={(e) => setRawPosts(e.target.value)}
                  rows={4}
                  placeholder="Optional: Open their Activity → Posts tab, Ctrl+A & paste here. AI extracts up to 5 real posts to write a sharper opener."
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 resize-y"
                />
              </div>
            )}
          </div>

          {/* Sticky Offer Focus Presets */}
          <div>
            <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
              Urgent Offer / Angle <span className="font-normal text-slate-400">(stays sticky across profiles)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FOCUS_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => selectPreset(p.id)}
                  title={p.hint}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors',
                    presetId === p.id
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300 hover:text-blue-700',
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Language + Strategy + Context */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Language</label>
              <div className="flex rounded-md border border-slate-300 overflow-hidden text-xs">
                {(['en', 'hinglish'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setLanguage(lang)}
                    className={cn(
                      'flex-1 py-1.5 font-medium transition-colors',
                      language === lang ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50',
                    )}
                  >
                    {lang === 'en' ? 'English' : 'Hinglish'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tone Strategy</label>
              <select
                value={strategyOverride}
                onChange={(e) => setStrategyOverride(e.target.value as MessageStrategy | '')}
                className="w-full px-2 py-1.5 text-xs rounded-md border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              >
                <option value="">AI Best Choice</option>
                <option value="relationship_first">Relationship-First</option>
                <option value="business_opportunity">Business Opportunity</option>
                <option value="direct_collaboration">Direct Collaboration</option>
              </select>
            </div>
          </div>

          <div>
            <input
              type="text"
              value={relationshipCtx}
              onChange={(e) => setRelationshipCtx(e.target.value)}
              placeholder="Optional context: e.g., Met at Pune event, mutual friend Rahul, warm WhatsApp lead..."
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          {/* Primary Action Button */}
          <button
            type="button"
            disabled={processing}
            onClick={() => void runPipeline()}
            className="w-full py-2.5 px-4 rounded-md bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors"
          >
            {processing ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                {stageIdx === 1 && 'Cleaning & Extracting Profile...'}
                {stageIdx === 2 && 'Matching 5 Products & Scoring...'}
                {stageIdx >= 3 && 'Drafting Personalized Message...'}
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Extract, Classify & Draft
                <span className="text-[11px] font-normal text-blue-100 hidden sm:inline">(Ctrl+Enter)</span>
              </>
            )}
          </button>

          {/* Try-sample shortcuts */}
          {!compact && (
            <div className="pt-1 border-t border-slate-100 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-400">Test instantly:</span>
              <button
                type="button"
                onClick={() => loadSample('eudr')}
                className="text-[11px] font-medium text-blue-600 hover:underline"
              >
                {SAMPLE_PROFILES.eudr.label}
              </button>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() => loadSample('ca')}
                className="text-[11px] font-medium text-blue-600 hover:underline"
              >
                {SAMPLE_PROFILES.ca.label}
              </button>
            </div>
          )}
        </section>

        {/* RIGHT: RESULT & SEND COCKPIT */}
        <section className="lg:col-span-7 space-y-3.5">
          {!result ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-lg p-8 text-center space-y-4">
              <div className="mx-auto h-12 w-12 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center">
                <Zap className="h-6 w-6" />
              </div>
              <div className="max-w-md mx-auto space-y-1.5">
                <h2 className="text-base font-semibold text-slate-900">Ready for your next LinkedIn profile</h2>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Paste any raw <code className="px-1 py-0.5 bg-slate-100 rounded">Ctrl+A</code> LinkedIn profile on the left. We automatically strip sidebar clutter, extract role/company/experience/posts, match it against Doctor Diary, TaxoBrain, EUDR & Investors, and draft a ready-to-send founder message.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 max-w-lg mx-auto text-left">
                {[
                  { title: 'Zero Duplicate Mess', body: 'Auto-merges with bare Connections.csv records by URL or name.' },
                  { title: 'Anti-Hallucination', body: 'Only references posts & facts present in what you pasted.' },
                  { title: 'Daily Follow-Up Loop', body: 'Mark Sent schedules your follow-up reminder automatically.' },
                ].map((c) => (
                  <div key={c.title} className="rounded-md bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[11px] font-semibold text-slate-800">{c.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">{c.body}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Header & Metadata Strip */}
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">{result.contact.full_name}</h2>
                      <StatusBadge status={result.contact.workflow_status} />
                      {score && <PriorityBadge priority={score.outreach_priority} />}
                      <ConfidenceBadge level={result.extracted.extraction_confidence} />
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {[result.contact.current_designation, result.contact.company_name].filter(Boolean).join(' · ') || 'Role/company not detected'}
                      {result.contact.location ? ` — ${result.contact.location}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {result.contact.linkedin_url && (
                      <a
                        href={result.contact.linkedin_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[11px] font-medium text-slate-700"
                      >
                        LinkedIn <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <Link
                      href={`/contacts/${result.contact.id}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[11px] font-medium text-blue-700"
                    >
                      Full Record <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>

                {/* Processing telemetry chips */}
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                    {result.matched_existing
                      ? `Merged into existing (${result.match_reason})`
                      : 'Created new contact'}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700">
                    {result.cleaned_stats.removed_lines} noise lines stripped
                    {result.cleaned_stats.truncated_sidebar ? ' · sidebar removed' : ''}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-700">
                    Done in {(result.timings_ms.total_ms / 1000).toFixed(1)}s
                  </span>
                  <AiSourceBadge provider={result.meta.extract.provider} isFallback={result.meta.extract.is_fallback_warning} />
                </div>

                {/* Source Warnings */}
                {result.extracted.source_warnings.length > 0 && (
                  <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 space-y-0.5">
                    {result.extracted.source_warnings.map((w, i) => (
                      <div key={i} className="text-[11px] text-amber-900 flex items-start gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Extracted Profile Fields (Editable Inline) */}
                <div className="border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Extracted Profile Details
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingFields((v) => !v)}
                      className="text-[11px] font-medium text-blue-600 hover:underline"
                    >
                      {editingFields ? 'Cancel' : 'Edit fields'}
                    </button>
                  </div>

                  {editingFields ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(
                        [
                          ['full_name', 'Full Name'],
                          ['current_designation', 'Current Role'],
                          ['company_name', 'Company'],
                          ['industry', 'Industry'],
                          ['location', 'Location'],
                          ['linkedin_url', 'LinkedIn URL'],
                        ] as const
                      ).map(([k, label]) => (
                        <div key={k}>
                          <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">{label}</label>
                          <input
                            type="text"
                            value={fieldDraft[k]}
                            onChange={(e) => setFieldDraft((prev) => ({ ...prev, [k]: e.target.value }))}
                            className="w-full px-2 py-1 text-xs rounded border border-slate-300"
                          />
                        </div>
                      ))}
                      <div className="sm:col-span-2 flex flex-wrap justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={actionBusy === 'fields'}
                          onClick={() => void saveProfileFieldEdits(false)}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium"
                        >
                          <Save className="h-3 w-3" /> Save Only
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy === 'fields' || actionBusy === 'regen'}
                          onClick={() => void saveProfileFieldEdits(true)}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                        >
                          <Sparkles className="h-3 w-3" /> Save &amp; Re-draft
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="rounded bg-slate-50 border border-slate-100 px-2.5 py-1.5">
                        <div className="text-[10px] text-slate-400">Company</div>
                        <div className="font-medium text-slate-800 truncate">{result.contact.company_name || '—'}</div>
                      </div>
                      <div className="rounded bg-slate-50 border border-slate-100 px-2.5 py-1.5">
                        <div className="text-[10px] text-slate-400">Industry</div>
                        <div className="font-medium text-slate-800 truncate">{result.contact.industry || '—'}</div>
                      </div>
                      <div className="rounded bg-slate-50 border border-slate-100 px-2.5 py-1.5">
                        <div className="text-[10px] text-slate-400">Location</div>
                        <div className="font-medium text-slate-800 truncate">{result.contact.location || '—'}</div>
                      </div>
                      <div className="rounded bg-slate-50 border border-slate-100 px-2.5 py-1.5">
                        <div className="text-[10px] text-slate-400">Posts Found</div>
                        <div className="font-medium text-slate-800">{result.extracted.recent_posts.length}</div>
                      </div>
                    </div>
                  )}

                  {result.contact.relevant_experience && !editingFields && (
                    <div className="mt-2 text-[11px] text-slate-600 bg-slate-50/70 border border-slate-100 rounded px-2.5 py-1.5 leading-relaxed">
                      <span className="font-semibold text-slate-700">Experience: </span>
                      {result.contact.relevant_experience.slice(0, 320)}
                    </div>
                  )}
                </div>

                {/* Verified Recent Post Hooks */}
                {result.extracted.recent_posts.length > 0 && (
                  <div className="border-t border-slate-100 pt-2.5 space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Verified Post Hooks ({result.extracted.recent_posts.length})
                    </div>
                    <div className="space-y-1">
                      {result.extracted.recent_posts.slice(0, 3).map((post, i) => (
                        <div key={i} className="rounded bg-blue-50/50 border border-blue-100 px-2.5 py-1.5 text-[11px]">
                          <div className="flex items-center gap-2">
                            {post.date_label && (
                              <span className="px-1.5 py-0.5 rounded bg-white border border-blue-200 text-blue-700 font-semibold text-[10px]">
                                {post.date_label}
                              </span>
                            )}
                            <span className="font-semibold text-slate-800 truncate">{post.topic}</span>
                          </div>
                          <div className="text-slate-600 mt-0.5 line-clamp-2">{post.summary}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Opportunity Match & Message Studio */}
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3.5">
                {/* 5-Product Match Summary */}
                {score && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Recommended Track
                      </div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">
                        {score.recommended_product} · <span className="text-blue-600 capitalize">{score.recommended_motion}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 max-w-md">{score.opportunity_explanation}</div>
                    </div>
                    <div className="w-full sm:w-44 space-y-1.5 shrink-0">
                      {topMatches.length > 0 ? (
                        topMatches.map((m) => (
                          <ScoreBar key={m.product} label={m.product.replace(' Compliance', '')} value={m.relevance_score} />
                        ))
                      ) : (
                        <ScoreBar label="Composite Score" value={score.composite_score} />
                      )}
                    </div>
                  </div>
                )}

                {/* Conversion Strategy & Blind-Spot Intelligence Card */}
                {draft?.conversion_strategy && (
                  <div className="rounded-md bg-slate-50 border border-slate-200 p-3 space-y-2 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900">
                        Conversion Strategy · {draft.conversion_strategy.angle_label}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-semibold text-[10px]">
                          {PERSUASION_DIMENSION_LABELS[draft.conversion_strategy.persuasion_dimension] || draft.conversion_strategy.persuasion_dimension}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700 font-medium text-[10px]">
                          {EVIDENCE_TIER_LABELS[draft.conversion_strategy.evidence_tier] || draft.conversion_strategy.evidence_tier}
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-700">
                      <div>
                        <span className="font-semibold text-slate-900">Blind Spot: </span>
                        {draft.conversion_strategy.problem_hypothesis}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-900">Why Now: </span>
                        {draft.conversion_strategy.why_now_trigger}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-900">Likely Objection: </span>
                        {draft.conversion_strategy.likely_objection}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-900">Next Action: </span>
                        {draft.conversion_strategy.next_best_action}
                      </div>
                    </div>
                  </div>
                )}

                {/* Message Draft Area */}
                {draft ? (
                  <div className="space-y-2.5">
                    {draft.channel_drafts && (
                      <div className="flex flex-wrap items-center gap-1 border-b border-slate-100 pb-2">
                        {(
                          [
                            ['linkedin_manual', 'LinkedIn'],
                            ['whatsapp', 'WhatsApp'],
                            ['email', 'Email'],
                            ['call', 'Call Brief'],
                          ] as const
                        ).map(([ch, label]) => (
                          <button
                            key={ch}
                            type="button"
                            onClick={() => switchChannel(ch)}
                            className={cn(
                              'px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors',
                              activeChannelTab === ch
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300',
                            )}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => switchStrategy('recommended')}
                          className={cn(
                            'px-2.5 py-1 rounded text-[11px] font-medium border',
                            activeStrategyTab === 'recommended'
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                          )}
                        >
                          Recommended
                        </button>
                        {(['relationship_first', 'business_opportunity', 'direct_collaboration'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => switchStrategy(st)}
                            className={cn(
                              'px-2.5 py-1 rounded text-[11px] font-medium border',
                              activeStrategyTab === st
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                            )}
                          >
                            {MESSAGE_STRATEGY_LABELS[st]}
                          </button>
                        ))}
                      </div>

                      {qg && (
                        <span
                          className={cn(
                            'px-2 py-0.5 rounded text-[10px] font-semibold border',
                            qg.passed
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200',
                          )}
                        >
                          {qg.passed ? `Quality PASS · ${qg.score}/100` : `Review · ${qg.score}/100`}
                        </span>
                      )}
                    </div>

                    {qg && qg.issues.length > 0 && (
                      <div className="rounded bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-900 space-y-0.5">
                        {qg.issues.map((iss, idx) => (
                          <div key={idx}>• {iss}</div>
                        ))}
                      </div>
                    )}

                    <textarea
                      value={editedMessage}
                      onChange={(e) => setEditedMessage(e.target.value)}
                      rows={6}
                      className="w-full px-3 py-2.5 text-[13px] leading-relaxed rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>
                        {editedMessage.trim().split(/\s+/).filter(Boolean).length} words · Objective: {draft.conversational_objective}
                      </span>
                      <button
                        type="button"
                        disabled={actionBusy === 'regen'}
                        onClick={() => void regenerateMessage()}
                        className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium"
                      >
                        <RefreshCw className={cn('h-3 w-3', actionBusy === 'regen' && 'animate-spin')} />
                        Re-draft
                      </button>
                    </div>

                    {/* One-Click Daily Send Bar */}
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copyDraft(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
                      >
                        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copied ? 'Copied!' : 'Copy Message'}
                      </button>

                      {result.contact.linkedin_url && (
                        <a
                          href={result.contact.linkedin_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium"
                        >
                          Open LinkedIn <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}

                      <div className="inline-flex items-center rounded-md border border-emerald-300 bg-emerald-50 overflow-hidden">
                        <button
                          type="button"
                          disabled={actionBusy === 'MANUALLY_SENT' || draft.approval_status === 'MANUALLY_SENT'}
                          onClick={() => void saveDraftAction('MANUALLY_SENT')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 hover:bg-emerald-100 disabled:opacity-60 text-emerald-900 text-xs font-semibold"
                        >
                          <Send className="h-3.5 w-3.5" />
                          {draft.approval_status === 'MANUALLY_SENT' ? 'Sent' : 'Mark Sent'}
                        </button>
                        <select
                          value={followUpDays}
                          onChange={(e) => setFollowUpDays(Number(e.target.value))}
                          className="px-1.5 py-2 border-l border-emerald-200 bg-white text-[11px] text-emerald-900 font-medium focus:outline-none"
                          title="Auto follow-up reminder after manual send"
                        >
                          <option value={2}>+2d</option>
                          <option value={3}>+3d</option>
                          <option value={5}>+5d</option>
                          <option value={7}>+7d</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        onClick={() => void saveDraftAction('EDITED')}
                        disabled={actionBusy === 'EDITED'}
                        className="px-2.5 py-2 rounded-md border border-slate-200 hover:bg-slate-50 text-xs text-slate-600 font-medium"
                      >
                        Save Edit
                      </button>

                      {!compact && (
                        <button
                          type="button"
                          onClick={resetForNextProfile}
                          className="ml-auto inline-flex items-center gap-1 px-3 py-2 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                        >
                          Next Profile <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-md bg-slate-50 border border-slate-200 p-4 text-xs text-slate-600">
                    {result.draft_skipped_reason || 'No draft generated. Add more role/company details and click Re-draft.'}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Session History Strip */}
      {!compact && sessionItems.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Processed This Session ({sessionItems.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {sessionItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => hydrateResult(item.result)}
                className={cn(
                  'inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md border text-xs transition-colors',
                  result?.contact.id === item.id
                    ? 'bg-blue-50 border-blue-300 text-blue-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100',
                )}
              >
                {item.sent && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />}
                <span className="font-medium truncate max-w-[140px]">{item.full_name}</span>
                <span className="text-[10px] text-slate-500">{item.product.replace(' Compliance', '')}</span>
                <span className="text-[10px] font-semibold text-slate-400">{(item.total_ms / 1000).toFixed(1)}s</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
