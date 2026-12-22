import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { readLocalStore } from '@/lib/db/local-adapter';
import { classifyContactById, generateDraftForContact, getDashboardData, runDuplicateScan } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbClassifyContact, sbGenerateDraft, sbGetDashboardData, sbRunDuplicateScan } from '@/lib/db/supabase-service';

const automationSchema = z.object({
  job: z.enum(['classify_unprocessed', 'generate_missing_drafts', 'refresh_scores', 'scan_duplicates', 'daily_priority_report']),
  limit: z.number().int().min(1).max(25).default(15),
});

export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const body = automationSchema.parse(await req.json());

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      if (body.job === 'scan_duplicates') return NextResponse.json({ job: body.job, ...(await sbRunDuplicateScan(supabase, session.userId)) });
      if (body.job === 'daily_priority_report') {
        const dash = await sbGetDashboardData(supabase, session.userId);
        return NextResponse.json({ job: body.job, daily_report: dash.daily_report, metrics: dash.metrics });
      }
      const { data: contacts } = await supabase.from('contacts').select('id, workflow_status').eq('user_id', session.userId).is('archived_at', null);
      const list = contacts || [];
      if (body.job === 'classify_unprocessed') {
        const { data: scores } = await supabase.from('opportunity_scores').select('contact_id').eq('user_id', session.userId).eq('is_latest', true);
        const scoredIds = new Set((scores || []).map((s) => s.contact_id));
        const targets = list.filter((c) => !scoredIds.has(c.id)).slice(0, body.limit);
        for (const t of targets) await sbClassifyContact(supabase, session.userId, t.id);
        return NextResponse.json({ job: body.job, processed: targets.length });
      }
      if (body.job === 'refresh_scores') {
        const targets = list.slice(0, body.limit);
        for (const t of targets) await sbClassifyContact(supabase, session.userId, t.id);
        return NextResponse.json({ job: body.job, processed: targets.length });
      }
      if (body.job === 'generate_missing_drafts') {
        const [draftsRes, scoresRes] = await Promise.all([
          supabase.from('outreach_drafts').select('contact_id').eq('user_id', session.userId).eq('is_active', true),
          supabase.from('opportunity_scores').select('contact_id, outreach_priority, recommended_motion').eq('user_id', session.userId).eq('is_latest', true),
        ]);
        const draftIds = new Set((draftsRes.data || []).map((d) => d.contact_id));
        const eligibleIds = new Set((scoresRes.data || []).filter((s) => s.recommended_motion !== 'skip' && (s.outreach_priority === 'High' || s.outreach_priority === 'Medium')).map((s) => s.contact_id));
        const targets = list.filter((c) => eligibleIds.has(c.id) && !draftIds.has(c.id) && c.workflow_status !== 'NOT_INTERESTED').slice(0, Math.min(body.limit, 15));
        for (const t of targets) await sbGenerateDraft(supabase, session.userId, t.id);
        return NextResponse.json({ job: body.job, processed: targets.length, note: 'All generated drafts require explicit human review and manual LinkedIn send.' });
      }
    }

    if (body.job === 'scan_duplicates') return NextResponse.json({ job: body.job, ...runDuplicateScan(session.userId) });
    if (body.job === 'daily_priority_report') {
      const dashboard = getDashboardData(session.userId);
      return NextResponse.json({ job: body.job, daily_report: dashboard.daily_report, metrics: dashboard.metrics });
    }
    const state = readLocalStore();
    const activeContacts = state.contacts.filter((c) => c.user_id === session.userId && !c.archived_at);
    if (body.job === 'classify_unprocessed') {
      const scoredIds = new Set(state.opportunity_scores.filter((s) => s.user_id === session.userId && s.is_latest).map((s) => s.contact_id));
      const targets = activeContacts.filter((c) => !scoredIds.has(c.id)).slice(0, body.limit);
      for (const t of targets) await classifyContactById(session.userId, t.id);
      return NextResponse.json({ job: body.job, processed: targets.length });
    }
    if (body.job === 'refresh_scores') {
      const targets = activeContacts.slice(0, body.limit);
      for (const t of targets) await classifyContactById(session.userId, t.id);
      return NextResponse.json({ job: body.job, processed: targets.length });
    }
    if (body.job === 'generate_missing_drafts') {
      const draftIds = new Set(state.outreach_drafts.filter((d) => d.user_id === session.userId && d.is_active).map((d) => d.contact_id));
      const eligibleIds = new Set(state.opportunity_scores.filter((s) => s.user_id === session.userId && s.is_latest && s.recommended_motion !== 'skip' && (s.outreach_priority === 'High' || s.outreach_priority === 'Medium')).map((s) => s.contact_id));
      const targets = activeContacts.filter((c) => eligibleIds.has(c.id) && !draftIds.has(c.id) && c.workflow_status !== 'NOT_INTERESTED').slice(0, Math.min(body.limit, 15));
      for (const t of targets) await generateDraftForContact(session.userId, t.id);
      return NextResponse.json({ job: body.job, processed: targets.length });
    }
    return NextResponse.json({ error: 'Unknown automation job' }, { status: 400 });
  });
}
