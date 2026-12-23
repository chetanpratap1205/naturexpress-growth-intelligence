/**
 * Code-verified Product Brain for NatureXpress (extracted from the 3 live SaaS repos on 2026-12-23).
 * Bundled as typed TypeScript (not runtime fs reads) so it works identically on local Node and Vercel Serverless.
 * Canonical human-editable docs live in /knowledge/*.brain.md.
 */

export interface ProductBrainEntry {
  id: 'eudr-compliance' | 'taxobrain' | 'doctor-diary' | 'investor';
  name: string;
  domain: string;
  usp: string;
  verified_capabilities: string[];
  do_not_promise: string[];
  ideal_high_ticket_buyer: string;
  recommended_pricing: string;
  dec31_offer: string;
  tech_transfer_note: string;
  top_objection_answers: Array<{ objection: string; answer: string }>;
}

export const PRODUCT_BRAIN: Record<ProductBrainEntry['id'], ProductBrainEntry> = {
  'eudr-compliance': {
    id: 'eudr-compliance',
    name: 'EUDR Compliance',
    domain: 'eudr.naturexpress.in',
    usp: 'Custom-branded EU Deforestation Regulation (2023/1115) traceability & Buyer Passport platform, managed end-to-end by NatureXpress.',
    verified_capabilities: [
      'ESA Copernicus Sentinel-2 (10m) + Sentinel-1 SAR radar deforestation checks against the Dec 31, 2020 baseline with shade-coffee agroforestry false-positive mitigation',
      'Farm polygon GeoJSON upload, canonical plot registry, and unique-farm deduplication (reuse verified farms across multiple shipments)',
      'Offline-capable field capture, Supplier Portal, Kisan Passport, and WhatsApp collection links',
      'AI OCR land record extraction, pre-purchase risk check, port check, lot genealogy, and two-lane aggregator silo segregation',
      'Shareable EU Buyer Compliance Passport (/passport/[token]), Audit Dossier PDF, Excel export, DDS XML/GeoJSON, and 5-year Article 12 audit vault',
      'Built TRACES-NT WS-Security SOAP 1.1 client with 25 MB payload limit check',
    ],
    do_not_promise: [
      'Do NOT promise direct live EU TRACES-NT filing unless the client/EU entity supplies TRACES_USERNAME & TRACES_WEB_SERVICE_KEY; non-EU Indian exporters hand the Buyer Passport / XML / GeoJSON to their EU importer',
      'Do NOT claim government certification or legal immunity',
      'Do NOT promise turnkey custom ERP sync without scoped setup',
    ],
    ideal_high_ticket_buyer:
      'Large/medium Indian exporters & EU importers (mandatory EUDR application: Dec 30, 2026; remaining SMEs: June 30, 2027) in coffee, cocoa, timber/wood, rubber, palm oil, soy, cattle, curing works, and ESG/sustainability consultancies wanting a white-label portal for exporter clients.',
    recommended_pricing:
      'Shared SaaS: Growth ₹24,999/qtr or Pro ₹89,000/yr. Managed White-Label (own brand/domain, run by us): ₹1.5L–₹2.5L setup + ₹1.8L–₹3.5L/yr.',
    dec31_offer:
      '₹1,00,000–₹2,50,000 upfront Founding Exporter Readiness Sprint (onboarding + farm polygon check + first EU Buyer Passport & audit dossier + Year 1 SaaS credit). GST invoice, Razorpay, NEFT/UPI ready.',
    tech_transfer_note: 'Full source/technology transfer is a separate enterprise contract (₹15L–₹35L+).',
    top_objection_answers: [
      {
        objection: 'Can it submit directly to EU TRACES NT?',
        answer: 'The SOAP 1.1 bridge is built; if your EU entity has TRACES credentials we connect directly. Otherwise we hand your EU importer a shareable Buyer Compliance Passport with validated XML/GeoJSON for clean filing.',
      },
      {
        objection: 'Will shade-grown Indian coffee trigger false deforestation alerts?',
        answer: 'Our Sentinel-2 + Sentinel-1 SAR pipeline includes agroforestry/shade-coffee false-positive mitigation against the Dec 2020 baseline.',
      },
    ],
  },

  taxobrain: {
    id: 'taxobrain',
    name: 'TaxoBrain',
    domain: 'ca.naturexpress.in',
    usp: 'White-label CA Practice OS & installable Client Collaboration PWA deployed under each CA firm’s own brand and domain, fully managed by NatureXpress.',
    verified_capabilities: [
      'Partner Cockpit + installable Client Collaboration PWA (live filing progress, document vault, banker loan packs, plain-English client checklists)',
      'GST suite: GSTR-1, GSTR-2B vs Books reconciliation, HSN, IMS, Rule 42-43, offline Mod-36 GSTIN checksum validation (+ optional live GSTIN lookup)',
      'Tax Audit 3CD (Clauses 22 MSME, 34 TDS, 44), Schedule III + Trial Balance + CARO 2020, AIS cross-reconciler, notice defense workspace',
      'Bank Audit Suite (concurrent audit, IRAC/NPA, LFAR master engine, Ghosh-Jilani EWS)',
      'Pay-to-Release Gatekeeper (holds certified deliverables until partner verifies UPI/NEFT fee payment), DSC custody register, ICAI Peer Review / SQC1',
      'Windows Tally Connector agent (local Tally → cloud webhook) + Meta WhatsApp Cloud API integration',
    ],
    do_not_promise: [
      'Do NOT promise live automated e-filing into GSTN, ITBA, or MCA V3 portals (explicitly requires licensed GSP/ERI add-on)',
      'Do NOT promise automated Razorpay webhook reconciliation inside TaxoBrain (currently UPI QR + manual partner UTR verification)',
      'Deploy as a dedicated isolated firm instance (not shared multi-firm tenant) matching the white-label USP',
    ],
    ideal_high_ticket_buyer:
      'Managing Partners / FCA Partners of 5–50 member CA firms doing GST, Tax Audit 3CD, Bank Audit, and SME retainers who want their own firm-branded client app and faster fee realization.',
    recommended_pricing:
      'Managed White-Label Dedicated Firm Deployment: ₹75,000–₹1,25,000 setup + ₹1,20,000–₹2,40,000/yr.',
    dec31_offer:
      '₹1,00,000–₹1,50,000 all-in Year 1 Founding Firm Bundle (firm branding + dedicated portal + Tally connector setup + 12 months managed hosting).',
    tech_transfer_note: 'Full source/technology transfer is a separate enterprise contract (₹12L–₹30L+).',
    top_objection_answers: [
      {
        objection: 'Does it auto-file directly to GSTN/IT portals?',
        answer: 'It runs your entire firm-branded cockpit, reconciliations, 3CD workpapers, client vault, and billing. Direct portal API filing requires licensed GSP/ERI integration scoped separately.',
      },
      {
        objection: 'Is our client data shared with other CA firms?',
        answer: 'No — our white-label model deploys a dedicated branded instance under your own firm domain, managed by our team.',
      },
    ],
  },

  'doctor-diary': {
    id: 'doctor-diary',
    name: 'Doctor Diary',
    domain: 'doctor.naturexpress.in',
    usp: 'White-label Digital Clinic OS giving clinics, polyclinics & chains their own branded booking app/PWA (0% patient commission), live TV queue, QR print kit, and retention engine — managed by NatureXpress.',
    verified_capabilities: [
      'Dedicated branded clinic portal & installable PWA (/clinic/[slug]) with dynamic manifest/icon and 0% commission patient booking',
      'Live Waiting-Room TV Queue display + real-time doctor queue manager',
      'Patient records, consultation notes, PDF prescriptions & receipts, billing/invoices with Razorpay',
      'QR Standee / Sticker / Print Kit generator, Google Maps onboarding extractor, GMB Review Booster, automated follow-ups & Web Push reminders',
      'Multi-role RBAC (doctors, reception, admin, employees), specialty presets, and area exclusivity support',
    ],
    do_not_promise: [
      'Do NOT promise ABDM/ABHA certification, TPA/insurance claim processing, full IPD hospital bed/OT ERP, lab analyzer hardware sync, or pharmacy inventory ERP',
      'Keep pitch anchored on OPD clinics, polyclinics, specialty clinic chains, and white-label healthcare/pharma partners',
    ],
    ideal_high_ticket_buyer:
      'Multi-doctor polyclinics, specialty chains (dental, derm, eye, ortho, IVF, pediatric), small OPD hospitals, and pharma/diagnostic partners wanting their own branded doctor platform.',
    recommended_pricing:
      'Solo standard (repositioned): ₹18,000–₹24,000/yr + GST. Managed White-Label Polyclinic: ₹50,000–₹75,000 setup + ₹60,000–₹1,20,000/yr. Chain/Pharma White-Label: ₹1.5L–₹3L setup + ₹2L+/yr.',
    dec31_offer:
      '₹1,00,000 all-in Year 1 Founding Polyclinic / Multi-Doctor Branded Deployment (custom brand/domain + TV queue + QR kit + Google Maps onboarding).',
    tech_transfer_note: 'Full source/technology transfer is a separate enterprise contract (₹10L–₹25L+).',
    top_objection_answers: [
      {
        objection: 'Why not just use aggregator apps?',
        answer: 'Aggregators take commission and own your patient relationship. Doctor Diary gives you your own branded clinic PWA & booking link with 0% commission.',
      },
      {
        objection: 'Will receptionists or senior doctors struggle?',
        answer: 'Walk-ins and paper Rx stay intact if preferred, with live TV queue & QR standees configured by our team.',
      },
    ],
  },

  investor: {
    id: 'investor',
    name: 'NatureXpress (Pre-Seed)',
    domain: 'naturexpress.in',
    usp: 'Vertical SaaS studio with 3 production-built codebases (EUDR Compliance, TaxoBrain for CA firms, Doctor Diary for clinics) monetizing via high-ACV custom-branded managed SaaS deployments (setup + annual recurring + optional separate tech-transfer tier).',
    verified_capabilities: [
      '3 full production Next.js/Supabase vertical SaaS products already built (EUDR satellite/passport engine, TaxoBrain CA suite + Tally bridge, Doctor Diary branded clinic OS)',
      'High-ACV white-label managed revenue model (setup + annual recurring instead of low-margin ₹999/mo churn)',
      'GST invoice, Razorpay, NEFT/UPI payment collection active today',
    ],
    do_not_promise: [
      'NEVER fabricate MRR, ARR, LOIs, signed customer counts, or growth percentages',
      'Be honest, transparent, and demo-led with real production software',
    ],
    ideal_high_ticket_buyer:
      'Indian pre-seed angels, micro-VCs, founder-operators, and strategic B2B SaaS investors comfortable with ₹10L angel cheques.',
    recommended_pricing: 'Raising ₹10,00,000 for 10% equity (₹1 Cr post-money / ₹90L pre-money).',
    dec31_offer: 'Open ₹10L pre-seed round for 10% equity — live 3-product founder walkthrough available immediately.',
    tech_transfer_note: 'Strategic corporate buyers can also license/acquire individual verticals separately.',
    top_objection_answers: [],
  },
};

