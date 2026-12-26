'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ExternalLink, ShieldAlert, Landmark, Search, RefreshCw, AlertTriangle } from 'lucide-react';
import { PageHeader, PriorityBadge } from '@/components/Badges';
import {
  INVESTOR_STAGE_LABELS,
  INVESTOR_STAGE_STATUSES,
  INVESTOR_TYPES,
  type InvestorStageStatus,
  type InvestorType,
} from '@/lib/constants';
import type { EnrichedContact } from '@/lib/db/types';

export default function InvestorsPage() {
  const router = useRouter();
  const [investors, setInvestors] = useState<EnrichedContact[]>([]);
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<EnrichedContact | null>(null);
  const [form, setForm] = useState({
    investor_type: 'Angel Investor' as InvestorType,
    investment_stage: '',
    typical_cheque_size: '',
    cheque_size_verified: false,
    sector_preferences: '',
    geography: '',
    portfolio_relevance: '',
    founder_accessibility: 'Unknown' as 'Direct / Connected' | 'Warm Intro Possible' | 'Cold / Selective' | 'Unknown',
    stage_status: 'IDENTIFIED' as InvestorStageStatus,
    strategic_value_notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/contacts?investorsOnly=true&pageSize=200&sortBy=composite_score&sortDir=desc', {
        cache: 'no-store',
      });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load investor pipeline');
      setInvestors(data.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load investor pipeline');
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

  function openEdit(c: EnrichedContact) {
    setEditing(c);
    setForm({
      investor_type: c.investor_profile?.investor_type || 'Angel Investor',
      investment_stage: c.investor_profile?.investment_stage || '',
      typical_cheque_size: c.investor_profile?.typical_cheque_size || '',
      cheque_size_verified: c.investor_profile?.cheque_size_verified || false,
      sector_preferences: (c.investor_profile?.sector_preferences || []).join(', '),
      geography: c.investor_profile?.geography || c.location || '',
      portfolio_relevance: c.investor_profile?.portfolio_relevance || '',
      founder_accessibility: c.investor_profile?.founder_accessibility || 'Unknown',
      stage_status: c.investor_profile?.stage_status || 'IDENTIFIED',
      strategic_value_notes: c.investor_profile?.strategic_value_notes || '',
    });
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setError(null);
    try {
      const res = await fetch(`/api/contacts/${editing.id}/investor`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          investor_type: form.investor_type,
          investment_stage: form.investment_stage || null,
          typical_cheque_size: form.typical_cheque_size || null,
          cheque_size_verified: form.cheque_size_verified,
          sector_preferences: form.sector_preferences
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          geography: form.geography || null,
          portfolio_relevance: form.portfolio_relevance || null,
          founder_accessibility: form.founder_accessibility,
          stage_status: form.stage_status,
          strategic_value_notes: form.strategic_value_notes || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save investor profile');
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save investor profile');
    }
  }

  const filtered = investors.filter((i) => {
    if (typeFilter && (i.investor_profile?.investor_type || 'Angel Investor') !== typeFilter) return false;
    if (stageFilter && (i.investor_profile?.stage_status || 'IDENTIFIED') !== stageFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return [
        i.full_name,
        i.company_name,
        i.current_designation,
        i.location,
        i.investor_profile?.geography,
        (i.investor_profile?.sector_preferences || []).join(' '),
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    }
    return true;
  });

  const unverifiedCount = investors.filter((i) => !i.investor_profile?.cheque_size_verified && !i.investor_profile?.investment_stage).length;
  const inConvoCount = investors.filter((i) => ['IN_CONVERSATION', 'MEETING_BOOKED', 'COMMITTED'].includes(i.investor_profile?.stage_status || '')).length;
  const meetingCount = investors.filter((i) => i.investor_profile?.stage_status === 'MEETING_BOOKED' || i.meeting_scheduled).length;
  const committedCount = investors.filter((i) => i.investor_profile?.stage_status === 'COMMITTED').length;

  return (
    <div>
      <PageHeader
        title="Investor Intelligence Module"
        subtitle="Dedicated capital-raising & ecosystem workspace — completely separated from SaaS customer acquisition."
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => load()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <Link
              href="/playbook"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Investor Script
            </Link>
            <Link
              href="/quick-paste"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white"
            >
              Quick Paste Investor
            </Link>
          </div>
        }
      />

      {error && (
        <div className="mb-4 p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Investor Pipeline KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
        <div className="bg-white border border-slate-200 border-t-2 border-t-blue-600 rounded-md p-3">
          <div className="text-[10px] uppercase font-semibold text-slate-500">Total Investors</div>
          <div className="text-xl font-semibold tabular-nums text-slate-900 mt-0.5">{investors.length}</div>
        </div>
        <div className="bg-white border border-slate-200 border-t-2 border-t-amber-500 rounded-md p-3">
          <div className="text-[10px] uppercase font-semibold text-slate-500">Needs Verification</div>
          <div className="text-xl font-semibold tabular-nums text-amber-700 mt-0.5">{unverifiedCount}</div>
        </div>
        <div className="bg-white border border-slate-200 border-t-2 border-t-indigo-600 rounded-md p-3">
          <div className="text-[10px] uppercase font-semibold text-slate-500">In Conversation</div>
          <div className="text-xl font-semibold tabular-nums text-slate-900 mt-0.5">{inConvoCount}</div>
        </div>
        <div className="bg-white border border-slate-200 border-t-2 border-t-emerald-600 rounded-md p-3">
          <div className="text-[10px] uppercase font-semibold text-slate-500">Meetings Booked</div>
          <div className="text-xl font-semibold tabular-nums text-emerald-700 mt-0.5">{meetingCount}</div>
        </div>
        <div className="bg-white border border-slate-200 border-t-2 border-t-emerald-700 rounded-md p-3">
          <div className="text-[10px] uppercase font-semibold text-slate-500">Committed</div>
          <div className="text-xl font-semibold tabular-nums text-emerald-800 mt-0.5">{committedCount}</div>
        </div>
      </div>

      {/* Search & Stage Filter */}
      <div className="bg-white border border-slate-200 rounded-md p-3 mb-4 flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search investor name, firm, location, or sector..."
            className="w-full rounded border border-slate-300 pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-blue-600"
          />
        </div>
        <select
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          className="rounded border border-slate-300 px-3 py-1.5 text-xs bg-white"
        >
          <option value="">All Pipeline Stages</option>
          {INVESTOR_STAGE_STATUSES.map((st) => (
            <option key={st} value={st}>{INVESTOR_STAGE_LABELS[st]}</option>
          ))}
        </select>
        {(typeFilter || stageFilter || search) && (
          <button
            onClick={() => { setTypeFilter(''); setStageFilter(''); setSearch(''); }}
            className="px-3 py-1.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700"
          >
            Reset Filters
          </button>
        )}
      </div>

      <div className="mb-3 p-3.5 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-900 flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong>Active Pre-Seed Round:</strong> Raising <strong>₹10,00,000 for 10% equity</strong> (₹1 Cr post-money / ₹90L pre-money) across 3 production-built vertical SaaS codebases with high-ACV custom-branded managed pricing.
        </div>
      </div>

      <div className="mb-5 p-3.5 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
        <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
        <div>
          <strong>Data Integrity Rule:</strong> NRI never invents investment mandates, cheque sizes, or portfolio histories. Leave cheque size and stage blank until directly verified.
        </div>
      </div>

      {/* Sub-type filter chips */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 mb-5">
        {INVESTOR_TYPES.map((t) => {
          const count = investors.filter((i) => i.investor_profile?.investor_type === t).length;
          const active = typeFilter === t;
          return (
            <button
              key={t}
              onClick={() => setTypeFilter(active ? '' : t)}
              className={`p-2.5 rounded-md border text-left transition-colors ${
                active
                  ? 'bg-blue-50 border-blue-300 text-blue-900'
                  : 'bg-white border-slate-200 hover:border-slate-300 text-slate-700'
              }`}
            >
              <div className="text-[10px] font-medium leading-tight truncate">{t}</div>
              <div className="text-lg font-semibold tabular-nums mt-0.5">{count}</div>
            </button>
          );
        })}
      </div>

      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 pl-4 pr-3">Investor / Firm</th>
                <th className="py-3 pr-3">Investor Type</th>
                <th className="py-3 pr-3">Verified Stage &amp; Cheque</th>
                <th className="py-3 pr-3">Accessibility</th>
                <th className="py-3 pr-3">Fit Score</th>
                <th className="py-3 pr-3">Stage</th>
                <th className="py-3 pr-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">Loading investor pipeline...</td>
                </tr>
              )}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center space-y-2">
                    <Landmark className="h-6 w-6 text-slate-400 mx-auto" />
                    <div className="text-sm font-medium text-slate-700">No investor contacts identified yet.</div>
                    <p className="text-xs text-slate-500">
                      Classify LinkedIn connections containing angels, VCs, family offices, incubators, or grant leaders to populate this pipeline.
                    </p>
                  </td>
                </tr>
              )}
              {filtered.map((inv) => {
                const ip = inv.investor_profile;
                return (
                  <tr key={inv.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pl-4 pr-3">
                      <Link href={`/contacts/${inv.id}`} className="font-semibold text-slate-900 hover:text-blue-700">
                        {inv.full_name}
                      </Link>
                      <div className="text-slate-500 truncate max-w-[240px]">
                        {[inv.current_designation, inv.company_name].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </td>
                    <td className="py-3 pr-3 font-medium text-slate-700">
                      {ip?.investor_type || 'Angel Investor'}
                    </td>
                    <td className="py-3 pr-3 text-slate-600">
                      <div>{ip?.investment_stage || <span className="text-slate-400 italic">Stage unverified</span>}</div>
                      <div className="text-[11px]">
                        {ip?.typical_cheque_size ? (
                          <span className={ip.cheque_size_verified ? 'text-emerald-800 font-medium' : 'text-amber-700'}>
                            {ip.typical_cheque_size} {ip.cheque_size_verified ? '(verified)' : '(unverified)'}
                          </span>
                        ) : (
                          <span className="text-slate-400 italic">Cheque unverified</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 pr-3 text-slate-600">
                      {ip?.founder_accessibility || 'Unknown'}
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold tabular-nums text-slate-900">
                          {ip?.fit_score ?? inv.latest_score?.investment_relevance ?? '—'}
                        </span>
                        {inv.latest_score && <PriorityBadge priority={inv.latest_score.outreach_priority} />}
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-medium">
                        {INVESTOR_STAGE_LABELS[ip?.stage_status || 'IDENTIFIED']}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => openEdit(inv)}
                          className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 font-medium text-slate-700"
                        >
                          Edit Thesis
                        </button>
                        {inv.linkedin_url && (
                          <a
                            href={inv.linkedin_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-100"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Investor Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form onSubmit={saveEdit} className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-slate-900">
              Verify Investor Thesis — {editing.full_name}
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Investor Type</label>
                <select
                  value={form.investor_type}
                  onChange={(e) => setForm({ ...form, investor_type: e.target.value as InvestorType })}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
                >
                  {INVESTOR_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Pipeline Stage</label>
                <select
                  value={form.stage_status}
                  onChange={(e) => setForm({ ...form, stage_status: e.target.value as InvestorStageStatus })}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
                >
                  {INVESTOR_STAGE_STATUSES.map((st) => (
                    <option key={st} value={st}>{INVESTOR_STAGE_LABELS[st]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Investment Stage</label>
                <input
                  value={form.investment_stage}
                  onChange={(e) => setForm({ ...form, investment_stage: e.target.value })}
                  placeholder="e.g., Pre-seed / Seed"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Cheque Size (only if verified)</label>
                <input
                  value={form.typical_cheque_size}
                  onChange={(e) => setForm({ ...form, typical_cheque_size: e.target.value })}
                  placeholder="e.g., ₹25L – ₹1Cr"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={form.cheque_size_verified}
                onChange={(e) => setForm({ ...form, cheque_size_verified: e.target.checked })}
              />
              Mark cheque size as verified from primary source
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Geography</label>
                <input
                  value={form.geography}
                  onChange={(e) => setForm({ ...form, geography: e.target.value })}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Founder Accessibility</label>
                <select
                  value={form.founder_accessibility}
                  onChange={(e) => setForm({ ...form, founder_accessibility: e.target.value as typeof form.founder_accessibility })}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
                >
                  <option value="Direct / Connected">Direct / Connected</option>
                  <option value="Warm Intro Possible">Warm Intro Possible</option>
                  <option value="Cold / Selective">Cold / Selective</option>
                  <option value="Unknown">Unknown</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Sector Preferences (comma separated)</label>
              <input
                value={form.sector_preferences}
                onChange={(e) => setForm({ ...form, sector_preferences: e.target.value })}
                placeholder="B2B SaaS, Healthcare, ClimateTech"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Portfolio Relevance / Strategic Value</label>
              <textarea
                rows={2}
                value={form.strategic_value_notes}
                onChange={(e) => setForm({ ...form, strategic_value_notes: e.target.value })}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setEditing(null)} className="px-3 py-1.5 rounded border border-slate-300">
                Cancel
              </button>
              <button type="submit" className="px-3.5 py-1.5 rounded bg-blue-700 text-white font-semibold">
                Save Thesis
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
