import { NextRequest, NextResponse } from 'next/server';
import { runReplyAgent } from '@/lib/ai/reply-agent';
import {
  fetchResendReceivedEmail,
  getOutreachFromAddress,
  sendResendEmail,
  verifySvixWebhookSignature,
} from '@/lib/channels/resend';
import { createSupabaseAdminClient, isSupabaseServiceRoleConfigured } from '@/lib/db/supabase-admin';
import { nowIso } from '@/lib/utils';

interface ResendWebhookEvent {
  type?: string;
  data?: {
    email_id?: string;
    message_id?: string;
    to?: string[] | string;
    from?: string;
    subject?: string;
    text?: string;
    bounce?: { type?: string; message?: string };
  };
}

function extractEmailAddress(raw?: string): string | null {
  if (!raw) return null;
  const match = raw.match(/<([^>]+@[^>]+)>/) || raw.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  return match ? match[1].trim().toLowerCase() : null;
}

/**
 * POST /api/webhooks/resend
 * Single unified Resend webhook (works on Resend Free plan's 1-webhook limit).
 * Handles:
 *   - email.bounced / email.complained -> auto-suppress + cancel queued follow-ups
 *   - email.received                   -> match contact, cancel follow-ups, run Reply Agent
 *   - email.delivered                  -> acknowledged cleanly
 */
export async function POST(req: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim() || '';
  if (!secret) {
    return NextResponse.json({ error: 'RESEND_WEBHOOK_SECRET is not configured.' }, { status: 503 });
  }

  const rawBody = await req.text();
  const valid = verifySvixWebhookSignature({
    rawBody,
    svixId: req.headers.get('svix-id'),
    svixTimestamp: req.headers.get('svix-timestamp'),
    svixSignature: req.headers.get('svix-signature'),
    secret,
  });
  if (!valid) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  let event: ResendWebhookEvent;
  try {
    event = JSON.parse(rawBody) as ResendWebhookEvent;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const type = event.type || '';
  const emailId = event.data?.email_id || null;
  const rawTo = event.data?.to;
  const recipients = (Array.isArray(rawTo) ? rawTo : rawTo ? [rawTo] : [])
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const ts = nowIso();

  if (!isSupabaseServiceRoleConfigured()) {
    return NextResponse.json({ ok: true, skipped: 'supabase_service_role_unconfigured', type });
  }

  const supabase = createSupabaseAdminClient();

  // Unified inbound reply handler (email.received on Resend Free 1-webhook plan)
  if (type === 'email.received') {
    let senderEmail = extractEmailAddress(event.data?.from);
    let incomingText = (event.data?.text || '').trim();
    let subject = event.data?.subject || 'Re: NatureXpress';

    // Resend's email.received webhook often omits body text — fetch full email by email_id
    if ((!incomingText || !senderEmail) && emailId) {
      const full = await fetchResendReceivedEmail(emailId);
      if (full) {
        senderEmail = senderEmail || extractEmailAddress(full.from || undefined);
        incomingText = incomingText || (full.text || '').trim();
        subject = event.data?.subject || full.subject || subject;
      }
    }

    if (!senderEmail || !incomingText) {
      return NextResponse.json({ ok: true, type, ignored: 'missing_sender_or_body' });
    }

    const { data: contact } = await supabase
      .from('contacts')
      .select('id, user_id, full_name, company_name, email')
      .ilike('email', senderEmail)
      .is('archived_at', null)
      .limit(1)
      .maybeSingle();

    if (!contact) {
      return NextResponse.json({ ok: true, type, ignored: 'unknown_contact', sender: senderEmail });
    }

    await supabase
      .from('outreach_sequences')
      .update({ status: 'replied', updated_at: ts })
      .eq('user_id', contact.user_id)
      .eq('contact_id', contact.id)
      .eq('status', 'queued');

    const { data: score } = await supabase
      .from('opportunity_scores')
      .select('recommended_product')
      .eq('user_id', contact.user_id)
      .eq('contact_id', contact.id)
      .eq('is_latest', true)
      .maybeSingle();

    const product = (score?.recommended_product as string | undefined) || 'TaxoBrain';
    const result = await runReplyAgent({
      incomingMessage: incomingText,
      senderName: (contact.full_name as string) || 'there',
      product,
      bookingUrl: process.env.CALCOM_BOOKING_URL?.trim() || null,
    });

    if (result.should_suppress_email) {
      await supabase.from('email_suppressions').upsert(
        {
          user_id: contact.user_id,
          email: senderEmail,
          normalized_email: senderEmail,
          reason: 'unsubscribed',
          source: 'inbound_reply',
        },
        { onConflict: 'user_id,normalized_email' },
      );
      await supabase
        .from('contacts')
        .update({ unsubscribed_at: ts, updated_at: ts })
        .eq('id', contact.id);
    }

    let autoSent = false;
    if (result.decision === 'auto_send') {
      const sendRes = await sendResendEmail({
        from: getOutreachFromAddress(product),
        to: senderEmail,
        subject: subject.startsWith('Re:') ? subject : `Re: ${subject}`,
        text: result.draft_reply,
        idempotencyKey: `reply:${contact.id}:${event.data?.message_id || event.data?.email_id || ts}`,
      });
      autoSent = sendRes.ok;
    }

    await supabase.from('outreach_activities').insert({
      user_id: contact.user_id,
      contact_id: contact.id,
      activity_type: 'CONVERSATION_LOGGED',
      description: `Inbound email reply (${result.intent}) — ${autoSent ? 'auto-replied' : result.decision}`,
      metadata: {
        channel: 'email_inbound',
        intent: result.intent,
        decision: result.decision,
        auto_sent: autoSent,
        draft_reply: result.draft_reply,
        guardrail_violations: result.guardrail_violations,
        reason: result.reason,
        incoming_preview: incomingText.slice(0, 300),
      },
    });

    return NextResponse.json({
      ok: true,
      type,
      contact_id: contact.id,
      intent: result.intent,
      decision: result.decision,
      auto_sent: autoSent,
    });
  }

  if (type === 'email.bounced' || type === 'email.complained') {
    const reason = type === 'email.complained' ? 'complaint' : 'hard_bounce';

    // Find owning sequence row if present
    let seqUserId: string | null = null;
    let seqContactId: string | null = null;
    if (emailId) {
      const { data: seq } = await supabase
        .from('outreach_sequences')
        .select('id, user_id, contact_id')
        .eq('provider_message_id', emailId)
        .maybeSingle();
      if (seq) {
        seqUserId = seq.user_id as string;
        seqContactId = seq.contact_id as string;
        await supabase
          .from('outreach_sequences')
          .update({ status: 'bounced', error_message: `${type}: ${event.data?.bounce?.message || ''}`.trim(), updated_at: ts })
          .eq('id', seq.id);
      }
    }

    if (seqUserId) {
      for (const email of recipients) {
        await supabase.from('email_suppressions').upsert(
          {
            user_id: seqUserId,
            email,
            normalized_email: email,
            reason,
            source: 'resend_webhook',
            notes: event.data?.bounce?.message || null,
          },
          { onConflict: 'user_id,normalized_email' },
        );
      }
      if (seqContactId) {
        await supabase
          .from('outreach_sequences')
          .update({ status: 'cancelled', updated_at: ts })
          .eq('user_id', seqUserId)
          .eq('contact_id', seqContactId)
          .eq('status', 'queued');
      }
    }
  }

  return NextResponse.json({ ok: true, type, email_id: emailId });
}
