import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import { readLocalStore, recordActivity, writeLocalStore } from '@/lib/db/local-adapter';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { fetchAllRows } from '@/lib/db/supabase-pagination';
import { sbLogActivity } from '@/lib/db/supabase-service';
import { newId, nowIso, todayDateStr } from '@/lib/utils';

const createSchema = z.object({
  contact_id: z.string().min(1),
  title: z.string().min(2).max(200),
  notes: z.string().max(1500).nullable().optional(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  priority: z.enum(['High', 'Medium', 'Low']).default('Medium'),
});

const patchSchema = z.object({
  id: z.string().min(1),
  status: z.enum(['PENDING', 'COMPLETED', 'SNOOZED', 'CANCELLED']).optional(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  title: z.string().min(2).max(200).optional(),
  notes: z.string().max(1500).nullable().optional(),
  priority: z.enum(['High', 'Medium', 'Low']).optional(),
});

export async function GET() {
  return withAuth(async (session) => {
    const today = todayDateStr();
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const [cRes, fRes] = await Promise.all([
        fetchAllRows<{ id: string; full_name: string; company_name: string | null; workflow_status: string; linkedin_url: string | null }>(() =>
          supabase.from('contacts').select('id, full_name, company_name, workflow_status, linkedin_url').eq('user_id', session.userId).is('archived_at', null).order('id', { ascending: true }),
        ),
        fetchAllRows<Record<string, unknown> & { contact_id: string; status: string; due_date: string }>(() =>
          supabase.from('follow_ups').select('*').eq('user_id', session.userId).order('due_date', { ascending: true }).order('id', { ascending: true }),
        ),
      ]);
      const cMap = new Map(cRes.data.map((c) => [c.id, c]));
      const items = fRes.data
        .filter((f) => cMap.has(f.contact_id))
        .map((f) => {
          const ct = cMap.get(f.contact_id)!;
          return { ...f, contact_name: ct.full_name, company_name: ct.company_name, workflow_status: ct.workflow_status, linkedin_url: ct.linkedin_url, is_overdue: f.status === 'PENDING' && f.due_date < today, is_due_today: f.status === 'PENDING' && f.due_date === today };
        });
      return NextResponse.json({
        items,
        summary: {
          overdue: items.filter((i) => i.is_overdue).length,
          due_today: items.filter((i) => i.is_due_today).length,
          upcoming: items.filter((i) => i.status === 'PENDING' && i.due_date > today).length,
          completed: items.filter((i) => i.status === 'COMPLETED').length,
        },
      });
    }

    const state = readLocalStore();
    const contactMap = new Map(state.contacts.filter((c) => c.user_id === session.userId && !c.archived_at).map((c) => [c.id, c]));
    const items = state.follow_ups.filter((f) => f.user_id === session.userId && contactMap.has(f.contact_id)).sort((a, b) => a.due_date.localeCompare(b.due_date)).map((f) => {
      const contact = contactMap.get(f.contact_id)!;
      return { ...f, contact_name: contact.full_name, company_name: contact.company_name, workflow_status: contact.workflow_status, linkedin_url: contact.linkedin_url, is_overdue: f.status === 'PENDING' && f.due_date < today, is_due_today: f.status === 'PENDING' && f.due_date === today };
    });
    return NextResponse.json({
      items,
      summary: {
        overdue: items.filter((i) => i.is_overdue).length,
        due_today: items.filter((i) => i.is_due_today).length,
        upcoming: items.filter((i) => i.status === 'PENDING' && i.due_date > today).length,
        completed: items.filter((i) => i.status === 'COMPLETED').length,
      },
    });
  });
}

export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const body = createSchema.parse(await req.json());
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const { data: contact } = await supabase.from('contacts').select('id, full_name').eq('user_id', session.userId).eq('id', body.contact_id).maybeSingle();
      if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
      const { data: dup } = await supabase.from('follow_ups').select('id').eq('user_id', session.userId).eq('contact_id', body.contact_id).eq('due_date', body.due_date).eq('status', 'PENDING').ilike('title', body.title.trim()).maybeSingle();
      if (dup) return NextResponse.json({ error: 'An identical pending follow-up already exists for this date.' }, { status: 409 });
      const { data: item, error } = await supabase.from('follow_ups').insert({ user_id: session.userId, contact_id: body.contact_id, title: body.title.trim(), notes: body.notes?.trim() || null, due_date: body.due_date, priority: body.priority, status: 'PENDING' }).select('*').single();
      if (error) throw new Error(error.message);
      await sbLogActivity(supabase, session.userId, { contact_id: body.contact_id, activity_type: 'follow_up_created', description: `Scheduled follow-up "${item.title}" for ${contact.full_name} on ${item.due_date}.` });
      return NextResponse.json({ follow_up: item }, { status: 201 });
    }

    const state = readLocalStore();
    const contact = state.contacts.find((c) => c.user_id === session.userId && c.id === body.contact_id);
    if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    const duplicate = state.follow_ups.find((f) => f.user_id === session.userId && f.contact_id === body.contact_id && f.status === 'PENDING' && f.due_date === body.due_date && f.title.trim().toLowerCase() === body.title.trim().toLowerCase());
    if (duplicate) return NextResponse.json({ error: 'An identical pending follow-up already exists for this date.', follow_up: duplicate }, { status: 409 });
    const ts = nowIso();
    const item = { id: newId(), user_id: session.userId, contact_id: body.contact_id, title: body.title.trim(), notes: body.notes?.trim() || null, due_date: body.due_date, priority: body.priority, status: 'PENDING' as const, completed_at: null, created_at: ts, updated_at: ts };
    state.follow_ups.push(item);
    recordActivity(state, session.userId, { contact_id: body.contact_id, activity_type: 'follow_up_created', description: `Scheduled follow-up "${item.title}" for ${contact.full_name} on ${item.due_date}.` });
    writeLocalStore(state);
    return NextResponse.json({ follow_up: item }, { status: 201 });
  }, req);
}

