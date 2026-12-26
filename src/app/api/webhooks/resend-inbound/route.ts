import { NextRequest, NextResponse } from 'next/server';
import { runReplyAgent, stripQuotedEmailReply } from '@/lib/ai/reply-agent';
import { getOutreachFromAddress, sendResendEmail, verifySvixWebhookSignature } from '@/lib/channels/resend';
import { createSupabaseAdminClient, isSupabaseServiceRoleConfigured } from '@/lib/db/supabase-admin';
import { nowIso } from '@/lib/utils';

interface InboundEmailEvent {
  type?: string;
  data?: {
    from?: string;
    to?: string[] | string;
    subject?: string;
    text?: string;
    html?: string;
    message_id?: string;
  };
}

function extractEmailAddress(raw?: string): string | null {
  if (!raw) return null;
  const match = raw.match(/<([^>]+@[^>]+)>/) || raw.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  return match ? match[1].trim().toLowerCase() : null;
}

/**
 * POST /api/webhooks/resend-inbound
 * Receives prospect email replies via Resend Inbound (inbound.naturexpress.in),
 * cancels queued cold follow-ups immediately, logs to CRM, and runs the Reply Agent.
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

  let event: InboundEmailEvent;
  try {
    event = JSON.parse(rawBody) as InboundEmailEvent;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const senderEmail = extractEmailAddress(event.data?.from);
  const rawIncomingText = (event.data?.text || '').trim();
  const incomingText = stripQuotedEmailReply(rawIncomingText);
  const subject = event.data?.subject || 'Re: NatureXpress';

  if (!senderEmail || !incomingText) {
    return NextResponse.json({ ok: true, ignored: 'missing_sender_or_body' });
  }

  if (!isSupabaseServiceRoleConfigured()) {
    return NextResponse.json({ ok: true, skipped: 'supabase_service_role_unconfigured' });
  }

  const supabase = createSupabaseAdminClient();
  const ts = nowIso();

  // Match sender email to existing contact
  const { data: contact } = await supabase
    .from('contacts')
    .select('id, user_id, full_name, company_name, email')
    .ilike('email', senderEmail)
    .is('archived_at', null)
    .limit(1)
    .maybeSingle();

  if (!contact) {
    return NextResponse.json({ ok: true, ignored: 'unknown_contact', sender: senderEmail });
  }

  // Cancel all pending cold follow-ups immediately
  await supabase
    .from('outreach_sequences')
    .update({ status: 'replied', updated_at: ts })
    .eq('user_id', contact.user_id)
    .eq('contact_id', contact.id)
    .eq('status', 'queued');

  // Determine product context from latest opportunity score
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
      idempotencyKey: `reply:${contact.id}:${event.data?.message_id || ts}`,
    });
    autoSent = sendRes.ok;
  }

  // Log inbound event in outreach_activities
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
    contact_id: contact.id,
    intent: result.intent,
    decision: result.decision,
    auto_sent: autoSent,
  });
}
