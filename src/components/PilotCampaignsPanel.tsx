'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Rocket, Pause, Play, CheckCircle2, AlertTriangle, TrendingUp } from 'lucide-react';
import type { CampaignFunnelMetrics, CampaignRecord, ProductOpportunityName } from '@/lib/db/types';

interface CampaignRow extends CampaignRecord {
  metrics: CampaignFunnelMetrics;
}

const PRODUCTS: ProductOpportunityName[] = [
  'TaxoBrain',
  'Doctor Diary',
  'EUDR Compliance',
  'Investment',
  'Strategic Partnerships',
];

export function PilotCampaignsPanel({ onChanged }: { onChanged?: () => void }) {
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [name, setName] = useState('TaxoBrain Pilot — Batch 1');
  const [productFocus, setProductFocus] = useState<ProductOpportunityName>('TaxoBrain');
  const [targetAudience, setTargetAudience] = useState('');
  const [location, setLocation] = useState('');
  const [minScore, setMinScore] = useState(45);
  const [researchLimit, setResearchLimit] = useState(25);
  const [draftLimit, setDraftLimit] = useState(25);

  const load = useCallback(async () => {
    const res = await fetch('/api/campaigns', { cache: 'no-store' });
    if (!res.ok) return;
    const json = await res.json();
    setCampaigns(json.campaigns || []);
    setMigrationRequired(Boolean(json.migration_required));
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/campaigns', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json) return;
        setCampaigns(json.campaigns || []);
        setMigrationRequired(Boolean(json.migration_required));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function launch(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          product_focus: productFocus,
          target_audience: targetAudience || undefined,
          location: location || undefined,
          min_score_threshold: Number(minScore),
          daily_research_limit: Number(researchLimit),
          daily_draft_limit: Number(draftLimit),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to launch campaign');
      setNotice({
        type: 'ok',
        text: `Campaign "${json.campaign.name}" launched: ${json.selected_count} eligible selected (${json.enqueued_research} research, ${json.enqueued_analyze} analyze, ${json.enqueued_drafts} draft jobs queued).`,
      });
      await load();
      onChanged?.();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to launch campaign' });
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(id: string, status: 'ACTIVE' | 'PAUSED' | 'COMPLETED') {
    setBusy(true);
    try {
      const res = await fetch('/api/campaigns', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ type: 'err', text: json.error || 'Failed to update campaign status' });
        return;
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="enterprise-card p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <TrendingUp className="h-4 w-4 text-blue-600" />
            Pilot Campaigns &amp; Outcome Tracking
          </h2>
          <p className="text-xs text-slate-500">
            Launch bounded, product-focused batches (e.g. 25 TaxoBrain or 15 Investors) and track real funnel denominators.
          </p>
        </div>
        <Link href="/outreach" className="text-xs font-semibold text-blue-600 hover:underline whitespace-nowrap">
          Open Copilot Inbox →
        </Link>
      </div>

      {migrationRequired && (
        <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900">
          Apply <code>supabase/migrations/005_steps3_to_6_copilot.sql</code> in Supabase SQL Editor to activate persistent pilot campaigns and per-contact public research.
        </div>
      )}

      {notice && (
        <div
          className={`p-3 rounded-md border text-xs flex items-start gap-2 ${
            notice.type === 'err' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {notice.type === 'err' ? <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" /> : <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />}
          <span>{notice.text}</span>
        </div>
      )}

      <form onSubmit={launch} className="grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-md p-3.5">
        <div className="md:col-span-2">
          <label className="block text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1">Campaign Name</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1">Product / Track</label>
          <select
            value={productFocus}
            onChange={(e) => {
              const p = e.target.value as ProductOpportunityName;
              setProductFocus(p);
              setName(`${p} Pilot — Batch 1`);
              setDraftLimit(p === 'Investment' ? 15 : 25);
              setResearchLimit(p === 'Investment' ? 15 : 25);
            }}
            className="w-full rounded border border-slate-200 bg-white px-2 py-1.5"
          >
            {PRODUCTS.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1">Audience (optional)</label>
          <input
            placeholder="Partner, Founder..."
            value={targetAudience}
            onChange={(e) => setTargetAudience(e.target.value)}
            className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1">Location (optional)</label>
          <input
            placeholder="Pune, India..."
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5"
          />
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={busy || migrationRequired}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold"
          >
            <Rocket className="h-3.5 w-3.5" />
            Launch Pilot
          </button>
        </div>
        <div className="md:col-span-6 flex flex-wrap items-center gap-4 pt-1 text-[11px] text-slate-600">
          <label className="inline-flex items-center gap-1.5">
            <span>Min Score:</span>
            <input type="number" min={0} max={100} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} className="w-16 rounded border border-slate-200 bg-white px-2 py-0.5" />
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span>Research Limit:</span>
            <input type="number" min={0} max={200} value={researchLimit} onChange={(e) => setResearchLimit(Number(e.target.value))} className="w-16 rounded border border-slate-200 bg-white px-2 py-0.5" />
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span>Draft Limit:</span>
            <input type="number" min={1} max={200} value={draftLimit} onChange={(e) => setDraftLimit(Number(e.target.value))} className="w-16 rounded border border-slate-200 bg-white px-2 py-0.5" />
          </label>
        </div>
      </form>

      {campaigns.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-[#F8FAFC] border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                <th className="py-2 pl-3 pr-2">Campaign</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 px-2 text-right">Sel.</th>
                <th className="py-2 px-2 text-right">Res.</th>
                <th className="py-2 px-2 text-right">Drafted</th>
                <th className="py-2 px-2 text-right">Sent</th>
                <th className="py-2 px-2 text-right">Replies</th>
                <th className="py-2 px-2 text-right">Mtgs</th>
                <th className="py-2 px-2 text-right">Won</th>
                <th className="py-2 px-2 text-right">Rev (₹)</th>
                <th className="py-2 pl-2 pr-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {campaigns.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 pl-3 pr-2">
                    <div className="font-semibold text-slate-900">{c.name}</div>
                    <div className="text-[10px] text-slate-500">{c.product_focus} · Min {c.min_score_threshold}</div>
                    {c.metrics.sample_size_warning && (
                      <div className="text-[10px] text-amber-700 mt-0.5">{c.metrics.sample_size_warning}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-2">
                    <span className="px-2 py-0.5 rounded border text-[10px] font-semibold bg-slate-50 border-slate-200 text-slate-700">
                      {c.status}
                    </span>
                  </td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{c.metrics.selected_contacts}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{c.metrics.contacts_researched}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{c.metrics.drafts_prepared}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums font-medium">{c.metrics.messages_manually_sent}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">
                    {c.metrics.replies} ({c.metrics.reply_rate_pct}%)
                  </td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{c.metrics.meetings}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums font-semibold text-emerald-700">{c.metrics.converted}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{c.metrics.revenue_inr.toLocaleString('en-IN')}</td>
                  <td className="py-2.5 pl-2 pr-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <Link href={`/outreach?campaignId=${c.id}`} className="text-blue-600 hover:underline font-medium">
                        Inbox
                      </Link>
                      {c.status === 'ACTIVE' && (
                        <button disabled={busy} onClick={() => setStatus(c.id, 'PAUSED')} title="Pause" className="p-1 rounded border border-slate-200 hover:bg-slate-50">
                          <Pause className="h-3 w-3 text-amber-700" />
                        </button>
                      )}
                      {c.status === 'PAUSED' && (
                        <button disabled={busy} onClick={() => setStatus(c.id, 'ACTIVE')} title="Resume" className="p-1 rounded border border-slate-200 hover:bg-slate-50">
                          <Play className="h-3 w-3 text-emerald-700" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
