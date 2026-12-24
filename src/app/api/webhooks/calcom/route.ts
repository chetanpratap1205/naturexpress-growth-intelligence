import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseServiceRoleConfigured } from '@/lib/db/supabase-admin';
import { nowIso } from '@/lib/utils';

interface CalComWebhookBody {
  triggerEvent?: string;
  payload?: {
    title?: string;
    startTime?: string;
    attendees?: Array<{ email?: string; name?: string }>;
  };
}

function verifyCalComSignature(rawBody: string, headerSig: string | null, secret: string): boolean {
  if (!headerSig || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(headerSig.trim().toLowerCase());
  const b = Buffer.from(expected.toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * POST /api/webhooks/calcom
 * Receives Cal.com BOOKING_CREATED events, cancels remaining cold follow-ups,
 * and logs the scheduled demo directly on the matching contact in Supabase.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const secret = process.env.CALCOM_WEBHOOK_SECRET?.trim();
  if (secret) {
    const valid = verifyCalComSignature(rawBody, req.headers.get('x-cal-signature-256'), secret);
    if (!valid) {
      return NextResponse.json({ error: 'Invalid Cal.com signature.' }, { status: 401 });
    }
  }

  let body: CalComWebhookBody;
  try {
    body = JSON.parse(rawBody) as CalComWebhookBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const event = body.triggerEvent || '';
  const attendeeEmail = body.payload?.attendees?.[0]?.email?.trim().toLowerCase() || null;

  if (event !== 'BOOKING_CREATED' || !attendeeEmail) {
    return NextResponse.json({ ok: true, ignored: true, event });
  }

  if (!isSupabaseServiceRoleConfigured()) {
    return NextResponse.json({ ok: true, skipped: 'supabase_service_role_unconfigured', attendeeEmail });
  }

  const supabase = createSupabaseAdminClient();
  const ts = nowIso();
  const { data: contact } = await supabase
    .from('contacts')
    .select('id, user_id')
    .ilike('email', attendeeEmail)
    .is('archived_at', null)
    .limit(1)
    .maybeSingle();

  if (contact) {
    // Stop cold follow-ups immediately once a demo is booked
    await supabase
      .from('outreach_sequences')
      .update({ status: 'cancelled', updated_at: ts })
      .eq('user_id', contact.user_id)
      .eq('contact_id', contact.id)
      .eq('status', 'queued');

    await supabase.from('outreach_activities').insert({
      user_id: contact.user_id,
      contact_id: contact.id,
      activity_type: 'STATUS_CHANGED',
      description: `Demo booked via Cal.com (${body.payload?.startTime || 'scheduled'})`,
      metadata: {
        channel: 'calcom',
        title: body.payload?.title || null,
        start_time: body.payload?.startTime || null,
        attendee_email: attendeeEmail,
      },
    });
  }

  return NextResponse.json({ ok: true, event, attendee_email: attendeeEmail, matched: Boolean(contact) });
}
