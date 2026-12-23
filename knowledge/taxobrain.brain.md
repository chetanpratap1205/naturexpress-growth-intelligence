# Product Brain — TaxoBrain (`ca.naturexpress.in`)
Verified directly from `G:\CA-firm` on 2026-12-23.

## 1. One-Line Truth
White-label **CA Practice Operating System & Client Collaboration Portal** (Next.js 15, PWA-installable) covering GST, Tax Audit 3CD, Schedule III, Bank Audit, DSC Vault, Billing/WIP, Pay-to-Release, Tally Connector, and WhatsApp — deployed under **each CA firm's own brand and domain**, fully managed by NatureXpress.

## 2. Built & Working Features (Code-Verified)
- **Partner Cockpit & Client Collaboration PWA:** Installable Android/iOS/desktop PWA, live filing progress, acknowledgement downloads, confidential document vault, banker loan packs, plain-English client prompts.
- **GST Suite:** GSTR-1, GSTR-2B vs Books reconciliation, HSN, IMS, Rule 42-43, Annual Audit, vendor notice/webhook, offline Mod-36 GSTIN checksum validation (+ optional `gstinapi.in` live lookup).
- **Tax Audit & Statutory Audit:** Form 3CD Clause 22 (MSME), Clause 34 (TDS), Clause 44; Statutory Audit assembly line; ICAI Peer Review / SQC1 governance.
- **Schedule III & ITR:** Trial balance, ratios, CARO 2020, bank reconciliation, Form 10-IEA, ITR CompuTax export, AIS cross-reconciler & notice defense workspace.
- **Bank Audit Suite:** Concurrent audit, IRAC/NPA, LFAR master engine, Ghosh-Jilani EWS, revenue leakage engine.
- **Billing, WIP & Pay-to-Release Gatekeeper:** Client fee invoicing, UPI QR + UTR verification workflow, **Pay-to-Release control** (locks certified deliverables until fee is cleared), pure-agent imprest, MSME recovery.
- **Windows Tally Connector (`windows-tally-connector/`):** Local Windows agent syncing Tally data to cloud webhook.
- **DSC Custody Register & Notice Center:** Digital signature tracking + scrutiny tracking.
- **WhatsApp Cloud API v21.0:** Verified HMAC-SHA256 webhook + `wa.me` deep links + dunning alerts.
- **White-Label Branding API:** `/api/practice/branding` and `src/lib/config/branding.ts`.

## 3. NOT Built / Do NOT Promise (Verified from `INTEGRATION_STATUS.md` & `PRODUCTION_READINESS_AUDIT.md`)
- **NO live GSTN / ITBA / MCA V3 portal auto-filing yet:** `POST /api/portal-sync` returns `503 PORTAL_GATEWAY_NOT_CONFIGURED` (requires licensed GSP/ERI/MCA V3 credentials).
- **NO automated payment gateway webhook inside TaxoBrain yet:** Uses **UPI QR + manual partner UTR verification** (not auto-reconciled Razorpay).
- **Multi-tenant hardening required before shared SaaS onboarding:** Per `PRODUCTION_READINESS_AUDIT.md` (Nov 29, 2026), **deploy dedicated single-firm isolated instances** (which matches our White-Label USP!) and encrypt stored portal credentials (C1) + replace default firm branding before onboarding paying CA firms with live credentials.
- Never promise automatic e-filing to government portals without licensed GSP/ERI add-on.

## 4. Recommended Managed White-Label Pricing (Own Brand, Run by Us)
*(No fixed public pricing exists in `G:\CA-firm` yet — set clean enterprise white-label bands!)*
- **Dedicated Branded CA Firm Deployment (logo, domain, PWA, client portal, Tally connector setup, managed cloud):**
  - **One-Time Setup & Branding:** ₹75,000 – ₹1,25,000
  - **Annual Managed Retainer:** ₹1,20,000 – ₹2,40,000/year (based on staff seats & client volume)
