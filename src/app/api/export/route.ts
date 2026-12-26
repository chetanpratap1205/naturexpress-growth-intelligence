import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { readLocalStore, recordActivity, writeLocalStore } from '@/lib/db/local-adapter';
import { exportAllUserData, purgeUserData } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { sbLogActivity } from '@/lib/db/supabase-service';
import { csvCell } from '@/lib/utils';

export async function GET(req: NextRequest) {
  return withAuth(async (session) => {
    const format = req.nextUrl.searchParams.get('format') || 'json';

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      await sbLogActivity(supabase, session.userId, { activity_type: 'data_export', description: `Exported workspace data (${format.toUpperCase()}).` });
      const [contactsRes, scoresRes, clsRes, draftsRes, convRes, msgsRes, fuRes, invRes, actRes, logsRes] = await Promise.all([
        fetchAllRows<Record<string, unknown> & { id: string }>(() => supabase.from('contacts').select('*').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true })),
        fetchAllRows<Record<string, unknown> & { contact_id: string; is_latest: boolean; outreach_priority?: string; composite_score?: number; recommended_product?: string }>(() => supabase.from('opportunity_scores').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<Record<string, unknown>>(() => supabase.from('contact_classifications').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<Record<string, unknown>>(() => supabase.from('outreach_drafts').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<Record<string, unknown>>(() => supabase.from('conversations').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<Record<string, unknown>>(() => supabase.from('conversation_messages').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<Record<string, unknown>>(() => supabase.from('follow_ups').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<Record<string, unknown>>(() => supabase.from('investor_profiles').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<Record<string, unknown>>(() => supabase.from('outreach_activities').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
        fetchAllRows<Record<string, unknown>>(() => supabase.from('ai_analysis_logs').select('*').eq('user_id', session.userId).order('id', { ascending: true })),
      ]);
      const contacts = contactsRes.data;
      if (format === 'csv') {
        const scoreByContact = new Map(scoresRes.data.filter((s) => s.is_latest).map((s) => [s.contact_id, s]));
        const header = ['Full Name', 'Designation', 'Company', 'Industry', 'Location', 'LinkedIn URL', 'Email', 'Category', 'Priority', 'Composite Score', 'Recommended Product', 'Workflow Status', 'Last Interaction', 'Notes'];
        const rows = contacts.map((c) => {
          const score = scoreByContact.get(c.id);
          return [c.full_name, c.current_designation, c.company_name, c.industry, c.location, c.linkedin_url, c.email, c.business_category, score?.outreach_priority || '', score?.composite_score ?? '', score?.recommended_product || '', c.workflow_status, c.last_interaction_date, c.existing_conversation_notes].map(csvCell).join(',');
        });
        return new NextResponse([header.map(csvCell).join(','), ...rows].join('\n'), {
          headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="nri-contacts-export-${new Date().toISOString().slice(0, 10)}.csv"` },
        });
      }
      return new NextResponse(JSON.stringify({ exported_at: new Date().toISOString(), application: 'NatureXpress Relationship Intelligence (NRI)', contacts, opportunity_scores: scoresRes.data, contact_classifications: clsRes.data, outreach_drafts: draftsRes.data, conversations: convRes.data, conversation_messages: msgsRes.data, follow_ups: fuRes.data, investor_profiles: invRes.data, outreach_activities: actRes.data, ai_analysis_logs: logsRes.data }, null, 2), {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="nri-full-export-${new Date().toISOString().slice(0, 10)}.json"` },
      });
    }

    const state = readLocalStore();
    recordActivity(state, session.userId, { activity_type: 'data_export', description: `User exported workspace data in ${format.toUpperCase()} format.` });
    writeLocalStore(state);
    if (format === 'csv') {
      const contacts = state.contacts.filter((c) => c.user_id === session.userId && !c.archived_at);
      const header = ['Full Name', 'Designation', 'Company', 'Industry', 'Location', 'LinkedIn URL', 'Email', 'Category', 'Priority', 'Composite Score', 'Recommended Product', 'Workflow Status', 'Last Interaction', 'Notes'];
      const rows = contacts.map((c) => {
        const score = state.opportunity_scores.find((s) => s.user_id === session.userId && s.contact_id === c.id && s.is_latest);
        return [c.full_name, c.current_designation, c.company_name, c.industry, c.location, c.linkedin_url, c.email, c.business_category, score?.outreach_priority || '', score?.composite_score ?? '', score?.recommended_product || '', c.workflow_status, c.last_interaction_date, c.existing_conversation_notes].map(csvCell).join(',');
      });
      return new NextResponse([header.map(csvCell).join(','), ...rows].join('\n'), {
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="nri-contacts-export-${new Date().toISOString().slice(0, 10)}.csv"` },
      });
    }
    return new NextResponse(JSON.stringify(exportAllUserData(session.userId), null, 2), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="nri-full-export-${new Date().toISOString().slice(0, 10)}.json"` },
    });
  });
}

export async function DELETE(req: NextRequest) {
  return withAuth(async (session) => {
    if (req.nextUrl.searchParams.get('confirm') !== 'PURGE_ALL_DATA') {
      return NextResponse.json({ error: 'Explicit confirmation parameter required.' }, { status: 400 });
    }
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const orderedTables = [
        'processing_jobs',
        'campaigns',
        'target_accounts',
        'industry_triggers',
        'contacts',
        'companies',
        'outreach_activities',
        'ai_analysis_logs',
        'automation_settings',
      ];
      for (const table of orderedTables) {
        const { error } = await supabase.from(table).delete().eq('user_id', session.userId);
        if (error) {
          const isMissingTable =
            error.code === 'PGRST205' ||
            /relation .* does not exist|could not find the table/i.test(error.message);
          if (!isMissingTable) {
            throw new Error(`Failed to purge ${table}: ${error.message}`);
          }
        }
      }
      return NextResponse.json({ purged: true });
    }
    purgeUserData(session.userId);
    return NextResponse.json({ purged: true });
  }, req);
}
