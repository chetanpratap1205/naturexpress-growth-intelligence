'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Upload, X, FileSpreadsheet, AlertCircle, CheckCircle2, Download } from 'lucide-react';

interface ImportResult {
  detected_format: string;
  total_rows_parsed: number;
  imported: number;
  skipped_duplicates: number;
  updated_existing: number;
  flagged_duplicates: number;
  invalid_count?: number;
  invalid_records?: Array<{ row_number: number; reason: string }>;
  review_count?: number;
  skipped_blank_rows?: number;
  auto_classified: number;
  enqueued_jobs?: number;
  batch_id?: string | null;
  queue_migration_required?: boolean;
  unclassified_remaining?: number;
  warnings: string[];
  duplicate_samples: Array<{ name: string; matched_name: string; reason: string }>;
}

const SAMPLE_CSV = `First Name,Last Name,URL,Email Address,Company,Position,Industry,Location,Connected On,Notes
Ananya,Deshmukh,https://www.linkedin.com/in/ananya-deshmukh-example,,CarePlus Multispeciality Clinic,Founder & Medical Director,Hospital & Health Care,Pune India,12 Jan 2025,Met briefly at healthcare roundtable
Rohan,Kulkarni,https://www.linkedin.com/in/rohan-kulkarni-example,,Kulkarni & Associates CA,Managing Partner,Accounting,Mumbai India,03 Mar 2025,Active ICAI member focusing on SME tax & audit
Vikram,Nair,https://www.linkedin.com/in/vikram-nair-example,,Malabar Origin Coffee Exports,Director - Exports & Sustainability,International Trade and Development,Kochi India,19 Feb 2025,Exports arabica coffee lots to Germany and Netherlands
Meera,Subramanian,https://www.linkedin.com/in/meera-subramanian-example,,SeedBridge Ventures,Principal,Venture Capital & Private Equity,Bengaluru India,28 Nov 2024,Interested in vertical B2B SaaS; cheque size not confirmed`;

