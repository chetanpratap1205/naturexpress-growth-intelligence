'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
  Upload,
  Globe,
  Sparkles,
  Download,
  RefreshCw,
  Pencil,
  Check,
  X,
  Copy,
  UserPlus,
  FileDown,
} from 'lucide-react';
import { ConfidenceBadge, PageHeader } from '@/components/Badges';
import type { DiscoveredAccountView } from '@/lib/discovery/service';
import type { ProductOpportunityName, TargetAccountRecord } from '@/lib/db/types';

const PRODUCTS: ProductOpportunityName[] = [
  'TaxoBrain',
  'Doctor Diary',
  'EUDR Compliance',
  'Investment',
  'Strategic Partnerships',
];

const PRODUCT_PRESETS: Record<
  ProductOpportunityName,
  { industry: string; business_type: string; desired_designation: string; geography: string }
> = {
  TaxoBrain: {
    industry: 'Chartered Accountancy / Tax & Audit',
    business_type: 'CA Firms',
    desired_designation: 'Managing Partner',
    geography: 'Indore, India',
  },
  'Doctor Diary': {
    industry: 'Healthcare / Clinics & Hospitals',
    business_type: 'Clinics',
    desired_designation: 'Clinic Owner / Medical Director',
    geography: 'Indore, India',
  },
  'EUDR Compliance': {
    industry: 'Agricultural Exports / Commodities',
    business_type: 'Coffee & Agri Exporters',
    desired_designation: 'Export Director',
    geography: 'Kochi, India',
  },
  Investment: {
    industry: 'Venture Capital / Angel Investing',
    business_type: 'Seed Funds & VCs',
    desired_designation: 'Partner',
    geography: 'Bengaluru, India',
  },
  'Strategic Partnerships': {
    industry: 'B2B SaaS / Ecosystem',
    business_type: 'Accounting & Health Associations',
    desired_designation: 'President / Director',
    geography: 'Mumbai, India',
  },
};

const RESEARCH_STATUSES: TargetAccountRecord['research_status'][] = [
  'IDENTIFIED',
  'VERIFIED',
  'CONTACT_LINKED',
  'ARCHIVED',
];

type DiscoveryMode = 'osm_discover' | 'ai_discover';
type SortOption = 'warm_first' | 'confidence' | 'newest' | 'name_asc';

const CSV_TEMPLATE =
  'company_name,website,email,phone,source_url,notes\n"Example CA Associates","https://example-ca.in","info@example-ca.in","+91 731 000 0000","https://icai.org","Indore tax & audit firm"\n';

