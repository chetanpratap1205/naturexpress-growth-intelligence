# Product Brain — EUDR Compliance (`eudr.naturexpress.in`)
Verified directly from `G:\naturexpress-production` on 2026-12-23.

## 1. One-Line Truth
EU Deforestation Regulation (2023/1115) traceability, satellite verification, and EU Buyer Compliance Passport platform — also deployable as a **custom-branded, NatureXpress-managed instance** for exporters, trading houses, and sustainability consultants.

## 2. Built & Working Features (Code-Verified)
- **Satellite Deforestation Verification (`lib/satelliteVerifyCore.ts`):** ESA Copernicus Sentinel-2 (10m optical) + Sentinel-1 SAR radar (cloud-penetration) checking plots against the **Dec 31, 2020** baseline, NDVI/EVI/SAR VH deltas, JRC 2020 risk classification, protected-area overlap flag, and **shade-coffee agroforestry false-positive mitigation**.
- **Farm & Polygon Registry:** GeoJSON/Polygon/MultiPolygon + bulk upload (`/farmers/upload`), canonical plot registry (`/api/plots/canonical`), unique-farm deduplication (reuse verified farms across multiple shipments without double-counting).
- **Field & Supplier Collection:** Offline-capable field capture (`/field-capture`), public **Supplier Portal** (`/supplier-portal`), **Kisan Passport** (`/kisan/[token]`), WhatsApp collection links & webhook (`/api/whatsapp/webhook`).
- **AI OCR Land Record Extractor:** `/api/eudr/ocr-land-record` extracts farm/land record details.
- **Pre-Purchase Risk Check & Port Check:** `/pre-purchase`, `/api/eudr/pre-purchase`, `/api/eudr/port-check`.
- **Shipment, Lot Genealogy & Aggregator Silo:** `/shipments`, `/api/shipments/[id]/lots/genealogy`, `/aggregators` (two-lane segregation).
- **EU Buyer Compliance Passport & DDS Export:** Shareable `/passport/[token]`, Audit Dossier PDF (`jspdf`), Excel export (`xlsx`), DDS XML/GeoJSON generation, 5-year Article 12 audit vault.
- **EU TRACES-NT SOAP 1.1 Client (`lib/tracesSoapClient.ts`):** OASIS WS-Security UsernameToken + PasswordDigest bridge with 25 MB payload limit check.
- **Autonomous Watchtower & Crons:** DDS reminder, farmer health alert, satellite re-verify crons (`/api/cron/*`, `/api/watchtower/sweep`).
- **Payments & Team:** Razorpay + PhonePe services, GST invoice generator, team invitations.

## 3. NOT Built / Do NOT Promise
- **Direct live EU TRACES-NT submission requires client/operator EU credentials** (`TRACES_USERNAME` / `TRACES_WEB_SERVICE_KEY`). Without EU entity credentials, Indian exporters use the **Buyer Handoff Passport / XML / GeoJSON** so their EU-established importer files in TRACES NT.
- **Satellite verification requires active Sentinel Hub credentials** (`SENTINEL_HUB_CLIENT_ID` / `SENTINEL_HUB_CLIENT_SECRET`); never claim legal immunity or government certification.
- Do NOT promise full ERP integration out of the box without scoped setup (only `/api/integrations/erp-import` endpoint exists).

## 4. Current Pricing in Code vs Recommended White-Label Pricing
- **In Code (Shared SaaS — `src/app/pricing/PricingClient.tsx`):**
  - Growth: ₹24,999/quarter (500 unique farms, 1,000 Sentinel-2 checks, 15 shipments, 3 seats)
  - Pro Annual: ₹89,000/year (2,500 unique farms, 5,000 checks, 60 shipments, 5 seats, ₹0 onboarding fee)
  - Enterprise: From ₹3,00,000/year (10,000+ farms, 25,000+ checks, white-label passport)
