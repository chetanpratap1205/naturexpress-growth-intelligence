import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { evaluateMessageQuality } from '@/lib/ai/message-quality-gate';
import { withAuth } from '@/lib/api-helpers';
import { MESSAGE_STRATEGIES } from '@/lib/constants';
import { readLocalStore, recordActivity, writeLocalStore } from '@/lib/db/local-adapter';
import { generateDraftForContact } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbGenerateDraft, sbLogActivity } from '@/lib/db/supabase-service';
import type { ContactRecord, ConversationMessageRecord, OpportunityScoreRecord, OutreachDraftRecord } from '@/lib/db/types';
import { checkRateLimit } from '@/lib/rate-limit';
import { newId, nowIso } from '@/lib/utils';

const generateSchema = z.object({
  language: z.enum(['en', 'hinglish']).optional(),
  custom_context: z.string().max(1000).optional(),
  strategy: z.enum(MESSAGE_STRATEGIES).optional(),
});

const patchDraftSchema = z.object({
  draft_id: z.string().optional(),
  recommended_message: z.string().min(5).max(1600).optional(),
  approval_status: z.enum(['DRAFT', 'APPROVED', 'EDITED', 'REJECTED', 'MANUALLY_SENT']).optional(),
  override_quality_gate: z.boolean().optional(),
  schedule_follow_up_days: z.number().int().min(1).max(90).nullable().optional(),
  campaign_id: z.string().nullable().optional(),
  campaign_label: z.string().max(120).nullable().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const rl = checkRateLimit(`draft:${session.userId}`, 40, 60_000);
    if (!rl.allowed) return NextResponse.json({ error: `Rate limit reached. Retry in ${rl.retryAfterSeconds}s.` }, { status: 429 });
    const { id } = await context.params;
    const body = generateSchema.parse(await req.json().catch(() => ({})));
    const result = isSupabaseConfigured()
      ? await sbGenerateDraft(await createSupabaseServerClient(), session.userId, id, {
          language: body.language,
          customContext: body.custom_context,
          strategy: body.strategy,
        })
      : await generateDraftForContact(session.userId, id, {
          language: body.language,
          customContext: body.custom_context,
          strategy: body.strategy,
        });
    if (!result) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    return NextResponse.json(result);
  }, req);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return withAuth(async (session) => {
    const { id } = await context.params;
    const body = patchDraftSchema.parse(await req.json());
    const ts = nowIso();

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const [cRes, dRes, sRes, pRes] = await Promise.all([
        supabase.from('contacts').select('*').eq('user_id', session.userId).eq('id', id).maybeSingle(),
        supabase.from('outreach_drafts').select('*').eq('user_id', session.userId).eq('contact_id', id).eq(body.draft_id ? 'id' : 'is_active', body.draft_id || true).maybeSingle(),
        supabase.from('opportunity_scores').select('*').eq('user_id', session.userId).eq('contact_id', id).eq('is_latest', true).maybeSingle(),
        supabase.from('conversation_messages').select('*').eq('user_id', session.userId).eq('contact_id', id).eq('direction', 'outbound'),
      ]);
      if (!cRes.data) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
      if (!dRes.data) return NextResponse.json({ error: 'Active draft not found' }, { status: 404 });

      const contact = cRes.data as ContactRecord;
      const draft = dRes.data as OutreachDraftRecord;
      const candidateText = body.recommended_message !== undefined ? body.recommended_message.trim() : draft.recommended_message;
      const qg = evaluateMessageQuality({
        message: candidateText,
        contact,
        score: (sRes.data || null) as OpportunityScoreRecord | null,
        motion: draft.motion,
        previousOutbound: (pRes.data || []) as ConversationMessageRecord[],
        conversationalObjective: draft.conversational_objective,
      });

      if ((body.approval_status === 'APPROVED' || body.approval_status === 'MANUALLY_SENT') && contact.workflow_status === 'NOT_INTERESTED') {
        return NextResponse.json({ error: 'Blocked: contact is marked NOT_INTERESTED.' }, { status: 409 });
      }
      if (body.approval_status === 'MANUALLY_SENT' && draft.approval_status === 'MANUALLY_SENT') {
        return NextResponse.json({ error: 'Duplicate outreach prevented: already marked manually sent.' }, { status: 409 });
      }
      if (body.approval_status === 'APPROVED' && !qg.passed && !body.override_quality_gate) {
        return NextResponse.json({ error: 'Message quality gate blocked approval.', quality_gate: qg }, { status: 422 });
      }

      const draftPatch: Record<string, unknown> = { recommended_message: candidateText };
      if (body.campaign_id) draftPatch.campaign_id = body.campaign_id;
      if (body.campaign_label) draftPatch.campaign_label = body.campaign_label;
      if (!body.approval_status && body.recommended_message !== undefined) draftPatch.approval_status = qg.passed ? 'EDITED' : 'REJECTED';
      let followUpCreated: { id: string; due_date: string } | null = null;
      if (body.approval_status) {
        draftPatch.approval_status = body.approval_status;
        if (body.approval_status === 'REJECTED') {
          if (['MESSAGE_READY', 'APPROVED'].includes(contact.workflow_status)) {
            await supabase.from('contacts').update({ workflow_status: 'ANALYZED' }).eq('user_id', session.userId).eq('id', id);
          }
        }
        if (body.approval_status === 'APPROVED') {
          draftPatch.approved_at = ts;
          if (['NEW', 'ANALYZED', 'MESSAGE_READY'].includes(contact.workflow_status)) {
            await supabase.from('contacts').update({ workflow_status: 'APPROVED' }).eq('user_id', session.userId).eq('id', id);
          }
        }
        if (body.approval_status === 'MANUALLY_SENT') {
          draftPatch.manually_sent_at = ts;
          const contactUpdate: Record<string, unknown> = { last_interaction_date: ts.slice(0, 10) };
          if (['NEW', 'ANALYZED', 'MESSAGE_READY', 'APPROVED'].includes(contact.workflow_status)) {
            contactUpdate.workflow_status = 'MANUALLY_SENT';
          }
          await supabase.from('contacts').update(contactUpdate).eq('user_id', session.userId).eq('id', id);
          let { data: conv } = await supabase.from('conversations').select('id').eq('user_id', session.userId).eq('contact_id', id).maybeSingle();
          if (!conv) {
            const { data: nc } = await supabase.from('conversations').insert({
              user_id: session.userId,
              contact_id: id,
              subject: `LinkedIn thread with ${contact.full_name}`,
              channel: 'linkedin_manual',
              last_message_at: ts,
            }).select('id').single();
            conv = nc;
          }
          if (conv) {
            await supabase.from('conversation_messages').insert({
              user_id: session.userId,
              conversation_id: conv.id,
              contact_id: id,
              direction: 'outbound',
              body: candidateText,
              sent_at: ts,
            });
            await supabase.from('conversations').update({ last_message_at: ts }).eq('user_id', session.userId).eq('id', conv.id);
          }
          if (typeof body.schedule_follow_up_days === 'number' && body.schedule_follow_up_days >= 1) {
            const dueDate = new Date(Date.now() + body.schedule_follow_up_days * 86_400_000).toISOString().slice(0, 10);
            const title = `Follow up: ${contact.full_name}`;
            const { data: dupFu } = await supabase.from('follow_ups').select('id').eq('user_id', session.userId).eq('contact_id', id).eq('due_date', dueDate).eq('status', 'PENDING').maybeSingle();
            if (!dupFu) {
              const { data: newFu } = await supabase.from('follow_ups').insert({
                user_id: session.userId,
                contact_id: id,
                title,
                notes: body.campaign_label ? `Campaign: ${body.campaign_label}` : 'Scheduled automatically after manual LinkedIn send.',
                due_date: dueDate,
                priority: 'Medium',
                status: 'PENDING',
              }).select('id, due_date').single();
              if (newFu) followUpCreated = newFu as { id: string; due_date: string };
            }
          }
        }
      }
      const { data: updatedDraft } = await supabase.from('outreach_drafts').update(draftPatch).eq('user_id', session.userId).eq('id', draft.id).select('*').single();
      await sbLogActivity(supabase, session.userId, { contact_id: id, activity_type: body.approval_status === 'MANUALLY_SENT' ? 'message_manually_sent' : body.approval_status === 'APPROVED' ? 'message_approved' : body.approval_status === 'REJECTED' ? 'draft_rejected' : 'draft_updated', description: `Draft updated for ${contact.full_name} (${body.approval_status || 'edited'}).` });
      return NextResponse.json({ draft: { ...updatedDraft, quality_gate: qg }, contact, quality_gate: qg, follow_up: followUpCreated });
    }

    // Local workspace fallback
    const state = readLocalStore();
    const contact = state.contacts.find((c) => c.user_id === session.userId && c.id === id);
    if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    const draft = state.outreach_drafts.find((d) => d.user_id === session.userId && d.contact_id === id && (body.draft_id ? d.id === body.draft_id : d.is_active));
    if (!draft) return NextResponse.json({ error: 'Active draft not found' }, { status: 404 });

    const score = state.opportunity_scores.find((s) => s.user_id === session.userId && s.contact_id === id && s.is_latest) || null;
    const previousOutbound = state.conversation_messages.filter((m) => m.user_id === session.userId && m.contact_id === id && m.direction === 'outbound');
    const candidateText = body.recommended_message !== undefined ? body.recommended_message.trim() : draft.recommended_message;
    const qg = evaluateMessageQuality({ message: candidateText, contact, score, motion: draft.motion, previousOutbound, conversationalObjective: draft.conversational_objective });
    draft.quality_gate = qg;

    if ((body.approval_status === 'APPROVED' || body.approval_status === 'MANUALLY_SENT') && contact.workflow_status === 'NOT_INTERESTED') {
      return NextResponse.json({ error: 'Blocked: contact is marked NOT_INTERESTED.' }, { status: 409 });
    }
    if (body.approval_status === 'MANUALLY_SENT' && draft.approval_status === 'MANUALLY_SENT') {
      return NextResponse.json({ error: 'Duplicate outreach prevented.' }, { status: 409 });
    }
    if (body.approval_status === 'APPROVED' && !qg.passed && !body.override_quality_gate) {
      return NextResponse.json({ error: 'Message quality gate blocked approval.', quality_gate: qg }, { status: 422 });
    }
    draft.recommended_message = candidateText;
    if (body.campaign_id) draft.campaign_id = body.campaign_id;
    if (body.campaign_label) draft.campaign_label = body.campaign_label;
    if (!body.approval_status && body.recommended_message !== undefined) {
      draft.approval_status = qg.passed ? 'EDITED' : 'REJECTED';
    }
    let followUpCreated: { id: string; due_date: string } | null = null;
    if (body.approval_status) {
      draft.approval_status = body.approval_status;
      if (body.approval_status === 'REJECTED') {
        if (['MESSAGE_READY', 'APPROVED'].includes(contact.workflow_status)) {
          contact.workflow_status = 'ANALYZED';
        }
      }
      if (body.approval_status === 'APPROVED') {
        draft.approved_at = ts;
        if (['NEW', 'ANALYZED', 'MESSAGE_READY'].includes(contact.workflow_status)) {
          contact.workflow_status = 'APPROVED';
        }
      }
      if (body.approval_status === 'MANUALLY_SENT') {
        draft.manually_sent_at = ts;
        contact.workflow_status = 'MANUALLY_SENT';
        contact.last_interaction_date = ts.slice(0, 10);
        let conv = state.conversations.find((cv) => cv.user_id === session.userId && cv.contact_id === id);
        if (!conv) {
          conv = {
            id: newId(),
            user_id: session.userId,
            contact_id: id,
            subject: `LinkedIn thread with ${contact.full_name}`,
            channel: 'linkedin_manual',
            intent_type: null,
            interest_level: null,
            objections: [],
            latest_summary: null,
            recommended_next_action: null,
            recommended_reply: null,
            recommended_stage: null,
            last_message_at: ts,
            created_at: ts,
            updated_at: ts,
          };
          state.conversations.push(conv);
        } else {
          conv.last_message_at = ts;
          conv.updated_at = ts;
        }
        state.conversation_messages.push({
          id: newId(),
          user_id: session.userId,
          conversation_id: conv.id,
          contact_id: id,
          direction: 'outbound',
          body: candidateText,
          sent_at: ts,
          ai_analysis: null,
          created_at: ts,
        });
        if (typeof body.schedule_follow_up_days === 'number' && body.schedule_follow_up_days >= 1) {
          const dueDate = new Date(Date.now() + body.schedule_follow_up_days * 86_400_000).toISOString().slice(0, 10);
          const dupFu = state.follow_ups.find(
            (f) => f.user_id === session.userId && f.contact_id === id && f.status === 'PENDING' && f.due_date === dueDate,
          );
          if (!dupFu) {
            const fuId = newId();
            state.follow_ups.push({
              id: fuId,
              user_id: session.userId,
              contact_id: id,
              title: `Follow up: ${contact.full_name}`,
              notes: body.campaign_label ? `Campaign: ${body.campaign_label}` : 'Scheduled automatically after manual LinkedIn send.',
              due_date: dueDate,
              priority: 'Medium',
              status: 'PENDING',
              completed_at: null,
              created_at: ts,
              updated_at: ts,
            });
            followUpCreated = { id: fuId, due_date: dueDate };
          }
        }
      }
    }
    draft.updated_at = ts;
    contact.updated_at = ts;
    recordActivity(state, session.userId, {
      contact_id: id,
      activity_type:
        body.approval_status === 'MANUALLY_SENT'
          ? 'message_manually_sent'
          : body.approval_status === 'APPROVED'
            ? 'message_approved'
            : body.approval_status === 'REJECTED'
              ? 'draft_rejected'
              : 'draft_updated',
      description: `Draft updated for ${contact.full_name} (${body.approval_status || 'edited'}).`,
    });
    writeLocalStore(state);
    return NextResponse.json({ draft, contact, quality_gate: qg, follow_up: followUpCreated });
  }, req);
}
