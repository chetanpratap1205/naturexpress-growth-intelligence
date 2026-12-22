import type { SupabaseClient } from '@supabase/supabase-js';
import { getAIStatus, runContactPublicResearch } from '@/lib/ai/engine';
import {
  getOrCreateLocalPreferences,
  readLocalStore,
  recordActivity,
  writeLocalStore,
} from '@/lib/db/local-adapter';
import { sbGetOrCreatePreferences, sbLogActivity } from '@/lib/db/supabase-service';
import type { ContactRecord, ContactResearchRecord } from '@/lib/db/types';
import { newId, nowIso } from '@/lib/utils';

export function listLocalContactResearch(userId: string, contactId: string): ContactResearchRecord[] {
  const state = readLocalStore();
  return state.contact_research
    .filter((r) => r.user_id === userId && r.contact_id === contactId)
    .sort((a, b) => b.researched_at.localeCompare(a.researched_at));
}

export async function listSupabaseContactResearch(
  supabase: SupabaseClient,
  userId: string,
  contactId: string,
): Promise<{ records: ContactResearchRecord[]; migrationRequired: boolean }> {
  const { data, error } = await supabase
    .from('contact_research')
    .select('*')
    .eq('user_id', userId)
    .eq('contact_id', contactId)
    .order('researched_at', { ascending: false });

  if (error) {
    if (error.code === 'PGRST205' || error.code === '42P01' || /does not exist|could not find/i.test(error.message)) {
      return { records: [], migrationRequired: true };
    }
    throw new Error(error.message);
  }
  return { records: (data || []) as ContactResearchRecord[], migrationRequired: false };
}

/**
 * Runs selective public-source research for ONE contact and stores findings separately
 * from verified CSV fields. Never overwrites existing user/CSV-verified contact columns.
 */
