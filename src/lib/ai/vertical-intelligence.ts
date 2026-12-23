/**
 * NatureXpress Vertical Sales & Marketing Intelligence Engines.
 *
 * Replaces generic polite networking prompts with four independent vertical intelligence
 * engines (TaxoBrain, Doctor Diary, EUDR Compliance, Investment) grounded in real
 * economics, verified dated triggers, blind-spot discovery, and strict evidence rules.
 *
 * CORE RULE: Create urgency from verified evidence & expensive blind spots — NEVER fake fear.
 */

import type { ContactRecord, OpportunityScoreRecord } from '@/lib/db/types';
import { getSalutationFirstName } from '@/lib/utils';

export type VerticalEngineId = 'taxobrain' | 'doctor-diary' | 'eudr-compliance' | 'investment' | 'general';

export type PersuasionDimension =
  | 'financial_pain'
  | 'risk_exposure'
  | 'opportunity_cost'
  | 'competitive_pressure'
  | 'regulatory_urgency'
  | 'status_quo_cost'
  | 'desired_future';

export type EvidenceTier =
  | 'verified_fact'
  | 'evidence_backed_inference'
  | 'unverified_hypothesis'
  | 'unknown';

export interface IndustryTrigger {
  id: string;
  vertical: VerticalEngineId;
  title: string;
  summary: string;
  effective_date: string | null;
  source_url: string | null;
  safe_framing_rule: string;
  persuasion_dimension: PersuasionDimension;
}

export interface VerticalAngle {
  id: string;
  vertical: VerticalEngineId;
  label: string;
  persuasion_dimension: PersuasionDimension;
  target_persona: string;
  blind_spot_hypothesis: string;
  why_now_trigger: string;
  cost_of_inaction: string;
  safe_framing_rule: string;
  proof_of_product_cta: string;
  likely_objection: string;
  objection_preempt: string;
  keywords: string[];
}

export interface VerticalEngineSpec {
  id: VerticalEngineId;
  name: string;
  buyer_fears: string[];
  economic_leaks: string[];
  evidence_requirements: string[];
  never_fabricate: string[];
  triggers: IndustryTrigger[];
  angles: VerticalAngle[];
}

export interface ConversionStrategy {
  vertical: VerticalEngineId;
  angle_id: string;
  angle_label: string;
  persuasion_dimension: PersuasionDimension;
  problem_hypothesis: string;
  evidence_tier: EvidenceTier;
  evidence_used: string[];
  unknowns_to_verify: string[];
  why_now_trigger: string;
  cost_of_inaction_framing: string;
  likely_objection: string;
  recommended_cta: string;
  next_best_action: string;
}

export interface ChannelDrafts {
  linkedin_manual: string;
  whatsapp: string;
  email: string;
  call: string;
}

export const CROCODILE_VOICE_DNA = `FOUNDER VOICE DNA — "THE CROCODILE" (PERMANENT POSTURE):
- Positioning: If competitors are big and small fish in the ocean, the founder of NatureXpress is the crocodile — calm, decisive, sharp, unbothered, and impossible to ignore.
- Status: Write strictly peer-to-peer (or slightly above). NEVER sound needy, junior, apologetic, or like a first-time founder begging for feedback or 5 minutes.
- Zero AI scent: NEVER use "glad to be connected", "hope this finds you well", "sorry to bother", "just checking in", "would love to pick your brain", "if you have a spare minute", "curious what takes the most bandwidth", or generic "I'm building X for Y firms".
- Message #1 Hard Lock (cold SaaS first touch): 35–55 words MAX, lead with MONEY + LESS STRESS, ZERO tech/feature/PWA/OS/domain dump, ZERO "let's book a 10-min preview" command, ALWAYS end with ONE sharp question (?). Save product reveal & demo offer for Message #2 after they reply.
- Full-person read first: Before writing a single word, scan the prospect's education, career trajectory, company scale clues, transitions, location, and decision authority so the opener feels written specifically for THEM by a sharp operator who did their homework.
- Evidenced urgency (The Petpooja Rule): Lead with a verified regulatory/economic reality + an expensive blind spot + one piercing question. Never fabricate losses or lie about customer counts.
- Strict vertical segregation: Use ONLY the single matched vertical's vocabulary, triggers, and proof. NEVER bleed TaxoBrain, Doctor Diary, EUDR, or Investment concepts into each other.`;

export const PERSUASION_DIMENSION_LABELS: Record<PersuasionDimension, string> = {
  financial_pain: 'Financial Pain',
  risk_exposure: 'Risk Exposure',
  opportunity_cost: 'Opportunity Cost',
  competitive_pressure: 'Competitive Pressure',
  regulatory_urgency: 'Regulatory Urgency',
  status_quo_cost: 'Status Quo Cost',
  desired_future: 'Desired Future',
};

export const EVIDENCE_TIER_LABELS: Record<EvidenceTier, string> = {
  verified_fact: 'Verified Fact',
  evidence_backed_inference: 'Evidence-Backed Inference',
  unverified_hypothesis: 'Unverified Hypothesis',
  unknown: 'Unknown — Verify First',
};

