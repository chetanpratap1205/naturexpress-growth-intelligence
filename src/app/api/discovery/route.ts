import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { readLocalStore, writeLocalStore } from '@/lib/db/local-adapter';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import type { ContactRecord, ProductOpportunityName, TargetAccountRecord } from '@/lib/db/types';
import {
  discoverAndSaveTargetAccounts,
  discoverAndSaveViaOpenStreetMap,
  enrichSavedTargetAccount,
  importTargetAccountsFromCsv,
  listLocalTargetAccounts,
  matchAccountAgainstContacts,
  normalizePublicWebsite,
  promoteTargetAccountToContact,
  updateTargetAccount,
} from '@/lib/discovery/service';
import { newId, normalizeCompanyName, nowIso } from '@/lib/utils';

const discoverSchema = z.object({
  mode: z.enum(['osm_discover', 'ai_discover', 'manual', 'csv_import', 'enrich_website', 'promote_to_contact']).default('osm_discover'),
  product: z
    .enum([
      'Doctor Diary',
      'TaxoBrain',
      'EUDR Compliance',
      'Investment',
      'Strategic Partnerships',
    ])
    .optional(),
  industry: z.string().min(2).max(120).optional(),
  geography: z.string().min(2).max(120).optional(),
  business_type: z.string().min(2).max(120).optional(),
  desired_designation: z.string().min(2).max(120).optional(),
  limit: z.number().int().min(1).max(50).optional(),
  // Manual fields
  company_name: z.string().max(160).optional(),
  website: z.string().max(300).optional(),
  public_contact_info: z.string().max(300).optional(),
  source_url: z.string().max(400).optional(),
  notes: z.string().max(500).optional(),
  // CSV import
  csv_text: z.string().max(2_000_000).optional(),
  // Enrichment
  account_id: z.string().max(100).optional(),
});

export async function GET() {
  return withAuth(async (session) => {
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const [acctRes, contactsRes] = await Promise.all([
        fetchAllRows<TargetAccountRecord>(() =>
          supabase.from('target_accounts').select('*').eq('user_id', session.userId).neq('research_status', 'ARCHIVED').order('created_at', { ascending: false }).order('id', { ascending: true }),
        ),
        fetchAllRows<ContactRecord>(() =>
          supabase.from('contacts').select('*').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true }),
        ),
      ]);
      if (acctRes.error && (acctRes.error.code === 'PGRST205' || /does not exist|could not find/i.test(acctRes.error.message))) {
        return NextResponse.json({
          accounts: [],
          migration_required: true,
          migration_file: 'supabase/migrations/003_phase2_automation_discovery.sql',
        });
      }
      const contacts = contactsRes.data;
      const accounts = acctRes.data.map((a) =>
        matchAccountAgainstContacts(a, contacts),
      );
      return NextResponse.json({ accounts, migration_required: false });
    }
    return NextResponse.json({ accounts: listLocalTargetAccounts(session.userId), migration_required: false });
  });
}

