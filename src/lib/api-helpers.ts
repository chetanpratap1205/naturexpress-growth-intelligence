import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { requireSession, type AuthSession } from '@/lib/auth';

export async function withAuth(
  handler: (session: AuthSession) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    const session = await requireSession();
    return await handler(session);
  } catch (err) {
    if (err instanceof Error && err.message === 'UNAUTHORIZED') {
      return NextResponse.json(
        { error: 'Authentication required. Please sign in.' },
        { status: 401 },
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