export const VERTICAL_ENGINES: Record<Exclude<VerticalEngineId, 'general'>, VerticalEngineSpec> = {
  taxobrain: {
    id: 'taxobrain',
    name: 'TaxoBrain — CA Practice Risk & Economics Engine',
    buyer_fears: [
      'Silent compliance slips by junior staff (GSTR-2B mismatch, MSME 43B(h) clause 22, TDS clause 34) putting the partner’s ICAI signature and client trust at risk',
      'Releasing signed deliverables on WhatsApp before fees are cleared — turning earned work into bad receivables',
      'Losing client experience control to fragmented WhatsApp groups and Excel trackers across staff',
      'Vendor-locked client data / missing audit trail when authorities or ICAI peer review ask for records',
    ],
    economic_leaks: [
      'Senior partner & article hours lost chasing missing purchase invoices on WhatsApp every month',
      'Delayed fee realization because deliverables are handed over without a payment gate',
      'Zero centralized visibility into which staff member owns which deadline across hundreds of GSTINs',
    ],
    evidence_requirements: [
      'Confirm whether the contact is a Partner/Owner vs employed CA/article before pitching a firm deployment',
      'Never accuse a specific CA firm of filing errors or non-compliance without authorized client data',
    ],
    never_fabricate: [
      'Do NOT invent client count, GSTIN mismatch numbers, penalty notices, or ICAI peer review failures',
      'Do NOT promise direct GSTN/ITBA/MCA automated e-filing without licensed GSP/ERI add-on',
    ],
    triggers: [
      {
        id: 'tb-msme-3cd',
        vertical: 'taxobrain',
        title: 'Tax Audit 3CD Clause 22 (MSME 43B(h)) & Clause 34 (TDS) + Dual-Regime 2026',
        summary: 'Clause 22 requires vendor Udyam verification + 15/45-day MSMED Sec 15 checks; Clause 34 requires 1:1 TRACES/26AS/AIS reconciliation flagged u/s 143(1) — while practices also transition toward the Income-tax Act, 2025.',
        effective_date: '2026-04-01',
        source_url: 'https://www.taxmann.com/post/blog/clause-22-of-form-3cd-and-section-43bh',
        safe_framing_rule: 'Frame as workflow exposure across staff workpapers — never claim the firm has a compliance failure.',
        persuasion_dimension: 'risk_exposure',
      },
      {
        id: 'tb-gstr2b-ims',
        vertical: 'taxobrain',
        title: 'GSTR-2B / IMS reconciliation & automated DRC-01C notices',
        summary: 'An 80-client GST practice (~2.5 GSTINs each) runs 200+ portal logins/month and 8,000–40,000 ITC lines; even invoice format variances (INV-001 vs INV/001) trigger automated DRC-01C notices.',
        effective_date: null,
        source_url: 'https://www.terra-insight.com/insights/ca-firm-gst-reconciliation-tool-india/',
        safe_framing_rule: 'Ask how partners catch unresolved mismatches before sign-off — never assert they got a notice.',
        persuasion_dimension: 'status_quo_cost',
      },
      {
        id: 'tb-audit-trail',
        vertical: 'taxobrain',
        title: 'CBDT Mar 9, 2026 POS Verification Precedent (1.77L restaurants / ~₹408 cr)',
        summary: 'PIB confirmed AI analytics across ~1.77L restaurants and ~63,000 SAKSHAM NUDGE notices for ITR-U before 31 Mar 2026. Vendor-hosted cloud logs aren’t private; unrestricted edits create indefensible exposure.',
        effective_date: '2026-03-09',
        source_url: 'https://pib.gov.in/PressReleasePage.aspx?PRID=2237245',
        safe_framing_rule: 'Use strictly as an industry precedent on owning structured audit trails — never accuse the prospect.',
        persuasion_dimension: 'risk_exposure',
      },
    ],
    angles: [
      {
        id: 'tb-fee-gatekeeper',
        vertical: 'taxobrain',
        label: 'Unpaid Fee Leakage (Pay-to-Release Gate)',
        persuasion_dimension: 'financial_pain',
        target_persona: 'Managing Partner / FCA Partner / Proprietor',
        blind_spot_hypothesis: 'Firms lose weeks chasing fees after sending signed reports/returns freely on WhatsApp before payment clears.',
        why_now_trigger: 'Every peak filing cycle compounds receivables when delivery is disconnected from UPI/NEFT fee clearance.',
        cost_of_inaction: 'Partner time spent chasing earned fees instead of advisory work or onboarding higher-value retainers.',
        safe_framing_rule: 'Ask whether deliverables go out before fees clear — never guess their overdue receivables.',
        proof_of_product_cta: '10-minute live preview of Pay-to-Release running under their firm name.',
        likely_objection: 'We already have long-standing client relationships and collect via UPI/bank transfer.',
        objection_preempt: 'Keep UPI/NEFT direct to your firm bank — TaxoBrain just gates final download until your partner marks payment verified.',
        keywords: ['partner', 'managing partner', 'proprietor', 'founder', 'billing', 'practice'],
      },
      {
        id: 'tb-blindspot-oversight',
        vertical: 'taxobrain',
        label: 'Partner Sign-Off Blind Spot (GSTR-2B / 3CD)',
        persuasion_dimension: 'risk_exposure',
        target_persona: 'CA Partner / Tax Practice Head / Practicing CA',
        blind_spot_hypothesis: 'Managing multi-client GST, GSTR-2B vs books, and 3CD Clause 22/34 checks via WhatsApp & Excel leaves signing partners exposed to silent staff misses.',
        why_now_trigger: 'Tighter IMS/GSTR-2B and Tax Audit 3CD documentation standards punish fragmented client follow-ups.',
        cost_of_inaction: 'Avoidable last-minute rework, notice defense stress, and partner sign-off risk across junior staff.',
        safe_framing_rule: 'Frame as a question about visibility across staff, never assert their firm missed a filing.',
        proof_of_product_cta: 'Show how one dedicated firm-branded cockpit tracks GSTR-2B, 3CD workpapers, and client vault in 10 minutes.',
        likely_objection: 'Does it auto-file directly to GSTN/IT portals?',
        objection_preempt: 'It runs your reconciliations, 3CD workpapers, client vault & fee gate; direct portal filing needs licensed GSP/ERI scoped separately.',
        keywords: ['gst', 'audit', '3cd', 'tax', 'compliance', 'chartered accountant', 'ca', 'icai'],
      },
      {
        id: 'tb-corporate-to-practice',
        vertical: 'taxobrain',
        label: 'Brand & Corporate-Grade Client Experience',
        persuasion_dimension: 'desired_future',
        target_persona: 'CA with corporate finance / Big4 / banking background now in practice',
        blind_spot_hypothesis: 'Professionals coming from structured corporate finance expect clean audit trails and branded portals — not messy client WhatsApp threads.',
        why_now_trigger: 'Mid-market SME clients increasingly judge CA firms on responsiveness, portal polish, and document control.',
        cost_of_inaction: 'Practice stays dependent on manual coordination and looks smaller than its actual technical capability.',
        safe_framing_rule: 'Connect their verified prior corporate experience to building a structured, branded firm experience.',
        proof_of_product_cta: '10-minute walkthrough of a dedicated white-label client PWA under their firm domain.',
        likely_objection: 'Our team is used to Tally and Excel.',
        objection_preempt: 'Includes a local Windows Tally Connector — staff keep Tally while partners and clients get structured visibility.',
        keywords: ['icici', 'hdfc', 'bank', 'head of finance', 'cfo', 'financial analyst', 'corporate', 'big 4', 'deloitte', 'ey', 'pwc', 'kpmg'],
      },
    ],
  },

  'doctor-diary': {
    id: 'doctor-diary',
    name: 'Doctor Diary — Clinic Ownership & Patient Leakage Engine',
    buyer_fears: [
      'Renting their own patients from aggregator apps that charge commission and display nearby competitors',
      'Silent patient drop-off between visits because reception handles follow-ups and queues manually',
      'Strong clinical reputation losing online-first patients to a nearby clinic with better reviews and booking UX',
    ],
    economic_leaks: [
      'Repeated aggregator commissions on returning patients who already know the doctor',
      'Missed repeat consultations and unanswered inquiries during peak OPD hours',
      'Heavy dependency on receptionist availability for queues, reminders, and review collection',
    ],
    evidence_requirements: [
      'Confirm clinic ownership/management role vs salaried hospital doctor before pitching a paid clinic OS',
      'Reference website/Google presence gaps ONLY when actually verified via research or pasted context',
    ],
    never_fabricate: [
      'Never invent lost patient percentages ("you are losing 30% of patients") or competitor revenue',
      'Do NOT promise ABDM/ABHA certification, TPA/insurance claims, or full IPD hospital ERP',
    ],
    triggers: [
      {
        id: 'dd-aggregator-ownership',
        vertical: 'doctor-diary',
        title: 'Aggregator fee opacity & DPDP patient-data ownership risk',
        summary: 'Shared directories charge opaque Prime/Reach fees and surface competing doctors alongside you while diluting direct patient ownership under DPDP Act expectations.',
        effective_date: null,
        source_url: 'https://www.exahealth.com/blogs/practo-alternatives-for-clinics',
        safe_framing_rule: 'Pose as a strategic ownership question: direct repeat booking vs renting patients from marketplaces.',
        persuasion_dimension: 'financial_pain',
      },
      {
        id: 'dd-nmc-2026-reviews',
        vertical: 'doctor-diary',
        title: 'NMC Oct 6, 2026 Ethics Notice (No promotional review requests/testimonials)',
        summary: 'NMC Notice No. R-13014/01/2024-Ethics prohibits doctors from requesting/sharing promotional reviews or testimonials — making owned brand + direct repeat-patient retention essential.',
        effective_date: '2026-10-06',
        source_url: 'https://www.vitels.in/blog/practo-google-business-profile-doctor-website-nmc-rules',
        safe_framing_rule: 'Frame as why clinics need an owned direct-patient recall loop rather than relying on ad-hoc review tactics.',
        persuasion_dimension: 'regulatory_urgency',
      },
      {
        id: 'dd-followup-leakage',
        vertical: 'doctor-diary',
        title: 'Documented 40–60% chronic-care follow-up drop-off & 86% SMS ignore rate',
        summary: 'Urban Indian private practices lose repeat care to manual registers and ignored SMS; structured WhatsApp recall workflows materially lift attendance.',
        effective_date: '2026-02-15',
        source_url: 'https://www.medichat.in/blog/why-indian-clinics-struggle-patient-followups',
        safe_framing_rule: 'Cite as industry benchmark — never claim a specific clinic loses X% without their own data.',
        persuasion_dimension: 'opportunity_cost',
      },
    ],
    angles: [
      {
        id: 'dd-patient-ownership',
        vertical: 'doctor-diary',
        label: 'Own Your Patients (0% Commission Branded PWA)',
        persuasion_dimension: 'financial_pain',
        target_persona: 'Clinic Owner / Polyclinic Founder / Specialty Chain',
        blind_spot_hypothesis: 'Even loyal patients end up booking through aggregator apps that charge commission and advertise competitor doctors alongside them.',
        why_now_trigger: 'Every repeat patient booked through an aggregator trains them to search a marketplace instead of your clinic brand.',
        cost_of_inaction: 'Rising acquisition cost and zero direct digital ownership of your own patient base.',
        safe_framing_rule: 'Ask whether repeat bookings happen directly or through walk-ins/aggregators.',
        proof_of_product_cta: '10-minute live preview of a branded booking PWA + QR standee under their clinic name.',
        likely_objection: 'Our walk-in volume is already fine.',
        objection_preempt: 'Keep walk-ins and paper Rx untouched — the branded QR/booking link simply captures repeat visits and reviews automatically.',
        keywords: ['clinic', 'polyclinic', 'dental', 'derma', 'ortho', 'eye', 'ivf', 'pediatric', 'owner', 'founder', 'director'],
      },
      {
        id: 'dd-reception-leakage',
        vertical: 'doctor-diary',
        label: 'Reception Bottleneck & Missed Follow-Ups',
        persuasion_dimension: 'opportunity_cost',
        target_persona: 'Multi-doctor clinic / OPD Administrator',
        blind_spot_hypothesis: 'Relying on manual reception queues and memory for follow-ups quietly leaks repeat visits during busy OPD hours.',
        why_now_trigger: 'Patients expect instant slot clarity, waiting-room status, and automated follow-up reminders.',
        cost_of_inaction: 'Crowded waiting rooms, frustrated patients, and preventable no-shows.',
        safe_framing_rule: 'Ask how follow-ups and peak-hour queues are handled without claiming they lose X% of patients.',
        proof_of_product_cta: 'Show Live Waiting-Room TV Queue + automated follow-up reminders configured for their clinic.',
        likely_objection: 'Senior doctors or receptionists won’t adopt complex software.',
        objection_preempt: 'Paper Rx can stay intact; our team sets up the TV queue, QR standees, and Google Maps onboarding.',
        keywords: ['doctor', 'dr', 'hospital', 'opd', 'physician', 'surgeon', 'medical', 'healthcare'],
      },
    ],
  },

  'eudr-compliance': {
    id: 'eudr-compliance',
    name: 'EUDR Compliance — EU Market Access Protection Engine',
    buyer_fears: [
      'Frozen EU buyer payments or rejected shipments because supplier plots lack Dec-2020-verified GeoJSON polygons',
      'False deforestation alerts on Indian shade-grown coffee/agroforestry wrongly blocking clean lots',
      'Re-doing farm verification manually for every shipment instead of reusing a canonical verified plot registry',
    ],
    economic_leaks: [
      'Last-minute scramble costs with consultants and rejected container penalties when EU buyers request DDS proof',
      'Lost European buyer contracts to competitors who deliver clean Buyer Compliance Passports first',
    ],
    evidence_requirements: [
      'NEVER assume an agri/coffee business exports to the EU — verify EU destination exposure first',
      'Verify commodity coverage (coffee, cocoa, timber/wood, rubber, palm oil, soy, cattle)',
    ],
    never_fabricate: [
      'Never tell an exporter they are non-compliant or will be banned',
      'Do NOT promise direct live EU TRACES-NT submission unless their EU entity provides TRACES credentials',
    ],
    triggers: [
      {
        id: 'eudr-dec2026-deadline',
        vertical: 'eudr-compliance',
        title: 'EUDR Reg. (EU) 2025/2650: Dec 30, 2026 (€2.67B India-EU trade) — Low-Risk Waives ZERO Data',
        summary: 'EU importer size sets the deadline (30 Dec 2026 for medium/large buyers & EUTR timber; 30 Jun 2027 only for non-EUTR micro/small). Even with India rated low risk (Reg. 2025/1093), 6-decimal coords, >4 ha polygons, Dec 2020 proof & 5-yr vaults stay mandatory.',
        effective_date: '2026-12-30',
        source_url: 'https://taxnews.ey.com/news/2026-0237-eu-deforestation-regulation-application-postponed-to-30-december-2026',
        safe_framing_rule: 'Verify EU buyer exposure first; never claim an exporter is non-compliant.',
        persuasion_dimension: 'regulatory_urgency',
      },
    ],
    angles: [
      {
        id: 'eudr-market-access',
        vertical: 'eudr-compliance',
        label: 'Protect EU Buyer Contracts & Shipments',
        persuasion_dimension: 'regulatory_urgency',
        target_persona: 'Commodity Exporter / Export Director / ESG Compliance Lead',
        blind_spot_hypothesis: 'Strong commercial relationships with EU buyers don’t automatically pass EUDR — missing reusable plot-level GeoJSON evidence can hold up a shipment.',
        why_now_trigger: 'Mandatory EUDR application hits Dec 30, 2026 (large/medium operators) and June 30, 2027 (remaining SMEs).',
        cost_of_inaction: 'Delayed shipment clearances, buyer switching risk, and costly last-minute manual polygon collection.',
        safe_framing_rule: 'Verify first whether their shipments go to EU buyers; never assert non-compliance.',
        proof_of_product_cta: 'Complimentary 5-plot live Sentinel-2 + SAR satellite check + sample EU Buyer Compliance Passport.',
        likely_objection: 'Can it submit directly into EU TRACES NT?',
        objection_preempt: 'SOAP 1.1 bridge is built for EU entities with TRACES credentials; otherwise hand your EU importer a shareable Buyer Passport with validated XML/GeoJSON.',
        keywords: ['export', 'exporter', 'eu', 'europe', 'coffee', 'cocoa', 'timber', 'wood', 'rubber', 'soy', 'palm', 'traceability', 'eudr', 'esg'],
      },
      {
        id: 'eudr-shade-coffee',
        vertical: 'eudr-compliance',
        label: 'Shade-Grown Agroforestry False-Positive Protection',
        persuasion_dimension: 'risk_exposure',
        target_persona: 'Indian Coffee / Plantation Exporter / Curing Works',
        blind_spot_hypothesis: 'Generic satellite checks can wrongly flag shade-grown Indian coffee canopy as deforestation risk against the Dec 31, 2020 baseline.',
        why_now_trigger: 'EU buyers run automated screening — disputing a false alert mid-shipment delays contracts and payment.',
        cost_of_inaction: 'Good coffee lots getting held back unnecessarily due to noisy satellite evidence.',
        safe_framing_rule: 'Position Sentinel-2 + Sentinel-1 SAR agroforestry check as pre-shipment verification.',
        proof_of_product_cta: 'Run a free 5-plot satellite check on one real estate/smallholder lane.',
        likely_objection: 'We already collected GPS points on paper/Excel.',
        objection_preempt: 'We convert existing records into reusable canonical GeoJSON polygons + 5-year Article 12 audit vault.',
        keywords: ['coffee', 'arabica', 'robusta', 'wayanad', 'coorg', 'chikmagalur', 'curing', 'plantation', 'agroforestry'],
      },
    ],
  },

  investment: {
    id: 'investment',
    name: 'NatureXpress Pre-Seed Investment Intelligence',
    buyer_fears: [
      'Backing slide-deck founders who burn cash before building real working software',
      'Funding low-ARPU SMB tools trapped in high-churn ₹999/mo economics',
    ],
    economic_leaks: [],
    evidence_requirements: [
      'Only reference verified investor stage/sector mandate if present in supplied profile/notes',
      'NEVER pitch investors like SaaS customers (no demo/trial/pricing pitch)',
    ],
    never_fabricate: [
      'NEVER invent MRR, ARR, LOIs, customer counts, or valuation milestones',
      'NEVER invent investor cheque sizes or portfolio conflicts',
    ],
    triggers: [
      {
        id: 'inv-preseed-open',
        vertical: 'investment',
        title: 'NatureXpress ₹10L / 10% Pre-Seed Round Open (3 Production SaaS Apps Built)',
        summary: 'All three vertical SaaS codebases (EUDR Compliance, TaxoBrain, Doctor Diary) are production-built and monetizing via high-ACV custom-branded managed SaaS.',
        effective_date: null,
        source_url: null,
        safe_framing_rule: 'Peer-level founder note verifying thesis fit first; transparent and product-demo led.',
        persuasion_dimension: 'desired_future',
      },
    ],
    angles: [
      {
        id: 'inv-thesis-fit',
        vertical: 'investment',
        label: '3 Built Vertical SaaS Codebases · High-ACV Model',
        persuasion_dimension: 'desired_future',
        target_persona: 'Angel Investor / Micro-VC / Strategic SaaS Operator',
        blind_spot_hypothesis: 'Most pre-seed vertical SaaS pitches sell mockups and low-ARPU churn; NatureXpress already shipped 3 production codebases monetized via custom-branded managed deployments.',
        why_now_trigger: 'Open ₹10L pre-seed round (10% equity) with live 3-product walkthrough ready immediately.',
        cost_of_inaction: 'Check whether India-built B2B vertical SaaS matches their current thesis before sharing materials.',
        safe_framing_rule: 'Lead with thesis verification and product execution — never fabricate revenue or user metrics.',
        proof_of_product_cta: '15-minute live 3-product founder walkthrough (only if thesis aligns).',
        likely_objection: 'Show me traction / MRR first.',
        objection_preempt: 'Be direct and honest: share current real status and walk through the 3 live production products + high-ACV white-label unit economics.',
        keywords: ['investor', 'angel', 'vc', 'venture', 'seed', 'fund', 'capital', 'incubator', 'accelerator'],
      },
    ],
  },
};

