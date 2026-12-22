import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { classifyContactById } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbClassifyContact } from '@/lib/db/supabase-service';

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const { id } = await context.params;
    const result = isSupabaseConfigured()
      ? await sbClassifyContact(await createSupabaseServerClient(), session.userId, id)
      : await classifyContactById(session.userId, id);
    if (!result) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    return NextResponse.json(result);
  });
}
