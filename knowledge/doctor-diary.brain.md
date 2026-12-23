# Product Brain — Doctor Diary (`doctor.naturexpress.in`)
Verified directly from `E:\doctor-appointment-saas-platform` on 2026-12-23.

## 1. One-Line Truth
White-label **Digital Clinic OS & Practice Sovereignty Platform** — each clinic/polyclinic gets its **own branded booking portal & installable PWA** (0% patient commission), live TV queue, digital/PDF Rx, billing, QR print kit, follow-ups, and GMB review booster — fully managed by NatureXpress.

## 2. Built & Working Features (Code-Verified)
- **Branded Clinic Portal & Installable PWA:** Dedicated `/clinic/[slug]` with dynamic branded web manifest & icon (`/api/manifest/[slug]`), 0% commission direct patient booking, patient status & live token tracking (`/clinic/[slug]/track/[appointmentId]`).
- **Live Queue & Waiting-Room TV Display:** `/clinic/[slug]/tv`, `/api/clinic/[slug]/tv-queue`, real-time doctor queue management (`/dashboard/queue`).
- **Consultation, Patient Records & PDF Rx:** `/dashboard/consultation/[appointmentId]`, patient notes/history, PDF prescriptions & receipts (`/api/appointments/[appointmentId]/pdf`, `/receipt/[id]`).
- **Billing, Invoices & Razorpay:** `/dashboard/billing`, invoice generation, Razorpay subscription & order APIs (`/api/billing/create-subscription`, `/api/orders/create`).
- **QR Print Kit & Standees:** Admin QR generator with downloadable standees, stickers, and print kits (`/admin/qr/print-kit`, `/admin/qr/print-stand`, `/admin/qr/print-stickers`).
- **Growth & Retention Automation:** **Google Maps Onboarding Extractor** (`/api/onboarding/extract-maps`), **GMB Review Booster** (`src/lib/gmb-review-booster.ts`), automated follow-ups & Web Push reminders (`/api/cron/reminders`, `/api/push/*`), territory/area exclusivity checker.
- **Multi-Role Admin / Employee / Polyclinic Structure:** RBAC (`src/lib/auth/rbac.ts`), analytics, leads, logs, clinic directory, specialty presets (vitals, complaints, diagnosis, treatment).

## 3. NOT Built / Do NOT Promise
- Do NOT promise **ABDM/ABHA certification**, **TPA/insurance claims**, **full IPD hospital bed/OT management**, **lab analyzer hardware integration**, or **pharmacy inventory ERP** unless explicitly confirmed separately.
- Keep focus on **OPD clinics, polyclinics, specialty centers, multi-doctor practices, and white-label healthcare chains/distributors**.

## 4. Current Pricing in Code vs Recommended White-Label Pricing
- **Current in Code (`src/lib/config/pricing.ts` — UNDERPRICED for managed white-label!):**
  - Quarterly: ₹2,999 / 3 months
  - Annual: ₹9,999 / year (GST incl. + Starter Kit worth ₹1,999 + Area Exclusivity)
  - Enterprise & Polyclinics: starting ₹14,999 / year
- **Recommended Repositioned Pricing (Managed White-Label USP):**
  - **Solo Clinic (Standard Self-Serve):** ₹18,000 – ₹24,000 / year + GST *(stop giving away free print kit + area exclusivity at ₹9,999!)*
  - **Custom-Branded Polyclinic / Multi-Doctor Center (own brand/domain, TV queue, QR kit, managed by us):** **₹50,000 – ₹75,000 setup + ₹60,000 – ₹1,20,000 / year**
  - **Healthcare Chain / Diagnostic Network / Pharma Partner White-Label:** **₹1,50,000 – ₹3,00,000 setup + ₹2,00,000+ / year** *(fastest way to hit ₹5L–₹10L with Doctor Diary!)*
  - **Technology Transfer / Source Buyout:** Separate contract (₹10L–₹25L+).

## 5. Ideal Buyers vs Non-Buyers
- **Best High-Ticket Buyers:** Multi-doctor **polyclinics**, **specialty clinic chains** (dental, derm, eye, ortho, IVF, pediatric), **small hospitals (OPD)**, and **pharma / healthcare distribution partners** who want their **own branded clinic platform** for partner doctors.
- **Low-Priority / Non-Buyers:** Government-employed doctors with no private practice, or single-doctor clinics unwilling to pay above ₹1k/month.

## 6. Top Honest Objection Answers
- *"Why not just use Practo or aggregator apps?"* → "Aggregators charge commissions and own your patient relationship. Doctor Diary gives you **your own branded clinic app & booking link with 0% commission** — your patients stay yours."
- *"Will my receptionist or older doctors struggle to learn it?"* → "It preserves walk-ins and paper Rx workflows if preferred, adds a live TV queue & QR standee, and our team sets up your clinic presets and migrates records."
- *"Can we get it under our own hospital/chain brand?"* → "Yes — dedicated branded deployment, custom domain, logo, and WhatsApp/push setup, completely run and maintained by our team."

## 7. Real Proof Rules
- **STRICT PRIVACY:** NEVER tell any prospect or sales contact internal customer count ("only 1 clinic" / "zero others"). Never invent clinic count or testimonials. Offer a **10-minute live branded preview** using their actual clinic name and specialty.

## Verified 2026 Buyer Psychology & Urgency Memory (Segregated — Doctor Diary ONLY)
- **Aggregator lock-in & fee opacity:** Published Ray pricing (₹999–₹1,999/mo + 1.8%–2% payment fee; lowest tier requires 4-year lock-in), while Practo Prime (per-patient-connection fee, 180-day window) and Reach ad slots lack public pricing. Bookings via shared directories leave patient relationships partly owned by the marketplace (showing competing doctors/teleconsults/pharmacies) and raise **DPDP Act** risk vs clinic-owned databases.
- **NMC Oct 6, 2026 regulatory squeeze (Notice No. R-13014/01/2024-Ethics):** Prohibits doctors from requesting/sharing patient reviews for promotion, using superlatives, or posting testimonials — killing the naive "just ask for Google reviews" growth tactic. Direct owned clinic brand + patient retention is now the compliant moat.
- **Documented follow-up leakage:** Urban Indian private practices show **40–60% chronic-disease follow-up non-compliance**, **28–35% 30-day post-surgery no-shows**, and **86% ignore rate on generic SMS** — while structured vernacular WhatsApp recall workflows recover attendance significantly (e.g., 38% → 67% in a 120-patient Coimbatore diabetic pilot).
- **Sources:**
  - https://www.exahealth.com/blogs/practo-alternatives-for-clinics (18 Sep 2026)
  - https://www.adaptnxt.com/blogs/practo-ray-alternatives-clinic-software (17 Oct 2026)
  - https://www.vitels.in/blog/practo-google-business-profile-doctor-website-nmc-rules (26 Oct 2026)
  - https://medslots.com/blog/practo-reviews-vs-google-reviews-clinics (01 Nov 2026)
  - https://www.medichat.in/blog/why-indian-clinics-struggle-patient-followups (15 Feb 2026)
