import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { readLocalStore } from '@/lib/db/local-adapter';
import { getDashboardData, listContacts } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbGetDashboardData, sbListContacts } from '@/lib/db/supabase-service';
import type { ConversationRecord } from '@/lib/db/types';
import { computeDailyTopOpportunities } from '@/lib/priority-engine';

export async function GET() {
  return withAuth(async (session) => {
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const [data, listRes, convRes] = await Promise.all([
        sbGetDashboardData(supabase, session.userId),
        sbListContacts(supabase, session.userId, { page: 1, pageSize: 200 }),
        supabase.from('conversations').select('*').eq('user_id', session.userId),
      ]);
      const dailyTop = computeDailyTopOpportunities({
        contacts: listRes.items,
        conversations: (convRes.data || []) as ConversationRecord[],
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
    }

    const data = getDashboardData(session.userId);
    const state = readLocalStore();
    const listRes = listContacts(session.userId, { page: 1, pageSize: 200 });
    const conversations = state.conversations.filter((c) => c.user_id === session.userId);
    const dailyTop = computeDailyTopOpportunities({
      contacts: listRes.items,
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
