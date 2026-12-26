'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  MessageCircle,
  ExternalLink,
  Copy,
  Check,
  RefreshCw,
  Search,
  RotateCcw,
  ShieldCheck,
  AlertTriangle,
  Flame,
  Zap,
  Clock,
  SkipForward,
} from 'lucide-react';
import { PageHeader, StatusBadge } from '@/components/Badges';
import { buildWaMeUrl } from '@/lib/channels/whatsapp-presets';
import type { WaAngle, WaVertical } from '@/lib/channels/whatsapp-queue-copy';
import type { WaQueueContact } from '@/app/api/whatsapp/queue/route';
import type { WorkflowStatus } from '@/lib/constants';
import { formatShortDate } from '@/lib/utils';

interface WaQueueSummary {
  total_verified: number;
  pending: number;
  opened_total: number;
  opened_today: number;
  daily_target: number;
  by_vertical: Record<WaVertical, number>;
}

const VERTICAL_TABS: Array<{ key: 'ALL' | WaVertical; label: string }> = [
  { key: 'ALL', label: 'All Verified' },
  { key: 'doctor-diary', label: 'Doctor Diary' },
  { key: 'taxobrain', label: 'TaxoBrain' },
  { key: 'eudr-compliance', label: 'EUDR' },
  { key: 'other', label: 'Other' },
];

