import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';

export const LOCAL_WORKSPACE_USER_ID = '00000000-0000-4000-8000-000000000001';
export const LOCAL_PASSCODE_COOKIE = 'nri_local_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthSession {
  userId: string;
  email: string;
  mode: 'supabase' | 'local';
  displayName: string;
}

function getSigningSecret(): string {
  const explicit = process.env.NRI_SESSION_SECRET?.trim();
  const passcode = process.env.NRI_ADMIN_PASSCODE?.trim();
  if (explicit) return explicit;
  if (passcode) {
    // Derived deterministically from the server-only passcode so sessions survive restarts
    return createHmac('sha256', 'nri-local-session-v1').update(passcode).digest('hex');
  }
  return 'nri-dev-only-unsigned-disabled';
}

export function createSignedLocalSessionToken(): string {
  const payload = JSON.stringify({
    sub: LOCAL_WORKSPACE_USER_ID,
    exp: Date.now() + SESSION_TTL_MS,
  });
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedLocalSessionToken(token?: string | null): boolean {
  if (!token || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  const expected = createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
    };
    if (parsed.sub !== LOCAL_WORKSPACE_USER_ID) return false;
    if (!parsed.exp || Date.now() > parsed.exp) return false;
    return true;
  } catch {
    return false;
  }
}

export function isLocalPasscodeRequired(): boolean {
  return !isSupabaseConfigured() && Boolean(process.env.NRI_ADMIN_PASSCODE?.trim());
}

export async function getSession(): Promise<AuthSession | null> {
  if (isSupabaseConfigured()) {
    try {
      const supabase = await createSupabaseServerClient();
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (error || !user) return null;
      return {
        userId: user.id,
        email: user.email || 'founder@naturexpress.in',
        mode: 'supabase',
        displayName:
          (user.user_metadata?.full_name as string | undefined) ||
          user.email?.split('@')[0] ||
          'Founder',
      };
    } catch {
      return null;
    }
  }

  // Block completely open access in production unless explicitly opted into local open dev
  if (
    process.env.NODE_ENV === 'production' &&
    !isLocalPasscodeRequired() &&
    process.env.NRI_ALLOW_OPEN_LOCAL_IN_PRODUCTION !== 'true'
  ) {
    return null;
  }

  if (isLocalPasscodeRequired()) {
    const cookieStore = await cookies();
    const token = cookieStore.get(LOCAL_PASSCODE_COOKIE)?.value;
    if (!verifySignedLocalSessionToken(token)) return null;
  }

  return {
    userId: LOCAL_WORKSPACE_USER_ID,
    email: 'founder@local.naturexpress.in',
    mode: 'local',
    displayName: 'Founder (Local Workspace)',
  };
}

export async function requireSession(): Promise<AuthSession> {
  const session = await getSession();
  if (!session) {
    throw new Error('UNAUTHORIZED');
  }
  return session;
}