export async function PATCH(req: NextRequest) {
  return withAuth(async (session) => {
    const body = patchSchema.parse(await req.json());
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      const patch: Record<string, unknown> = {};
      if (body.status) { patch.status = body.status; if (body.status === 'COMPLETED') patch.completed_at = nowIso(); }
      if (body.due_date) patch.due_date = body.due_date;
      if (body.title) patch.title = body.title.trim();
      if (body.notes !== undefined) patch.notes = body.notes?.trim() || null;
      if (body.priority) patch.priority = body.priority;
      const { data: item, error } = await supabase.from('follow_ups').update(patch).eq('user_id', session.userId).eq('id', body.id).select('*').single();
      if (error || !item) return NextResponse.json({ error: 'Follow-up not found' }, { status: 404 });
      return NextResponse.json({ follow_up: item });
    }

    const state = readLocalStore();
    const item = state.follow_ups.find((f) => f.user_id === session.userId && f.id === body.id);
    if (!item) return NextResponse.json({ error: 'Follow-up not found' }, { status: 404 });
    if (body.status) { item.status = body.status; if (body.status === 'COMPLETED') item.completed_at = nowIso(); }
    if (body.due_date) item.due_date = body.due_date;
    if (body.title) item.title = body.title.trim();
    if (body.notes !== undefined) item.notes = body.notes?.trim() || null;
    if (body.priority) item.priority = body.priority;
    item.updated_at = nowIso();
    writeLocalStore(state);
    return NextResponse.json({ follow_up: item });
  }, req);
}

export async function DELETE(req: NextRequest) {
  return withAuth(async (session) => {
    const id = req.nextUrl.searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Follow-up id required' }, { status: 400 });
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      await supabase.from('follow_ups').delete().eq('user_id', session.userId).eq('id', id);
      return NextResponse.json({ deleted: true });
    }
    const state = readLocalStore();
    state.follow_ups = state.follow_ups.filter((f) => !(f.user_id === session.userId && f.id === id));
    writeLocalStore(state);
    return NextResponse.json({ deleted: true });
  }, req);
}
