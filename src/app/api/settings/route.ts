import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAIStatus } from '@/lib/ai/engine';
import { listPromptRegistry } from '@/lib/ai/prompts';
import { withAuth } from '@/lib/api-helpers';
import { isLocalPasscodeRequired } from '@/lib/auth';
import { COMPLIANCE_CHARTER } from '@/lib/constants';
import { readLocalStore } from '@/lib/db/local-adapter';
import { getPreferences, updatePreferences } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbGetOrCreatePreferences } from '@/lib/db/supabase-service';

const prefsSchema = z.object({
  founder_name: z.string().min(2).max(120).optional(),
  company_name: z.string().min(2).max(120).optional(),
  founder_bio: z.string().max(1000).optional(),
  default_language: z.enum(['en', 'hinglish']).optional(),
  ai_provider: z.enum(['gemini', 'openai', 'rules_baseline']).optional(),
  gemini_model: z.string().min(2).max(100).optional(),
  openai_model: z.string().min(2).max(100).optional(),
  signature_line: z.string().max(160).optional(),
  daily_outreach_target: z.number().int().min(1).max(100).optional(),
  require_explicit_approval: z.boolean().optional(),
});

export async function GET() {
  return withAuth(async (session) => {
    const useSupabase = isSupabaseConfigured();
    if (useSupabase) {
      const supabase = await createSupabaseServerClient();
      const [preferences, logsRes, auditRes] = await Promise.all([
        sbGetOrCreatePreferences(supabase, session.userId),
        supabase.from('ai_analysis_logs').select('*').eq('user_id', session.userId).order('created_at', { ascending: false }).limit(40),
        supabase.from('outreach_activities').select('*').eq('user_id', session.userId).order('created_at', { ascending: false }).limit(40),
      ]);
      return NextResponse.json({
        preferences,
        health: {
          supabase_configured: true,
          supabase_service_role_configured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()),
          local_passcode_enabled: false,
          auth_mode: session.mode,
          ai: getAIStatus(),
        },
        prompt_registry: listPromptRegistry(),
        ai_logs: logsRes.data || [],
        audit_logs: auditRes.data || [],
        compliance: COMPLIANCE_CHARTER,
      });
    }

    const prefs = getPreferences(session.userId);
    const state = readLocalStore();
    return NextResponse.json({
      preferences: prefs,
      health: {
        supabase_configured: false,
        supabase_service_role_configured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()),
        local_passcode_enabled: isLocalPasscodeRequired(),
        auth_mode: session.mode,
        ai: getAIStatus(),
      },
      prompt_registry: listPromptRegistry(),
      ai_logs: state.ai_analysis_logs.filter((l) => l.user_id === session.userId).slice(0, 40),
      audit_logs: state.outreach_activities.filter((a) => a.user_id === session.userId).slice(0, 40),
      compliance: COMPLIANCE_CHARTER,
    });
  });
}

export async function PATCH(req: NextRequest) {
  return withAuth(async (session) => {
    const patch = prefsSchema.parse(await req.json());
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      await sbGetOrCreatePreferences(supabase, session.userId);
      const { data, error } = await supabase.from('user_preferences').update(patch).eq('user_id', session.userId).select('*').single();
      if (error) throw new Error(error.message);
      return NextResponse.json({ preferences: data });
    }
    const prefs = updatePreferences(session.userId, patch);
    return NextResponse.json({ preferences: prefs });
  }, req);
}
