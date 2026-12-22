import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { buildEnrichedContact, readLocalStore } from '@/lib/db/local-adapter';
import { getDashboardData } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbGetDashboardData } from '@/lib/db/supabase-service';
import { computeDailyTopOpportunities } from '@/lib/priority-engine';

export async function GET() {
  return withAuth(async (session) => {
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const data = await sbGetDashboardData(supabase, session.userId);
      return NextResponse.json({
        ...data,
        session: {
          mode: session.mode,
          display_name: session.displayName,
          email: session.email,
        },
      });
    }

    const data = getDashboardData(session.userId);
    const state = readLocalStore();
    const allEnriched = state.contacts
      .filter((c) => c.user_id === session.userId && !c.archived_at)
      .map((c) => buildEnrichedContact(state, session.userId, c));
    const conversations = state.conversations.filter((c) => c.user_id === session.userId);
    const dailyTop = computeDailyTopOpportunities({
      contacts: allEnriched,
      conversations,
      limit: 12,
    });
    return NextResponse.json({
      ...data,
      daily_top_opportunities: dailyTop,
      session: {
        mode: session.mode,
        display_name: session.displayName,
        email: session.email,
      },
    });
  });
}
