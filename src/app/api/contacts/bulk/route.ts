import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { WORKFLOW_STATUSES } from '@/lib/constants';
import { readLocalStore, recordActivity, writeLocalStore } from '@/lib/db/local-adapter';
import { classifyContactById, generateDraftForContact } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbClassifyContact, sbGenerateDraft, sbLogActivity } from '@/lib/db/supabase-service';
import { nowIso } from '@/lib/utils';

const bulkSchema = z.object({
  action: z.enum(['classify', 'generate_drafts', 'set_status', 'delete']),
  contact_ids: z.array(z.string()).min(1).max(100),
  status: z.enum(WORKFLOW_STATUSES).optional(),
  language: z.enum(['en', 'hinglish']).optional(),
});

export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const body = bulkSchema.parse(await req.json());
    const useSupabase = isSupabaseConfigured();
    const supabase = useSupabase ? await createSupabaseServerClient() : null;
    let processed = 0;

    if (body.action === 'classify') {
      for (const id of body.contact_ids.slice(0, 30)) {
        const res = useSupabase && supabase
          ? await sbClassifyContact(supabase, session.userId, id)
          : await classifyContactById(session.userId, id);
        if (res) processed += 1;
      }
      return NextResponse.json({ action: 'classify', processed });
    }

    if (body.action === 'generate_drafts') {
      for (const id of body.contact_ids.slice(0, 20)) {
        const res = useSupabase && supabase
          ? await sbGenerateDraft(supabase, session.userId, id, { language: body.language })
          : await generateDraftForContact(session.userId, id, { language: body.language });
        if (res) processed += 1;
      }
      return NextResponse.json({ action: 'generate_drafts', processed });
    }

    if (useSupabase && supabase) {
      if (body.action === 'set_status' && body.status) {
        const { count } = await supabase
          .from('contacts')
          .update({ workflow_status: body.status }, { count: 'exact' })
          .eq('user_id', session.userId)
          .in('id', body.contact_ids);
        processed = count || 0;
        await sbLogActivity(supabase, session.userId, { activity_type: 'bulk_status_update', description: `Bulk updated ${processed} contact(s) to ${body.status}.` });
        return NextResponse.json({ action: 'set_status', processed });
      }
      if (body.action === 'delete') {
        const { count } = await supabase
          .from('contacts')
          .delete({ count: 'exact' })
          .eq('user_id', session.userId)
          .in('id', body.contact_ids);
        processed = count || 0;
        await sbLogActivity(supabase, session.userId, { activity_type: 'bulk_delete', description: `Bulk deleted ${processed} contact(s).` });
        return NextResponse.json({ action: 'delete', processed });
      }
      return NextResponse.json({ error: 'Invalid bulk action' }, { status: 400 });
    }

    const state = readLocalStore();
    const uid = session.userId;
    if (body.action === 'set_status' && body.status) {
      for (const id of body.contact_ids) {
        const c = state.contacts.find((x) => x.user_id === uid && x.id === id);
        if (c) { c.workflow_status = body.status; c.updated_at = nowIso(); processed += 1; }
      }
      recordActivity(state, uid, { activity_type: 'bulk_status_update', description: `Bulk updated ${processed} contact(s) to ${body.status}.` });
      writeLocalStore(state);
      return NextResponse.json({ action: 'set_status', processed });
    }
    if (body.action === 'delete') {
      const idSet = new Set(body.contact_ids);
      const ownedIds = new Set(state.contacts.filter((c) => c.user_id === uid && idSet.has(c.id)).map((c) => c.id));
      const before = state.contacts.length;
      state.contacts = state.contacts.filter((c) => !(c.user_id === uid && ownedIds.has(c.id)));
      processed = before - state.contacts.length;
      state.contact_classifications = state.contact_classifications.filter((x) => !(x.user_id === uid && ownedIds.has(x.contact_id)));
      state.opportunity_scores = state.opportunity_scores.filter((x) => !(x.user_id === uid && ownedIds.has(x.contact_id)));
      state.outreach_drafts = state.outreach_drafts.filter((x) => !(x.user_id === uid && ownedIds.has(x.contact_id)));
      state.conversations = state.conversations.filter((x) => !(x.user_id === uid && ownedIds.has(x.contact_id)));
      state.conversation_messages = state.conversation_messages.filter((x) => !(x.user_id === uid && ownedIds.has(x.contact_id)));
      state.follow_ups = state.follow_ups.filter((x) => !(x.user_id === uid && ownedIds.has(x.contact_id)));
      state.investor_profiles = state.investor_profiles.filter((x) => !(x.user_id === uid && ownedIds.has(x.contact_id)));
      recordActivity(state, uid, { activity_type: 'bulk_delete', description: `Bulk deleted ${processed} contact(s).` });
      writeLocalStore(state);
      return NextResponse.json({ action: 'delete', processed });
    }
    return NextResponse.json({ error: 'Invalid bulk action' }, { status: 400 });
  }, req);
}
