'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Radar,
  Search,
  Plus,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Users,
  Trash2,
  Database,
} from 'lucide-react';
import { ConfidenceBadge, PageHeader } from '@/components/Badges';
import type { DiscoveredAccountView } from '@/lib/discovery/service';
import type { ProductOpportunityName } from '@/lib/db/types';

const PRODUCTS: ProductOpportunityName[] = [
  'TaxoBrain',
  'Doctor Diary',
  'EUDR Compliance',
  'Investment',
  'Strategic Partnerships',
];

export default function DiscoveryPage() {
  const [accounts, setAccounts] = useState<DiscoveredAccountView[]>([]);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showManual, setShowManual] = useState(false);

  const [form, setForm] = useState({
    product: 'TaxoBrain' as ProductOpportunityName,
    industry: 'Chartered Accountancy / Tax & Audit',
    geography: 'Indore, India',
    business_type: 'CA Firms',
    desired_designation: 'Managing Partner',
  });

  const [manualForm, setManualForm] = useState({
    company_name: '',
    website: '',
    public_contact_info: '',
    source_url: '',
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/discovery', { cache: 'no-store' });
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      const json = await res.json();
      setAccounts(json.accounts || []);
      setMigrationRequired(Boolean(json.migration_required));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function runDiscovery(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setNotice(null);
    try {
      const res = await fetch('/api/discovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'ai_discover', ...form }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Discovery failed');
      setNotice({
        type: json.warning ? 'err' : 'ok',
        text: json.warning || `Discovered ${json.accounts?.length || 0} account(s) via ${json.provider} (${json.model}). Cost: $${Number(json.cost_usd || 0).toFixed(5)}.`,
      });
      await load();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Discovery failed' });
    } finally {
      setRunning(false);
    }
  }

  async function addManual(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setNotice(null);
    try {
      const res = await fetch('/api/discovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'manual', ...form, ...manualForm }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to add target account');
      setManualForm({ company_name: '', website: '', public_contact_info: '', source_url: '', notes: '' });
      setShowManual(false);
      setNotice({ type: 'ok', text: `Added ${json.account.company_name} and compared against your existing connections.` });
      await load();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save' });
    } finally {
      setRunning(false);
    }
  }

  async function removeAccount(id: string) {
    await fetch(`/api/discovery?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Target Account Discovery"
        subtitle="Identify target businesses from public & authorized sources, cross-match against existing connections, and spot warm intro paths."
        actions={
          <button
            onClick={() => setShowManual((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Account Manually
          </button>
        }
      />

      {/* Compliance Guardrail */}
      <div className="p-3.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2.5">
        <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
        <div>
          <strong>Compliant Discovery Only:</strong> Zero LinkedIn scraping. Accounts come from public directories, company websites, authorized search, or user entries. Sourced facts, AI-inferred fit notes, and unverified gaps are kept strictly separate.
        </div>
      </div>

      {migrationRequired && (
        <div className="p-3.5 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
          <Database className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <span>Run <code>supabase/migrations/003_phase2_automation_discovery.sql</code> in Supabase SQL Editor to persist discovered target accounts.</span>
        </div>
      )}

      {/* Search Criteria Builder */}
      <form onSubmit={runDiscovery} className="enterprise-card p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
          <Radar className="h-4 w-4 text-blue-600" />
          <h2 className="text-sm font-semibold text-slate-900">Define Target Account Criteria</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Product Focus</label>
            <select
              value={form.product}
              onChange={(e) => setForm({ ...form, product: e.target.value as ProductOpportunityName })}
              className="w-full rounded-md border border-slate-200 px-3 py-2 bg-white"
            >
              {PRODUCTS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Industry</label>
            <input
              required
              value={form.industry}
              onChange={(e) => setForm({ ...form, industry: e.target.value })}
              placeholder="e.g. CA Firms / Healthcare"
              className="w-full rounded-md border border-slate-200 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Geography</label>
            <input
              required
              value={form.geography}
              onChange={(e) => setForm({ ...form, geography: e.target.value })}
              placeholder="e.g. Indore, India"
              className="w-full rounded-md border border-slate-200 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Business Type</label>
            <input
              required
              value={form.business_type}
              onChange={(e) => setForm({ ...form, business_type: e.target.value })}
              placeholder="e.g. Multi-clinic, Exporter"
              className="w-full rounded-md border border-slate-200 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Target Role</label>
            <input
              required
              value={form.desired_designation}
              onChange={(e) => setForm({ ...form, desired_designation: e.target.value })}
              placeholder="e.g. Managing Partner"
              className="w-full rounded-md border border-slate-200 px-3 py-2"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-[11px] text-slate-500">
            Example: <strong>TaxoBrain → CA Firms → Indore → Managing Partners</strong>
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
          >
            <Search className="h-3.5 w-3.5" />
            {running ? 'Researching Public Sources...' : 'Discover Target Accounts'}
          </button>
        </div>
      </form>

      {/* Manual Entry Drawer */}
      {showManual && (
        <form onSubmit={addManual} className="enterprise-card p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-slate-900">Add Target Account Manually</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              required
              value={manualForm.company_name}
              onChange={(e) => setManualForm({ ...manualForm, company_name: e.target.value })}
              placeholder="Company / Firm Name *"
              className="rounded-md border border-slate-200 px-3 py-2"
            />
            <input
              value={manualForm.website}
              onChange={(e) => setManualForm({ ...manualForm, website: e.target.value })}
              placeholder="Official Website"
              className="rounded-md border border-slate-200 px-3 py-2"
            />
            <input
              value={manualForm.public_contact_info}
              onChange={(e) => setManualForm({ ...manualForm, public_contact_info: e.target.value })}
              placeholder="Public email / office line"
              className="rounded-md border border-slate-200 px-3 py-2"
            />
            <input
              value={manualForm.source_url}
              onChange={(e) => setManualForm({ ...manualForm, source_url: e.target.value })}
              placeholder="Directory / Source URL"
              className="rounded-md border border-slate-200 px-3 py-2"
            />
          </div>
          <input
            value={manualForm.notes}
            onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })}
            placeholder="Supplied facts or context notes"
            className="w-full rounded-md border border-slate-200 px-3 py-2"
          />
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => setShowManual(false)} className="px-3 py-1.5 rounded border border-slate-200 text-slate-600">Cancel</button>
            <button type="submit" disabled={running} className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-semibold">Save Account</button>
          </div>
        </form>
      )}

      {notice && (
        <div className={`p-3 rounded-md border text-xs flex items-center gap-2 ${
          notice.type === 'err' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-blue-50 border-blue-200 text-blue-800'
        }`}>
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{notice.text}</span>
        </div>
      )}

      {/* Results */}
      {loading && <div className="py-10 text-center text-sm text-slate-500">Loading target accounts...</div>}

      {!loading && accounts.length === 0 && (
        <div className="enterprise-card p-10 text-center space-y-2">
          <Radar className="h-6 w-6 text-slate-400 mx-auto" />
          <div className="text-sm font-medium text-slate-700">No target accounts researched yet.</div>
          <p className="text-xs text-slate-500">Use the criteria builder above to discover companies via authorized public search or add targets manually.</p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {accounts.map((a) => (
          <div key={a.id} className="enterprise-card p-5 space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">{a.company_name}</span>
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-100 text-[10px] font-semibold">
                    {a.product_focus}
                  </span>
                  <ConfidenceBadge level={a.confidence} />
                </div>
                <div className="text-slate-500 mt-0.5">
                  {[a.business_type, a.geography, `Source: ${a.source_type.replace(/_/g, ' ')}`].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {a.website && (
                  <a href={a.website.startsWith('http') ? a.website : `https://${a.website}`} target="_blank" rel="noopener noreferrer" className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50" title="Open website">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                <button onClick={() => removeAccount(a.id)} className="p-1.5 rounded border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200" title="Remove">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Sourced vs Inferred vs Gaps */}
            <div className="space-y-2">
              {a.sourced_facts?.summary && (
                <div className="p-2.5 rounded bg-emerald-50/60 border border-emerald-100">
                  <div className="text-[10px] font-semibold uppercase text-emerald-700 mb-0.5">Sourced Information</div>
                  <div className="text-slate-700">{a.sourced_facts.summary}</div>
                  {a.public_contact_info && <div className="text-slate-600 mt-1">Public contact: {a.public_contact_info}</div>}
                </div>
              )}
              {a.inferred_notes?.fit_rationale && (
                <div className="p-2.5 rounded bg-blue-50/60 border border-blue-100">
                  <div className="text-[10px] font-semibold uppercase text-blue-700 mb-0.5">AI-Inferred Fit</div>
                  <div className="text-slate-700">{a.inferred_notes.fit_rationale}</div>
                </div>
              )}
            </div>

            {/* Network Comparison */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <Users className="h-3.5 w-3.5 text-slate-400" />
                Existing Network Match ({a.existing_connections.length})
              </div>
              {a.existing_connections.length > 0 ? (
                <ul className="space-y-1">
                  {a.existing_connections.map((m) => (
                    <li key={m.id} className="flex items-center justify-between text-[11px]">
                      <Link href={`/contacts/${m.id}`} className="text-blue-600 hover:underline font-medium">
                        {m.full_name} — {m.current_designation || 'Role unknown'}
                      </Link>
                      <span className="text-slate-400">{m.workflow_status}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-[11px] text-slate-500 italic">No existing connections at this account yet.</div>
              )}
              {a.intro_opportunities.map((msg, i) => (
                <div key={i} className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-100 rounded px-2.5 py-1.5">
                  <strong>Intro Opportunity:</strong> {msg}
                </div>
              ))}
              {a.missing_decision_makers.length > 0 && (
                <div className="text-[11px] text-slate-600">
                  <strong>Missing Roles:</strong> {a.missing_decision_makers.join(' · ')}
                </div>
              )}
              {a.unverified_gaps.length > 0 && (
                <div className="text-[11px] text-amber-700">
                  <strong>Unverified Gaps:</strong> {a.unverified_gaps.join(' · ')}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
