import { NextRequest, NextResponse } from 'next/server';
import { runReplyAgent } from '@/lib/ai/reply-agent';
import {
  sendWhatsAppCloudText,
  verifyMetaWebhookSignature,
} from '@/lib/channels/whatsapp-cloud';
import { normalizeWhatsAppPhone } from '@/lib/channels/whatsapp-presets';
import { createSupabaseAdminClient, isSupabaseServiceRoleConfigured } from '@/lib/db/supabase-admin';

interface MetaWebhookBody {
  entry?: Array<{
    changes?: Array<{
      value?: {
        messages?: Array<{
          from?: string;
          id?: string;
          type?: string;
          text?: { body?: string };
        }>;
        contacts?: Array<{
          wa_id?: string;
          profile?: { name?: string };
        }>;
      };
    }>;
  }>;
}

/**
 * GET /api/webhooks/whatsapp
 * Meta Webhook verification challenge handshake.
 */
export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get('hub.mode');
  const token = req.nextUrl.searchParams.get('hub.verify_token');
  const challenge = req.nextUrl.searchParams.get('hub.challenge');
  const expected = process.env.WHATSAPP_VERIFY_TOKEN?.trim();

  if (!expected) {
    return NextResponse.json({ error: 'WHATSAPP_VERIFY_TOKEN is not configured.' }, { status: 503 });
  }
  if (mode === 'subscribe' && token === expected && challenge) {
    return new NextResponse(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  return NextResponse.json({ error: 'Verification failed.' }, { status: 403 });
}

/**
 * POST /api/webhooks/whatsapp
 * Receives inbound WhatsApp messages, verifies Meta HMAC-SHA256 signature,
 * and routes straight into the exact same Reply Agent pipeline as email.
 */
export async function POST(req: NextRequest) {
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() || '';
  if (!appSecret) {
    return NextResponse.json({ error: 'WHATSAPP_APP_SECRET is not configured.' }, { status: 503 });
  }

  const rawBody = await req.text();
  const valid = verifyMetaWebhookSignature(
    rawBody,
    req.headers.get('x-hub-signature-256'),
    appSecret,
  );
  if (!valid) {
    return NextResponse.json({ error: 'Invalid Meta signature.' }, { status: 401 });
  }

  let body: MetaWebhookBody;
  try {
    body = JSON.parse(rawBody) as MetaWebhookBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const value = body.entry?.[0]?.changes?.[0]?.value;
  const message = value?.messages?.[0];
  const senderPhone = normalizeWhatsAppPhone(message?.from);
  const incomingText = message?.text?.body?.trim() || '';
  const senderName = value?.contacts?.[0]?.profile?.name || 'there';

  if (!senderPhone || !incomingText) {
    return NextResponse.json({ ok: true, ignored: 'no_text_message' });
  }

  const reply = await runReplyAgent({
    incomingMessage: incomingText,
    senderName,
    bookingUrl: process.env.CALCOM_BOOKING_URL?.trim() || null,
  });

  let autoSent = false;
  if (reply.decision === 'auto_send') {
    const sent = await sendWhatsAppCloudText({
      to: senderPhone,
      body: reply.draft_reply,
    });
    autoSent = sent.ok;
  }

  if (isSupabaseServiceRoleConfigured()) {
    const supabase = createSupabaseAdminClient();
    const { data: contact } = await supabase
      .from('contacts')
      .select('id, user_id')
      .eq('whatsapp_phone', senderPhone)
      .is('archived_at', null)
      .limit(1)
      .maybeSingle();

    if (contact) {
      await supabase.from('outreach_activities').insert({
        user_id: contact.user_id,
        contact_id: contact.id,
        activity_type: 'CONVERSATION_LOGGED',
        description: `Inbound WhatsApp (${reply.intent}) — ${autoSent ? 'auto-replied' : reply.decision}`,
        metadata: {
          channel: 'whatsapp_api',
          from: senderPhone,
          intent: reply.intent,
          decision: reply.decision,
          auto_sent: autoSent,
          draft_reply: reply.draft_reply,
          incoming_preview: incomingText.slice(0, 300),
        },
      });
    }
  }

  return NextResponse.json({
    ok: true,
    intent: reply.intent,
    decision: reply.decision,
    auto_sent: autoSent,
  });
}
