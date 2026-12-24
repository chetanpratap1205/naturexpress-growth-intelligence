import { NextRequest, NextResponse } from 'next/server';
import { verifyUnsubscribeToken } from '@/lib/channels/unsubscribe';
import { createSupabaseAdminClient, isSupabaseServiceRoleConfigured } from '@/lib/db/supabase-admin';
import { nowIso } from '@/lib/utils';

async function applyUnsubscribe(token: string) {
  const payload = verifyUnsubscribeToken(token);
  if (!payload) {
    return { ok: false, status: 400, email: null as string | null, error: 'Invalid or expired unsubscribe token.' };
  }

  if (isSupabaseServiceRoleConfigured()) {
    const supabase = createSupabaseAdminClient();
    const ts = nowIso();
    const normalizedEmail = payload.email.trim().toLowerCase();

    await supabase.from('email_suppressions').upsert(
      {
        user_id: payload.userId,
        email: normalizedEmail,
        normalized_email: normalizedEmail,
        reason: 'unsubscribed',
        source: 'one_click_link',
      },
      { onConflict: 'user_id,normalized_email' },
    );

    await supabase
      .from('contacts')
      .update({ unsubscribed_at: ts, updated_at: ts })
      .eq('id', payload.contactId)
      .eq('user_id', payload.userId);

    await supabase
      .from('outreach_sequences')
      .update({ status: 'cancelled', updated_at: ts })
      .eq('user_id', payload.userId)
      .eq('contact_id', payload.contactId)
      .eq('status', 'queued');
  }

  return { ok: true, status: 200, email: payload.email, error: null as string | null };
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || '';
  const result = await applyUnsubscribe(token);

  const html = result.ok
    ? `<!doctype html><html><body style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:80px auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
        <h2 style="margin:0 0 8px;color:#0f172a;">You are unsubscribed</h2>
        <p style="color:#475569;line-height:1.5;"><strong>${result.email}</strong> has been removed from NatureXpress outreach. You will not receive further automated emails from us.</p>
      </body></html>`
    : `<!doctype html><html><body style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:80px auto;padding:24px;border:1px solid #fecaca;border-radius:12px;">
        <h2 style="margin:0 0 8px;color:#991b1b;">Invalid unsubscribe link</h2>
        <p style="color:#475569;">${result.error}</p>
      </body></html>`;

  return new NextResponse(html, {
    status: result.status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

// RFC 8058 One-Click List-Unsubscribe-Post support
export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || '';
  const result = await applyUnsubscribe(token);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true, unsubscribed: result.email });
}
