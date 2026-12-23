import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { enqueueLocalJobs, sbEnqueueJobs } from '@/lib/automation/queue';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import {
  listLocalContactResearch,
  listSupabaseContactResearch,
  researchAndSaveContact,
} from '@/lib/research/service';
import { checkRateLimit } from '@/lib/rate-limit';
import { todayDateStr } from '@/lib/utils';

const postSchema = z.object({
  mode: z.enum(['run_now', 'enqueue']).default('run_now'),
  product_focus: z.string().max(120).optional(),
  user_supplied_notes: z.string().max(25000).optional(),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const { id } = await context.params;
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const res = await listSupabaseContactResearch(supabase, session.userId, id);
      return NextResponse.json({
        records: res.records,
        migration_required: res.migrationRequired,
        migration_file: res.migrationRequired ? 'supabase/migrations/005_steps3_to_6_copilot.sql' : null,
      });
    }
    return NextResponse.json({
      records: listLocalContactResearch(session.userId, id),
      migration_required: false,
    });
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const rl = checkRateLimit(`research:${session.userId}`, 25, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Research rate limit reached. Retry in ${rl.retryAfterSeconds}s.` },
        { status: 429 },
      );
    }

    const { id } = await context.params;
    const body = postSchema.parse(await req.json().catch(() => ({})));
    const useSb = isSupabaseConfigured();
    const supabase = useSb ? await createSupabaseServerClient() : null;

    if (body.mode === 'enqueue') {
      const job = {
        contact_id: id,
        job_type: 'research_contact' as const,
        priority: 80,
        payload: {
          product_focus: body.product_focus || null,
          user_supplied_notes: body.user_supplied_notes || null,
        },
        version_tag: todayDateStr(),
      };
      if (useSb && supabase) {
        const res = await sbEnqueueJobs(supabase, session.userId, [job]);
        return NextResponse.json({ queued: true, ...res });
      }
      const res = enqueueLocalJobs(session.userId, [job]);
      return NextResponse.json({ queued: true, ...res });
    }

    const result = await researchAndSaveContact({
      userId: session.userId,
      contactId: id,
      productFocus: body.product_focus,
      userSuppliedNotes: body.user_supplied_notes,
      supabase,
    });
    return NextResponse.json({
      research: result.record,
      meta: result.meta,
      migration_required: Boolean(result.migrationRequired),
    });
  }, req);
}
