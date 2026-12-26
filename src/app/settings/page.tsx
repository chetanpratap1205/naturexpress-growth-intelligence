'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  AlertTriangle,
  Download,
  Trash2,
  ShieldCheck,
  Save,
} from 'lucide-react';
import { PageHeader } from '@/components/Badges';
import type { AIAnalysisLogRecord, UserPreferencesRecord } from '@/lib/db/types';
import { formatShortDate } from '@/lib/utils';

interface SettingsPayload {
  preferences: UserPreferencesRecord;
  health: {
    supabase_configured: boolean;
    supabase_service_role_configured: boolean;
    local_passcode_enabled: boolean;
    auth_mode: string;
    ai: {
      gemini_configured: boolean;
      openai_configured: boolean;
      active_provider: string;
      gemini_model: string;
      openai_model: string;
    };
  };
  prompt_registry: Array<{ id: string; version: string; purpose: string }>;
  ai_logs: AIAnalysisLogRecord[];
  compliance: Record<string, string>;
}

export default function SettingsPage() {
  const router = useRouter();
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [prefs, setPrefs] = useState<Partial<UserPreferencesRecord>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/settings', { cache: 'no-store' });
    if (res.status === 401) {
      router.push('/login');
      return;
    }
    const json: SettingsPayload = await res.json();
    setData(json);
    setPrefs(json.preferences);
  }, [router]);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function savePrefs(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          founder_name: prefs.founder_name,
          company_name: prefs.company_name,
          founder_bio: prefs.founder_bio,
          default_language: prefs.default_language,
          ai_provider: prefs.ai_provider,
          gemini_model: prefs.gemini_model,
          signature_line: prefs.signature_line,
          daily_outreach_target: Number(prefs.daily_outreach_target || 15),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save preferences');
      setNotice('Workspace preferences saved.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to save preferences.');
    } finally {
      setSaving(false);
    }
  }

  async function purgeData() {
    const typed = prompt('Type PURGE_ALL_DATA to permanently delete all contacts, drafts, conversations, and logs:');
    if (typed !== 'PURGE_ALL_DATA') return;
    try {
      const res = await fetch('/api/export?confirm=PURGE_ALL_DATA', { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to purge data');
      setNotice('All workspace data has been purged.');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to purge data.');
    }
  }

  if (!data) return <div className="p-8 text-sm text-slate-500">Loading settings...</div>;

  const h = data.health;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings, Setup & Compliance"
        subtitle="Integration health, production setup instructions, AI model preferences, prompt versions, and data controls."
      />

      {notice && (
        <div className="p-3 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-900">{notice}</div>
      )}

      {/* Integration Health */}
      <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
          Live Integration Health
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            {
              label: 'Supabase Database & Auth',
              ok: h.supabase_configured,
              detail: h.supabase_configured
                ? 'Configured'
                : 'Not set — using local workspace store (.nri-data/store.json)',
            },
            {
              label: 'Gemini API (@google/genai)',
              ok: h.ai.gemini_configured,
              detail: h.ai.gemini_configured
                ? `Active (${h.ai.gemini_model})`
                : 'GEMINI_API_KEY missing — using deterministic rules baseline',
            },
            {
              label: 'OpenAI Fallback Provider',
              ok: h.ai.openai_configured,
              detail: h.ai.openai_configured ? `Configured (${h.ai.openai_model})` : 'Optional — not set',
            },
            {
              label: 'Local Passcode Gate',
              ok: h.supabase_configured || h.local_passcode_enabled,
              detail: h.supabase_configured
                ? 'Supabase Auth active'
                : h.local_passcode_enabled
                  ? 'NRI_ADMIN_PASSCODE active'
                  : 'Open local dev mode',
            },
          ].map((item) => (
            <div key={item.label} className="p-3 rounded-md border border-slate-200 bg-slate-50/70 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                {item.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                )}
                <span>{item.label}</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">{item.detail}</p>
            </div>
          ))}
        </div>

        <div className="p-4 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-2">
          <div className="font-semibold text-slate-900">Production Setup Steps</div>
          <ol className="list-decimal list-inside space-y-1 leading-relaxed">
            <li>Copy <code>.env.example</code> to <code>.env.local</code> (never commit secrets).</li>
            <li>Set <code>GEMINI_API_KEY</code> (recommended) and <code>NRI_GEMINI_MODEL=gemini-3.5-flash-lite</code> (verified 1.1s fast structured output; <code>gemini-4-hydrogen</code> supported for high-depth calls with higher latency/cost).</li>
            <li>Create a Supabase project, run migrations <code>001_initial_schema.sql</code> through <code>007_outreach_engine.sql</code> in the SQL Editor, and set <code>NEXT_PUBLIC_SUPABASE_URL</code> + <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> (or <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>).</li>
            <li>Monitor durable background processing jobs, retries, rate limits, and Gemini costs inside the <strong>Automation Centre</strong>.</li>
          </ol>
        </div>
      </section>

      {/* Preferences */}
      <form onSubmit={savePrefs} className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
          Founder &amp; AI Preferences
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Founder Name</label>
            <input
              value={prefs.founder_name || ''}
              onChange={(e) => setPrefs({ ...prefs, founder_name: e.target.value })}
              className="w-full rounded border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Company Name</label>
            <input
              value={prefs.company_name || ''}
              onChange={(e) => setPrefs({ ...prefs, company_name: e.target.value })}
              className="w-full rounded border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Default AI Provider</label>
            <select
              value={prefs.ai_provider || 'gemini'}
              onChange={(e) => setPrefs({ ...prefs, ai_provider: e.target.value as UserPreferencesRecord['ai_provider'] })}
              className="w-full rounded border border-slate-300 px-3 py-2 bg-white"
            >
              <option value="gemini">Gemini API (recommended)</option>
              <option value="openai">OpenAI API</option>
              <option value="rules_baseline">Deterministic Rules Baseline</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Gemini Model</label>
            <input
              value={prefs.gemini_model || 'gemini-3.5-flash-lite'}
              onChange={(e) => setPrefs({ ...prefs, gemini_model: e.target.value })}
              className="w-full rounded border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Default Outreach Language</label>
            <select
              value={prefs.default_language || 'en'}
              onChange={(e) => setPrefs({ ...prefs, default_language: e.target.value as 'en' | 'hinglish' })}
              className="w-full rounded border border-slate-300 px-3 py-2 bg-white"
            >
              <option value="en">Professional English</option>
              <option value="hinglish">Hindi-English (Hinglish)</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Signature Line</label>
            <input
              value={prefs.signature_line || ''}
              onChange={(e) => setPrefs({ ...prefs, signature_line: e.target.value })}
              className="w-full rounded border border-slate-300 px-3 py-2"
            />
          </div>
        </div>
        <div className="text-xs">
          <label className="block font-medium text-slate-700 mb-1">Founder Context / Bio</label>
          <textarea
            rows={2}
            value={prefs.founder_bio || ''}
            onChange={(e) => setPrefs({ ...prefs, founder_bio: e.target.value })}
            className="w-full rounded border border-slate-300 px-3 py-2"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving...' : 'Save Preferences'}
        </button>
      </form>

      {/* Prompt Version Registry + Compliance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
            Prompt Version Registry
          </h2>
          <div className="divide-y divide-slate-100 text-xs">
            {data.prompt_registry.map((p) => (
              <div key={p.id} className="py-2 flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 font-mono">{p.id}</div>
                  <div className="text-slate-500 text-[11px]">{p.purpose}</div>
                </div>
                <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold">
                  v{p.version}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-emerald-700" />
            Compliance Charter &amp; Data Controls
          </h2>
          <ul className="space-y-1.5 text-xs text-slate-700">
            {Object.values(data.compliance).map((rule, i) => (
              <li key={i} className="flex items-start gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0 mt-0.5" />
                <span>{rule}</span>
              </li>
            ))}
          </ul>
          <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-2">
            <a
              href="/api/export?format=json"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <Download className="h-3.5 w-3.5" /> Export Full JSON
            </a>
            <a
              href="/api/export?format=csv"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <Download className="h-3.5 w-3.5" /> Export Contacts CSV
            </a>
            <button
              onClick={purgeData}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-rose-300 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-800"
            >
              <Trash2 className="h-3.5 w-3.5" /> Purge All Data
            </button>
          </div>
        </section>
      </div>

      {/* AI Processing Logs */}
      <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">AI Processing History</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 pl-4 pr-3">Time</th>
                <th className="py-2.5 pr-3">Operation</th>
                <th className="py-2.5 pr-3">Provider / Model</th>
                <th className="py-2.5 pr-3">Prompt</th>
                <th className="py-2.5 pr-3">Status</th>
                <th className="py-2.5 pr-4 text-right">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.ai_logs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">No AI operations recorded yet.</td>
                </tr>
              )}
              {data.ai_logs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2 pl-4 pr-3 text-slate-500 whitespace-nowrap">{formatShortDate(l.created_at)}</td>
                  <td className="py-2 pr-3 font-medium text-slate-900">{l.operation}</td>
                  <td className="py-2 pr-3 text-slate-600">{l.provider} / {l.model}</td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">{l.prompt_id} v{l.prompt_version}</td>
                  <td className="py-2 pr-3">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                      l.status === 'success'
                        ? 'bg-emerald-50 text-emerald-800'
                        : l.status === 'fallback'
                          ? 'bg-amber-50 text-amber-800'
                          : 'bg-rose-50 text-rose-800'
                    }`}>
                      {l.status}
                    </span>
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums text-slate-500">
                    {l.latency_ms ?? '—'} ms
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
