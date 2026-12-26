import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import {
  buildHighUrgencyWaMessages,
  resolveWaVertical,
  type WaDraftSet,
  type WaVertical,
} from '@/lib/channels/whatsapp-queue-copy';
import { normalizeWhatsAppPhone } from '@/lib/channels/whatsapp-presets';
import { readLocalStore, writeLocalStore } from '@/lib/db/local-adapter';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { todayDateStr } from '@/lib/utils';

export interface WaQueueContact {
  id: string;
  full_name: string;
  company_name: string | null;
  current_designation: string | null;
  location: string | null;
  email: string | null;
  linkedin_url: string | null;
  whatsapp_phone: string;
  vertical: WaVertical;
  business_category: string | null;
  workflow_status: string;
  composite_score: number | null;
  last_wa_clicked_at: string | null;
  verified_source: string | null;
  is_confirmed_wa_link: boolean;
  is_replied: boolean;
  drafts: WaDraftSet;
}

const patchSchema = z.object({
  contact_id: z.string().min(1),
  action: z.enum(['reset_clicked']),
});

function extractPhoneSource(verifiedFacts?: unknown): string | null {
  if (!Array.isArray(verifiedFacts)) return null;
  const hit = verifiedFacts.find((f) =>
    String(f).toLowerCase().includes('official phone/whatsapp'),
  );
  if (!hit) return null;
  const m = String(hit).match(/verified from\s+(.+)$/i);
  return m ? m[1].trim() : String(hit);
}

export async function GET() {
  return withAuth(async (session) => {
    const today = todayDateStr();
    const items: WaQueueContact[] = [];

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const [cRes, sRes] = await Promise.all([
        fetchAllRows<{
          id: string;
          full_name: string;
          company_name: string | null;
          current_designation: string | null;
          location: string | null;
          email: string | null;
          linkedin_url: string | null;
          whatsapp_phone: string | null;
          business_category: string | null;
          workflow_status: string;
          last_wa_clicked_at: string | null;
          verified_facts: unknown;
        }>(() =>
          supabase
            .from('contacts')
            .select(
              'id,full_name,company_name,current_designation,location,email,linkedin_url,whatsapp_phone,business_category,workflow_status,last_wa_clicked_at,verified_facts',
            )
            .eq('user_id', session.userId)
            .is('archived_at', null)
            .not('whatsapp_phone', 'is', null)
            .order('id', { ascending: true }),
        ),
        fetchAllRows<{ contact_id: string; composite_score: number; recommended_product: string | null }>(() =>
          supabase
            .from('opportunity_scores')
            .select('contact_id,composite_score,recommended_product')
            .eq('user_id', session.userId)
            .eq('is_latest', true)
            .order('id', { ascending: true }),
        ),
      ]);

      const scoreMap = new Map(sRes.data.map((s) => [s.contact_id, s]));

      for (const c of cRes.data) {
        const normalized = normalizeWhatsAppPhone(c.whatsapp_phone);
        if (!normalized) continue;
        const sc = scoreMap.get(c.id);
        const vertical = resolveWaVertical(
          c.business_category,
          sc?.recommended_product,
          c.company_name,
          c.full_name,
        );
        const src = extractPhoneSource(c.verified_facts);
        const isConfirmedWa = Boolean(src && src.startsWith('http') && !src.includes('target_accounts'));
        items.push({
          id: c.id,
          full_name: c.full_name,
          company_name: c.company_name,
          current_designation: c.current_designation,
          location: c.location,
          email: c.email,
          linkedin_url: c.linkedin_url,
          whatsapp_phone: normalized,
          vertical,
          business_category: c.business_category,
          workflow_status: c.workflow_status,
          composite_score: sc?.composite_score ?? null,
          last_wa_clicked_at: c.last_wa_clicked_at,
          verified_source: src,
          is_confirmed_wa_link: isConfirmedWa,
          is_replied: c.workflow_status === 'REPLIED',
          drafts: buildHighUrgencyWaMessages({
            fullName: c.full_name,
            companyName: c.company_name,
            location: c.location,
            vertical,
            workflowStatus: c.workflow_status,
          }),
        });
      }
    } else {
      const state = readLocalStore();
      const scores = new Map(
        state.opportunity_scores
          .filter((s) => s.user_id === session.userId && s.is_latest)
          .map((s) => [s.contact_id, s]),
      );
      for (const c of state.contacts) {
        if (c.user_id !== session.userId || c.archived_at || !c.whatsapp_phone) continue;
        const normalized = normalizeWhatsAppPhone(c.whatsapp_phone);
        if (!normalized) continue;
        const sc = scores.get(c.id);
        const vertical = resolveWaVertical(
          c.business_category,
          sc?.recommended_product,
          c.company_name,
          c.full_name,
        );
        items.push({
          id: c.id,
          full_name: c.full_name,
          company_name: c.company_name,
          current_designation: c.current_designation,
          location: c.location,
          email: c.email,
          linkedin_url: c.linkedin_url,
          whatsapp_phone: normalized,
          vertical,
          business_category: c.business_category,
          workflow_status: c.workflow_status,
          composite_score: sc?.composite_score ?? null,
          last_wa_clicked_at: c.last_wa_clicked_at ?? null,
          verified_source: extractPhoneSource(c.verified_facts),
          is_confirmed_wa_link: false,
          is_replied: c.workflow_status === 'REPLIED',
          drafts: buildHighUrgencyWaMessages({
            fullName: c.full_name,
            companyName: c.company_name,
            location: c.location,
            vertical,
            workflowStatus: c.workflow_status,
          }),
        });
      }
    }

    // Smart priority order: Replied -> Highest Score -> Confirmed site source -> Name
    items.sort((a, b) => {
      if (a.is_replied !== b.is_replied) return a.is_replied ? -1 : 1;
      const aScore = a.composite_score ?? -1;
      const bScore = b.composite_score ?? -1;
      if (aScore !== bScore) return bScore - aScore;
      if (a.is_confirmed_wa_link !== b.is_confirmed_wa_link) return a.is_confirmed_wa_link ? -1 : 1;
      return a.full_name.localeCompare(b.full_name);
    });

    const openedTotal = items.filter((i) => Boolean(i.last_wa_clicked_at)).length;
    const openedToday = items.filter((i) => i.last_wa_clicked_at?.slice(0, 10) === today).length;
    const summary = {
      total_verified: items.length,
      pending: items.length - openedTotal,
      opened_total: openedTotal,
      opened_today: openedToday,
      daily_target: 25,
      by_vertical: {
        'doctor-diary': items.filter((i) => i.vertical === 'doctor-diary').length,
        taxobrain: items.filter((i) => i.vertical === 'taxobrain').length,
        'eudr-compliance': items.filter((i) => i.vertical === 'eudr-compliance').length,
        other: items.filter((i) => i.vertical === 'other').length,
      },
    };

    return NextResponse.json({ items, summary });
  });
}

export async function PATCH(req: NextRequest) {
  return withAuth(async (session) => {
    const body = patchSchema.parse(await req.json());
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const { error } = await supabase
        .from('contacts')
        .update({ last_wa_clicked_at: null })
        .eq('id', body.contact_id)
        .eq('user_id', session.userId);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ ok: true });
    }
    const state = readLocalStore();
    const c = state.contacts.find((x) => x.id === body.contact_id && x.user_id === session.userId);
    if (!c) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    c.last_wa_clicked_at = null;
    writeLocalStore(state);
    return NextResponse.json({ ok: true });
  }, req);
}