function csvEscape(v: unknown): string {
  const s = v == null ? '' : String(v);
  const safePhone = /^\+[\d\s\-()]{7,20}$/.test(s.trim());
  const safe = !safePhone && /^[=+\-@\t\r]/.test(s.trimStart()) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export default function DiscoveryPage() {
  const router = useRouter();
  const [accounts, setAccounts] = useState<DiscoveredAccountView[]>([]);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [enrichingId, setEnrichingId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({
    website: '',
    public_contact_info: '',
    desired_designation: '',
    notes: '',
  });
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string; isQuota?: boolean } | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [isDraggingCsv, setIsDraggingCsv] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [mode, setMode] = useState<DiscoveryMode>('osm_discover');
  const [limit, setLimit] = useState(20);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [productFilter, setProductFilter] = useState<string>('ALL');
  const [confidenceFilter, setConfidenceFilter] = useState<string>('ALL');
  const [quickFilter, setQuickFilter] = useState<'ALL' | 'WARM' | 'WEBSITE' | 'CONTACT' | 'NO_CONTACT'>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('warm_first');

  const [form, setForm] = useState({
    product: 'TaxoBrain' as ProductOpportunityName,
    industry: PRODUCT_PRESETS.TaxoBrain.industry,
    geography: PRODUCT_PRESETS.TaxoBrain.geography,
    business_type: PRODUCT_PRESETS.TaxoBrain.business_type,
    desired_designation: PRODUCT_PRESETS.TaxoBrain.desired_designation,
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
        router.push('/login');
        return;
      }
      const json = await res.json();
      setAccounts(json.accounts || []);
      setMigrationRequired(Boolean(json.migration_required));
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    let active = true;
    fetch('/api/discovery', { cache: 'no-store' })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 401) {
          router.push('/login');
          return;
        }
        const json = await res.json();
        if (!active) return;
        setAccounts(json.accounts || []);
        setMigrationRequired(Boolean(json.migration_required));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  const kpis = useMemo(() => {
    const total = accounts.length;
    const warm = accounts.filter((a) => a.existing_connections.length > 0).length;
    const withWebsite = accounts.filter((a) => Boolean(a.website)).length;
    const withContact = accounts.filter((a) => Boolean(a.public_contact_info)).length;
    const verified = accounts.filter((a) => a.research_status === 'VERIFIED' || a.research_status === 'CONTACT_LINKED').length;
    const enrichable = accounts.filter((a) => Boolean(a.website) && !a.public_contact_info).length;
    return { total, warm, withWebsite, withContact, verified, enrichable };
  }, [accounts]);

  const csvPreview = useMemo(() => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return null;
    return {
      headers: lines[0].slice(0, 120),
      rowCount: Math.max(0, lines.length - 1),
    };
  }, [csvText]);

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = accounts.filter((a) => {
      if (productFilter !== 'ALL' && a.product_focus !== productFilter) return false;
      if (confidenceFilter !== 'ALL' && a.confidence !== confidenceFilter) return false;
      if (quickFilter === 'WARM' && a.existing_connections.length === 0) return false;
      if (quickFilter === 'WEBSITE' && !a.website) return false;
      if (quickFilter === 'CONTACT' && !a.public_contact_info) return false;
      if (quickFilter === 'NO_CONTACT' && a.public_contact_info) return false;
      if (q) {
        const hay = [
          a.company_name,
          a.geography,
          a.business_type,
          a.industry,
          a.public_contact_info,
          a.website,
          a.sourced_facts?.summary,
          a.sourced_facts?.team_hints,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const confRank: Record<string, number> = { High: 3, Medium: 2, Low: 1 };
    return [...list].sort((a, b) => {
      if (sortBy === 'warm_first') {
        const diff = b.existing_connections.length - a.existing_connections.length;
        if (diff !== 0) return diff;
        return (confRank[b.confidence] || 0) - (confRank[a.confidence] || 0);
      }
      if (sortBy === 'confidence') {
        return (confRank[b.confidence] || 0) - (confRank[a.confidence] || 0);
      }
      if (sortBy === 'name_asc') {
        return a.company_name.localeCompare(b.company_name);
      }
      return b.created_at.localeCompare(a.created_at);
    });
  }, [accounts, searchQuery, productFilter, confidenceFilter, quickFilter, sortBy]);

  function applyProductPreset(product: ProductOpportunityName) {
    const preset = PRODUCT_PRESETS[product];
    setForm((prev) => ({
      ...prev,
      product,
      industry: preset.industry,
      business_type: preset.business_type,
      desired_designation: preset.desired_designation,
      geography: prev.geography || preset.geography,
    }));
  }

  async function runDiscovery(
    e?: React.FormEvent,
    overrideMode?: DiscoveryMode,
    overrideForm?: typeof form,
  ) {
    if (e) e.preventDefault();
    const activeMode = overrideMode ?? mode;
    const activeForm = overrideForm ?? form;
    setRunning(true);
    setNotice(null);
    try {
      const res = await fetch('/api/discovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: activeMode, ...activeForm, limit }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({
          type: 'err',
          text: json.error || 'Discovery failed',
          isQuota: json.error_code === 'GEMINI_QUOTA_EXCEEDED' || res.status === 429,
        });
        return;
      }
      const msg =
        json.warning ||
        json.query_note ||
        `Discovered ${json.accounts?.length || 0} account(s) via ${json.provider} (${json.model}). Cost: $${Number(json.cost_usd || 0).toFixed(5)}.`;
      setNotice({ type: json.warning ? 'err' : 'ok', text: msg });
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

  async function handleCsvFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvText(await file.text());
  }

  async function handleCsvDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDraggingCsv(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    setCsvText(await file.text());
  }

  async function importCsv(e: React.FormEvent) {
    e.preventDefault();
    if (!csvText.trim()) {
      setNotice({ type: 'err', text: 'Please select a CSV file or paste CSV rows first.' });
      return;
    }
    setRunning(true);
    setNotice(null);
    try {
      const res = await fetch('/api/discovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'csv_import', ...form, csv_text: csvText }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'CSV import failed');
      setCsvText('');
      setShowCsvImport(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setNotice({
        type: json.warning ? 'err' : 'ok',
        text:
          json.warning ||
          `Imported ${json.imported} target account(s) (skipped ${json.skipped_duplicates} duplicate, ${json.skipped_empty} empty) and cross-matched against your existing connections.`,
      });
      await load();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'CSV import failed' });
    } finally {
      setRunning(false);
    }
  }

  async function enrichWebsite(accountId: string) {
    setEnrichingId(accountId);
    setNotice(null);
    try {
      const res = await fetch('/api/discovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'enrich_website', account_id: accountId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Website enrichment failed');
      if (json.error) {
        setNotice({ type: 'err', text: json.error });
      } else {
        const hintNote = json.team_hints?.length ? `, ${json.team_hints.length} leader hint(s)` : '';
        setNotice({
          type: 'ok',
          text: `Checked ${json.pages_checked?.length || 0} public page(s): found ${json.emails_found?.length || 0} email(s), ${json.phones_found?.length || 0} phone(s)${hintNote}.`,
        });
      }
      await load();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Enrichment failed' });
    } finally {
      setEnrichingId(null);
    }
  }

  async function batchEnrichWebsites() {
    const targets = accounts
      .filter((a) => Boolean(a.website) && !a.public_contact_info)
      .slice(0, 10);
    if (targets.length === 0) {
      setNotice({ type: 'ok', text: 'All accounts with websites already have public contact info.' });
      return;
    }
    setBatchProgress({ done: 0, total: targets.length });
    let emailsTotal = 0;
    let phonesTotal = 0;
    for (let i = 0; i < targets.length; i++) {
      try {
        const res = await fetch('/api/discovery', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'enrich_website', account_id: targets[i].id }),
        });
        const json = await res.json();
        emailsTotal += json.emails_found?.length || 0;
        phonesTotal += json.phones_found?.length || 0;
      } catch {
        // continue batch
      }
      setBatchProgress({ done: i + 1, total: targets.length });
    }
    setBatchProgress(null);
    setNotice({
      type: 'ok',
      text: `Batch enrichment complete (${targets.length} website(s)): found ${emailsTotal} email(s) and ${phonesTotal} phone number(s).`,
    });
    await load();
  }

  function startEdit(a: DiscoveredAccountView) {
    setEditingId(a.id);
    setEditDraft({
      website: a.website || '',
      public_contact_info: a.public_contact_info || '',
      desired_designation: a.desired_designation || '',
      notes: a.sourced_facts?.summary || a.sourced_facts?.notes || '',
    });
  }

  async function saveEdit(id: string) {
    const res = await fetch('/api/discovery', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...editDraft }),
    });
    if (res.ok) {
      setEditingId(null);
      setNotice({ type: 'ok', text: 'Target account updated.' });
      await load();
    } else {
      const json = await res.json().catch(() => ({}));
      setNotice({ type: 'err', text: json.error || 'Failed to update account' });
    }
  }

  async function updateStatus(id: string, research_status: TargetAccountRecord['research_status']) {
    const res = await fetch('/api/discovery', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, research_status }),
    });
    if (res.ok) {
      await load();
    }
  }

  async function promoteToContact(account: DiscoveredAccountView) {
    setPromotingId(account.id);
    setNotice(null);
    try {
      const res = await fetch('/api/discovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'promote_to_contact', account_id: account.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not add to contacts');
      setNotice({
        type: 'ok',
        text: json.already_existed
          ? `${json.full_name} is already in your Connections.`
          : `Promoted "${json.full_name}" into Connections and linked to ${account.company_name}.`,
      });
      await load();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Promote failed' });
    } finally {
      setPromotingId(null);
    }
  }

  function copyContact(id: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  }

  function downloadTemplate() {
    const blob = new Blob([CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'target-accounts-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportFilteredCsv() {
    const headers = [
      'company_name',
      'product_focus',
      'industry',
      'geography',
      'desired_designation',
      'website',
      'public_contact_info',
      'team_hints',
      'confidence',
      'research_status',
      'warm_connections_count',
      'source_type',
      'source_url',
      'summary',
    ];
    const rows = [
      headers.join(','),
      ...filteredAccounts.map((a) =>
        [
          a.company_name,
          a.product_focus,
          a.industry,
          a.geography,
          a.desired_designation,
          a.website,
          a.public_contact_info,
          a.sourced_facts?.team_hints || '',
          a.confidence,
          a.research_status,
          a.existing_connections.length,
          a.source_type,
          a.source_url,
          a.sourced_facts?.summary || '',
        ]
          .map(csvEscape)
          .join(','),
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `naturexpress-target-accounts-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function removeAccount(id: string) {
    await fetch(`/api/discovery?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    setConfirmDeleteId(null);
    await load();
  }

  function resetFilters() {
    setSearchQuery('');
    setProductFilter('ALL');
    setConfidenceFilter('ALL');
    setQuickFilter('ALL');
    setSortBy('warm_first');
  }

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    productFilter !== 'ALL' ||
    confidenceFilter !== 'ALL' ||
    quickFilter !== 'ALL';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Target Account Discovery"
        subtitle="Discover real businesses from free public sources, enrich official website contacts, cross-match warm intros, and promote qualified leads into Connections."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {kpis.enrichable > 0 && (
              <button
                onClick={batchEnrichWebsites}
                disabled={Boolean(batchProgress)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 text-xs font-medium text-emerald-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${batchProgress ? 'animate-spin' : ''}`} />
                {batchProgress
                  ? `Enriching ${batchProgress.done}/${batchProgress.total}...`
                  : `Enrich All Websites (${Math.min(kpis.enrichable, 10)})`}
              </button>
            )}
            {filteredAccounts.length > 0 && (
              <button
                onClick={exportFilteredCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
              >
                <FileDown className="h-3.5 w-3.5" />
                Export CSV ({filteredAccounts.length})
              </button>
            )}
            <button
              onClick={() => {
                setShowCsvImport((v) => !v);
                setShowManual(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-medium text-blue-700"
            >
              <Upload className="h-3.5 w-3.5" />
              Import CSV (Free)
            </button>
            <button
              onClick={() => {
                setShowManual((v) => !v);
                setShowCsvImport(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Manually
            </button>
          </div>
        }
      />

      {/* Compliance Guardrail */}
      <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2.5">
        <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
        <div>
          <strong>Compliant Discovery Only:</strong> Zero LinkedIn scraping. Accounts come from public directories (OpenStreetMap), official websites, CSV imports, authorized search, or user entries. Sourced facts, fit notes, and unverified gaps stay strictly separate.
        </div>
      </div>

      {/* KPI Summary Strip */}
      {accounts.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { label: 'Total Accounts', value: kpis.total, tone: 'text-slate-900' },
            { label: 'Warm Intro Paths', value: kpis.warm, tone: 'text-emerald-700' },
            { label: 'With Website', value: kpis.withWebsite, tone: 'text-blue-700' },
            { label: 'With Email/Phone', value: kpis.withContact, tone: 'text-indigo-700' },
            { label: 'Verified / Linked', value: kpis.verified, tone: 'text-slate-700' },
          ].map((k) => (
            <div key={k.label} className="enterprise-card px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">{k.label}</div>
              <div className={`text-xl font-bold mt-0.5 ${k.tone}`}>{k.value}</div>
            </div>
          ))}
        </div>
      )}

      {migrationRequired && (
        <div className="p-3.5 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
          <Database className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <span>Run <code>supabase/migrations/003_phase2_automation_discovery.sql</code> in Supabase SQL Editor to persist discovered target accounts.</span>
        </div>
      )}

      {/* Search Criteria Builder */}
      <form onSubmit={(e) => runDiscovery(e)} className="enterprise-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <Radar className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900">Define Target Account Criteria</h2>
          </div>

          <div className="inline-flex rounded-md border border-slate-200 p-0.5 bg-slate-50 text-[11px]">
            <button
              type="button"
              onClick={() => setMode('osm_discover')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition ${
                mode === 'osm_discover'
                  ? 'bg-white text-emerald-700 shadow-xs border border-emerald-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Globe className="h-3 w-3" />
              Free Directory (OSM · ₹0)
            </button>
            <button
              type="button"
              onClick={() => setMode('ai_discover')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition ${
                mode === 'ai_discover'
                  ? 'bg-white text-blue-700 shadow-xs border border-blue-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              Gemini Search (Billing Req.)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Product Focus</label>
            <select
              value={form.product}
              onChange={(e) => applyProductPreset(e.target.value as ProductOpportunityName)}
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
          <div>
            <label className="block font-medium text-slate-700 mb-1">Max Results</label>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="w-full rounded-md border border-slate-200 px-3 py-2 bg-white"
            >
              <option value={10}>10 leads</option>
              <option value={20}>20 leads</option>
              <option value={50}>50 leads</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-[11px] text-slate-500">
            {mode === 'osm_discover' ? (
              <span>
                <strong>₹0 Free Mode:</strong> Queries OpenStreetMap directories. For larger CA/exporter lists, run <code>scripts/collect-free-leads.mjs</code> or import a public CSV.
              </span>
            ) : (
              <span>
                Requires Google Cloud billing enabled on your Gemini project (includes 5,000 free grounded search queries/mo once enabled).
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={running}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-white text-xs font-semibold disabled:bg-slate-300 ${
              mode === 'osm_discover' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            {running
              ? 'Researching Public Sources...'
              : mode === 'osm_discover'
                ? 'Discover Free Leads (OSM)'
                : 'Discover via Gemini Search'}
          </button>
        </div>
      </form>

      {/* CSV Import Drawer with Drag & Drop + Preview */}
      {showCsvImport && (
        <form onSubmit={importCsv} className="enterprise-card p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Import Target Accounts CSV (Free)</h3>
              <p className="text-[11px] text-slate-500">
                Drop any CSV from Google Maps, ICAI, APEDA, or <code>scripts/collect-free-leads.mjs</code>. Uses Product Focus / Geography above as defaults.
              </p>
            </div>
            <button
              type="button"
              onClick={downloadTemplate}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700"
            >
              <Download className="h-3 w-3" />
              Download Template
            </button>
          </div>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingCsv(true);
            }}
            onDragLeave={() => setIsDraggingCsv(false)}
            onDrop={handleCsvDrop}
            className={`rounded-md border-2 border-dashed p-3 text-center transition ${
              isDraggingCsv ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-slate-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileChange}
              className="block mx-auto text-[11px] text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-[11px] file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
            />
            <div className="text-[11px] text-slate-500 mt-1">or drag & drop a .csv file here, or paste rows below</div>
          </div>
          <textarea
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={'company_name,website,email,phone,source_url,notes\n"Sharma & Co CA","https://sharmaca.in","info@sharmaca.in","+91 731 000 0000","https://icai.org","Indore audit firm"'}
            className="w-full rounded-md border border-slate-200 px-3 py-2 font-mono text-[11px]"
          />
          {csvPreview && (
            <div className="px-3 py-2 rounded bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800">
              Ready to import <strong>{csvPreview.rowCount}</strong> row(s) — detected headers: <code>{csvPreview.headers}</code>
            </div>
          )}
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => setShowCsvImport(false)} className="px-3 py-1.5 rounded border border-slate-200 text-slate-600">Cancel</button>
            <button type="submit" disabled={running || !csvText.trim()} className="px-3.5 py-1.5 rounded bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold">
              {running ? 'Importing...' : `Import & Cross-Match${csvPreview ? ` (${csvPreview.rowCount})` : ''}`}
            </button>
          </div>
        </form>
      )}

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
              placeholder="Official Website (e.g. firm.in)"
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
        <div
          className={`p-3 rounded-md border text-xs flex flex-wrap items-center justify-between gap-2 ${
            notice.type === 'err'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-blue-50 border-blue-200 text-blue-800'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{notice.text}</span>
          </div>
          {notice.isQuota && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMode('osm_discover');
                  runDiscovery(undefined, 'osm_discover');
                }}
                className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
              >
                Use Free OSM Search
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCsvImport(true);
                  setShowManual(false);
                }}
                className="px-2.5 py-1 rounded bg-white border border-rose-200 text-rose-800 font-semibold hover:bg-rose-100"
              >
                Import CSV
              </button>
            </div>
          )}
        </div>
      )}

      {/* Search, Filters & Sort Toolbar */}
      {accounts.length > 0 && (
        <div className="enterprise-card p-3.5 flex flex-wrap items-center gap-2.5 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search firm, city, email, phone, leader..."
              className="w-full pl-8 pr-3 py-1.5 rounded-md border border-slate-200"
            />
          </div>
          <select
            value={productFilter}
            onChange={(e) => setProductFilter(e.target.value)}
            className="rounded-md border border-slate-200 px-2.5 py-1.5 bg-white"
          >
            <option value="ALL">All Products</option>
            {PRODUCTS.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select
            value={confidenceFilter}
            onChange={(e) => setConfidenceFilter(e.target.value)}
            className="rounded-md border border-slate-200 px-2.5 py-1.5 bg-white"
          >
            <option value="ALL">All Confidence</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
          <select
            value={quickFilter}
            onChange={(e) => setQuickFilter(e.target.value as typeof quickFilter)}
            className="rounded-md border border-slate-200 px-2.5 py-1.5 bg-white"
          >
            <option value="ALL">All Leads</option>
            <option value="WARM">Warm Intros Only</option>
            <option value="CONTACT">Has Email / Phone</option>
            <option value="WEBSITE">Has Website</option>
            <option value="NO_CONTACT">Missing Contact Info</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="rounded-md border border-slate-200 px-2.5 py-1.5 bg-white"
          >
            <option value="warm_first">Sort: Warm Intros First</option>
            <option value="confidence">Sort: Confidence</option>
            <option value="newest">Sort: Newest</option>
            <option value="name_asc">Sort: Name A–Z</option>
          </select>
          {hasActiveFilters && (
            <button
              onClick={resetFilters}
              className="px-2.5 py-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              Reset
            </button>
          )}
        </div>
      )}

      {/* Results */}
      {loading && <div className="py-10 text-center text-sm text-slate-500">Loading target accounts...</div>}

      {!loading && accounts.length === 0 && (
        <div className="enterprise-card p-10 text-center space-y-3">
          <Radar className="h-6 w-6 text-slate-400 mx-auto" />
          <div className="text-sm font-medium text-slate-700">No target accounts researched yet.</div>
          <p className="text-xs text-slate-500">
            Try one of these ₹0 quick-start searches or click <strong>Import CSV (Free)</strong>:
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1 text-xs">
            {[
              { label: 'Indore CA Firms (TaxoBrain)', product: 'TaxoBrain' as ProductOpportunityName, geography: 'Indore, India' },
              { label: 'Indore Clinics (Doctor Diary)', product: 'Doctor Diary' as ProductOpportunityName, geography: 'Indore, India' },
              { label: 'Kochi Exporters (EUDR)', product: 'EUDR Compliance' as ProductOpportunityName, geography: 'Kochi, India' },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  const p = { ...PRODUCT_PRESETS[preset.product], product: preset.product, geography: preset.geography };
                  setForm(p);
                  runDiscovery(undefined, 'osm_discover', p);
                }}
                className="px-3 py-1.5 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-medium"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {!loading && accounts.length > 0 && filteredAccounts.length === 0 && (
        <div className="enterprise-card p-8 text-center text-xs text-slate-500 space-y-2">
          <div>No accounts match your current filters.</div>
          <button onClick={resetFilters} className="text-blue-600 font-semibold hover:underline">
            Clear all filters
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filteredAccounts.map((a) => {
          const isEditing = editingId === a.id;
          const googleQuery = encodeURIComponent(
            `"${a.company_name}" ${a.geography || ''} ${a.desired_designation || ''}`.trim(),
          );
          return (
            <div key={a.id} className="enterprise-card p-5 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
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

                <div className="flex items-center gap-1 shrink-0">
                  <select
                    value={a.research_status}
                    onChange={(e) => updateStatus(a.id, e.target.value as TargetAccountRecord['research_status'])}
                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[10px] font-medium text-slate-700"
                    title="Research status"
                  >
                    {RESEARCH_STATUSES.map((st) => (
                      <option key={st} value={st}>{st.replace('_', ' ')}</option>
                    ))}
                  </select>
                  {a.website && (
                    <button
                      onClick={() => enrichWebsite(a.id)}
                      disabled={enrichingId === a.id}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 text-[10px] font-semibold"
                      title="Fetch public email, phone & leader hints from official website (₹0)"
                    >
                      <RefreshCw className={`h-3 w-3 ${enrichingId === a.id ? 'animate-spin' : ''}`} />
                      {enrichingId === a.id ? '...' : 'Enrich'}
                    </button>
                  )}
                  <button
                    onClick={() => (isEditing ? setEditingId(null) : startEdit(a))}
                    className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                    title="Edit account"
                  >
                    {isEditing ? <X className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  </button>
                  {confirmDeleteId === a.id ? (
                    <button
                      onClick={() => removeAccount(a.id)}
                      className="px-2 py-1 rounded bg-rose-600 text-white text-[10px] font-semibold hover:bg-rose-700"
                    >
                      Confirm
                    </button>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteId(a.id)}
                      className="p-1.5 rounded border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200"
                      title="Remove"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Inline Edit Drawer */}
              {isEditing ? (
                <div className="p-3 rounded bg-slate-50 border border-slate-200 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      value={editDraft.website}
                      onChange={(e) => setEditDraft({ ...editDraft, website: e.target.value })}
                      placeholder="Official website"
                      className="rounded border border-slate-200 bg-white px-2.5 py-1.5"
                    />
                    <input
                      value={editDraft.public_contact_info}
                      onChange={(e) => setEditDraft({ ...editDraft, public_contact_info: e.target.value })}
                      placeholder="Public email / phone"
                      className="rounded border border-slate-200 bg-white px-2.5 py-1.5"
                    />
                  </div>
                  <input
                    value={editDraft.desired_designation}
                    onChange={(e) => setEditDraft({ ...editDraft, desired_designation: e.target.value })}
                    placeholder="Target role (e.g. Managing Partner)"
                    className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5"
                  />
                  <textarea
                    rows={2}
                    value={editDraft.notes}
                    onChange={(e) => setEditDraft({ ...editDraft, notes: e.target.value })}
                    placeholder="Sourced facts / notes"
                    className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5"
                  />
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setEditingId(null)} className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600">Cancel</button>
                    <button onClick={() => saveEdit(a.id)} className="inline-flex items-center gap-1 px-3 py-1 rounded bg-blue-600 text-white font-semibold">
                      <Check className="h-3 w-3" /> Save
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {(a.sourced_facts?.summary || a.public_contact_info || a.sourced_facts?.team_hints) && (
                    <div className="p-2.5 rounded bg-emerald-50/60 border border-emerald-100 space-y-1">
                      <div className="text-[10px] font-semibold uppercase text-emerald-700">Sourced Information</div>
                      {a.sourced_facts?.summary && <div className="text-slate-700">{a.sourced_facts.summary}</div>}
                      {a.public_contact_info && (
                        <div className="flex items-center justify-between gap-2 text-slate-700 font-medium">
                          <span className="truncate">Contact: {a.public_contact_info}</span>
                          <button
                            onClick={() => copyContact(a.id, a.public_contact_info!)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-emerald-200 text-[10px] text-emerald-700 hover:bg-emerald-50 shrink-0"
                          >
                            {copiedId === a.id ? <Check className="h-2.5 w-2.5" /> : <Copy className="h-2.5 w-2.5" />}
                            {copiedId === a.id ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      )}
                      {a.sourced_facts?.team_hints && (
                        <div className="text-[11px] text-emerald-800">
                          <strong>Website leader hints (verify):</strong> {a.sourced_facts.team_hints}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[10px]">
                        {a.website && (
                          <a
                            href={a.website.startsWith('http') ? a.website : `https://${a.website}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                          >
                            Website <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                        {a.source_url && (
                          <a
                            href={a.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium"
                          >
                            Directory source <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                        <a
                          href={`https://www.google.com/search?q=${googleQuery}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-slate-600 hover:underline font-medium"
                        >
                          Google lookup <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </div>
                    </div>
                  )}
                  {a.inferred_notes?.fit_rationale && (
                    <div className="p-2.5 rounded bg-blue-50/60 border border-blue-100">
                      <div className="text-[10px] font-semibold uppercase text-blue-700 mb-0.5">Fit Note</div>
                      <div className="text-slate-700">{a.inferred_notes.fit_rationale}</div>
                    </div>
                  )}
                </div>
              )}

              {/* Network Comparison & Promote Action */}
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                    <Users className="h-3.5 w-3.5 text-slate-400" />
                    Existing Network Match ({a.existing_connections.length})
                  </div>
                  <button
                    onClick={() => promoteToContact(a)}
                    disabled={promotingId === a.id}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-50 text-[10px] font-semibold"
                  >
                    <UserPlus className="h-3 w-3" />
                    {promotingId === a.id ? 'Adding...' : 'Add to Connections'}
                  </button>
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
          );
        })}
      </div>
    </div>
  );
}
