import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { requireSession, type AuthSession } from '@/lib/auth';
import { checkOriginCsrf } from '@/lib/env';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function withAuth(
  handler: (session: AuthSession) => Promise<NextResponse>,
  req?: Request,
): Promise<NextResponse> {
  try {
    if (req && STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      const csrfError = checkOriginCsrf(req);
      if (csrfError) return csrfError;
    }
    const session = await requireSession();
    return await handler(session);
  } catch (err) {
    if (err instanceof Error && err.message === 'UNAUTHORIZED') {
      return NextResponse.json(
        { error: 'Authentication required. Please sign in.' },
        { status: 401 },
      );
    }
    if (err instanceof SyntaxError) {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400 },
      );
    }
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          error: 'Validation failed',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
        { status: 400 },
      );
    }
    console.error('[NRI API Error]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal server error' },
      { status: 500 },
    );
  }
}
