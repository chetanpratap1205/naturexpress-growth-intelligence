import { NextResponse } from 'next/server';
import { getRuntimeEnvSummary } from '@/lib/env';

/**
 * Lightweight readiness/liveness endpoint for uptime checks and deployments.
 * Exposes NO secrets, tokens, or user data.
 */
export async function GET() {
  const env = getRuntimeEnvSummary();
  return NextResponse.json(
    {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime_seconds: Math.round(process.uptime()),
      storage_mode: env.supabase_configured ? 'supabase' : 'local',
      ai_configured: env.gemini_configured || env.openai_configured,
      node_version: env.node_version,
      is_node_lts: env.is_node_lts,
    },
    {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    },
  );
}