export const GLOBAL_SALES_PRIVACY_RULES = `CRITICAL COMMERCIAL & PRIVACY RULES (MANDATORY):
- CORE USP: NatureXpress delivers CUSTOM-BRANDED, MANAGED VERTICAL SaaS (client's own brand, domain & workflow, run end-to-end by NatureXpress). Technology transfer / source buyout is a SEPARATE enterprise tier (₹10L–₹35L+) — never bundled into SaaS pricing.
- STRICT CONFIDENTIALITY: NEVER tell any sales prospect, customer, or partner internal customer counts (never say "zero customers", "only 1 clinic", "no case studies", or "just launched with no users").
- STRICT INTEGRITY: NEVER invent fake customer counts ("50+ clinics"), fake logos, fake case studies, fake MRR/ARR, or fake testimonials.
- PROOF STRATEGY: Because there are no public case studies yet, sell via Proof-of-Product — offer a 10-minute live branded preview, a complimentary 5-plot satellite check (EUDR), or a live workflow walkthrough using their own company/firm/clinic name.
- PAYMENT RAILS: GST invoice, Razorpay, Bank Transfer/NEFT, and UPI are all ready immediately.`;

export function getProductBrainPromptBlock(mode: 'classification' | 'messaging' | 'conversation'): string {
  const entries = [
    PRODUCT_BRAIN['eudr-compliance'],
    PRODUCT_BRAIN.taxobrain,
    PRODUCT_BRAIN['doctor-diary'],
    PRODUCT_BRAIN.investor,
  ];

  if (mode === 'classification') {
    return entries
      .map(
        (e) =>
          `[${e.name}] Best Buyer: ${e.ideal_high_ticket_buyer}\n  Pricing Target: ${e.recommended_pricing}`,
      )
      .join('\n');
  }

  if (mode === 'messaging') {
    return [
      GLOBAL_SALES_PRIVACY_RULES,
      '',
      ...entries.map((e) =>
        [
          `[${e.name} — ${e.domain}]`,
          `  USP: ${e.usp}`,
          `  Key Real Capabilities: ${e.verified_capabilities.slice(0, 3).join(' | ')}`,
          `  Do NOT Promise: ${e.do_not_promise.join(' | ')}`,
          `  Current Offer Angle: ${e.dec31_offer}`,
        ].join('\n'),
      ),
    ].join('\n');
  }

  // conversation reply coach — full pricing + objection playbook
  return [
    GLOBAL_SALES_PRIVACY_RULES,
    '',
    ...entries.map((e) =>
      [
        `[${e.name}]`,
        `  Pricing: ${e.recommended_pricing} | Dec 31 Offer: ${e.dec31_offer} | Tech Transfer: ${e.tech_transfer_note}`,
        `  Do NOT Promise: ${e.do_not_promise.join(' | ')}`,
        ...(e.top_objection_answers.length
          ? [`  Objections: ${e.top_objection_answers.map((o) => `Q: "${o.objection}" → A: "${o.answer}"`).join(' || ')}`]
          : []),
      ].join('\n'),
    ),
  ].join('\n');
}
