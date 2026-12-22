import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { analyzeInboundConversation } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbAnalyzeConversation } from '@/lib/db/supabase-service';

const replySchema = z.object({
  inbound_message: z.string().min(2).max(5000),
  outbound_context: z.string().max(4000).optional(),
  channel: z.enum(['linkedin_manual', 'email', 'whatsapp', 'call', 'other']).optional(),
  subject: z.string().max(200).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const { id } = await context.params;
    const body = replySchema.parse(await req.json());
    const result = isSupabaseConfigured()
      ? await sbAnalyzeConversation(await createSupabaseServerClient(), session.userId, id, body)
      : await analyzeInboundConversation(session.userId, id, body);
    if (!result) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    return NextResponse.json(result);
  });
}
