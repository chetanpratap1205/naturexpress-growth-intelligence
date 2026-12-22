# NatureXpress Relationship Intelligence (NRI)

Internal AI relationship intelligence and human-approved revenue platform for **NatureXpress** (`growth.naturexpress.in`).

Supports four focused tracks:
- **Doctor Diary** (`doctor.naturexpress.in`) — clinic management & growth SaaS
- **TaxoBrain** (`ca.naturexpress.in`) — SaaS for Chartered Accountant firms
- **EUDR Compliance** (`eudr.naturexpress.in`) — EU Deforestation Regulation compliance & traceability
- **Investment & Strategic Partnerships** — separate founder-to-investor & ecosystem pipeline

## Safety & Compliance Guarantee
- **No unauthorized LinkedIn scraping** or automated profile extraction.
- **No unattended or bulk automated LinkedIn sending.** Every outreach message requires explicit founder review, manual copy, and manual sending on LinkedIn.
- **Strict data provenance:** Verified/supplied fields are tracked separately from AI-generated inferences. Missing investor mandates, cheque sizes, and EU export status are never fabricated.

## Local Development

1. Copy `.env.example` to `.env.local`.
2. Install dependencies:
   ```bash
   npm install --legacy-peer-deps
   ```
3. Run tests:
   ```bash
   npx vitest run
   ```
4. Start dev server:
   ```bash
   npm run dev
   ```

## Environment Setup (Supabase + Gemini AI)

### Without credentials (Local Workspace Mode)
NRI runs immediately with a persistent local file store (`./.nri-data/store.json`, gitignored) and an explicitly tagged deterministic **Rules Baseline** classifier/drafter so every workflow can be exercised locally.

### With Gemini AI (`@google/genai`)
Add to `.env.local`:
```env
GEMINI_API_KEY=your_server_side_key
NRI_GEMINI_MODEL=gemini-3.5-flash-lite
```
NRI uses the `@google/genai` Interactions API with structured JSON schema output validated by Zod before saving.

### With Supabase PostgreSQL + Auth (RLS)
1. Create a Supabase project.
2. Run [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql) in the Supabase SQL Editor (creates all 13 normalized tables, indexes, triggers, deduplication indexes, and strict per-user RLS policies).
3. Add to `.env.local`:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
   SUPABASE_SERVICE_ROLE_KEY=your_server_only_service_role_key
   ```

## Deployment
Deploy independently to Vercel and attach `growth.naturexpress.in` (leaving `doctor.naturexpress.in`, `ca.naturexpress.in`, and `eudr.naturexpress.in` completely untouched).