export function resolveVerticalEngineId(
  score: OpportunityScoreRecord | null,
  contact: ContactRecord,
): VerticalEngineId {
  if (score?.recommended_motion === 'investment' || contact.is_investor) {
    return 'investment';
  }
  const prod = (score?.recommended_product || '').toLowerCase();
  if (prod.includes('taxobrain')) return 'taxobrain';
  if (prod.includes('doctor')) return 'doctor-diary';
  if (prod.includes('eudr')) return 'eudr-compliance';

  const hay = [
    contact.current_designation,
    contact.company_name,
    contact.industry,
    contact.professional_background,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/\b(chartered accountant|ca firm|gst|icai|tax audit|statutory audit)\b/.test(hay)) return 'taxobrain';
  if (/\b(doctor|clinic|polyclinic|hospital|dental|physician|mbbs)\b/.test(hay)) return 'doctor-diary';
  if (/\b(eudr|deforestation|coffee export|cocoa export|timber export|commodity exporter)\b/.test(hay)) {
    return 'eudr-compliance';
  }
  if (/\b(angel investor|seed fund|venture capital|micro vc|family office)\b/.test(hay)) return 'investment';
  return 'general';
}

export function selectVerticalAngle(
  vertical: VerticalEngineId,
  contact: ContactRecord,
): VerticalAngle | null {
  if (vertical === 'general') return null;
  const spec = VERTICAL_ENGINES[vertical];
  const hay = [
    contact.current_designation,
    contact.company_name,
    contact.industry,
    contact.professional_background,
    contact.relevant_experience,
    contact.existing_conversation_notes,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  let best = spec.angles[0];
  let bestHits = -1;
  for (const angle of spec.angles) {
    const hits = angle.keywords.reduce((count, kw) => {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return count + (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(hay) ? 1 : 0);
    }, 0);
    if (hits > bestHits) {
      bestHits = hits;
      best = angle;
    }
  }
  return best;
}

export function buildBaselineConversionStrategy(
  contact: ContactRecord,
  score: OpportunityScoreRecord | null,
): ConversionStrategy {
  const vertical = resolveVerticalEngineId(score, contact);
  const angle = selectVerticalAngle(vertical, contact);

  const evidenceUsed = [
    contact.current_designation ? `Role: ${contact.current_designation}` : null,
    contact.company_name ? `Company: ${contact.company_name}` : null,
    contact.location ? `Location: ${contact.location}` : null,
    contact.industry ? `Industry: ${contact.industry}` : null,
    contact.relevant_experience ? `Verified experience snippet present` : null,
  ].filter((x): x is string => Boolean(x));

  const hasVerifiedBase = Boolean(contact.current_designation && contact.company_name);
  const evidenceTier: EvidenceTier =
    evidenceUsed.length >= 3 && hasVerifiedBase
      ? 'evidence_backed_inference'
      : evidenceUsed.length >= 1
        ? 'unverified_hypothesis'
        : 'unknown';

  const unknowns: string[] = [];
  if (vertical === 'taxobrain') {
    unknowns.push('Confirm Partner/Owner authority vs employed CA role');
    unknowns.push('Verify client count, GSTR-2B workflow, and current software stack');
  } else if (vertical === 'doctor-diary') {
    unknowns.push('Confirm clinic ownership vs salaried hospital role');
    unknowns.push('Check live website/Google reviews and whether repeat patients book via aggregators');
  } else if (vertical === 'eudr-compliance') {
    unknowns.push('Verify actual EU export destination exposure & regulated commodity volume');
    unknowns.push('Check how many supplying farms have reusable GeoJSON polygons');
  } else if (vertical === 'investment') {
    unknowns.push('Verify current stage mandate, sector focus, and cheque size');
  } else {
    unknowns.push('Verify decision-making role and active business priority before pitching');
  }

  if (!angle) {
    return {
      vertical: 'general',
      angle_id: 'general-discovery',
      angle_label: 'Context Verification First',
      persuasion_dimension: 'status_quo_cost',
      problem_hypothesis: 'Insufficient vertical evidence to assert a specific blind spot yet.',
      evidence_tier: 'unknown',
      evidence_used: evidenceUsed,
      unknowns_to_verify: unknowns,
      why_now_trigger: 'No verified external trigger identified.',
      cost_of_inaction_framing: 'Do not invent urgency without role/business verification.',
      likely_objection: 'Relevance unclear until overlap is verified.',
      recommended_cta: 'Ask one short qualifying question before proposing any product.',
      next_best_action: 'Enrich company/role via public website or LinkedIn paste before outreach.',
    };
  }

  return {
    vertical,
    angle_id: angle.id,
    angle_label: angle.label,
    persuasion_dimension: angle.persuasion_dimension,
    problem_hypothesis: angle.blind_spot_hypothesis,
    evidence_tier: evidenceTier,
    evidence_used: evidenceUsed,
    unknowns_to_verify: unknowns,
    why_now_trigger: angle.why_now_trigger,
    cost_of_inaction_framing: angle.cost_of_inaction,
    likely_objection: angle.likely_objection,
    recommended_cta: angle.proof_of_product_cta,
    next_best_action: `Verify unknowns first, then open with "${angle.label}" (${PERSUASION_DIMENSION_LABELS[angle.persuasion_dimension]}).`,
  };
}

export function buildBaselineChannelDrafts(params: {
  contact: ContactRecord;
  strategy: ConversionStrategy;
  linkedinMessage: string;
  language: 'en' | 'hinglish';
  signature: string;
}): ChannelDrafts {
  const firstName = getSalutationFirstName(params.contact.full_name, params.contact.first_name);
  const company = params.contact.company_name?.trim();
  const sig = params.signature || 'Founder, NatureXpress';

  if (params.strategy.vertical === 'taxobrain') {
    return {
      linkedin_manual: params.linkedinMessage,
      whatsapp:
        params.language === 'hinglish'
          ? `Hi ${firstName}, brief question — ${company ? `${company} jaise practices` : 'growing CA practices'} mein sabse zyada fee/time leak GSTR-2B/3CD docs WhatsApp par chase karne aur payment clear hone se pehle deliverables bhejne se hota hai. Aapke firm mein yeh abhi kaise control hota hai? — ${sig}`
          : `Hi ${firstName}, quick question — in growing CA practices${company ? ` like ${company}` : ''}, the two quietest leaks are chasing GSTR-2B/3CD docs on WhatsApp across staff and sending signed deliverables before fees clear. How are you controlling both today? — ${sig}`,
      email: `Subject: Quick question on ${company ? `${company} ` : ''}client sign-off & fee-release control\n\nHi ${firstName},\n\n${params.strategy.problem_hypothesis}\n\nOn TaxoBrain, CA firms run a dedicated firm-branded portal with GSTR-2B / 3CD workpapers, local Tally sync, and a Pay-to-Release gate (holds final deliverables until you verify UPI/NEFT payment).\n\nWorth a 10-minute live preview under ${company || 'your firm'}'s name?\n\nBest,\n${sig}`,
      call: `OPENER: "Hi ${firstName}, quick 30-second question — I work with CA practices on two quiet leaks: staff follow-ups for GSTR-2B/3CD and sending signed reports before fees clear."\nVERIFY: "Are you handling partner sign-off across multiple staff today?"\nCTA: "Can I show you a 10-minute live portal under ${company || 'your firm'}'s name this week?"\nOBJECTION (${params.strategy.likely_objection}): Keep direct UPI/NEFT to firm bank — we only gate the download.`,
    };
  }

  if (params.strategy.vertical === 'doctor-diary') {
    return {
      linkedin_manual: params.linkedinMessage,
      whatsapp:
        params.language === 'hinglish'
          ? `Hi Dr. ${firstName}, quick check — jab patients ${company || 'clinic'} ke liye online search karte hain, agar apna 0%-commission booking link aur automated follow-up loop nahi hota toh aggregators repeat patients own kar lete hain. Abhi repeat bookings direct aati hain ya walk-in/aggregators se? — ${sig}`
          : `Hi Dr. ${firstName}, quick question — when patients compare clinics online, without your own 0%-commission booking link and follow-up loop, aggregators end up owning repeat visits. Are most of your repeat bookings coming direct today? — ${sig}`,
      email: `Subject: Owning repeat patients at ${company || 'your clinic'} (0% commission)\n\nHi Dr. ${firstName},\n\n${params.strategy.problem_hypothesis}\n\nDoctor Diary gives clinics their own branded booking PWA, live TV queue, QR standees, and automated follow-ups with 0% patient commission — managed end-to-end by our team.\n\nOpen to a 10-minute preview using ${company || 'your clinic'}'s name?\n\nBest,\n${sig}`,
      call: `OPENER: "Hi Dr. ${firstName}, quick question — are most of your repeat patients booking direct with your clinic or finding you via aggregator apps?"\nVERIFY: "Do you own/manage the clinic schedule directly?"\nCTA: "Happy to show a 10-minute branded clinic preview with TV queue & QR kit."`,
    };
  }

  if (params.strategy.vertical === 'eudr-compliance') {
    return {
      linkedin_manual: params.linkedinMessage,
      whatsapp: `Hi ${firstName}, quick check — do any of ${company ? `${company}'s` : 'your'} current shipments go to EU buyers? Ahead of Dec 30, 2026 EUDR deadlines, we're offering a complimentary 5-plot Sentinel-2 + SAR satellite check so exporters see traceability gaps before a shipment stalls. Relevant for your lanes? — ${sig}`,
      email: `Subject: EU shipment readiness — free 5-plot EUDR satellite check\n\nHi ${firstName},\n\n${params.strategy.problem_hypothesis}\n\nWith mandatory EUDR application hitting Dec 30, 2026 (large/medium operators; June 30, 2027 SMEs), our platform pairs Sentinel-2 + Sentinel-1 SAR agroforestry checks against the Dec 2020 baseline with a shareable EU Buyer Compliance Passport.\n\nWould a complimentary 5-plot satellite check on one real lane be useful?\n\nBest,\n${sig}`,
      call: `OPENER: "Hi ${firstName}, quick question — do any of your regulated commodity shipments currently go into the EU?"\nVERIFY: "Which commodities and roughly how many supplier plots?"\nCTA: "Let's run a free 5-plot satellite check on one lane so you see where gaps sit before a buyer asks."`,
    };
  }

  return {
    linkedin_manual: params.linkedinMessage,
    whatsapp: params.linkedinMessage,
    email: `Subject: Quick note from ${sig}\n\nHi ${firstName},\n\n${params.linkedinMessage}\n\nBest,\n${sig}`,
    call: `OPENER: "Hi ${firstName}, reaching out briefly from NatureXpress."\nOBJECTIVE: "${params.strategy.next_best_action}"\nCTA: "${params.strategy.recommended_cta}"`,
  };
}

export function formatReplyLearningMemoryBlock(params: {
  vertical: VerticalEngineId;
  rows: Array<{
    angle_id: string;
    persuasion_dimension: string;
    product_id: string | null;
    sent: number;
    replies: number;
    positive_replies: number;
    meetings: number;
    converted: number;
    positive_reply_rate_pct: number;
  }>;
}): string {
  if (params.vertical === 'general' || params.rows.length === 0) {
    return '';
  }
  const relevant = params.rows
    .filter((r) => {
      if (r.angle_id === 'legacy-untagged') return false;
      if (params.vertical === 'investment') return r.product_id === 'investment-partnerships' || r.angle_id.startsWith('inv-');
      if (params.vertical === 'taxobrain') return r.product_id === 'taxobrain' || r.angle_id.startsWith('tb-');
      if (params.vertical === 'doctor-diary') return r.product_id === 'doctor-diary' || r.angle_id.startsWith('dd-');
      if (params.vertical === 'eudr-compliance') return r.product_id === 'eudr-compliance' || r.angle_id.startsWith('eudr-');
      return false;
    })
    .filter((r) => r.sent > 0)
    .slice(0, 5);

  if (relevant.length === 0) return '';
  return [
    `LIVE REPLY-LEARNING MEMORY (STRICTLY ${params.vertical.toUpperCase()} ONLY — from real sent outcomes):`,
    ...relevant.map(
      (r) =>
        `  - angle="${r.angle_id}" (${r.persuasion_dimension}): ${r.sent} sent -> ${r.replies} replies, ${r.positive_replies} positive (${r.positive_reply_rate_pct}%), ${r.meetings} meetings, ${r.converted} paid`,
    ),
    'Prioritize angles with stronger real positive reply/meeting rates when sample size supports it.',
  ].join('\n');
}

export function getVerticalIntelligencePromptBlock(vertical: VerticalEngineId): string {
  if (vertical === 'general') {
    return `${CROCODILE_VOICE_DNA}\n\nVERTICAL INTELLIGENCE: Insufficient vertical match. Verify role/company/business model first. Do NOT invent urgency or blind spots.`;
  }
  const spec = VERTICAL_ENGINES[vertical];
  return [
    CROCODILE_VOICE_DNA,
    '',
    `STRICTLY SEGREGATED VERTICAL ENGINE: ${spec.name}`,
    `REAL BUYER FEARS (use evidence & nuance — NEVER fabricated fear):`,
    ...spec.buyer_fears.map((f) => `  - ${f}`),
    `REAL ECONOMIC LEAKS:`,
    ...spec.economic_leaks.map((l) => `  - ${l}`),
    `VERIFIED 2026 TRIGGERS:`,
    ...spec.triggers.map(
      (t) =>
        `  - [${t.persuasion_dimension}] ${t.title}: ${t.summary}${t.source_url ? ` (Source: ${t.source_url})` : ''} (Rule: ${t.safe_framing_rule})`,
    ),
    `AVAILABLE ANGLES (pick the single sharpest one for this exact contact):`,
    ...spec.angles.map(
      (a) =>
        `  - angle_id="${a.id}" | ${a.label} (${a.persuasion_dimension}) | Blind Spot: ${a.blind_spot_hypothesis} | CTA: ${a.proof_of_product_cta} | Objection: ${a.likely_objection}`,
    ),
    `EVIDENCE RULES:`,
    ...spec.evidence_requirements.map((e) => `  - ${e}`),
    `NEVER FABRICATE:`,
    ...spec.never_fabricate.map((n) => `  - ${n}`),
  ].join('\n');
}
