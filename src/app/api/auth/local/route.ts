import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { timingSafeEqual } from 'node:crypto';
import { createSignedLocalSessionToken, LOCAL_PASSCODE_COOKIE } from '@/lib/auth';
import { isSupabaseConfigured, createSupabaseServerClient } from '@/lib/db/supabase-config';
import { checkOriginCsrf } from '@/lib/env';
import { checkRateLimit } from '@/lib/rate-limit';

const localLoginSchema = z.object({
  mode: z.literal('local').optional(),
  passcode: z.string().min(1),
});

const supabaseLoginSchema = z.object({
  mode: z.literal('supabase'),
  action: z.enum(['signin', 'signup']).default('signin'),
  email: z.string().email(),
  password: z.string().min(6),
});

export async function POST(req: NextRequest) {
  const csrf = checkOriginCsrf(req);
  if (csrf) return csrf;

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rl = checkRateLimit(`auth:${ip}`, 10, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Too many login attempts. Retry in ${rl.retryAfterSeconds}s.` },
      { status: 429 },
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  if (isSupabaseConfigured()) {
    const parsed = supabaseLoginSchema.safeParse({
      ...(typeof raw === 'object' && raw !== null ? raw : {}),
      mode: 'supabase',
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please enter a valid email and password (min 6 characters).' },
        { status: 400 },
      );
    }
    const body = parsed.data;
    const supabase = await createSupabaseServerClient();
    if (body.action === 'signup') {
      const { data, error } = await supabase.auth.signUp({
        email: body.email,
        password: body.password,
      });
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      return NextResponse.json({
        authenticated: Boolean(data.session),
        needs_confirmation: !data.session,
        mode: 'supabase',
        email: data.user?.email,
      });
    }
    const { data, error } = await supabase.auth.signInWithPassword({
      email: body.email,
      password: body.password,
    });
    if (error || !data.user) {
      return NextResponse.json(
        { error: error?.message || 'Invalid email or password' },
        { status: 401 },
      );
    }
    return NextResponse.json({
      authenticated: true,
      mode: 'supabase',
      email: data.user.email,
    });
  }

  const configured = process.env.NRI_ADMIN_PASSCODE?.trim();
  if (!configured) {
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'NRI_ADMIN_PASSCODE or Supabase Auth must be configured in production.' },
        { status: 403 },
      );
    }
    return NextResponse.json({ authenticated: true, mode: 'local_open' });
  }

  const parsedLocal = localLoginSchema.safeParse(raw);
  if (!parsedLocal.success) {
    return NextResponse.json({ error: 'Passcode is required.' }, { status: 400 });
  }
  const body = parsedLocal.data;
  const a = Buffer.from(body.passcode);
  const b = Buffer.from(configured);
  const valid = a.length === b.length && timingSafeEqual(a, b);
  if (!valid) {
    return NextResponse.json({ error: 'Invalid passcode' }, { status: 401 });
  }

  const token = createSignedLocalSessionToken();
  const res = NextResponse.json({ authenticated: true, mode: 'local_passcode' });
  res.cookies.set(LOCAL_PASSCODE_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}

export async function GET() {
  return NextResponse.json({
    auth_mode: isSupabaseConfigured()
      ? 'supabase'
      : process.env.NRI_ADMIN_PASSCODE?.trim()
        ? 'local_passcode'
        : 'local_open',
  });
}

export async function DELETE(req: NextRequest) {
  const csrf = checkOriginCsrf(req);
  if (csrf) return csrf;

  if (isSupabaseConfigured()) {
    try {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.signOut();
    } catch {
      // Proceed to clear local cookie if present
    }
  }
  const res = NextResponse.json({ signed_out: true });
  res.cookies.set(LOCAL_PASSCODE_COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}
