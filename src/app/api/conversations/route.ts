import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { readLocalStore } from '@/lib/db/local-adapter';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { fetchAllRows } from '@/lib/db/supabase-pagination';

export async function GET() {
  return withAuth(async (session) => {
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const [cRes, cvRes, mRes] = await Promise.all([
        fetchAllRows<{ id: string; full_name: string; company_name: string | null; current_designation: string | null; workflow_status: string; linkedin_url: string | null; is_investor: boolean }>(() =>
          supabase.from('contacts').select('id, full_name, company_name, current_designation, workflow_status, linkedin_url, is_investor').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true }),
        ),
        fetchAllRows<Record<string, unknown> & { id: string; contact_id: string }>(() =>
          supabase.from('conversations').select('*').eq('user_id', session.userId).order('last_message_at', { ascending: false }).order('id', { ascending: true }),
        ),
        fetchAllRows<Record<string, unknown> & { conversation_id: string }>(() =>
          supabase.from('conversation_messages').select('*').eq('user_id', session.userId).order('sent_at', { ascending: true }).order('id', { ascending: true }),
        ),
      ]);
      const cMap = new Map(cRes.data.map((c) => [c.id, c]));
      const threads = cvRes.data
        .filter((cv) => cMap.has(cv.contact_id))
        .map((cv) => {
          const ct = cMap.get(cv.contact_id)!;
          return {
            ...cv,
            contact_name: ct.full_name,
            company_name: ct.company_name,
            designation: ct.current_designation,
            workflow_status: ct.workflow_status,
            linkedin_url: ct.linkedin_url,
            is_investor: ct.is_investor,
            messages: mRes.data.filter((m) => m.conversation_id === cv.id),
          };
        });
      return NextResponse.json({ threads });
    }

    const state = readLocalStore();
    const contactMap = new Map(state.contacts.filter((c) => c.user_id === session.userId && !c.archived_at).map((c) => [c.id, c]));
    const threads = state.conversations
      .filter((cv) => cv.user_id === session.userId && contactMap.has(cv.contact_id))
      .sort((a, b) => (b.last_message_at || b.updated_at).localeCompare(a.last_message_at || a.updated_at))
      .map((cv) => {
        const contact = contactMap.get(cv.contact_id)!;
        const messages = state.conversation_messages.filter((m) => m.user_id === session.userId && m.conversation_id === cv.id).sort((a, b) => a.sent_at.localeCompare(b.sent_at));
        return { ...cv, contact_name: contact.full_name, company_name: contact.company_name, designation: contact.current_designation, workflow_status: contact.workflow_status, linkedin_url: contact.linkedin_url, is_investor: contact.is_investor, messages };
      });
    return NextResponse.json({ threads });
  });
}
