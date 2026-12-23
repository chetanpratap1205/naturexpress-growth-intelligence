import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { WORKFLOW_STATUSES } from '@/lib/constants';
import { readLocalStore, recordActivity, writeLocalStore } from '@/lib/db/local-adapter';
import { getContactDetail } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbGetContactDetail, sbLogActivity, sbUpsertCompany } from '@/lib/db/supabase-service';
import { normalizeEmail, normalizeLinkedInUrl, nowIso } from '@/lib/utils';

const patchContactSchema = z.object({
  full_name: z.string().min(2).max(160).optional(),
  linkedin_url: z.string().max(400).nullable().optional(),
  email: z.string().max(200).nullable().optional(),
  current_designation: z.string().max(200).nullable().optional(),
  company_name: z.string().max(200).nullable().optional(),
  industry: z.string().max(120).nullable().optional(),
  location: z.string().max(160).nullable().optional(),
  professional_background: z.string().max(3000).nullable().optional(),
  relevant_experience: z.string().max(2000).nullable().optional(),
  relationship_context: z.string().max(1000).nullable().optional(),
  last_interaction_date: z.string().max(30).nullable().optional(),
  existing_conversation_notes: z.string().max(4000).nullable().optional(),
  workflow_status: z.enum(WORKFLOW_STATUSES).optional(),
  meeting_scheduled: z.boolean().optional(),
  deal_value_inr: z.number().min(0).nullable().optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  is_investor: z.boolean().optional(),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const { id } = await context.params;
    const detail = isSupabaseConfigured()
      ? await sbGetContactDetail(await createSupabaseServerClient(), session.userId, id)
      : getContactDetail(session.userId, id);
    if (!detail) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    return NextResponse.json(detail);
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const { id } = await context.params;
    const patch = patchContactSchema.parse(await req.json());

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const { data: existing } = await supabase
        .from('contacts')
        .select('*')
        .eq('user_id', session.userId)
        .eq('id', id)
        .maybeSingle();
      if (!existing) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });

      const updateObj: Record<string, unknown> = { ...patch };
      const prov = { ...((existing.field_provenance as Record<string, string>) || {}) };
      if (patch.linkedin_url !== undefined) {
        updateObj.normalized_linkedin_url = normalizeLinkedInUrl(patch.linkedin_url);
        prov.linkedin_url = patch.linkedin_url ? 'user_supplied' : 'missing';
      }
      if (patch.email !== undefined) {
        updateObj.normalized_email = normalizeEmail(patch.email);
        prov.email = patch.email ? 'user_supplied' : 'missing';
      }
      if (patch.company_name) {
        updateObj.company_id = await sbUpsertCompany(supabase, session.userId, patch.company_name, {
          industry: patch.industry ?? existing.industry,
          location: patch.location ?? existing.location,
        });
      }
      updateObj.field_provenance = prov;
      if (patch.workflow_status === 'MANUALLY_SENT') {
        updateObj.last_interaction_date = new Date().toISOString().slice(0, 10);
      }

      const { data: updated, error } = await supabase
        .from('contacts')
        .update(updateObj)
        .eq('user_id', session.userId)
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw new Error(error.message);

      await sbLogActivity(supabase, session.userId, {
        contact_id: id,
        activity_type: patch.workflow_status && patch.workflow_status !== existing.workflow_status ? 'status_changed' : 'contact_updated',
        description: `Updated ${updated.full_name}${patch.workflow_status ? ` (stage: ${patch.workflow_status})` : ''}.`,
        previous_status: existing.workflow_status,
        new_status: updated.workflow_status,
      });
      return NextResponse.json({ contact: updated });
    }

    const state = readLocalStore();
    const contact = state.contacts.find((c) => c.user_id === session.userId && c.id === id && !c.archived_at);
    if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });

    const prevStatus = contact.workflow_status;
    Object.assign(contact, patch);
    if (patch.linkedin_url !== undefined) {
      contact.normalized_linkedin_url = normalizeLinkedInUrl(patch.linkedin_url);
      contact.field_provenance.linkedin_url = patch.linkedin_url ? 'user_supplied' : 'missing';
    }
    if (patch.email !== undefined) {
      contact.normalized_email = normalizeEmail(patch.email);
      contact.field_provenance.email = patch.email ? 'user_supplied' : 'missing';
    }
    contact.updated_at = nowIso();
    recordActivity(state, session.userId, {
      contact_id: id,
      activity_type: patch.workflow_status && patch.workflow_status !== prevStatus ? 'status_changed' : 'contact_updated',
      description: patch.workflow_status && patch.workflow_status !== prevStatus ? `Stage changed for ${contact.full_name}: ${prevStatus} → ${patch.workflow_status}.` : `Updated profile details for ${contact.full_name}.`,
      previous_status: prevStatus,
      new_status: contact.workflow_status,
    });
    writeLocalStore(state);
    return NextResponse.json({ contact });
  }, req);
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const { id } = await context.params;
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const { error, count } = await supabase
        .from('contacts')
        .delete({ count: 'exact' })
        .eq('user_id', session.userId)
        .eq('id', id);
      if (error) throw new Error(error.message);
      if (!count) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
      return NextResponse.json({ deleted: true, id });
    }

    const state = readLocalStore();
    const uid = session.userId;
    const idx = state.contacts.findIndex((c) => c.user_id === uid && c.id === id);
    if (idx === -1) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    const [removed] = state.contacts.splice(idx, 1);
    state.contact_classifications = state.contact_classifications.filter((x) => !(x.user_id === uid && x.contact_id === id));
    state.opportunity_scores = state.opportunity_scores.filter((x) => !(x.user_id === uid && x.contact_id === id));
    state.outreach_drafts = state.outreach_drafts.filter((x) => !(x.user_id === uid && x.contact_id === id));
    state.conversations = state.conversations.filter((x) => !(x.user_id === uid && x.contact_id === id));
    state.conversation_messages = state.conversation_messages.filter((x) => !(x.user_id === uid && x.contact_id === id));
    state.follow_ups = state.follow_ups.filter((x) => !(x.user_id === uid && x.contact_id === id));
    state.investor_profiles = state.investor_profiles.filter((x) => !(x.user_id === uid && x.contact_id === id));
    recordActivity(state, uid, { contact_id: null, activity_type: 'contact_deleted', description: `Permanently deleted contact ${removed.full_name}.` });
    writeLocalStore(state);
    return NextResponse.json({ deleted: true, id });
  }, req);
}
