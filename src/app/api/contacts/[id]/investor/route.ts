import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { INVESTOR_STAGE_STATUSES, INVESTOR_TYPES } from '@/lib/constants';
import { updateInvestorProfileRecord } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbUpdateInvestorProfile } from '@/lib/db/supabase-service';

const investorPatchSchema = z.object({
  investor_type: z.enum(INVESTOR_TYPES).optional(),
  investment_stage: z.string().max(120).nullable().optional(),
  sector_preferences: z.array(z.string().max(80)).max(12).optional(),
  geography: z.string().max(120).nullable().optional(),
  typical_cheque_size: z.string().max(120).nullable().optional(),
  cheque_size_verified: z.boolean().optional(),
  portfolio_relevance: z.string().max(1000).nullable().optional(),
  founder_accessibility: z.enum(['Direct / Connected', 'Warm Intro Possible', 'Cold / Selective', 'Unknown']).nullable().optional(),
  strategic_value_notes: z.string().max(1500).nullable().optional(),
  fit_score: z.number().min(0).max(100).nullable().optional(),
  fit_rationale: z.string().max(1000).nullable().optional(),
  stage_status: z.enum(INVESTOR_STAGE_STATUSES).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const { id } = await context.params;
    const patch = investorPatchSchema.parse(await req.json());
    const profile = isSupabaseConfigured()
      ? await sbUpdateInvestorProfile(await createSupabaseServerClient(), session.userId, id, patch)
      : updateInvestorProfileRecord(session.userId, id, patch);
    if (!profile) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    return NextResponse.json({ investor_profile: profile });
  });
}
