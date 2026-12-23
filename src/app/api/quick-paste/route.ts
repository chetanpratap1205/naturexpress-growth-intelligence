import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { MESSAGE_STRATEGIES } from '@/lib/constants';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { runQuickPastePipeline } from '@/lib/quick-paste/service';
import { checkRateLimit } from '@/lib/rate-limit';

const quickPasteSchema = z.object({
  raw_profile_text: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().min(20, 'Paste at least a few lines from the LinkedIn profile.').max(60000)),
  raw_posts_text: z.string().max(30000).optional().nullable(),
  contact_id: z.string().uuid().or(z.string().min(10).max(80)).optional().nullable(),
  explicit_name: z.string().max(160).optional().nullable(),
  explicit_linkedin_url: z.string().max(400).optional().nullable(),
  relationship_context: z.string().max(1000).optional().nullable(),
  language: z.enum(['en', 'hinglish']).optional(),
  strategy: z.enum(MESSAGE_STRATEGIES).optional(),
  focus_angle: z.string().max(400).optional().nullable(),
  preserve_existing_verified: z.boolean().optional(),
  skip_draft_if_low_signal: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const rl = checkRateLimit(`quick-paste:${session.userId}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Quick Paste rate limit reached. Retry in ${rl.retryAfterSeconds}s.` },
        { status: 429 },
      );
    }

    const body = quickPasteSchema.parse(await req.json());
    const supabase = isSupabaseConfigured() ? await createSupabaseServerClient() : null;

    const result = await runQuickPastePipeline({
      userId: session.userId,
      input: body,
      supabase,
    });

    return NextResponse.json(result, { status: result.matched_existing ? 200 : 201 });
  }, req);
}
