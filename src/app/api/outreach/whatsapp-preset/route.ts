import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { buildWhatsAppPresets, extractWhatsAppPhoneFromText, normalizeWhatsAppPhone } from '@/lib/channels/whatsapp-presets';
import { readLocalStore, recordActivity, writeLocalStore } from '@/lib/db/local-adapter';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbLogActivity } from '@/lib/db/supabase-service';
import type { ContactRecord } from '@/lib/db/types';
import { nowIso } from '@/lib/utils';

const logWaSchema = z.object({
  contact_id: z.string().min(1),
  preset_kind: z.enum(['opening', 'followup', 'demo_link', 'pricing_summary']),
  product: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  message: z.string().min(1).max(2000),
});

/**
 * GET /api/outreach/whatsapp-preset?contactId=...&product=...
 * Returns the 4 ready-to-tap wa.me preset links (₹0 cost, zero Meta API required).
 */
export async function GET(req: NextRequest) {
  return withAuth(async (session) => {
    const contactId = req.nextUrl.searchParams.get('contactId')?.trim();
    const productParam = req.nextUrl.searchParams.get('product')?.trim() || null;
    if (!contactId) {
      return NextResponse.json({ error: 'contactId is required' }, { status: 400 });
    }

    let contact: ContactRecord | null = null;
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase
        .from('contacts')
        .select('*')
        .eq('id', contactId)
        .eq('user_id', session.userId)
        .maybeSingle();
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      contact = (data as ContactRecord) || null;
    } else {
      const state = readLocalStore();
      contact = state.contacts.find((c) => c.id === contactId && c.user_id === session.userId) || null;
    }

    if (!contact) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    const rawPhone =
      (contact as ContactRecord & { whatsapp_phone?: string | null }).whatsapp_phone ||
      extractWhatsAppPhoneFromText(contact.existing_conversation_notes) ||
      null;
    const phone = normalizeWhatsAppPhone(rawPhone);

    const presets = buildWhatsAppPresets({
      fullName: contact.full_name,
      companyName: contact.company_name,
      phone,
      product: productParam || 'TaxoBrain',
      bookingUrl: process.env.CALCOM_BOOKING_URL?.trim() || null,
    });

    return NextResponse.json({
      contact_id: contact.id,
      phone,
      presets,
    });
  });
}

/**
 * POST /api/outreach/whatsapp-preset
 * Logs a 1-tap manual WhatsApp launch into outreach_activities so contacts aren't messaged twice.
 */
export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const parsed = logWaSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request body', details: parsed.error.flatten() }, { status: 400 });
    }

    const { contact_id, preset_kind, product, phone, message } = parsed.data;
    const normalizedPhone = normalizeWhatsAppPhone(phone);
    const ts = nowIso();
    const description = `Opened 1-tap WhatsApp preset (${preset_kind}${product ? ` · ${product}` : ''})${normalizedPhone ? ` to +${normalizedPhone}` : ''}`;

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      // Best-effort update on contacts.last_wa_clicked_at (works once migration 007 is applied)
      await supabase
        .from('contacts')
        .update({ last_wa_clicked_at: ts, last_interaction_date: ts.slice(0, 10) })
        .eq('id', contact_id)
        .eq('user_id', session.userId);
      await sbLogActivity(supabase, session.userId, {
        contact_id,
        activity_type: 'MESSAGE_SENT_MANUALLY',
        description,
        metadata: {
          channel: 'whatsapp_manual',
          preset_kind,
          product: product || null,
          phone: normalizedPhone,
          message_preview: message.slice(0, 180),
        },
      });
    } else {
      const state = readLocalStore();
      const contact = state.contacts.find((c) => c.id === contact_id && c.user_id === session.userId);
      if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
      contact.last_interaction_date = ts.slice(0, 10);
      contact.updated_at = ts;
      recordActivity(state, session.userId, {
        contact_id,
        activity_type: 'MESSAGE_SENT_MANUALLY',
        description,
        metadata: {
          channel: 'whatsapp_manual',
          preset_kind,
          product: product || null,
          phone: normalizedPhone,
          message_preview: message.slice(0, 180),
        },
      });
      writeLocalStore(state);
    }

    return NextResponse.json({ ok: true, logged_at: ts, phone: normalizedPhone });
  });
}
