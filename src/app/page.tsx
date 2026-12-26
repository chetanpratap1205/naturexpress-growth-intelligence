'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Upload,
  UserPlus,
  RefreshCw,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Sparkles,
  CheckCircle2,
  Database,
  Cpu,
  Zap,
} from 'lucide-react';
import { AiSourceBadge, ConfidenceBadge, PageHeader, PriorityBadge, StatusBadge } from '@/components/Badges';
import { ImportCsvModal } from '@/components/ImportCsvModal';
import { AddContactModal } from '@/components/AddContactModal';
import { WORKFLOW_STATUS_LABELS, WORKFLOW_STATUSES } from '@/lib/constants';
import type { DailyPriorityOpportunity, DashboardMetrics, EnrichedContact, FollowUpRecord, OutreachActivityRecord } from '@/lib/db/types';
import { formatRelativeDue, formatShortDate } from '@/lib/utils';

interface CommandCentrePayload {
  contact_today: EnrichedContact[];
  top_ca_taxobrain: EnrichedContact[];
  clinic_owners: EnrichedContact[];
  eudr_introducers: EnrichedContact[];
  top_investors: EnrichedContact[];
  replied_unfollowed: EnrichedContact[];
  product_stats: Array<{
    product: string;
    prospects: number;
    researched?: number;
    sent: number;
    replies?: number;
    qualified: number;
    meetings?: number;
    converted: number;
    revenue_inr?: number;
    conversion_rate_pct: number;
  }>;
  highest_converting_product: string;
  next_three_hours: Array<{ slot: string; action: string; reason: string; href: string }>;
}

interface DashboardPayload {
  metrics: DashboardMetrics;
  daily_top_opportunities?: DailyPriorityOpportunity[];
  command_centre?: CommandCentrePayload;
  ai_usage?: {
    total_calls: number;
    genuine_ai_calls: number;
    fallback_calls: number;
    estimated_cost_usd: number;
  };
  recent_activities: OutreachActivityRecord[];
  priority_queue: EnrichedContact[];
  overdue_follow_ups: Array<FollowUpRecord & { contact_name: string; company_name: string | null }>;
  upcoming_follow_ups: Array<FollowUpRecord & { contact_name: string; company_name: string | null }>;
  daily_report: {
    generated_at: string;
    unclassified_count: number;
    ready_to_approve_count: number;
    high_priority_uncontacted: number;
    overdue_follow_up_count: number;
    duplicate_count: number;
    recommended_focus: string[];
  };
  system_status: {
    storage_mode: 'supabase_configured' | 'local_workspace';
    ai: {
      gemini_configured: boolean;
      openai_configured: boolean;
      active_provider: string;
      gemini_model: string;
    };
  };
  session: {
    mode: string;
    display_name: string;
  };
}