export function ImportCsvModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'flag' | 'update_missing'>('skip');
  const [autoClassify, setAutoClassify] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    detected_format: string;
    total_rows: number;
    skipped_rows: number;
    headers: string[];
    sample: Array<{ full_name: string; current_designation: string | null; company_name: string | null }>;
  } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  if (!open) return null;

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setError(null);
    setResult(null);
    const text = await file.text();
    setCsvText(text);
    await runPreview(text);
  }

  async function runPreview(text: string) {
    setError(null);
    try {
      const res = await fetch('/api/contacts/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          csv_text: text,
          source: 'linkedin_export',
          preview_only: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Preview failed');
      setPreview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse CSV');
    }
  }

  async function handleImport() {
    if (!csvText.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/contacts/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          csv_text: csvText,
          source: 'linkedin_export',
          duplicate_strategy: duplicateStrategy,
          enqueue_background: autoClassify,
          auto_classify: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      setResult(data);
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setLoading(false);
    }
  }

  function downloadTemplate() {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nri-sample-linkedin-connections.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Import LinkedIn Export or CSV
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Supports official LinkedIn <code className="text-slate-700">Connections.csv</code> (with Notes preamble) and custom CSV uploads.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded hover:bg-slate-100 text-slate-500"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md p-3">
            <div className="text-xs text-slate-600 space-y-1">
              <div>
                Export from LinkedIn: <strong>Settings → Data Privacy → Get a copy of your data → Connections</strong>
              </div>
              <div className="text-[11px] text-amber-800">
                Note: Since Dec 20, 2026, LinkedIn&rsquo;s <code>Connections.csv</code> only includes Name, URL &amp; Connected On (no role/company/email). Enrich high-priority contacts in seconds using{' '}
                <Link href="/quick-paste" onClick={onClose} className="font-semibold text-blue-700 underline">
                  Quick Paste
                </Link>
                .
              </div>
            </div>
            <button
              type="button"
              onClick={downloadTemplate}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-800"
            >
              <Download className="h-3.5 w-3.5" />
              Sample Test CSV
            </button>
          </div>

          <label className="block border-2 border-dashed border-slate-300 hover:border-blue-600 rounded-md p-5 text-center cursor-pointer transition-colors bg-slate-50/40">
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={handleFileChange}
            />
            <FileSpreadsheet className="h-7 w-7 text-blue-700 mx-auto mb-2" />
            <div className="text-sm font-medium text-slate-900">
              {fileName ? `Selected: ${fileName}` : 'Upload LinkedIn Connections.csv or custom CSV'}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Or paste raw CSV rows below. No data leaves this app unless you configure an AI provider.
            </div>
          </label>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              CSV Content (optional paste)
            </label>
            <textarea
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              onBlur={() => {
                if (csvText.trim() && !preview) runPreview(csvText);
              }}
              rows={4}
              placeholder="First Name,Last Name,URL,Company,Position,Connected On..."
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
            />
            {csvText.trim() && (
              <button
                type="button"
                onClick={() => runPreview(csvText)}
                className="mt-1.5 text-xs font-medium text-blue-700 hover:underline"
              >
                Preview &amp; validate CSV rows
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Duplicate Handling
              </label>
              <select
                value={duplicateStrategy}
                onChange={(e) =>
                  setDuplicateStrategy(e.target.value as 'skip' | 'flag' | 'update_missing')
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs bg-white focus:outline-none focus:border-blue-600"
              >
                <option value="skip">Skip exact duplicates (recommended)</option>
                <option value="update_missing">Fill missing fields on existing contact</option>
                <option value="flag">Import and flag as duplicate for review</option>
              </select>
            </div>
            <label className="flex items-start gap-2.5 p-2.5 rounded-md border border-slate-200 bg-slate-50/70 cursor-pointer mt-4 sm:mt-0 sm:self-end">
              <input
                type="checkbox"
                checked={autoClassify}
                onChange={(e) => setAutoClassify(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-700"
              />
              <span className="text-xs text-slate-700 leading-snug">
                Automatically queue contacts for background Gemini analysis &amp; drafting
              </span>
            </label>
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-800">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {preview && !result && (
            <div className="border border-slate-200 rounded-md overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900">
                  Preview: {preview.total_rows} contact(s) detected
                </span>
                <span className="text-slate-500">
                  Format: {preview.detected_format === 'linkedin_export' ? 'LinkedIn Export' : 'Generic CSV'}
                </span>
              </div>
              <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                {preview.sample.map((row, idx) => (
                  <div key={idx} className="px-3 py-1.5 text-xs flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 truncate">{row.full_name}</span>
                    <span className="text-slate-500 truncate">
                      {[row.current_designation, row.company_name].filter(Boolean).join(' · ') || '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {result && (
            <div className="p-4 rounded-md bg-emerald-50 border border-emerald-200 space-y-2 text-xs text-emerald-900">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                Import Report Complete
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                <div><span className="text-emerald-700">Imported:</span> <strong>{result.imported}</strong></div>
                <div><span className="text-emerald-700">Skipped dupes:</span> <strong>{result.skipped_duplicates}</strong></div>
                <div><span className="text-emerald-700">Updated:</span> <strong>{result.updated_existing}</strong></div>
                <div><span className="text-emerald-700">Invalid rows:</span> <strong className={result.invalid_count ? 'text-rose-700' : ''}>{result.invalid_count ?? 0}</strong></div>
                <div><span className="text-emerald-700">Needs review:</span> <strong className={result.review_count ? 'text-amber-700' : ''}>{result.review_count ?? 0}</strong></div>
                <div><span className="text-emerald-700">Queued for AI:</span> <strong>{result.enqueued_jobs ?? result.auto_classified}</strong></div>
              </div>
              {result.queue_migration_required && (
                <div className="text-[11px] text-amber-800 pt-1">
                  Apply <code>supabase/migrations/003_phase2_automation_discovery.sql</code> in Supabase SQL Editor to activate durable job queueing.
                </div>
              )}
              {(result.enqueued_jobs ?? 0) > 0 && (
                <div className="text-[11px] text-blue-800 pt-1">
                  Batch <code>{result.batch_id}</code> queued. Open the <strong>Automation Centre</strong> to monitor or run batches.
                </div>
              )}
              {result.invalid_records && result.invalid_records.length > 0 && (
                <div className="pt-1 text-[11px] text-rose-800 space-y-0.5">
                  <div className="font-semibold">Invalid rows not imported:</div>
                  {result.invalid_records.slice(0, 5).map((ir, idx) => (
                    <div key={idx}>• Row {ir.row_number}: {ir.reason}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {result ? 'Done' : 'Cancel'}
          </button>
          {!result && (
            <button
              type="button"
              disabled={!csvText.trim() || loading}
              onClick={handleImport}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 text-white text-xs font-semibold transition-colors"
            >
              <Upload className="h-3.5 w-3.5" />
              {loading ? 'Importing...' : 'Import Contacts'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