export async function researchAndSaveContact(params: {
  userId: string;
  contactId: string;
  productFocus?: string | null;
  userSuppliedNotes?: string | null;
  jobId?: string | null;
  strictNoFallback?: boolean;
  supabase?: SupabaseClient | null;
}): Promise<{
  record: ContactResearchRecord;
  meta: {
    provider: string;
    model: string;
    estimated_cost_usd: number;
    tokens_used: number;
    is_fallback: boolean;
  };
  migrationRequired?: boolean;
}> {
  const ts = nowIso();

  if (params.supabase) {
    const supabase = params.supabase;
    const { data: contactRow } = await supabase
      .from('contacts')
      .select('*')
      .eq('user_id', params.userId)
      .eq('id', params.contactId)
      .is('archived_at', null)
      .maybeSingle();
    if (!contactRow) throw new Error('Contact not found.');
    const contact = contactRow as ContactRecord;
    const prefs = await sbGetOrCreatePreferences(supabase, params.userId);

    const { data: out, meta } = await runContactPublicResearch({
      contact,
      productFocus: params.productFocus,
      userSuppliedNotes: params.userSuppliedNotes,
      prefs,
      strictNoFallback: params.strictNoFallback,
    });

    const sourceMode: ContactResearchRecord['source_mode'] =
      params.userSuppliedNotes?.trim() && !meta.is_genuine_ai
        ? 'user_supplied'
        : 'gemini_google_search';

    const { data: inserted, error: insErr } = await supabase
      .from('contact_research')
      .insert({
        user_id: params.userId,
        contact_id: contact.id,
        source_mode: sourceMode,
        company_summary: out.company_summary,
        industry: out.industry,
        business_model: out.business_model,
        location: out.location,
        current_role_note: out.current_role_note,
        decision_maker_signal: out.decision_maker_signal,
        naturexpress_relevance: out.naturexpress_relevance,
        recent_developments: out.recent_developments,
        recommended_angle: out.recommended_angle,
        findings: out.findings,
        missing_information: out.missing_information,
        insufficient_info: out.insufficient_info,
        confidence_level: out.confidence_level,
        ai_provider: meta.provider,
        ai_model: meta.model,
        prompt_version: meta.prompt_version,
        researched_at: ts,
      })
      .select('*')
      .single();

    const migrationRequired = Boolean(
      insErr && (insErr.code === 'PGRST205' || insErr.code === '42P01' || /does not exist|could not find/i.test(insErr.message)),
    );
    if (insErr && !migrationRequired) {
      throw new Error(insErr.message);
    }

    // Update only metadata timestamp (never overwrite CSV-verified role/company/email/URL)
    if (!migrationRequired) {
      await supabase
        .from('contacts')
        .update({ last_researched_at: ts })
        .eq('user_id', params.userId)
        .eq('id', contact.id);
    }

    await supabase.from('ai_analysis_logs').insert({
      user_id: params.userId,
      contact_id: contact.id,
      job_id: params.jobId ?? null,
      operation: 'research_contact',
      provider: meta.provider,
      model: meta.model,
      prompt_id: meta.prompt_id,
      prompt_version: meta.prompt_version,
      status: meta.status,
      latency_ms: meta.latency_ms,
      input_tokens_est: meta.input_tokens_est,
      output_tokens_est: meta.output_tokens_est,
      input_tokens_actual: meta.input_tokens_actual,
      output_tokens_actual: meta.output_tokens_actual,
      thought_tokens_actual: meta.thought_tokens_actual,
      usage_source: meta.usage_source,
      estimated_cost_usd: meta.estimated_cost_usd,
      input_hash: meta.input_hash,
      error_message: meta.error_message,
    });

    await sbLogActivity(supabase, params.userId, {
      contact_id: contact.id,
      activity_type: 'contact_researched',
      description: `Researched ${contact.full_name} (${out.findings.length} finding(s), confidence: ${out.confidence_level}, ${meta.provider}/${meta.model}).`,
    });

    const fallbackRecord: ContactResearchRecord = {
      id: newId(),
      user_id: params.userId,
      contact_id: contact.id,
      source_mode: sourceMode,
      company_summary: out.company_summary,
      industry: out.industry,
      business_model: out.business_model,
      location: out.location,
      current_role_note: out.current_role_note,
      decision_maker_signal: out.decision_maker_signal,
      naturexpress_relevance: out.naturexpress_relevance,
      recent_developments: out.recent_developments,
      recommended_angle: out.recommended_angle,
      findings: out.findings,
      missing_information: out.missing_information,
      insufficient_info: out.insufficient_info,
      confidence_level: out.confidence_level,
      ai_provider: meta.provider,
      ai_model: meta.model,
      prompt_version: meta.prompt_version,
      researched_at: ts,
      created_at: ts,
      updated_at: ts,
    };

    const tokensUsed =
      (meta.input_tokens_actual ?? meta.input_tokens_est) +
      (meta.output_tokens_actual ?? meta.output_tokens_est) +
      (meta.thought_tokens_actual ?? 0);

    return {
      record: (inserted as ContactResearchRecord) || fallbackRecord,
      meta: {
        provider: meta.provider,
        model: meta.model,
        estimated_cost_usd: meta.estimated_cost_usd,
        tokens_used: tokensUsed,
        is_fallback: meta.is_fallback_warning,
      },
      migrationRequired,
    };
  }

  // Local workspace store
  const state = readLocalStore();
  const contact = state.contacts.find((c) => c.user_id === params.userId && c.id === params.contactId);
  if (!contact) throw new Error('Contact not found.');
  const prefs = getOrCreateLocalPreferences(state, params.userId);

  const { data: out, meta } = await runContactPublicResearch({
    contact,
    productFocus: params.productFocus,
    userSuppliedNotes: params.userSuppliedNotes,
    prefs,
    strictNoFallback: params.strictNoFallback,
  });

  const s = readLocalStore();
  const ct = s.contacts.find((c) => c.user_id === params.userId && c.id === params.contactId);
  if (!ct) throw new Error('Contact deleted during research.');

  const sourceMode: ContactResearchRecord['source_mode'] =
    params.userSuppliedNotes?.trim() && !meta.is_genuine_ai
      ? 'user_supplied'
      : 'gemini_google_search';

  const record: ContactResearchRecord = {
    id: newId(),
    user_id: params.userId,
    contact_id: ct.id,
    source_mode: sourceMode,
    company_summary: out.company_summary,
    industry: out.industry,
    business_model: out.business_model,
    location: out.location,
    current_role_note: out.current_role_note,
    decision_maker_signal: out.decision_maker_signal,
    naturexpress_relevance: out.naturexpress_relevance,
    recent_developments: out.recent_developments,
    recommended_angle: out.recommended_angle,
    findings: out.findings,
    missing_information: out.missing_information,
    insufficient_info: out.insufficient_info,
    confidence_level: out.confidence_level,
    ai_provider: meta.provider,
    ai_model: meta.model,
    prompt_version: meta.prompt_version,
    researched_at: ts,
    created_at: ts,
    updated_at: ts,
  };
  s.contact_research.unshift(record);
  ct.last_researched_at = ts;
  ct.updated_at = ts;

  s.ai_analysis_logs.unshift({
    id: newId(),
    user_id: params.userId,
    contact_id: ct.id,
    job_id: params.jobId ?? null,
    operation: 'research_contact',
    provider: meta.provider || getAIStatus().active_provider,
    model: meta.model,
    prompt_id: meta.prompt_id,
    prompt_version: meta.prompt_version,
    status: meta.status,
    latency_ms: meta.latency_ms,
    input_tokens_est: meta.input_tokens_est,
    output_tokens_est: meta.output_tokens_est,
    input_tokens_actual: meta.input_tokens_actual,
    output_tokens_actual: meta.output_tokens_actual,
    thought_tokens_actual: meta.thought_tokens_actual,
    usage_source: meta.usage_source,
    estimated_cost_usd: meta.estimated_cost_usd,
    input_hash: meta.input_hash,
    error_message: meta.error_message,
    created_at: ts,
  });

  recordActivity(s, params.userId, {
    contact_id: ct.id,
    activity_type: 'contact_researched',
    description: `Researched ${ct.full_name} (${out.findings.length} finding(s), confidence: ${out.confidence_level}).`,
  });
  writeLocalStore(s);

  const tokensUsed =
    (meta.input_tokens_actual ?? meta.input_tokens_est) +
    (meta.output_tokens_actual ?? meta.output_tokens_est) +
    (meta.thought_tokens_actual ?? 0);

  return {
    record,
    meta: {
      provider: meta.provider,
      model: meta.model,
      estimated_cost_usd: meta.estimated_cost_usd,
      tokens_used: tokensUsed,
      is_fallback: meta.is_fallback_warning,
    },
  };
}
