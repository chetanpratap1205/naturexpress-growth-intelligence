'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Search,
  Upload,
  UserPlus,
  Download,
  Sparkles,
  ExternalLink,
  Trash2,
  Send,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Zap,
} from 'lucide-react';
import { PageHeader, PriorityBadge, StatusBadge } from '@/components/Badges';
import { ImportCsvModal } from '@/components/ImportCsvModal';
import { AddContactModal } from '@/components/AddContactModal';
import {
  OPPORTUNITY_CATEGORIES,
  OUTREACH_PRIORITIES,
  WORKFLOW_STATUS_LABELS,
  WORKFLOW_STATUSES,
} from '@/lib/constants';
import type { EnrichedContact } from '@/lib/db/types';
import { formatShortDate } from '@/lib/utils';

function ContactsContent() {
  const router = useRouter();
  const sp = useSearchParams();
  const [items, setItems] = useState<EnrichedContact[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [facets, setFacets] = useState<{
    industries: string[];
    locations: string[];
    designations: string[];
  }>({ industries: [], locations: [], designations: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState(sp.get('search') || '');
  const [product, setProduct] = useState(sp.get('product') || '');
  const [category, setCategory] = useState(sp.get('category') || '');
  const [industry, setIndustry] = useState('');
  const [location, setLocation] = useState('');
  const [designation, setDesignation] = useState('');
  const [priority, setPriority] = useState(sp.get('priority') || '');
  const [status, setStatus] = useState(sp.get('status') || '');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'created_at' | 'full_name' | 'composite_score' | 'updated_at'>('composite_score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  // Sync URL query params when navigating between sidebar vertical links or dashboard KPI cards
  const spSearch = sp.get('search') || '';
  const spProduct = sp.get('product') || '';
  const spCategory = sp.get('category') || '';
  const spPriority = sp.get('priority') || '';
  const spStatus = sp.get('status') || '';
  useEffect(() => {
    setSearch(spSearch);
    setProduct(spProduct);
    setCategory(spCategory);
    setPriority(spPriority);
    setStatus(spStatus);
    setPage(1);
  }, [spSearch, spProduct, spCategory, spPriority, spStatus]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (product) qs.set('product', product);
      if (category) qs.set('category', category);
      if (industry) qs.set('industry', industry);
      if (location) qs.set('location', location);
      if (designation) qs.set('designation', designation);
      if (priority) qs.set('priority', priority);
      if (status) qs.set('status', status);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      if (duplicatesOnly) qs.set('duplicatesOnly', 'true');
      qs.set('sortBy', sortBy);
      qs.set('sortDir', sortDir);
      qs.set('page', String(page));
      qs.set('pageSize', '25');

      const res = await fetch(`/api/contacts?${qs.toString()}`, { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load contacts');
      setItems(data.items || []);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 1);
      setFacets(data.facets || { industries: [], locations: [], designations: [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load contacts');
    } finally {
      setLoading(false);
    }
  }, [router, search, product, category, industry, location, designation, priority, status, dateFrom, dateTo, duplicatesOnly, sortBy, sortDir, page]);

  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selectedIds.size === items.length && items.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
  }

  async function runBulk(action: 'classify' | 'generate_drafts' | 'delete') {
    if (selectedIds.size === 0) return;
    if (action === 'delete' && !confirm(`Permanently delete ${selectedIds.size} selected contact(s)?`)) {
      return;
    }
    setBulkBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/contacts/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          contact_ids: Array.from(selectedIds),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Bulk operation failed');
      setNotice(`Completed "${action.replace(/_/g, ' ')}" for ${data.processed} contact(s).`);
      setSelectedIds(new Set());
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Bulk action failed');
    } finally {
      setBulkBusy(false);
    }
  }

  function clearFilters() {
    setSearch('');
    setProduct('');
    setCategory('');
    setIndustry('');
    setLocation('');
    setDesignation('');
    setPriority('');
    setStatus('');
    setDateFrom('');
    setDateTo('');
    setDuplicatesOnly(false);
    setPage(1);
  }

  return (
    <div>
      <PageHeader
        title="Connection Intelligence"
        subtitle={`${total.toLocaleString('en-IN')} contacts in view. Search, filter, classify in bulk, and track verified vs. AI-inferred facts.`}
        actions={
          <>
            <a
              href="/api/export?format=csv"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </a>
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
              Quick Paste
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

      {/* Filters */}
      {error && (
        <div className="mb-4 p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}
      <div className="bg-white border border-slate-200 rounded-md p-4 mb-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search name, company, role, notes, location, or category..."
              className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-blue-600"
            />
          </div>
          <select
            value={product}
            onChange={(e) => { setProduct(e.target.value); setPage(1); }}
            className="rounded-md border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">All Products</option>
            <option value="doctor-diary">Doctor Diary</option>
            <option value="taxobrain">TaxoBrain</option>
            <option value="eudr-compliance">EUDR Compliance</option>
            <option value="investment-partnerships">Investor / Partnerships</option>
          </select>
          <select
            value={priority}
            onChange={(e) => { setPriority(e.target.value); setPage(1); }}
            className="rounded-md border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">All Priorities</option>
            {OUTREACH_PRIORITIES.map((p) => (
              <option key={p} value={p}>{p} Priority</option>
            ))}
          </select>
          <select
            value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}
            className="rounded-md border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">All Stages</option>
            {WORKFLOW_STATUSES.map((st) => (
              <option key={st} value={st}>{WORKFLOW_STATUS_LABELS[st]}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <select
            value={category}
            onChange={(e) => { setCategory(e.target.value); setPage(1); }}
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
          >
            <option value="">All Categories</option>
            {OPPORTUNITY_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
          <select
            value={industry}
            onChange={(e) => { setIndustry(e.target.value); setPage(1); }}
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
          >
            <option value="">All Industries</option>
            {facets.industries.map((ind) => (
              <option key={ind} value={ind}>{ind}</option>
            ))}
          </select>
          <input
            value={location}
            onChange={(e) => { setLocation(e.target.value); setPage(1); }}
            placeholder="Location filter"
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            value={designation}
            onChange={(e) => { setDesignation(e.target.value); setPage(1); }}
            placeholder="Designation filter"
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
            className="rounded-md border border-slate-300 px-2 py-1.5 text-xs"
            title="Imported from date"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
            className="rounded-md border border-slate-300 px-2 py-1.5 text-xs"
            title="Imported to date"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
          <div className="flex items-center gap-4">
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={duplicatesOnly}
                onChange={(e) => { setDuplicatesOnly(e.target.checked); setPage(1); }}
                className="rounded border-slate-300"
              />
              Show duplicates only
            </label>
            <button onClick={clearFilters} className="text-blue-700 hover:underline font-medium">
              Reset filters
            </button>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-500">Sort by:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="rounded border border-slate-300 px-2 py-1 text-xs bg-white"
            >
              <option value="composite_score">Opportunity Score</option>
              <option value="created_at">Date Added</option>
              <option value="updated_at">Last Updated</option>
              <option value="full_name">Name</option>
            </select>
            <button
              onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              className="px-2 py-1 rounded border border-slate-300 bg-white text-xs text-slate-700"
            >
              {sortDir === 'desc' ? 'Desc' : 'Asc'}
            </button>
          </div>
        </div>
      </div>

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <div className="mb-4 px-4 py-2.5 rounded-md bg-blue-600 text-white flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold">{selectedIds.size} selected</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={bulkBusy}
              onClick={() => runBulk('classify')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 font-medium"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Bulk Classify
            </button>
            <button
              disabled={bulkBusy}
              onClick={() => runBulk('generate_drafts')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-700 hover:bg-slate-600 font-medium"
            >
              <Send className="h-3.5 w-3.5" />
              Draft Messages
            </button>
            <button
              disabled={bulkBusy}
              onClick={() => runBulk('delete')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-rose-700 hover:bg-rose-800 font-medium"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="mb-4 p-3 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Data Table */}
      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 pl-4 pr-2 w-8">
                  <input
                    type="checkbox"
                    checked={items.length > 0 && selectedIds.size === items.length}
                    onChange={toggleAll}
                    aria-label="Select all contacts"
                  />
                </th>
                <th className="py-3 pr-3">Contact &amp; Role</th>
                <th className="py-3 pr-3">Location / Industry</th>
                <th className="py-3 pr-3">Classifications</th>
                <th className="py-3 pr-3">Score &amp; Priority</th>
                <th className="py-3 pr-3">Stage</th>
                <th className="py-3 pr-4 text-right">Links</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && items.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500">
                    Loading contacts...
                  </td>
                </tr>
              )}
              {!loading && items.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center space-y-2">
                    <div className="text-sm font-medium text-slate-700">No contacts match your view.</div>
                    <div className="text-xs text-slate-500">
                      Import your LinkedIn export CSV or add individual profiles manually.
                    </div>
                  </td>
                </tr>
              )}
              {items.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3 pl-4 pr-2 align-top">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(c.id)}
                      onChange={() => toggleSelect(c.id)}
                      aria-label={`Select ${c.full_name}`}
                    />
                  </td>
                  <td className="py-3 pr-3 align-top">
                    <div className="flex items-center gap-1.5">
                      <Link
                        href={`/contacts/${c.id}`}
                        className="font-semibold text-slate-900 hover:text-blue-700"
                      >
                        {c.full_name}
                      </Link>
                      {c.is_duplicate && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                          Duplicate
                        </span>
                      )}
                    </div>
                    <div className="text-slate-600 mt-0.5 max-w-[260px] truncate">
                      {[c.current_designation, c.company_name].filter(Boolean).join(' · ') || 'No role supplied'}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      Added {formatShortDate(c.created_at)}
                      {c.last_interaction_date ? ` · Last touch ${formatShortDate(c.last_interaction_date)}` : ''}
                    </div>
                  </td>
                  <td className="py-3 pr-3 align-top text-slate-600">
                    <div className="truncate max-w-[170px]">{c.location || '—'}</div>
                    <div className="text-[11px] text-slate-400 truncate max-w-[170px]">{c.industry || '—'}</div>
                  </td>
                  <td className="py-3 pr-3 align-top">
                    {c.classifications.length === 0 ? (
                      <span className="text-slate-400 italic">Not analyzed</span>
                    ) : (
                      <div className="flex flex-wrap gap-1 max-w-[240px]">
                        {c.classifications.slice(0, 3).map((cl) => (
                          <span
                            key={cl.id}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                              cl.is_primary
                                ? 'bg-blue-50 text-blue-800 border-blue-200'
                                : 'bg-slate-50 text-slate-600 border-slate-200'
                            }`}
                          >
                            {cl.category}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="py-3 pr-3 align-top">
                    {c.latest_score ? (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold tabular-nums text-slate-900">
                            {c.latest_score.composite_score}
                          </span>
                          <PriorityBadge priority={c.latest_score.outreach_priority} />
                        </div>
                        <div className="text-[10px] text-slate-500 truncate max-w-[150px]">
                          {c.latest_score.recommended_product}
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="py-3 pr-3 align-top">
                    <StatusBadge status={c.workflow_status} />
                  </td>
                  <td className="py-3 pr-4 align-top text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      {c.linkedin_url && (
                        <a
                          href={c.linkedin_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-600"
                          title="Open LinkedIn Profile"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <Link
                        href={`/contacts/${c.id}`}
                        className="px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-900"
                      >
                        Workspace
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/60 flex items-center justify-between text-xs text-slate-600">
          <span>
            Page <strong>{page}</strong> of <strong>{totalPages}</strong> ({total} total)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded border border-slate-300 bg-white disabled:opacity-40"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded border border-slate-300 bg-white disabled:opacity-40"
              aria-label="Next page"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      <ImportCsvModal open={importOpen} onClose={() => setImportOpen(false)} onImported={load} />
      <AddContactModal open={addOpen} onClose={() => setAddOpen(false)} onCreated={() => load()} />
    </div>
  );
}

export default function ContactsPage() {
  return (
    <Suspense fallback={<div className="text-sm text-slate-500 p-8">Loading connections...</div>}>
      <ContactsContent />
    </Suspense>
  );
}