export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const body = discoverSchema.parse(await req.json());
    const useSb = isSupabaseConfigured();
    const supabase = useSb ? await createSupabaseServerClient() : null;

    if (body.mode === 'promote_to_contact') {
      if (!body.account_id) {
        return NextResponse.json({ error: 'account_id is required.' }, { status: 400 });
      }
      const promoted = await promoteTargetAccountToContact({
        userId: session.userId,
        accountId: body.account_id,
        supabase,
      });
      return NextResponse.json(promoted, { status: promoted.already_existed ? 200 : 201 });
    }

    if (body.mode === 'enrich_website') {
      if (!body.account_id) {
        return NextResponse.json({ error: 'account_id is required.' }, { status: 400 });
      }
      const enriched = await enrichSavedTargetAccount({
        userId: session.userId,
        accountId: body.account_id,
        supabase,
      });
      return NextResponse.json(enriched);
    }

    if (!body.product || !body.industry || !body.geography || !body.business_type || !body.desired_designation) {
      return NextResponse.json(
        { error: 'product, industry, geography, business_type, and desired_designation are required.' },
        { status: 400 },
      );
    }

    if (body.mode === 'csv_import') {
      if (!body.csv_text?.trim()) {
        return NextResponse.json({ error: 'csv_text is required for CSV import.' }, { status: 400 });
      }
      const imported = await importTargetAccountsFromCsv({
        userId: session.userId,
        csvText: body.csv_text,
        product: body.product as ProductOpportunityName,
        industry: body.industry,
        geography: body.geography,
        businessType: body.business_type,
        desiredDesignation: body.desired_designation,
        supabase,
      });
      return NextResponse.json(imported, { status: 201 });
    }

    if (body.mode === 'osm_discover') {
      const result = await discoverAndSaveViaOpenStreetMap({
        userId: session.userId,
        product: body.product as ProductOpportunityName,
        industry: body.industry,
        geography: body.geography,
        businessType: body.business_type,
        desiredDesignation: body.desired_designation,
        limit: body.limit ?? 20,
        supabase,
      });
      return NextResponse.json(result);
    }

    if (body.mode === 'manual') {
      if (!body.company_name?.trim()) {
        return NextResponse.json({ error: 'company_name is required for manual entry.' }, { status: 400 });
      }
      const ts = nowIso();
      const cleanWebsite = normalizePublicWebsite(body.website);
      const record: TargetAccountRecord = {
        id: newId(),
        user_id: session.userId,
        company_name: body.company_name.trim(),
        normalized_name: normalizeCompanyName(body.company_name),
        product_focus: body.product as ProductOpportunityName,
        industry: body.industry,
        geography: body.geography,
        business_type: body.business_type,
        desired_designation: body.desired_designation,
        website: cleanWebsite,
        public_contact_info: body.public_contact_info?.trim() || null,
        target_roles: [
          {
            role: body.desired_designation,
            rationale: 'User-specified target decision-maker role',
            verification_status: 'unverified',
          },
        ],
        source_type: 'user_supplied',
        source_url: body.source_url?.trim() || null,
        sourced_facts: {
          summary: body.notes?.trim() || null,
          website: cleanWebsite,
          public_contact_info: body.public_contact_info?.trim() || null,
          notes: body.notes?.trim() || null,
        },
        inferred_notes: { fit_rationale: 'Manually added target account.' },
        unverified_gaps: ['Verify decision-maker name and active contact channel'],
        existing_contact_ids: [],
        research_status: 'IDENTIFIED',
        confidence: cleanWebsite && body.public_contact_info?.trim() ? 'High' : cleanWebsite ? 'Medium' : 'Low',
        created_at: ts,
        updated_at: ts,
      };

      if (useSb && supabase) {
        const { data: contactsData } = await fetchAllRows<ContactRecord>(() =>
          supabase.from('contacts').select('*').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true }),
        );
        const matched = matchAccountAgainstContacts(record, contactsData);
        const { error } = await supabase.from('target_accounts').upsert({
          user_id: session.userId,
          company_name: matched.company_name,
          normalized_name: matched.normalized_name,
          product_focus: matched.product_focus,
          industry: matched.industry,
          geography: matched.geography,
          business_type: matched.business_type,
          desired_designation: matched.desired_designation,
          website: matched.website,
          public_contact_info: matched.public_contact_info,
          target_roles: matched.target_roles,
          source_type: matched.source_type,
          source_url: matched.source_url,
          sourced_facts: matched.sourced_facts,
          inferred_notes: matched.inferred_notes,
          unverified_gaps: matched.unverified_gaps,
          existing_contact_ids: matched.existing_contact_ids,
          research_status: matched.existing_contact_ids.length > 0 ? 'CONTACT_LINKED' : 'IDENTIFIED',
          confidence: matched.confidence,
        }, { onConflict: 'user_id,normalized_name,product_focus' });
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ account: matched }, { status: 201 });
      }

      const s = readLocalStore();
      s.target_accounts.unshift(record);
      writeLocalStore(s);
      const matched = matchAccountAgainstContacts(
        record,
        s.contacts.filter((c) => c.user_id === session.userId && !c.archived_at),
      );
      return NextResponse.json({ account: matched }, { status: 201 });
    }

    try {
      const result = await discoverAndSaveTargetAccounts({
        userId: session.userId,
        product: body.product as ProductOpportunityName,
        industry: body.industry,
        geography: body.geography,
        businessType: body.business_type,
        desiredDesignation: body.desired_designation,
        supabase,
      });
      return NextResponse.json(result);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (/\b429\b|RESOURCE_EXHAUSTED|quota/i.test(raw)) {
        return NextResponse.json(
          {
            error:
              'Gemini Google Search Grounding quota is exhausted on the Free Tier (Google requires billing for API search grounding). Switch to "Free Public Directory (OpenStreetMap)" or "Import CSV" above to get real leads at ₹0 cost.',
            error_code: 'GEMINI_QUOTA_EXCEEDED',
          },
          { status: 429 },
        );
      }
      throw err;
    }
  }, req);
}

const patchSchema = z.object({
  id: z.string().min(1).max(100),
  website: z.string().max(300).nullable().optional(),
  public_contact_info: z.string().max(300).nullable().optional(),
  desired_designation: z.string().max(120).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  research_status: z.enum(['IDENTIFIED', 'VERIFIED', 'CONTACT_LINKED', 'ARCHIVED']).optional(),
});

export async function PATCH(req: NextRequest) {
  return withAuth(async (session) => {
    const body = patchSchema.parse(await req.json());
    const useSb = isSupabaseConfigured();
    const supabase = useSb ? await createSupabaseServerClient() : null;
    const updated = await updateTargetAccount({
      userId: session.userId,
      accountId: body.id,
      updates: {
        website: body.website,
        public_contact_info: body.public_contact_info,
        desired_designation: body.desired_designation,
        notes: body.notes,
        research_status: body.research_status,
      },
      supabase,
    });
    return NextResponse.json({ account: updated });
  }, req);
}

export async function DELETE(req: NextRequest) {
  return withAuth(async (session) => {
    const id = req.nextUrl.searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      await supabase.from('target_accounts').delete().eq('user_id', session.userId).eq('id', id);
      return NextResponse.json({ deleted: true });
    }
    const s = readLocalStore();
    s.target_accounts = s.target_accounts.filter((a) => !(a.user_id === session.userId && a.id === id));
    writeLocalStore(s);
    return NextResponse.json({ deleted: true });
  }, req);
}
