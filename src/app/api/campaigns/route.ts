import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import {
  createAndLaunchCampaign,
  listLocalCampaigns,
  listSupabaseCampaigns,
  updateCampaignStatus,
} from '@/lib/campaigns/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';

const createSchema = z.object({
  name: z.string().min(2).max(120),
  product_focus: z.enum([
    'Doctor Diary',
    'TaxoBrain',
    'EUDR Compliance',
    'Investment',
    'Strategic Partnerships',
  ]),
  target_audience: z.string().max(240).optional(),
  location: z.string().max(120).optional(),
  min_score_threshold: z.number().int().min(0).max(100).default(45),
  daily_research_limit: z.number().int().min(0).max(200).default(25),
  daily_draft_limit: z.number().int().min(1).max(200).default(25),
});

const patchSchema = z.object({
  id: z.string().min(1),
  status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED']),
});

export async function GET() {
  return withAuth(async (session) => {
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const res = await listSupabaseCampaigns(supabase, session.userId);
      return NextResponse.json({
        campaigns: res.campaigns,
        migration_required: res.migrationRequired,
        migration_file: res.migrationRequired ? 'supabase/migrations/005_steps3_to_6_copilot.sql' : null,
      });
    }
    return NextResponse.json({
      campaigns: listLocalCampaigns(session.userId),
      migration_required: false,
    });
  });
}

export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const body = createSchema.parse(await req.json());
    const supabase = isSupabaseConfigured() ? await createSupabaseServerClient() : null;
    const res = await createAndLaunchCampaign({
      userId: session.userId,
      name: body.name,
      productFocus: body.product_focus,
      targetAudience: body.target_audience,
      location: body.location,
      minScoreThreshold: body.min_score_threshold,
      dailyResearchLimit: body.daily_research_limit,
      dailyDraftLimit: body.daily_draft_limit,
      supabase,
    });
    return NextResponse.json(res, { status: 201 });
  }, req);
}

export async function PATCH(req: NextRequest) {
  return withAuth(async (session) => {
    const body = patchSchema.parse(await req.json());
    const supabase = isSupabaseConfigured() ? await createSupabaseServerClient() : null;
    const updated = await updateCampaignStatus({
      userId: session.userId,
      campaignId: body.id,
      status: body.status,
      supabase,
    });
    if (!updated) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
    return NextResponse.json({ campaign: updated });
  }, req);
}
