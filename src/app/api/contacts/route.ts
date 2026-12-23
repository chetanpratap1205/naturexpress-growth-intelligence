import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { createContactRecord, listContacts } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbCreateContact, sbListContacts } from '@/lib/db/supabase-service';
import type { OutreachPriority, WorkflowStatus } from '@/lib/constants';

const createContactSchema = z.object({
  full_name: z.string().min(2).max(160),
  linkedin_url: z.string().max(400).optional().nullable(),
  email: z.string().max(200).optional().nullable(),
  current_designation: z.string().max(200).optional().nullable(),
  company_name: z.string().max(200).optional().nullable(),
  industry: z.string().max(120).optional().nullable(),
  location: z.string().max(160).optional().nullable(),
  professional_background: z.string().max(3000).optional().nullable(),
  relevant_experience: z.string().max(2000).optional().nullable(),
  relationship_context: z.string().max(1000).optional().nullable(),
  connected_on: z.string().max(30).optional().nullable(),
  last_interaction_date: z.string().max(30).optional().nullable(),
  existing_conversation_notes: z.string().max(4000).optional().nullable(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  data_source: z.enum(['linkedin_export', 'csv_upload', 'manual', 'authorized_api']).optional(),
  allow_duplicate: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  return withAuth(async (session) => {
    const sp = req.nextUrl.searchParams;
    const opts = {
      search: sp.get('search') || undefined,
      product: sp.get('product') || undefined,
      category: sp.get('category') || undefined,
      industry: sp.get('industry') || undefined,
      location: sp.get('location') || undefined,
      designation: sp.get('designation') || undefined,
      priority: (sp.get('priority') || '') as OutreachPriority | '',
      status: (sp.get('status') || '') as WorkflowStatus | '',
      dateFrom: sp.get('dateFrom') || undefined,
      dateTo: sp.get('dateTo') || undefined,
      investorsOnly: sp.get('investorsOnly') === 'true',
      duplicatesOnly: sp.get('duplicatesOnly') === 'true',
      sortBy: (sp.get('sortBy') || 'created_at') as 'created_at' | 'full_name' | 'composite_score' | 'updated_at',
      sortDir: (sp.get('sortDir') || 'desc') as 'asc' | 'desc',
      page: Number(sp.get('page') || 1),
      pageSize: Number(sp.get('pageSize') || 25),
    };
    const result = isSupabaseConfigured()
      ? await sbListContacts(await createSupabaseServerClient(), session.userId, opts)
      : listContacts(session.userId, opts);
    return NextResponse.json(result);
  });
}

export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const body = createContactSchema.parse(await req.json());
    const input = {
      full_name: body.full_name,
      linkedin_url: body.linkedin_url || null,
      email: body.email || null,
      current_designation: body.current_designation || null,
      company_name: body.company_name || null,
      industry: body.industry || null,
      location: body.location || null,
      professional_background: body.professional_background || null,
      relevant_experience: body.relevant_experience || null,
      relationship_context: body.relationship_context || null,
      connected_on: body.connected_on || null,
      last_interaction_date: body.last_interaction_date || null,
      existing_conversation_notes: body.existing_conversation_notes || null,
      tags: body.tags || [],
      data_source: body.data_source || ('manual' as const),
    };
    const result = isSupabaseConfigured()
      ? await sbCreateContact(await createSupabaseServerClient(), session.userId, input, { allowDuplicateFlag: body.allow_duplicate })
      : createContactRecord(session.userId, input, { allowDuplicateFlag: body.allow_duplicate });

    if (result.duplicate_of && !body.allow_duplicate) {
      return NextResponse.json(
        {
          error: `Duplicate contact detected (matched ${result.duplicate_of.full_name} by ${result.duplicate_reason}).`,
          duplicate_of: result.duplicate_of,
          duplicate_reason: result.duplicate_reason,
        },
        { status: 409 },
      );
    }
    return NextResponse.json(result, { status: 201 });
  }, req);
}