- **Recommended Managed White-Label USP Pricing (Own Brand, Run by Us):**
  - **Setup & Custom Branding (one-time):** ₹1,50,000 – ₹2,50,000
  - **Managed Annual License:** ₹1,80,000 – ₹3,50,000/year (based on farm & check band)
  - **Dec 31 Urgent Readiness Bundle (for Dec 30 deadline buyers):** ₹1,00,000 – ₹2,50,000 upfront (onboarding + farm polygon check + first EU Buyer Passport & audit dossier + annual SaaS credit)
  - **Technology Transfer / Source Buyout:** Separate enterprise deal (₹15L–₹35L+) — NEVER mix into SaaS pricing.

## 5. Ideal Buyers vs Non-Buyers
- **Best Fast-Cash Buyers:** Large/medium Indian exporters & EU importers (mandatory EUDR application: **Dec 30, 2026**; remaining SMEs: **June 30, 2027**) in **coffee, cocoa, timber/wood, rubber, palm oil, soy, cattle**, plus **curing works, trading houses, and sustainability/ESG consultancies** who want a **white-label compliance portal under their own brand** for their exporter clients!
- **Low-Priority / Non-Buyers:** Domestic-only agri traders with zero EU exposure.

## 6. Top Honest Objection Answers
- *"Can it submit directly to EU TRACES NT?"* → "The SOAP 1.1 bridge is built; if you have an EU entity with TRACES credentials we connect directly. Otherwise we hand your EU importer a shareable Buyer Compliance Passport with validated XML/GeoJSON so they can file cleanly."
- *"What about shade-grown Indian coffee triggering false deforestation alerts?"* → "Our Sentinel-2 + Sentinel-1 SAR pipeline specifically includes agroforestry/shade-coffee false-positive mitigation against the Dec 2020 baseline."
- *"Are we renting a shared tool?"* → "No — we can deploy it under **your own brand and domain**, fully managed and maintained by our team, without the cost of building tech in-house."

## 7. Real Proof Rules
- NEVER invent customer counts, revenue, or EU government endorsement. Offer a **complimentary 5-plot satellite check** or **10-minute live walkthrough** using their own sample coordinates.

## Verified 2026 Buyer Psychology & Urgency Memory (Segregated — EUDR ONLY)
- **Binding deadlines (Reg. (EU) 2025/2650, 19 Dec 2025):**
  - **30 Dec 2026:** Large & medium operators/traders + **EUTR-covered micro/small wood/timber operators** (NO June 2027 extension for medium or timber!).
  - **30 Jun 2027:** Non-EUTR micro/small enterprises.
- **The importer-size trap:** The **EU importer's size sets the deadline**. Indian SME exporters selling to medium/large EU buyers must be data-ready by **30 Dec 2026**. EU-27 imported **€2.67 billion** from India in CY25 on covered lines.
- **"Low-risk" misconception (Reg. (EU) 2025/1093):** India is low risk (1% NCA checks vs 3%/9%), **but it waives ZERO data requirements** — 6-decimal plot coordinates (polygons for >4 ha), post-31 Dec 2020 deforestation-free proof, legality dossiers, and 5-year retention stay mandatory.
- **Commodity bottlenecks:** Coffee (Western Ghats two-tier shade canopy triggers false deforestation flags), Rubber (pooled smallholder latex erases plot GPS), Timber (fragmented workshops + no 2027 extension), Cocoa (smallholder aggregation).
- **Sources:**
  - https://environment.ec.europa.eu/news/groundbreaking-eu-deforestation-law-apply-end-year-2026-12-15_en (15 Dec 2026)
  - https://taxnews.ey.com/news/2026-0237-eu-deforestation-regulation-application-postponed-to-30-december-2026 (20 Jan 2026)
  - https://www.business-standard.com/opinion/columns/european-deforestation-regulations-and-the-future-of-indian-exports-126111801461_1.html (18 Nov 2026)
  - https://tracextech.com/eudr-compliance-challenges-indian-exporters/ (09 Aug 2026)
  - https://seasaw.ai/resources/eudr-deforestation-rules-indian-exporters/ (22 Dec 2026)