const VERTICAL_BADGE: Record<WaVertical, { label: string; cls: string }> = {
  'doctor-diary': { label: 'Doctor Diary', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  taxobrain: { label: 'TaxoBrain', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  'eudr-compliance': { label: 'EUDR', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  other: { label: 'General', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
};

export default function WhatsAppQueuePage() {
  const router = useRouter();
  const [items, setItems] = useState<WaQueueContact[]>([]);
  const [summary, setSummary] = useState<WaQueueSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [vertical, setVertical] = useState<'ALL' | WaVertical>('ALL');
  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'OPENED' | 'ALL'>('PENDING');
  const [search, setSearch] = useState('');
  const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set());

  const [angleMap, setAngleMap] = useState<Record<string, WaAngle>>({});
  const [draftOverrides, setDraftOverrides] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/whatsapp/queue', { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load WhatsApp queue');
      setItems(data.items || []);
      setSummary(data.summary || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load WhatsApp queue');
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

  function getAngle(id: string): WaAngle {
    return angleMap[id] || 'urgent';
  }

  function getMessage(c: WaQueueContact): string {
    const angle = getAngle(c.id);
    const key = `${c.id}:${angle}`;
    if (draftOverrides[key] !== undefined) return draftOverrides[key];
    return c.drafts[angle];
  }

  function setMessage(c: WaQueueContact, text: string) {
    const key = `${c.id}:${getAngle(c.id)}`;
    setDraftOverrides((prev) => ({ ...prev, [key]: text }));
  }

  async function copyMsg(c: WaQueueContact) {
    await navigator.clipboard.writeText(getMessage(c));
    setCopiedId(c.id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  async function openInWhatsApp(c: WaQueueContact) {
    const msg = getMessage(c);
    const url = buildWaMeUrl(c.whatsapp_phone, msg);
    if (!url) {
      setNotice({ type: 'err', text: `Invalid WhatsApp phone for ${c.full_name}.` });
      return;
    }

    // Open official wa.me link immediately in new tab (zero popup blocker)
    window.open(url, '_blank', 'noopener,noreferrer');

    setBusyId(c.id);
    setNotice(null);
    try {
      const presetKind = getAngle(c.id) === 'followup' ? 'followup' : 'opening';
      const res = await fetch('/api/outreach/whatsapp-preset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: c.id,
          preset_kind: presetKind,
          product: VERTICAL_BADGE[c.vertical].label,
          phone: c.whatsapp_phone,
          message: msg,
        }),
      });
      if (!res.ok) throw new Error('Could not log click to CRM');
      const ts = new Date().toISOString();
      setItems((prev) =>
        prev.map((item) => (item.id === c.id ? { ...item, last_wa_clicked_at: ts } : item)),
      );
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              pending: Math.max(0, prev.pending - (c.last_wa_clicked_at ? 0 : 1)),
              opened_total: prev.opened_total + (c.last_wa_clicked_at ? 0 : 1),
              opened_today: prev.opened_today + (c.last_wa_clicked_at?.slice(0, 10) === ts.slice(0, 10) ? 0 : 1),
            }
          : prev,
      );
      setNotice({
        type: 'ok',
        text: `Opened WhatsApp for ${c.full_name} (+${c.whatsapp_phone}) — press Send in WhatsApp Web/App. Logged to CRM.`,
      });
    } catch {
      setNotice({ type: 'err', text: `Opened WhatsApp for ${c.full_name}, but CRM log failed.` });
    } finally {
      setBusyId(null);
    }
  }

  async function undoOpened(c: WaQueueContact) {
    setBusyId(c.id);
    try {
      const res = await fetch('/api/whatsapp/queue', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: c.id, action: 'reset_clicked' }),
      });
      if (!res.ok) throw new Error('Failed to reset');
      await load();
      setNotice({ type: 'ok', text: `Moved ${c.full_name} back to Pending.` });
    } catch {
      setNotice({ type: 'err', text: 'Failed to reset contact status.' });
    } finally {
      setBusyId(null);
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((c) => {
      if (vertical !== 'ALL' && c.vertical !== vertical) return false;
      if (statusFilter === 'PENDING' && (c.last_wa_clicked_at || skippedIds.has(c.id))) return false;
      if (statusFilter === 'OPENED' && !c.last_wa_clicked_at) return false;
      if (q) {
        return [c.full_name, c.company_name, c.location, c.whatsapp_phone, c.current_designation]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      }
      return true;
    });
  }, [items, vertical, statusFilter, search, skippedIds]);

  const dailyPct = summary ? Math.min(100, Math.round((summary.opened_today / summary.daily_target) * 100)) : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="1-Tap WhatsApp Launch Queue"
        subtitle="Verified public mobile numbers only. One tap opens WhatsApp with a sharp, profile-specific message — you review and hit Send."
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

      {/* Safe Pacing Banner */}
      <div className="bg-white border border-emerald-200 border-l-4 border-l-emerald-600 rounded-md p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
        <div className="space-y-1.5 flex-1">
          <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>Zero API Cost · Zero Auto-Send Ban Risk</span>
            {summary && (
              <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-semibold">
                Today: {summary.opened_today} / {summary.daily_target} safe daily pace
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <div className="flex-1 max-w-sm h-2 bg-slate-100 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-600 rounded-full transition-all" style={{ width: `${dailyPct}%` }} />
            </div>
            <span className="text-slate-600">
              Space sends 1–2 mins apart · Stop at 25/day to protect your number.
            </span>
          </div>
        </div>
        {summary && (
          <div className="flex flex-wrap gap-3 text-right shrink-0">
            <div>
              <div className="text-[10px] uppercase text-slate-500 font-semibold">Verified</div>
              <div className="text-lg font-semibold tabular-nums text-slate-900">{summary.total_verified}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-500 font-semibold">Pending</div>
              <div className="text-lg font-semibold tabular-nums text-blue-700">{summary.pending}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-500 font-semibold">Opened</div>
              <div className="text-lg font-semibold tabular-nums text-emerald-700">{summary.opened_total}</div>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {notice && (
        <div
          className={`p-3 rounded-md border text-xs flex items-center gap-2 ${
            notice.type === 'err'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {notice.type === 'err' ? (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          ) : (
            <Check className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-md p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap gap-1.5">
            {VERTICAL_TABS.map((t) => {
              const count =
                t.key === 'ALL'
                  ? summary?.total_verified ?? items.length
                  : summary?.by_vertical[t.key] ?? 0;
              return (
                <button
                  key={t.key}
                  onClick={() => setVertical(t.key)}
                  className={`px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
                    vertical === t.key
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {t.label} ({count})
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { key: 'PENDING', label: `Pending (${summary?.pending ?? 0})` },
                { key: 'OPENED', label: `Opened / Sent (${summary?.opened_total ?? 0})` },
                { key: 'ALL', label: 'All' },
              ] as const
            ).map((st) => (
              <button
                key={st.key}
                onClick={() => setStatusFilter(st.key)}
                className={`px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
                  statusFilter === st.key
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, clinic/firm/exporter, city, or phone number..."
            className="w-full rounded border border-slate-300 pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-blue-600"
          />
        </div>
      </div>

      {/* Queue List */}
      {loading && items.length === 0 ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-44 bg-white border border-slate-200 rounded-md animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="enterprise-card p-10 text-center space-y-2">
          <MessageCircle className="h-7 w-7 text-slate-400 mx-auto" />
          <div className="text-sm font-medium text-slate-700">
            {statusFilter === 'PENDING'
              ? 'Queue clear for this filter!'
              : 'No contacts match this filter.'}
          </div>
          {skippedIds.size > 0 && (
            <button
              onClick={() => setSkippedIds(new Set())}
              className="text-xs font-semibold text-blue-700 hover:underline"
            >
              Restore {skippedIds.size} skipped contact(s)
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((c, idx) => {
            const vb = VERTICAL_BADGE[c.vertical];
            const angle = getAngle(c.id);
            const msg = getMessage(c);
            const words = msg.trim().split(/\s+/).filter(Boolean).length;
            const isBusy = busyId === c.id;
            return (
              <div
                key={c.id}
                className={`enterprise-card p-4 sm:p-5 space-y-3 text-xs ${
                  c.is_replied ? 'border-l-4 border-l-blue-600' : ''
                }`}
              >
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 pb-2.5 border-b border-slate-100">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                        #{idx + 1}
                      </span>
                      <Link
                        href={`/contacts/${c.id}`}
                        className="text-sm font-semibold text-slate-900 hover:text-blue-700"
                      >
                        {c.full_name}
                      </Link>
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${vb.cls}`}>
                        {vb.label}
                      </span>
                      <StatusBadge status={c.workflow_status as WorkflowStatus} />
                      {c.is_replied && (
                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                          Warm Reply Priority
                        </span>
                      )}
                      {c.composite_score !== null && (
                        <span className="text-[10px] font-semibold text-slate-500 tabular-nums">
                          Score {c.composite_score}
                        </span>
                      )}
                    </div>
                    <div className="text-slate-500">
                      {[c.company_name, c.location].filter(Boolean).join(' · ') || '—'}
                    </div>
                  </div>
                  <div className="text-left sm:text-right shrink-0">
                    <div className="text-xs font-semibold tabular-nums text-emerald-700">
                      +{c.whatsapp_phone}
                    </div>
                    {c.verified_source && (
                      <div className="text-[10px] text-slate-400 truncate max-w-[260px]" title={c.verified_source}>
                        Source: {c.verified_source.replace(/^https?:\/\//, '')}
                      </div>
                    )}
                  </div>
                </div>

                {/* Angle Selector */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { key: 'urgent', label: 'Urgent / Loss Aversion', icon: Flame },
                        { key: 'direct', label: 'Direct Short', icon: Zap },
                        { key: 'followup', label: 'Follow-up Nudge', icon: Clock },
                      ] as const
                    ).map((a) => {
                      const Icon = a.icon;
                      return (
                        <button
                          key={a.key}
                          type="button"
                          onClick={() => setAngleMap((prev) => ({ ...prev, [c.id]: a.key }))}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium border transition-colors ${
                            angle === a.key
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                          {a.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[10px] text-slate-400 tabular-nums">
                    {words} words · {msg.length} chars
                  </span>
                </div>

                {/* Editable Message */}
                <textarea
                  rows={4}
                  value={msg}
                  onChange={(e) => setMessage(c, e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-emerald-500 focus:outline-none px-3 py-2 text-xs text-slate-800 leading-relaxed"
                />

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openInWhatsApp(c)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-semibold"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      {c.last_wa_clicked_at ? 'Open Again in WhatsApp' : 'Open in WhatsApp'}
                      <ExternalLink className="h-3 w-3 opacity-80" />
                    </button>
                    <button
                      type="button"
                      onClick={() => copyMsg(c)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium"
                    >
                      {copiedId === c.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === c.id ? 'Copied' : 'Copy'}
                    </button>
                    {!c.last_wa_clicked_at ? (
                      <button
                        type="button"
                        onClick={() => setSkippedIds((prev) => new Set([...prev, c.id]))}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-500"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                        Skip
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => undoOpened(c)}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Undo Opened
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-500">
                    {c.last_wa_clicked_at && (
                      <span>Opened {formatShortDate(c.last_wa_clicked_at)}</span>
                    )}
                    <Link
                      href={`/contacts/${c.id}`}
                      className="text-blue-700 hover:underline font-medium"
                    >
                      Profile →
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
