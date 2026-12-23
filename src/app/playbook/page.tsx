'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Copy,
  Check,
  ShieldAlert,
  CheckCircle2,
  Zap,
  Landmark,
  Phone,
  IndianRupee,
} from 'lucide-react';
import { PageHeader } from '@/components/Badges';
import { PRODUCT_BRAIN, type ProductBrainEntry } from '@/lib/ai/product-brain';
import { cn } from '@/lib/utils';

const WARM_SCRIPTS: Record<ProductBrainEntry['id'], { title: string; script: string }> = {
  'eudr-compliance': {
    title: 'Warm WhatsApp / Call Script — EUDR Exporters',
    script:
      'Hi [Name], quick practical check ahead of the Dec 30 EUDR deadline for large/medium operators — we run a custom-branded EUDR compliance platform (Sentinel-2 + radar agroforestry check, farm polygon registry, and shareable EU Buyer Passport) fully managed by our team. If you send 5 sample farm coordinates today, we can run a live readiness check and show you your own branded portal in 10 minutes. Should I send a slot for today/tomorrow?',
  },
  taxobrain: {
    title: 'Warm WhatsApp / Call Script — CA Managing Partners',
    script:
      'Hi [Name], we deploy a dedicated, firm-branded CA Practice OS & installable client portal (your logo, your domain, managed by us) — covering GSTR-2B vs Books, Tax Audit 3CD, Windows Tally Connector, and a Pay-to-Release fee control so certified reports unlock only after fee payment is verified. Open to a 10-minute live preview branded with [Firm Name] this week?',
  },
  'doctor-diary': {
    title: 'Warm WhatsApp / Call Script — Polyclinics / Chains',
    script:
      'Hi Dr. [Name], instead of sending patients to commission-charging aggregators, we deploy your own branded clinic/polyclinic booking app (PWA), live waiting-room TV queue, QR standee kit, and PDF prescriptions — 0% commission and fully managed by our team. Would you like a 10-minute live preview set up with [Clinic Name]?',
  },
  investor: {
    title: 'Warm Investor Note — Pre-Seed ₹10L / 10%',
    script:
      'Hi [Name], I’m building NatureXpress — a vertical SaaS studio with 3 production-built products already live in code (EUDR Compliance for EU exporters, TaxoBrain CA suite + Tally bridge, and Doctor Diary white-label clinic OS). We sell high-ACV custom-branded managed deployments (setup + annual recurring, plus separate tech-transfer licensing). We’re opening a focused ₹10L pre-seed round for 10% equity to accelerate commercial rollouts. Open to a crisp 15-minute live walkthrough of all 3 products this week?',
  },
};