function MetricCard({
  label,
  value,
  hint,
  href,
  accent,
}: {
  label: string;
  value: number;
  hint?: string;
  href?: string;
  accent?: 'blue' | 'emerald' | 'amber' | 'slate';
}) {
  const borderClass =
    accent === 'blue'
      ? 'border-t-2 border-t-blue-600'
      : accent === 'emerald'
        ? 'border-t-2 border-t-emerald-600'
        : accent === 'amber'
          ? 'border-t-2 border-t-amber-500'
          : 'border-t-2 border-t-slate-200';

  const inner = (
    <div
      className={`enterprise-card ${borderClass} p-4 hover:border-slate-300 transition-colors h-full`}
    >
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </div>
      <div className="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums mt-1.5">
        {value.toLocaleString('en-IN')}
      </div>
      {hint && <div className="text-[11px] text-slate-500 mt-1 leading-snug">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{inner}</Link> : inner;
}

export default function DashboardPage() {
  const router = useRouter();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [runningOp, setRunningOp] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch('/api/dashboard', { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load dashboard');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard');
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

  async function runQuickClassify() {
    setRunningOp(true);
    try {
      await fetch('/api/automation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'enqueue_unprocessed' }),
      });
      await fetch('/api/automation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_batch', limit: 20 }),
      });
      await load();
    } finally {
      setRunningOp(false);
    }
  }

  const m = data?.metrics;

  return (
    <div>
      <PageHeader
        title="Executive Dashboard"
        subtitle="Turn your existing LinkedIn network into qualified SaaS revenue, investor relationships, and strategic partnerships."
        actions={
          <>
            <button
              onClick={() => load()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Add Contact
            </button>
            <Link
              href="/quick-paste"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold"
            >
              <Zap className="h-3.5 w-3.5" />
              Quick Paste Profile
            </Link>
            <button
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <Upload className="h-3.5 w-3.5" />
              Import CSV
            </button>
          </>
        }
      />

      {/* System Status Banner */}
      {data && (data.system_status.storage_mode === 'local_workspace' || data.system_status.ai.active_provider === 'rules_baseline') && (
        <div className="mb-6 bg-white border border-amber-200 rounded-md p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-slate-700">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Database className="h-3.5 w-3.5 text-amber-600" />
              Storage:{' '}
              <strong>
                {data.system_status.storage_mode === 'supabase_configured'
                  ? 'Supabase PostgreSQL'
                  : 'Local Workspace Mode (.nri-data/store.json)'}
              </strong>
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Cpu className="h-3.5 w-3.5 text-amber-600" />
              Intelligence:{' '}
              <strong>
                {data.system_status.ai.active_provider === 'rules_baseline'
                  ? 'Rules Baseline (configure GEMINI_API_KEY for full AI)'
                  : `${data.system_status.ai.active_provider} (${data.system_status.ai.gemini_model})`}
              </strong>
            </span>
          </div>
          <Link
            href="/settings"
            className="text-blue-700 hover:text-blue-800 font-semibold whitespace-nowrap inline-flex items-center gap-1"
          >
            Setup Guide <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {error && (
        <div className="mb-6 p-4 rounded-md bg-rose-50 border border-rose-200 text-sm text-rose-800 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Dec 31 Revenue Sprint Tracker */}
      {data && (() => {
        const closedInr = (data.command_centre?.product_stats || []).reduce(
          (sum, p) => sum + Number(p.revenue_inr || 0),
          0,
        );
        const targetInr = 1_000_000;
        const pct = Math.min(100, Math.round((closedInr / targetInr) * 100));
        const refNow = new Date(data.daily_report?.generated_at || '2026-12-23T00:00:00+05:30').getTime();
        const msLeft = new Date('2026-12-31T23:59:59+05:30').getTime() - refNow;
        const daysLeft = Math.max(0, Math.ceil(msLeft / 86_400_000));
        return (
          <div className="mb-6 bg-white border border-slate-200 border-l-4 border-l-blue-600 rounded-md p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5 flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-900">Dec 31 Revenue Sprint: ₹10,00,000 Target</span>
                <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                  {daysLeft} day{daysLeft === 1 ? '' : 's'} left
                </span>
                <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-semibold">
                  Pre-Seed Investor Track: ₹10L / 10%
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex-1 max-w-md h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div className="h-full bg-blue-600 rounded-full transition-all" style={{ width: `${pct}%` }} />
                </div>
                <span className="text-xs font-semibold tabular-nums text-slate-800">
                  ₹{closedInr.toLocaleString('en-IN')} / ₹10,00,000 ({pct}%)
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
              <Link
                href="/playbook"
                className="px-3 py-1.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 font-medium text-slate-700"
              >
                Pricing &amp; Objections Playbook
              </Link>
              <Link
                href="/investors"
                className="px-3 py-1.5 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 font-semibold text-blue-700"
              >
                Investor Pipeline
              </Link>
            </div>
          </div>
        );
      })()}

      {loading && !data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-md animate-pulse" />
          ))}
        </div>
      )}

      {m && data && (
        <div className="space-y-6">
          {/* Primary Network & Opportunity KPIs */}
          <section>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2.5">
              Network &amp; Qualification
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
              <MetricCard label="Imported Contacts" value={m.total_imported_contacts} hint="Active non-archived" href="/contacts" accent="slate" />
              <MetricCard label="Contacts Analyzed" value={m.contacts_analyzed} hint={`${Math.max(0, m.total_imported_contacts - m.contacts_analyzed)} unscored`} href="/contacts" accent="blue" />
              <MetricCard label="High-Priority Opps" value={m.high_priority_opportunities} hint="Score band: High" href="/contacts?priority=High" accent="blue" />
              <MetricCard label="Doctor Diary" value={m.doctor_diary_prospects} hint="Clinics & hospitals" href="/contacts?product=doctor-diary" />
              <MetricCard label="TaxoBrain" value={m.taxobrain_prospects} hint="CA & tax firms" href="/contacts?product=taxobrain" />
              <MetricCard label="EUDR Prospects" value={m.eudr_prospects} hint="Exporters & trade" href="/contacts?product=eudr-compliance" />
              <MetricCard label="Investor Prospects" value={m.investor_prospects} hint="Capital track" href="/investors" accent="amber" />
            </div>
          </section>

          {/* Outreach vs Real Outcomes (strict separation) */}
          <section>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2.5">
              Outreach Activity vs. Verified Outcomes (Prepared ≠ Sent ≠ Revenue)
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
              <MetricCard label="Messages Prepared" value={m.messages_prepared} hint="Drafted awaiting review" href="/outreach" />
              <MetricCard label="Manually Sent" value={m.messages_manually_sent} hint="Founder-confirmed send" href="/contacts?status=MANUALLY_SENT" accent="amber" />
              <MetricCard label="Replies Received" value={m.replies_received} hint="Inbound / replied status" href="/conversations" accent="blue" />
              <MetricCard label="Interested Prospects" value={m.interested_prospects} hint="Qualified / Med-High interest" href="/contacts?status=QUALIFIED" accent="blue" />
              <MetricCard label="Meetings Generated" value={m.meetings_generated} accent="emerald" />
              <MetricCard label="Paying Customers" value={m.paying_customers} hint="Non-investor converted" href="/contacts?status=CONVERTED" accent="emerald" />
              <MetricCard label="Investor Convos" value={m.investment_conversations} hint="Separate capital track" href="/investors" accent="emerald" />
            </div>
            {/* Real Conversion Funnel Bar */}
            {m.total_imported_contacts > 0 && (() => {
              const analyzeRate = Math.round((m.contacts_analyzed / m.total_imported_contacts) * 100);
              const sendRate = m.total_imported_contacts > 0 ? Math.round((m.messages_manually_sent / m.total_imported_contacts) * 100) : 0;
              const replyRate = m.messages_manually_sent > 0 ? ((m.replies_received / m.messages_manually_sent) * 100).toFixed(1) : '0.0';
              const winRate = m.messages_manually_sent > 0 ? ((m.paying_customers / m.messages_manually_sent) * 100).toFixed(1) : '0.0';
              return (
                <div className="mt-3 px-4 py-2.5 rounded-md bg-white border border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] text-slate-600">
                  <span className="font-semibold text-slate-800 uppercase tracking-wider text-[10px]">Live Conversion Funnel:</span>
                  <span>Analyzed: <strong className="tabular-nums text-slate-900">{analyzeRate}%</strong> ({m.contacts_analyzed}/{m.total_imported_contacts})</span>
                  <span>Sent: <strong className="tabular-nums text-slate-900">{sendRate}%</strong> ({m.messages_manually_sent}/{m.total_imported_contacts})</span>
                  <span>Reply Rate: <strong className={`tabular-nums ${Number(replyRate) > 0 ? 'text-blue-700' : 'text-slate-900'}`}>{replyRate}%</strong> ({m.replies_received}/{m.messages_manually_sent})</span>
                  <span>Win Rate: <strong className={`tabular-nums ${Number(winRate) > 0 ? 'text-emerald-700' : 'text-slate-900'}`}>{winRate}%</strong> ({m.paying_customers}/{m.messages_manually_sent})</span>
                </div>
              );
            })()}
          </section>

          {/* TODAY'S TOP OPPORTUNITIES — Multi-Factor Daily Priority Engine */}
          <section className="enterprise-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 tracking-wide uppercase">
                  Today&apos;s Top Opportunities
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ranked by business relevance, authority, relationship history, conversation status, urgency, follow-ups &amp; data quality.
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <Link href="/automation" className="text-slate-600 hover:text-blue-600 font-medium">
                  Automation Centre
                </Link>
                <Link href="/outreach" className="text-blue-600 hover:underline font-semibold">
                  Open Outreach Workspace →
                </Link>
              </div>
            </div>

            {!data.daily_top_opportunities || data.daily_top_opportunities.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No qualified opportunities ready yet. Import contacts and run the Automation Centre queue to generate daily rankings.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {data.daily_top_opportunities.slice(0, 6).map((opp) => (
                  <div key={opp.contact_id} className="p-4 rounded-md border border-slate-200 bg-[#F8FAFC]/50 hover:border-blue-200 transition-colors space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link href={`/contacts/${opp.contact_id}`} className="text-sm font-semibold text-slate-900 hover:text-blue-600">
                            {opp.full_name}
                          </Link>
                          <PriorityBadge priority={opp.priority_band} />
                          <ConfidenceBadge level={opp.confidence_level} />
                          <AiSourceBadge isFallback={opp.is_fallback} source={opp.analysis_source} />
                          <StatusBadge status={opp.workflow_status} />
                        </div>
                        <div className="text-slate-500 mt-0.5 truncate">
                          {[opp.current_designation, opp.company_name].filter(Boolean).join(' · ') || 'Role pending'}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-lg font-semibold tabular-nums text-blue-600 leading-none">{opp.priority_score}</div>
                        <div className="text-[10px] text-slate-400 mt-0.5">{opp.recommended_product}</div>
                        {typeof opp.raw_composite_score === 'number' && opp.raw_composite_score !== opp.priority_score && (
                          <div className="text-[9px] text-slate-400 tabular-nums">Fit {opp.raw_composite_score}</div>
                        )}
                      </div>
                    </div>

                    <div className="text-slate-700 leading-snug">
                      <span className="font-semibold text-slate-800">Why now:</span> {opp.why_it_matters}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {opp.evidence_tags.map((tag, idx) => (
                        <span key={idx} className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-medium text-slate-600">
                          {tag}
                        </span>
                      ))}
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="text-[11px] text-slate-600">
                        <strong className="text-slate-800">Strategy:</strong> {opp.best_conversation_strategy}
                      </div>
                      <Link href={`/contacts/${opp.contact_id}`} className="text-blue-600 hover:underline font-semibold whitespace-nowrap">
                        {opp.next_action.slice(0, 38)}{opp.next_action.length > 38 ? '…' : ''} →
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Founder Command Centre */}
          {data.command_centre && (
            <section className="enterprise-card border-t-2 border-t-blue-600 p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Founder Command Centre
                  </h2>
                  <p className="text-xs text-slate-500">
                    Answers where to spend your next 3 hours, who to contact today, and which vertical converts best.
                  </p>
                </div>
                <div className="text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded px-2.5 py-1">
                  Top Converter: <strong className="text-slate-900">{data.command_centre.highest_converting_product}</strong>
                  {data.ai_usage && data.ai_usage.total_calls > 0 && (
                    <span className="ml-2 text-slate-400">
                      · Est. AI cost: ${data.ai_usage.estimated_cost_usd.toFixed(4)}
                    </span>
                  )}
                </div>
              </div>

              {/* Next 3 Hours Allocation */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {data.command_centre.next_three_hours.map((block, idx) => (
                  <Link
                    key={idx}
                    href={block.href}
                    className="p-3 rounded-md border border-slate-200 bg-slate-50/70 hover:border-blue-300 transition-colors"
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-700">
                      {block.slot}
                    </div>
                    <div className="text-xs font-semibold text-slate-900 mt-1">{block.action}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">{block.reason}</div>
                  </Link>
                ))}
              </div>

              {/* 5 Focused Intelligence Lists */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                {[
                  { title: 'Strongest CA / TaxoBrain', items: data.command_centre.top_ca_taxobrain, empty: 'No CA partners yet' },
                  { title: 'Clinic Owners (Doctor Diary)', items: data.command_centre.clinic_owners, empty: 'No clinic owners yet' },
                  { title: 'EUDR / Exporter Connectors', items: data.command_centre.eudr_introducers, empty: 'No EUDR contacts yet' },
                  { title: 'Best-Fit Investors', items: data.command_centre.top_investors, empty: 'No investors yet' },
                  { title: 'Replied — Needs Follow-up', items: data.command_centre.replied_unfollowed, empty: 'All caught up' },
                ].map((col) => (
                  <div key={col.title} className="border border-slate-200 rounded-md p-3 space-y-2">
                    <div className="font-semibold text-slate-900 text-[11px] border-b border-slate-100 pb-1.5">
                      {col.title}
                    </div>
                    {col.items.length === 0 ? (
                      <div className="text-[11px] text-slate-400 italic py-2">{col.empty}</div>
                    ) : (
                      <ul className="space-y-1.5">
                        {col.items.map((item) => (
                          <li key={item.id} className="flex items-center justify-between gap-1.5">
                            <Link
                              href={`/contacts/${item.id}`}
                              className="truncate text-slate-700 hover:text-blue-700 font-medium"
                            >
                              {item.full_name}
                            </Link>
                            <span className="text-[10px] tabular-nums text-slate-500 shrink-0">
                              {item.latest_score?.composite_score ?? '—'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>

              {/* Conversion by Product */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px]">
                      <th className="py-1.5 pr-3">Vertical</th>
                      <th className="py-1.5 pr-3 text-right">Prospects</th>
                      <th className="py-1.5 pr-3 text-right">Researched</th>
                      <th className="py-1.5 pr-3 text-right">Sent</th>
                      <th className="py-1.5 pr-3 text-right">Replies</th>
                      <th className="py-1.5 pr-3 text-right">Meetings</th>
                      <th className="py-1.5 pr-3 text-right">Converted</th>
                      <th className="py-1.5 pr-3 text-right">Revenue (₹)</th>
                      <th className="py-1.5 text-right">Conv. Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.command_centre.product_stats.map((ps) => (
                      <tr key={ps.product}>
                        <td className="py-1.5 pr-3 font-medium text-slate-900">{ps.product}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">{ps.prospects}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">{ps.researched ?? 0}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">{ps.sent}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">{ps.replies ?? 0}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">{ps.meetings ?? 0}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums font-semibold text-emerald-700">{ps.converted}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-slate-700">{(ps.revenue_inr ?? 0).toLocaleString('en-IN')}</td>
                        <td className="py-1.5 text-right tabular-nums text-slate-700">{ps.conversion_rate_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Daily Priority Report + Vertical Mix */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-md p-5 lg:col-span-2">
              <div className="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    High-Priority Opportunity Queue
                  </h2>
                  <p className="text-xs text-slate-500">
                    Top-scored connections across products and investor track not yet closed.
                  </p>
                </div>
                <Link href="/contacts?priority=High" className="text-xs font-medium text-blue-700 hover:underline">
                  View all →
                </Link>
              </div>

              {data.priority_queue.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-sm text-slate-600 font-medium">
                    No high-priority opportunities scored yet.
                  </p>
                  <p className="text-xs text-slate-500">
                    Import your LinkedIn Connections.csv or add key profiles manually to build your pipeline.
                  </p>
                  <div className="pt-2 flex justify-center gap-2">
                    <button
                      onClick={() => setImportOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Import CSV
                    </button>
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px] tracking-wider">
                        <th className="py-2 pr-3 font-semibold">Contact</th>
                        <th className="py-2 pr-3 font-semibold">Product / Track</th>
                        <th className="py-2 pr-3 font-semibold">Score</th>
                        <th className="py-2 pr-3 font-semibold">Status</th>
                        <th className="py-2 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.priority_queue.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/80">
                          <td className="py-2.5 pr-3">
                            <Link href={`/contacts/${c.id}`} className="font-semibold text-slate-900 hover:text-blue-700">
                              {c.full_name}
                            </Link>
                            <div className="text-slate-500 truncate max-w-[260px]">
                              {[c.current_designation, c.company_name].filter(Boolean).join(' · ') || '—'}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-700 font-medium">
                            {c.latest_score?.recommended_product || '—'}
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold tabular-nums text-slate-900">
                                {c.latest_score?.composite_score ?? '—'}
                              </span>
                              {c.latest_score && <PriorityBadge priority={c.latest_score.outreach_priority} />}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <StatusBadge status={c.workflow_status} />
                          </td>
                          <td className="py-2.5 text-right">
                            <Link
                              href={`/contacts/${c.id}`}
                              className="text-blue-700 hover:underline font-medium"
                            >
                              Open
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Daily Operations Brief */}
            <div className="bg-white border border-slate-200 rounded-md p-5 flex flex-col">
              <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100">
                <Sparkles className="h-4 w-4 text-blue-700" />
                <h2 className="text-sm font-semibold text-slate-900">Daily Priority Brief</h2>
              </div>
              <div className="grid grid-cols-2 gap-2 mb-4">
                <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">Unclassified</div>
                  <div className="text-lg font-semibold tabular-nums">{data.daily_report.unclassified_count}</div>
                </div>
                <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">Ready Review</div>
                  <div className="text-lg font-semibold tabular-nums">{data.daily_report.ready_to_approve_count}</div>
                </div>
                <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">Overdue F/U</div>
                  <div className={`text-lg font-semibold tabular-nums ${data.daily_report.overdue_follow_up_count > 0 ? 'text-rose-700' : ''}`}>
                    {data.daily_report.overdue_follow_up_count}
                  </div>
                </div>
                <div className="p-2.5 rounded border border-slate-200 bg-slate-50">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">Duplicates</div>
                  <div className="text-lg font-semibold tabular-nums">{data.daily_report.duplicate_count}</div>
                </div>
              </div>
              <ul className="space-y-2 text-xs text-slate-700 flex-1">
                {data.daily_report.recommended_focus.map((item, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-blue-700 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              {data.daily_report.unclassified_count > 0 && (
                <button
                  onClick={runQuickClassify}
                  disabled={runningOp}
                  className="mt-4 w-full py-2 px-3 rounded-md bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
                >
                  {runningOp ? 'Classifying...' : `Classify Unprocessed (${Math.min(20, data.daily_report.unclassified_count)})`}
                </button>
              )}
            </div>
          </div>

          {/* Pipeline Breakdown + Follow-ups + Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-md p-5">
              <h2 className="text-sm font-semibold text-slate-900 pb-3 mb-3 border-b border-slate-100">
                Pipeline Stage Distribution
              </h2>
              <div className="space-y-2">
                {WORKFLOW_STATUSES.map((st) => {
                  const count = m.pipeline_by_status[st] || 0;
                  const pct = m.total_imported_contacts > 0 ? (count / m.total_imported_contacts) * 100 : 0;
                  return (
                    <Link key={st} href={`/contacts?status=${st}`} className="block group">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-slate-600 group-hover:text-blue-700 font-medium">
                          {WORKFLOW_STATUS_LABELS[st]}
                        </span>
                        <span className="font-semibold tabular-nums text-slate-900">{count}</span>
                      </div>
                      <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-700/85 rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-5">
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-100">
                <h2 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5">
                  <CalendarClock className="h-4 w-4 text-slate-500" />
                  Follow-ups
                </h2>
                <Link href="/follow-ups" className="text-xs font-medium text-blue-700 hover:underline">
                  Manage →
                </Link>
              </div>
              {data.overdue_follow_ups.length === 0 && data.upcoming_follow_ups.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No pending follow-ups scheduled.</p>
              ) : (
                <div className="space-y-2.5">
                  {[...data.overdue_follow_ups, ...data.upcoming_follow_ups].slice(0, 6).map((f) => {
                    const due = formatRelativeDue(f.due_date);
                    return (
                      <Link
                        key={f.id}
                        href={`/contacts/${f.contact_id}`}
                        className="block p-2.5 rounded border border-slate-200 hover:border-slate-300 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 truncate">{f.contact_name}</span>
                          <span
                            className={`text-[10px] font-semibold whitespace-nowrap ${
                              due.isOverdue
                                ? 'text-rose-700'
                                : due.isToday
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            {due.label}
                          </span>
                        </div>
                        <div className="text-slate-600 truncate mt-0.5">{f.title}</div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-5">
              <h2 className="text-sm font-semibold text-slate-900 pb-3 mb-3 border-b border-slate-100">
                Recent Audit Activity
              </h2>
              {data.recent_activities.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No activity logged yet.</p>
              ) : (
                <ul className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {data.recent_activities.slice(0, 10).map((a) => (
                    <li key={a.id} className="text-xs border-l-2 border-slate-200 pl-2.5 py-0.5">
                      <div className="text-slate-700 leading-snug">{a.description}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {formatShortDate(a.created_at)} · {a.activity_type.replace(/_/g, ' ')}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      <ImportCsvModal open={importOpen} onClose={() => setImportOpen(false)} onImported={load} />
      <AddContactModal open={addOpen} onClose={() => setAddOpen(false)} onCreated={() => load()} />
    </div>
  );
}