- **Dec 31 Founding Firm Offer (for fast year-end closing):** **₹1,00,000 – ₹1,50,000 all-in Year 1** (branding + onboarding + Tally connector setup + 12 months managed hosting, paid upfront / GST invoice).
- **Technology Transfer / Source Buyout:** Separate contract (₹12L–₹30L+).

## 5. Ideal Buyers vs Non-Buyers
- **Best Buyers:** Managing Partners / FCA Partners of **5–50 member CA firms** handling GST, Tax Audit 3CD, Bank Audit, and recurring SME retainers who want **their own firm-branded client app** (not a generic third-party tool) and better **fee realization via Pay-to-Release**.
- **Low-Priority / Non-Buyers:** Articles/associates/interns without purchase authority, or solo CAs looking only for a ₹500/mo Excel replacement.

## 6. Top Honest Objection Answers
- *"Does it auto-file directly to GSTN/Income Tax portals?"* → "We keep the filing cockpit, reconciliations, notices, 3CD workpapers, client vault, and billing completely organized under your brand. Direct portal API submission requires licensed GSP/ERI integration and is scoped separately."
- *"What about Tally?"* → "We include a Windows Tally Connector agent that bridges local Tally data into your firm's private cloud portal."
- *"Is client data shared with other CA firms?"* → "No — our white-label model gives your firm a **dedicated branded deployment** under your own domain, managed by our team."
- *"How do we stop clients from delaying fees after receiving signed reports?"* → "The built-in **Pay-to-Release Gatekeeper** holds certified downloads until UPI/NEFT payment is verified by a partner."

## 7. Real Proof Rules
- NEVER disclose internal customer counts or claim "zero" or "hundreds of firms". Never invent case studies. Lead with a **10-minute live branded preview** using the firm's name/workflow.

## Verified 2026 Buyer Psychology & Urgency Memory (Segregated — TaxoBrain ONLY)
- **Scale math:** A 6-partner firm (~420 clients) manages ~7,000+ statutory tasks/month; an 80-client GST practice (~2.5 GSTINs/client) handles 200+ portal logins/month and 8,000–40,000 ITC line items.
- **Automated notice trigger:** Invoice-number formatting variances (`INV-001` vs `INV/001`) or GSTR-2B/IMS excess ITC claims trigger automated **DRC-01C** notices.
- **Dual-regime complexity (2026):** Transitioning events from 1 Apr 2026 toward **Income-tax Act, 2025** while closing AY 2026-27 under 1961 forms.
- **Tax Audit 3CD sharp hooks:**
  - **Clause 22 / Sec 43B(h):** Vendor Udyam verification (Micro/Small vs Medium) + 15/45-day MSMED Act Sec 15 payment limits + Sec 23 interest.
  - **Clause 34 (TDS/TCS):** 1:1 audit-trail reconciliation across books, TRACES, Form 26AS/AIS — variances auto-flagged u/s 143(1).
- **Economic leak:** Practices leak **10–20% fee income** through unbilled WIP, out-of-scope favours, and 60–90+ day receivables.
- **Why they pay (vs free ICAI PMS `bs.icai.org/pms-2/`):** Single-screen partner visibility, Tally sync, automated document/fee chasing, and **Pay-to-Release** deliverable gating.
- **Sources:**
  - https://www.terra-insight.com/insights/ca-firm-workflow-automation-india/ (12 Jun 2026)
  - https://www.terra-insight.com/insights/ca-firm-gst-reconciliation-tool-india/ (17 Apr 2026)
  - https://www.taxmann.com/post/blog/clause-22-of-form-3cd-and-section-43bh (updated 17 Dec 2026)
  - https://www.pgtandassociates.com/post/clause-34-tax-audit-report-ay-2026-27 (updated 30 Oct 2026)
  - https://www.erpca.com/solutions/zero-unbilled-wip/
  - https://bs.icai.org/pms-2/