export default function PlaybookPage() {
  const [selected, setSelected] = useState<ProductBrainEntry['id']>('eudr-compliance');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const entry = PRODUCT_BRAIN[selected];
  const warm = WARM_SCRIPTS[selected];

  async function copy(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales, Pricing & Objection Playbook"
        subtitle="Code-verified features, managed white-label pricing, DO NOT PROMISE guardrails, and 1-click copyable replies for live calls, WhatsApp, and LinkedIn."
        actions={
          <Link
            href="/quick-paste"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            <Zap className="h-3.5 w-3.5" />
            Open Quick Paste
          </Link>
        }
      />

      {/* Core USP & Payment Rails Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 border-t-2 border-t-blue-600 rounded-md p-4 text-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">Core USP</div>
          <p className="text-slate-700 mt-1 leading-relaxed">
            <strong>Custom-Branded, Managed Vertical SaaS</strong> — client’s own brand, domain &amp; workflow, run end-to-end by NatureXpress. <strong>Tech transfer</strong> is a separate enterprise buyout (₹10L–₹35L+).
          </p>
        </div>
        <div className="bg-white border border-slate-200 border-t-2 border-t-emerald-600 rounded-md p-4 text-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
            <IndianRupee className="h-3.5 w-3.5" /> Payment Rails Active Today
          </div>
          <p className="text-slate-700 mt-1 leading-relaxed">
            <strong>GST Invoice</strong> · <strong>Razorpay Link</strong> · <strong>NEFT / RTGS / IMPS</strong> · <strong>UPI</strong> — ready to collect upfront founding deals immediately.
          </p>
        </div>
        <div className="bg-white border border-slate-200 border-t-2 border-t-amber-500 rounded-md p-4 text-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 flex items-center gap-1">
            <ShieldAlert className="h-3.5 w-3.5" /> Confidentiality Rule
          </div>
          <p className="text-slate-700 mt-1 leading-relaxed">
            Never share internal customer counts (0 / 1) and never invent fake stats or case studies. Sell via <strong>Proof-of-Product</strong> (10-min live branded preview / 5-plot EUDR check).
          </p>
        </div>
      </div>

      {/* Product Tabs */}
      <div className="flex flex-wrap gap-2">
        {(Object.values(PRODUCT_BRAIN) as ProductBrainEntry[]).map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setSelected(p.id)}
            className={cn(
              'px-3.5 py-2 rounded-md text-xs font-semibold border transition-colors inline-flex items-center gap-1.5',
              selected === p.id
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
            )}
          >
            {p.id === 'investor' && <Landmark className="h-3.5 w-3.5" />}
            {p.name}
          </button>
        ))}
      </div>

      {/* Selected Product Playbook */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7 space-y-4">
          {/* Pricing Card */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">{entry.name}</h2>
                <div className="text-[11px] text-slate-500">{entry.domain}</div>
              </div>
              <button
                type="button"
                onClick={() => copy('offer', `${entry.name} — ${entry.dec31_offer}\nStandard/White-Label: ${entry.recommended_pricing}\nTech Transfer: ${entry.tech_transfer_note}`)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[11px] font-medium text-slate-700"
              >
                {copiedKey === 'offer' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                {copiedKey === 'offer' ? 'Copied' : 'Copy Pricing'}
              </button>
            </div>
            <div className="rounded-md bg-blue-50/70 border border-blue-200 p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-700">Dec 31 Fast-Cash Offer</div>
              <div className="text-slate-900 font-medium mt-0.5 leading-relaxed">{entry.dec31_offer}</div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-md bg-slate-50 border border-slate-200 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Recommended Pricing</div>
                <div className="text-slate-800 mt-0.5 leading-relaxed">{entry.recommended_pricing}</div>
              </div>
              <div className="rounded-md bg-slate-50 border border-slate-200 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Tech Transfer (Separate)</div>
                <div className="text-slate-800 mt-0.5 leading-relaxed">{entry.tech_transfer_note}</div>
              </div>
            </div>
          </div>

          {/* Warm Call / WhatsApp Script */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Phone className="h-4 w-4 text-blue-600" />
                {warm.title}
              </h3>
              <button
                type="button"
                onClick={() => copy('warm', warm.script)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold"
              >
                {copiedKey === 'warm' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedKey === 'warm' ? 'Copied!' : 'Copy Script'}
              </button>
            </div>
            <p className="rounded-md bg-slate-50 border border-slate-200 p-3 text-slate-800 leading-relaxed whitespace-pre-wrap">
              {warm.script}
            </p>
          </div>

          {/* Objections */}
          {entry.top_objection_answers.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
              <h3 className="text-sm font-semibold text-slate-900">Honest Objection Answers</h3>
              <div className="space-y-2.5">
                {entry.top_objection_answers.map((obj, idx) => (
                  <div key={idx} className="rounded-md border border-slate-200 p-3 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-slate-900">&ldquo;{obj.objection}&rdquo;</span>
                      <button
                        type="button"
                        onClick={() => copy(`obj-${idx}`, obj.answer)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-50 text-[10px] font-medium text-slate-600 shrink-0"
                      >
                        {copiedKey === `obj-${idx}` ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        Copy
                      </button>
                    </div>
                    <p className="text-slate-600 leading-relaxed">{obj.answer}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Verified Capabilities + Red Guardrails */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5 text-xs">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Verified Working Capabilities
            </h3>
            <ul className="space-y-2">
              {entry.verified_capabilities.map((cap, i) => (
                <li key={i} className="flex items-start gap-2 text-slate-700 leading-snug">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                  <span>{cap}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-rose-50/70 border border-rose-200 rounded-lg p-5 space-y-2.5 text-xs">
            <h3 className="text-sm font-semibold text-rose-900 flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-rose-600" />
              DO NOT PROMISE (Verified Gaps)
            </h3>
            <ul className="space-y-2">
              {entry.do_not_promise.map((g, i) => (
                <li key={i} className="flex items-start gap-2 text-rose-900 leading-snug">
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500 mt-1.5 shrink-0" />
                  <span>{g}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4 text-xs space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Ideal High-Ticket Buyer</div>
            <p className="text-slate-700 leading-relaxed">{entry.ideal_high_ticket_buyer}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
