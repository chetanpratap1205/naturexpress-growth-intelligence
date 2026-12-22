import { NextResponse } from 'next/server';

export function getRuntimeEnvSummary() {
  const isProd = process.env.NODE_ENV === 'production';
  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()),
  );
  const serviceRoleConfigured = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const openaiConfigured = Boolean(process.env.OPENAI_API_KEY?.trim());
  const localPasscodeConfigured = Boolean(process.env.NRI_ADMIN_PASSCODE?.trim());
  const allowLocalInProd = process.env.NRI_ALLOW_LOCAL_STORE_IN_PRODUCTION === 'true';

  const nodeMajor = Number(process.versions.node.split('.')[0] || 0);
  const isNodeLts = nodeMajor === 20 || nodeMajor === 22 || nodeMajor === 24;

  const warnings: string[] = [];
  if (isProd && !supabaseConfigured) {
    warnings.push(
      'Supabase is not configured in production. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (local JSON storage is ephemeral on serverless hosts).',
    );
  }
  if (isProd && !supabaseConfigured && !localPasscodeConfigured) {
    warnings.push(
      'CRITICAL: Running in production without Supabase Auth or NRI_ADMIN_PASSCODE leaves endpoints open.',
    );
  }
  if (!geminiConfigured && !openaiConfigured) {
    warnings.push(
      'No LLM API key (GEMINI_API_KEY / OPENAI_API_KEY) configured. Analysis runs on explicitly labeled deterministic rules baseline only.',
    );
  }
  if (!isNodeLts) {
    warnings.push(
      `Node.js v${process.versions.node} is a non-LTS release. Pin Node.js 22 LTS or 24 LTS in production deployment.`,
    );
  }

  return {
    node_version: process.versions.node,
    is_node_lts: isNodeLts,
    node_env: process.env.NODE_ENV || 'development',
    supabase_configured: supabaseConfigured,
    supabase_service_role_configured: serviceRoleConfigured,
    gemini_configured: geminiConfigured,
    openai_configured: openaiConfigured,
    local_passcode_configured: localPasscodeConfigured,
    allow_local_in_prod: allowLocalInProd,
    local_store_blocked_in_prod: isProd && !supabaseConfigured && !allowLocalInProd && process.env.VERCEL === '1',
    warnings,
  };
}

export function assertLocalStoreAllowed(): void {
  if (
    process.env.VERCEL === '1' &&
    process.env.NRI_ALLOW_LOCAL_STORE_IN_PRODUCTION !== 'true'
  ) {
    throw new Error(
      'Local JSON file storage is disabled on serverless production deployments (Vercel). Configure Supabase PostgreSQL credentials and wire the Supabase repository adapter before deploying.',
    );
  }
}

export function checkOriginCsrf(req: Request): NextResponse | null {
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  if (!origin || !host) return null;
  try {
    const originHost = new URL(origin).host;
    if (originHost !== host) {
      return NextResponse.json(
        { error: 'Cross-origin state-changing request rejected.' },
        { status: 403 },
      );
    }
  } catch {
    return NextResponse.json({ error: 'Invalid Origin header.' }, { status: 403 });
  }
  return null;
}
