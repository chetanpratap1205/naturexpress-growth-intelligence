import type { SupabaseClient } from '@supabase/supabase-js';
import { getAIStatus, runContactClassification, runMessageGeneration } from '@/lib/ai/engine';
import { evaluateMessageQuality } from '@/lib/ai/message-quality-gate';
import {
  extractVerifiedFacts,
  identifyMissingContactFields,
} from '@/lib/ai/phase2-enrichment';
import { PRODUCT_CATALOG } from '@/lib/constants';
import {
  getOrCreateLocalPreferences,
  readLocalStore,
  recordActivity,
  writeLocalStore,
} from '@/lib/db/local-adapter';
import { runDuplicateScan } from '@/lib/db/service';
import { chunkArray, fetchAllRows } from '@/lib/db/supabase-pagination';
import { sbGetOrCreatePreferences, sbLogActivity, sbRunDuplicateScan } from '@/lib/db/supabase-service';
import { researchAndSaveContact } from '@/lib/research/service';
import type {
  AutomationSettingsRecord,
  ContactRecord,
  JobType,
  OpportunityScoreRecord,
  OutreachDraftRecord,
  ProcessingJobRecord,
} from '@/lib/db/types';
import { clampScore, newId, nowIso, sha256Short, todayDateStr } from '@/lib/utils';

const STALE_LOCK_MINUTES = 5;

function defaultAutomationSettings(userId: string): AutomationSettingsRecord {
  const ts = nowIso();
  return {
    id: newId(),
    user_id: userId,
    is_paused: false,
    auto_analyze_on_import: true,
    auto_draft_high_priority: true,
    auto_dedupe_on_import: true,
    auto_followup_suggestions: true,
    daily_priority_refresh: true,
    strict_ai_mode: true,
    batch_size: 5,
    concurrency: 2,
    max_jobs_per_minute: 12,
    daily_ai_cost_limit_usd: 2.0,
    last_run_at: null,
    last_run_summary: null,
    created_at: ts,
    updated_at: ts,
  };
}

function isMissingRelationError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === 'PGRST205' ||
    err.code === '42P01' ||
    Boolean(err.message && /could not find the table|does not exist/i.test(err.message))
  );
}

export function buildIdempotencyKey(
  jobType: JobType,
  contactId: string | null,
  versionTag?: string,
): string {
  const base = `${jobType}:${contactId || 'workspace'}:${versionTag || 'v2'}`;
  return sha256Short(base);
}

// ============================================================
// SETTINGS
// ============================================================

export function getLocalAutomationSettings(userId: string): AutomationSettingsRecord {
  const state = readLocalStore();
  let s = state.automation_settings.find((x) => x.user_id === userId);
  if (!s) {
    s = defaultAutomationSettings(userId);
    state.automation_settings.push(s);
    writeLocalStore(state);
  }
  return s;
}

export function updateLocalAutomationSettings(
  userId: string,
  patch: Partial<AutomationSettingsRecord>,
): AutomationSettingsRecord {
  const state = readLocalStore();
  let s = state.automation_settings.find((x) => x.user_id === userId);
  if (!s) {
    s = defaultAutomationSettings(userId);
    state.automation_settings.push(s);
  }
  Object.assign(s, patch, { updated_at: nowIso() });
  writeLocalStore(state);
  return s;
}

export async function sbGetAutomationSettings(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ settings: AutomationSettingsRecord; migrationRequired: boolean }> {
  const { data, error } = await supabase
    .from('automation_settings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (isMissingRelationError(error)) {
    return { settings: defaultAutomationSettings(userId), migrationRequired: true };
  }
  if (data) {
    return { settings: data as AutomationSettingsRecord, migrationRequired: false };
  }
  const defaults = {
    user_id: userId,
    is_paused: false,
    auto_analyze_on_import: true,
    auto_draft_high_priority: true,
    auto_dedupe_on_import: true,
    auto_followup_suggestions: true,
    daily_priority_refresh: true,
    strict_ai_mode: true,
    batch_size: 5,
    concurrency: 2,
    max_jobs_per_minute: 12,
    daily_ai_cost_limit_usd: 2.0,
  };
  const { data: created, error: insErr } = await supabase
    .from('automation_settings')
    .insert(defaults)
    .select('*')
    .single();
  if (isMissingRelationError(insErr) || !created) {
    return { settings: defaultAutomationSettings(userId), migrationRequired: isMissingRelationError(insErr) };
  }
  return { settings: created as AutomationSettingsRecord, migrationRequired: false };
}

export async function sbUpdateAutomationSettings(
  supabase: SupabaseClient,
  userId: string,
  patch: Partial<AutomationSettingsRecord>,
): Promise<AutomationSettingsRecord> {
  const { migrationRequired } = await sbGetAutomationSettings(supabase, userId);
  if (migrationRequired) {
    throw new Error('Migration 003_phase2_automation_discovery.sql must be applied in Supabase SQL Editor first.');
  }
  const { data, error } = await supabase
    .from('automation_settings')
    .update(patch)
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data as AutomationSettingsRecord;
}

// ============================================================
// ENQUEUE (WITH DUPLICATE PREVENTION / IDEMPOTENCY)
// ============================================================

export function enqueueLocalJobs(
  userId: string,
  jobs: Array<{
    contact_id?: string | null;
    job_type: JobType;
    priority?: number;
    payload?: Record<string, unknown>;
    batch_id?: string | null;
    campaign_id?: string | null;
    version_tag?: string;
  }>,
): { enqueued: number; skipped_existing: number; job_ids: string[] } {
  const state = readLocalStore();
  let enqueued = 0;
  let skipped = 0;
  const jobIds: string[] = [];
  const ts = nowIso();

  for (const item of jobs) {
    const cid = item.contact_id ?? null;
    const key = buildIdempotencyKey(item.job_type, cid, item.version_tag);
    const existing = state.processing_jobs.find(
      (j) => j.user_id === userId && j.idempotency_key === key,
    );
    if (existing && ['PENDING', 'PROCESSING', 'COMPLETED'].includes(existing.status)) {
      skipped += 1;
      continue;
    }
    if (existing) {
      // Allow re-queueing failed/cancelled jobs by resetting them cleanly
      existing.status = 'PENDING';
      existing.attempts = 0;
      existing.locked_by = null;
      existing.locked_at = null;
      existing.run_after = ts;
      existing.last_error = null;
      existing.priority = item.priority ?? existing.priority;
      existing.payload = item.payload ?? existing.payload;
      existing.batch_id = item.batch_id ?? existing.batch_id;
      existing.campaign_id = item.campaign_id ?? existing.campaign_id ?? null;
      existing.updated_at = ts;
      jobIds.push(existing.id);
      enqueued += 1;
    } else {
      const rec: ProcessingJobRecord = {
        id: newId(),
        user_id: userId,
        contact_id: cid,
        job_type: item.job_type,
        idempotency_key: key,
        status: 'PENDING',
        priority: item.priority ?? 50,
        attempts: 0,
        max_attempts: 3,
        locked_by: null,
        locked_at: null,
        run_after: ts,
        started_at: null,
        completed_at: null,
        last_error: null,
        error_history: [],
        payload: item.payload ?? {},
        result_summary: null,
        batch_id: item.batch_id ?? null,
        campaign_id: item.campaign_id ?? null,
        ai_provider: null,
        ai_model: null,
        tokens_used: null,
        estimated_cost_usd: null,
        duration_ms: null,
        created_at: ts,
        updated_at: ts,
      };
      state.processing_jobs.unshift(rec);
      jobIds.push(rec.id);
      enqueued += 1;
    }

    if (cid && item.job_type === 'analyze_contact') {
      const c = state.contacts.find((x) => x.user_id === userId && x.id === cid);
      if (c) {
        c.processing_status = 'QUEUED';
        c.missing_fields = identifyMissingContactFields(c);
        c.updated_at = ts;
      }
    }
  }

  writeLocalStore(state);
  return { enqueued, skipped_existing: skipped, job_ids: jobIds };
}

export async function sbEnqueueJobs(
  supabase: SupabaseClient,
  userId: string,
  jobs: Array<{
    contact_id?: string | null;
    job_type: JobType;
    priority?: number;
    payload?: Record<string, unknown>;
    batch_id?: string | null;
    campaign_id?: string | null;
    version_tag?: string;
  }>,
): Promise<{ enqueued: number; skipped_existing: number; job_ids: string[]; migrationRequired: boolean }> {
  const ts = nowIso();
  const rows = jobs.map((item) => ({
    user_id: userId,
    contact_id: item.contact_id ?? null,
    job_type: item.job_type,
    idempotency_key: buildIdempotencyKey(item.job_type, item.contact_id ?? null, item.version_tag),
    status: 'PENDING',
    priority: item.priority ?? 50,
    payload: item.payload ?? {},
    batch_id: item.batch_id ?? null,
    ...(item.campaign_id ? { campaign_id: item.campaign_id } : {}),
    run_after: ts,
  }));

  if (rows.length === 0) return { enqueued: 0, skipped_existing: 0, job_ids: [], migrationRequired: false };

  const created: Array<{ id: string; contact_id: string | null; job_type: string }> = [];
  for (const batch of chunkArray(rows, 200)) {
    const { data, error } = await supabase
      .from('processing_jobs')
      .upsert(batch, { onConflict: 'user_id,idempotency_key', ignoreDuplicates: true })
      .select('id, contact_id, job_type');

    if (isMissingRelationError(error)) {
      return { enqueued: 0, skipped_existing: 0, job_ids: [], migrationRequired: true };
    }
    if (error) throw new Error(error.message);
    if (data) created.push(...(data as Array<{ id: string; contact_id: string | null; job_type: string }>));
  }

  const analyzeContactIds = created
    .filter((r) => r.job_type === 'analyze_contact' && r.contact_id)
    .map((r) => r.contact_id as string);
  for (const idChunk of chunkArray(analyzeContactIds, 200)) {
    await supabase
      .from('contacts')
      .update({ processing_status: 'QUEUED' })
      .eq('user_id', userId)
      .in('id', idChunk);
  }

  return {
    enqueued: created.length,
    skipped_existing: rows.length - created.length,
    job_ids: created.map((r) => r.id),
    migrationRequired: false,
  };
}

// ============================================================
// LOCAL QUEUE WORKER (ATOMIC LOCK, RETRY, BACKOFF, COST CAP)
// ============================================================

function estimateLocalTodayCost(userId: string): number {
  const state = readLocalStore();
  const today = todayDateStr();
  return state.ai_analysis_logs
    .filter((l) => l.user_id === userId && l.created_at.slice(0, 10) === today)
    .reduce((sum, l) => sum + (l.estimated_cost_usd || 0), 0);
}

function recoverStaleLocalLocks(userId: string) {
  const state = readLocalStore();
  const cutoff = Date.now() - STALE_LOCK_MINUTES * 60_000;
  let changed = false;
  for (const j of state.processing_jobs) {
    if (j.user_id === userId && j.status === 'PROCESSING' && j.locked_at && Date.parse(j.locked_at) < cutoff) {
      j.status = j.attempts >= j.max_attempts ? 'DEAD_LETTER' : 'PENDING';
      j.locked_by = null;
      j.locked_at = null;
      j.last_error = `${j.last_error || ''} [Recovered from stale lock]`.trim();
      j.updated_at = nowIso();
      changed = true;
    }
  }
  if (changed) writeLocalStore(state);
}

async function executeSingleLocalJob(
  userId: string,
  job: ProcessingJobRecord,
  settings: AutomationSettingsRecord,
): Promise<{ ok: boolean; error?: string }> {
  const t0 = Date.now();
  const workerState = readLocalStore();
  const prefs = getOrCreateLocalPreferences(workerState, userId);

  try {
    if (job.job_type === 'scan_duplicates') {
      const scan = runDuplicateScan(userId);
      finishLocalJob(userId, job.id, {
        status: 'COMPLETED',
        result_summary: scan,
        duration_ms: Date.now() - t0,
      });
      return { ok: true };
    }

    if (job.job_type === 'daily_priority_refresh') {
      finishLocalJob(userId, job.id, {
        status: 'COMPLETED',
        result_summary: { refreshed_at: nowIso() },
        duration_ms: Date.now() - t0,
      });
      return { ok: true };
    }

    if (!job.contact_id) {
      throw new Error(`Job ${job.job_type} requires a contact_id.`);
    }

    const contact = workerState.contacts.find((c) => c.user_id === userId && c.id === job.contact_id);
    if (!contact) throw new Error(`Contact ${job.contact_id} not found.`);

    const strictAi = settings.strict_ai_mode && getAIStatus().active_provider !== 'rules_baseline';

    if (job.job_type === 'analyze_contact' || job.job_type === 'refresh_score') {
      contact.processing_status = 'PROCESSING';
      contact.missing_fields = identifyMissingContactFields(contact);
      writeLocalStore(workerState);

      const latestResearch =
        workerState.contact_research
          .filter((r) => r.user_id === userId && r.contact_id === contact.id)
          .sort((a, b) => b.researched_at.localeCompare(a.researched_at))[0] || null;

      const { data: cls, meta } = await runContactClassification(contact, prefs, {
        strictNoFallback: strictAi,
        latestResearch,
      });

      const s = readLocalStore();
      const ct = s.contacts.find((x) => x.user_id === userId && x.id === job.contact_id);
      if (!ct) throw new Error('Contact deleted during processing.');

      // Save verified vs inferred strictly separated
      const verifiedFacts = extractVerifiedFacts(ct);
      ct.verified_facts = verifiedFacts;
      ct.inferred_facts = {
        seniority: cls.seniority,
        inferred_industry: cls.inferred_industry,
        decision_making_authority_summary: cls.decision_making_authority_summary,
        potential_business_relevance: cls.potential_business_relevance,
        confidence_level: cls.confidence_level || 'Low',
      };
      ct.missing_fields = identifyMissingContactFields(ct);
      ct.seniority = cls.seniority;
      if (!ct.industry && cls.inferred_industry) {
        ct.industry = cls.inferred_industry;
        ct.field_provenance = { ...ct.field_provenance, industry: 'ai_inferred' };
      }
      ct.decision_making_authority = cls.decision_making_authority_summary;
      ct.potential_business_relevance = cls.potential_business_relevance;
      ct.business_category = cls.categories.find((c) => c.is_primary)?.category || cls.categories[0]?.category || null;
      ct.is_investor = Boolean(
        cls.investor_assessment?.is_investor || cls.categories.some((c) => c.category === 'Investor'),
      );
      ct.last_analyzed_at = nowIso();
      ct.processing_status = 'READY_FOR_REVIEW';
      ct.ready_for_review_at = nowIso();
      if (ct.workflow_status === 'NEW') ct.workflow_status = 'ANALYZED';
      ct.updated_at = nowIso();

      // Replace classifications
      s.contact_classifications = s.contact_classifications.filter(
        (x) => !(x.user_id === userId && x.contact_id === ct.id),
      );
      for (const cat of cls.categories) {
        s.contact_classifications.push({
          id: newId(),
          user_id: userId,
          contact_id: ct.id,
          category: cat.category,
          product_id: cat.product_id,
          confidence: clampScore(cat.confidence),
          is_primary: cat.is_primary,
          rationale: cat.rationale,
          source: meta.is_genuine_ai ? 'ai_inferred' : 'rules_baseline',
          prompt_version: meta.prompt_version,
          created_at: nowIso(),
        });
      }

      // Replace latest opportunity score with 5-product matches
      for (const prev of s.opportunity_scores) {
        if (prev.user_id === userId && prev.contact_id === ct.id && prev.is_latest) {
          prev.is_latest = false;
        }
      }
      const scoreRec: OpportunityScoreRecord = {
        id: newId(),
        user_id: userId,
        contact_id: ct.id,
        business_relevance: clampScore(cls.scores.business_relevance),
        decision_making_authority: clampScore(cls.scores.decision_making_authority),
        potential_buying_intent: clampScore(cls.scores.potential_buying_intent),
        investment_relevance: clampScore(cls.scores.investment_relevance),
        partnership_relevance: clampScore(cls.scores.partnership_relevance),
        composite_score: clampScore(cls.composite_score),
        outreach_priority: cls.outreach_priority,
        recommended_product: cls.recommended_product,
        recommended_motion: cls.recommended_motion,
        score_rationale: cls.score_rationale,
        opportunity_explanation: cls.opportunity_explanation,
        confidence_notes: cls.confidence_notes,
        confidence_level: cls.confidence_level || 'Low',
        insufficient_info: Boolean(cls.insufficient_info),
        product_matches: cls.product_matches || [],
        is_fallback: meta.is_fallback_warning,
        analysis_source: meta.is_genuine_ai ? 'ai_inferred' : 'rules_baseline',
        prompt_version: meta.prompt_version,
        is_latest: true,
        created_at: nowIso(),
      };
      s.opportunity_scores.push(scoreRec);

      // Log AI execution with real token & cost usage
      s.ai_analysis_logs.unshift({
        id: newId(),
        user_id: userId,
        contact_id: ct.id,
        job_id: job.id,
        operation: job.job_type,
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
        created_at: nowIso(),
      });

      recordActivity(s, userId, {
        contact_id: ct.id,
        activity_type: 'auto_analyzed',
        description: `Auto-analyzed ${ct.full_name} → ${scoreRec.recommended_product} (${scoreRec.composite_score}/100, ${scoreRec.outreach_priority}, ${meta.provider}/${meta.model}).`,
      });
      writeLocalStore(s);

      // Automatically chain draft generation for High/Medium non-skip contacts
      if (
        settings.auto_draft_high_priority &&
        !scoreRec.insufficient_info &&
        scoreRec.recommended_motion !== 'skip' &&
        (scoreRec.outreach_priority === 'High' || scoreRec.outreach_priority === 'Medium') &&
        ct.workflow_status !== 'NOT_INTERESTED'
      ) {
        enqueueLocalJobs(userId, [
          {
            contact_id: ct.id,
            job_type: 'generate_draft',
            priority: scoreRec.outreach_priority === 'High' ? 75 : 45,
            batch_id: job.batch_id,
            campaign_id: job.campaign_id ?? null,
            payload: job.payload?.campaign_label ? { campaign_label: job.payload.campaign_label } : {},
            version_tag: scoreRec.id,
          },
        ]);
      }

      const tokensUsed =
        (meta.input_tokens_actual ?? meta.input_tokens_est) +
        (meta.output_tokens_actual ?? meta.output_tokens_est) +
        (meta.thought_tokens_actual ?? 0);

      finishLocalJob(userId, job.id, {
        status: 'COMPLETED',
        ai_provider: meta.provider,
        ai_model: meta.model,
        tokens_used: tokensUsed,
        estimated_cost_usd: meta.estimated_cost_usd,
        duration_ms: Date.now() - t0,
        result_summary: {
          recommended_product: scoreRec.recommended_product,
          composite_score: scoreRec.composite_score,
          priority: scoreRec.outreach_priority,
          is_fallback: meta.is_fallback_warning,
          confidence: scoreRec.confidence_level,
        },
      });
      return { ok: true };
    }

    if (job.job_type === 'generate_draft') {
      const score =
        workerState.opportunity_scores.find(
          (x) => x.user_id === userId && x.contact_id === contact.id && x.is_latest,
        ) || null;
      const previousOutbound = workerState.conversation_messages.filter(
        (m) => m.user_id === userId && m.contact_id === contact.id && m.direction === 'outbound',
      );
      const latestResearch =
        workerState.contact_research
          .filter((r) => r.user_id === userId && r.contact_id === contact.id)
          .sort((a, b) => b.researched_at.localeCompare(a.researched_at))[0] || null;
      const { data: msgOut, meta } = await runMessageGeneration({
        contact,
        score,
        prefs,
        language: prefs.default_language,
        previousOutbound,
        latestResearch,
        strictNoFallback: strictAi,
      });

      const s = readLocalStore();
      const ct = s.contacts.find((x) => x.user_id === userId && x.id === job.contact_id);
      if (!ct) throw new Error('Contact deleted during draft generation.');

      const motion =
        score?.recommended_motion && score.recommended_motion !== 'skip'
          ? score.recommended_motion
          : 'nurture';
      const qg = evaluateMessageQuality({
        message: msgOut.recommended_message,
        contact: ct,
        score,
        motion,
        previousOutbound,
        conversationalObjective: msgOut.conversational_objective,
        isFallback: meta.is_fallback_warning,
      });

      for (const prev of s.outreach_drafts) {
        if (prev.user_id === userId && prev.contact_id === ct.id && prev.is_active) {
          prev.is_active = false;
        }
      }
      const matchedProd = PRODUCT_CATALOG.find((p) => p.name === score?.recommended_product);
      const draftRec: OutreachDraftRecord = {
        id: newId(),
        user_id: userId,
        contact_id: ct.id,
        product_id: matchedProd?.id || null,
        motion,
        language: prefs.default_language,
        selected_strategy: msgOut.selected_strategy,
        strategy_selection_reason: msgOut.strategy_selection_reason,
        strategies: msgOut.strategies,
        recommended_message: msgOut.recommended_message,
        alternative_message: msgOut.alternative_message,
        conversational_objective: msgOut.conversational_objective,
        supporting_evidence: msgOut.supporting_evidence || [],
        potential_objection: msgOut.potential_objection || null,
        suggested_next_step: msgOut.suggested_next_step || null,
        angle_id: msgOut.conversion_strategy?.angle_id || null,
        persuasion_dimension: msgOut.conversion_strategy?.persuasion_dimension || null,
        conversion_strategy: msgOut.conversion_strategy || null,
        channel_drafts: msgOut.channel_drafts || null,
        is_fallback: meta.is_fallback_warning,
        approval_status: qg.passed ? 'DRAFT' : 'REJECTED',
        approved_at: null,
        manually_sent_at: null,
        quality_gate: qg,
        ai_provider: meta.provider,
        ai_model: meta.model,
        prompt_version: meta.prompt_version,
        campaign_id: job.campaign_id ?? null,
        campaign_label: typeof job.payload?.campaign_label === 'string' ? job.payload.campaign_label : null,
        is_active: true,
        created_at: nowIso(),
        updated_at: nowIso(),
      };
      s.outreach_drafts.unshift(draftRec);
      if (qg.should_send && ['NEW', 'ANALYZED'].includes(ct.workflow_status)) {
        ct.workflow_status = 'MESSAGE_READY';
      }
      ct.processing_status = 'READY_FOR_REVIEW';
      ct.ready_for_review_at = nowIso();
      ct.updated_at = nowIso();

      s.ai_analysis_logs.unshift({
        id: newId(),
        user_id: userId,
        contact_id: ct.id,
        job_id: job.id,
        operation: 'generate_draft',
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
        created_at: nowIso(),
      });
      recordActivity(s, userId, {
        contact_id: ct.id,
        activity_type: 'auto_draft_ready',
        description: `Auto-drafted message for ${ct.full_name} (Quality Gate: ${qg.passed ? 'PASS' : 'FLAGGED'}). Ready for human review.`,
      });
      writeLocalStore(s);

      const tokensUsed =
        (meta.input_tokens_actual ?? meta.input_tokens_est) +
        (meta.output_tokens_actual ?? meta.output_tokens_est) +
        (meta.thought_tokens_actual ?? 0);

      finishLocalJob(userId, job.id, {
        status: 'COMPLETED',
        ai_provider: meta.provider,
        ai_model: meta.model,
        tokens_used: tokensUsed,
        estimated_cost_usd: meta.estimated_cost_usd,
        duration_ms: Date.now() - t0,
        result_summary: {
          quality_gate_passed: qg.passed,
          quality_score: qg.score,
          is_fallback: meta.is_fallback_warning,
        },
      });
      return { ok: true };
    }

    if (job.job_type === 'research_contact') {
      const productFocus =
        typeof job.payload?.product_focus === 'string' ? job.payload.product_focus : null;
      const userNotes =
        typeof job.payload?.user_supplied_notes === 'string' ? job.payload.user_supplied_notes : null;
      const researchRes = await researchAndSaveContact({
        userId,
        contactId: contact.id,
        productFocus,
        userSuppliedNotes: userNotes,
        jobId: job.id,
        strictNoFallback: false,
      });
      if (!researchRes.record.insufficient_info) {
        enqueueLocalJobs(userId, [
          {
            contact_id: contact.id,
            job_type: 'analyze_contact',
            priority: 65,
            batch_id: job.batch_id,
            campaign_id: job.campaign_id ?? null,
            payload: job.payload?.campaign_label ? { campaign_label: job.payload.campaign_label } : {},
            version_tag: `research-${researchRes.record.id.slice(0, 8)}`,
          },
        ]);
      }
      finishLocalJob(userId, job.id, {
        status: 'COMPLETED',
        ai_provider: researchRes.meta.provider,
        ai_model: researchRes.meta.model,
        tokens_used: researchRes.meta.tokens_used,
        estimated_cost_usd: researchRes.meta.estimated_cost_usd,
        duration_ms: Date.now() - t0,
        result_summary: {
          findings_count: researchRes.record.findings.length,
          confidence_level: researchRes.record.confidence_level,
          insufficient_info: researchRes.record.insufficient_info,
        },
      });
      return { ok: true };
    }

    throw new Error(`Unsupported job type: ${job.job_type}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const s = readLocalStore();
    const target = s.processing_jobs.find((j) => j.user_id === userId && j.id === job.id);
    if (target) {
      target.error_history = [
        ...(target.error_history || []),
        { at: nowIso(), attempt: target.attempts, error: msg },
      ].slice(-10);
      target.last_error = msg;
      target.locked_by = null;
      target.locked_at = null;
      target.duration_ms = Date.now() - t0;
      if (target.attempts >= target.max_attempts) {
        target.status = 'DEAD_LETTER';
      } else {
        target.status = 'FAILED';
        // Exponential backoff delay
        const backoffMs = Math.min(300_000, 10_000 * 2 ** (target.attempts - 1));
        target.run_after = new Date(Date.now() + backoffMs).toISOString();
      }
      target.updated_at = nowIso();

      if (target.contact_id) {
        const ct = s.contacts.find((c) => c.user_id === userId && c.id === target.contact_id);
        if (ct) ct.processing_status = 'FAILED';
      }
      s.ai_analysis_logs.unshift({
        id: newId(),
        user_id: userId,
        contact_id: target.contact_id,
        job_id: target.id,
        operation: target.job_type,
        provider: getAIStatus().active_provider,
        model: getAIStatus().gemini_model,
        prompt_id: target.job_type,
        prompt_version: '2.0.0',
        status: 'error',
        latency_ms: Date.now() - t0,
        input_tokens_est: null,
        output_tokens_est: null,
        estimated_cost_usd: 0,
        input_hash: null,
        error_message: msg,
        created_at: nowIso(),
      });
      writeLocalStore(s);
    }
    return { ok: false, error: msg };
  }
}

function finishLocalJob(
  userId: string,
  jobId: string,
  patch: Partial<ProcessingJobRecord>,
) {
  const s = readLocalStore();
  const target = s.processing_jobs.find((j) => j.user_id === userId && j.id === jobId);
  if (!target) return;
  Object.assign(target, patch, {
    locked_by: null,
    locked_at: null,
    completed_at: nowIso(),
    updated_at: nowIso(),
  });
  writeLocalStore(s);
}

export async function processLocalQueueBatch(
  userId: string,
  opts?: { limit?: number; force?: boolean; enforceRateLimit?: boolean },
): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
  skipped_reason?: string;
  worker_id: string;
}> {
  const settings = getLocalAutomationSettings(userId);
  if (settings.is_paused && !opts?.force) {
    return { processed: 0, succeeded: 0, failed: 0, skipped_reason: 'Queue is paused.', worker_id: 'local' };
  }

  const aiIsLive = getAIStatus().active_provider !== 'rules_baseline';
  const todayCost = estimateLocalTodayCost(userId);
  if (todayCost >= settings.daily_ai_cost_limit_usd && aiIsLive) {
    return {
      processed: 0,
      succeeded: 0,
      failed: 0,
      skipped_reason: `Daily AI cost limit reached ($${todayCost.toFixed(4)} / $${settings.daily_ai_cost_limit_usd.toFixed(2)}).`,
      worker_id: 'local',
    };
  }

  recoverStaleLocalLocks(userId);
  const workerId = `worker-${process.pid}-${Date.now()}`;
  let batchLimit = Math.min(opts?.limit ?? settings.batch_size, 25);

  if ((aiIsLive && !opts?.force) || opts?.enforceRateLimit) {
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    const recentCount = readLocalStore().processing_jobs.filter(
      (j) => j.user_id === userId && j.started_at && j.started_at >= oneMinuteAgo,
    ).length;
    const remainingPerMin = Math.max(0, settings.max_jobs_per_minute - recentCount);
    if (remainingPerMin === 0) {
      return {
        processed: 0,
        succeeded: 0,
        failed: 0,
        skipped_reason: `Rate limit reached (${recentCount}/${settings.max_jobs_per_minute} jobs in the last minute).`,
        worker_id: workerId,
      };
    }
    batchLimit = Math.min(batchLimit, remainingPerMin);
  }

  const ts = nowIso();

  // Claim jobs atomically inside local store
  const s = readLocalStore();
  const ready = s.processing_jobs
    .filter(
      (j) =>
        j.user_id === userId &&
        (j.status === 'PENDING' || (j.status === 'FAILED' && j.attempts < j.max_attempts && j.run_after <= ts)) &&
        j.run_after <= ts,
    )
    .sort((a, b) => b.priority - a.priority || a.created_at.localeCompare(b.created_at))
    .slice(0, batchLimit);

  if (ready.length === 0) {
    return { processed: 0, succeeded: 0, failed: 0, skipped_reason: 'No pending jobs ready to run.', worker_id: workerId };
  }

  for (const j of ready) {
    j.status = 'PROCESSING';
    j.locked_by = workerId;
    j.locked_at = ts;
    j.started_at = j.started_at || ts;
    j.attempts += 1;
    j.updated_at = ts;
  }
  writeLocalStore(s);

  let succeeded = 0;
  let failed = 0;
  const concurrency = Math.max(1, Math.min(settings.concurrency, 5));

  for (let i = 0; i < ready.length; i += concurrency) {
    const chunk = ready.slice(i, i + concurrency);
    const results = await Promise.all(
      chunk.map((job) => executeSingleLocalJob(userId, job, settings)),
    );
    for (const r of results) {
      if (r.ok) succeeded += 1;
      else failed += 1;
    }
  }

  updateLocalAutomationSettings(userId, {
    last_run_at: nowIso(),
    last_run_summary: { worker_id: workerId, processed: ready.length, succeeded, failed },
  });

  return { processed: ready.length, succeeded, failed, worker_id: workerId };
}

export function retryFailedLocalJobs(userId: string, jobId?: string): number {
  const s = readLocalStore();
  let count = 0;
  const ts = nowIso();
  for (const j of s.processing_jobs) {
    if (j.user_id !== userId) continue;
    if (jobId && j.id !== jobId) continue;
    if (j.status === 'FAILED' || j.status === 'DEAD_LETTER') {
      j.status = 'PENDING';
      j.attempts = 0;
      j.locked_by = null;
      j.locked_at = null;
      j.run_after = ts;
      j.updated_at = ts;
      count += 1;
    }
  }
  writeLocalStore(s);
  return count;
}

// ============================================================
// SUPABASE QUEUE WORKER (USES claim_processing_jobs RPC)
// ============================================================

export async function sbProcessQueueBatch(
  supabase: SupabaseClient,
  userId: string,
  opts?: { limit?: number; force?: boolean; enforceRateLimit?: boolean; claimUserId?: string },
): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
  skipped_reason?: string;
  worker_id: string;
  migrationRequired?: boolean;
}> {
  const { settings, migrationRequired } = await sbGetAutomationSettings(supabase, userId);
  if (migrationRequired) {
    return {
      processed: 0,
      succeeded: 0,
      failed: 0,
      migrationRequired: true,
      skipped_reason: 'Run supabase/migrations/003_phase2_automation_discovery.sql in Supabase SQL Editor to enable durable queue.',
      worker_id: 'supabase',
    };
  }
  if (settings.is_paused && !opts?.force) {
    return { processed: 0, succeeded: 0, failed: 0, skipped_reason: 'Queue is paused.', worker_id: 'supabase' };
  }

  const aiIsLive = getAIStatus().active_provider !== 'rules_baseline';
  const todayStartIso = `${todayDateStr()}T00:00:00.000Z`;
  const { data: todayLogs } = await fetchAllRows<{ estimated_cost_usd: number | null }>(() =>
    supabase
      .from('ai_analysis_logs')
      .select('estimated_cost_usd')
      .eq('user_id', userId)
      .gte('created_at', todayStartIso)
      .order('id', { ascending: true }),
  );
  const todayCost = todayLogs.reduce((sum, l) => sum + Number(l.estimated_cost_usd || 0), 0);
  if (todayCost >= Number(settings.daily_ai_cost_limit_usd) && aiIsLive) {
    return {
      processed: 0,
      succeeded: 0,
      failed: 0,
      skipped_reason: `Daily AI cost limit reached ($${todayCost.toFixed(4)} / $${Number(settings.daily_ai_cost_limit_usd).toFixed(2)}).`,
      worker_id: 'supabase',
    };
  }

  const workerId = `sb-worker-${Date.now()}`;
  let batchLimit = Math.min(opts?.limit ?? settings.batch_size, 25);

  if ((aiIsLive && !opts?.force) || opts?.enforceRateLimit) {
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    const { count: recentCountRaw } = await supabase
      .from('processing_jobs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('started_at', oneMinuteAgo);
    const recentCount = recentCountRaw || 0;
    const remainingPerMin = Math.max(0, settings.max_jobs_per_minute - recentCount);
    if (remainingPerMin === 0) {
      return {
        processed: 0,
        succeeded: 0,
        failed: 0,
        skipped_reason: `Rate limit reached (${recentCount}/${settings.max_jobs_per_minute} jobs in the last minute).`,
        worker_id: workerId,
      };
    }
    batchLimit = Math.min(batchLimit, remainingPerMin);
  }

  const { data: claimed, error: claimErr } = opts?.claimUserId
    ? await supabase.rpc('claim_processing_jobs_for_user', {
        p_user_id: opts.claimUserId,
        p_worker_id: workerId,
        p_limit: batchLimit,
        p_stale_minutes: STALE_LOCK_MINUTES,
      })
    : await supabase.rpc('claim_processing_jobs', {
        p_worker_id: workerId,
        p_limit: batchLimit,
        p_stale_minutes: STALE_LOCK_MINUTES,
      });
  if (claimErr) {
    if (isMissingRelationError(claimErr)) {
      return { processed: 0, succeeded: 0, failed: 0, migrationRequired: true, skipped_reason: claimErr.message, worker_id: workerId };
    }
    throw new Error(claimErr.message);
  }

  const jobs = (claimed || []) as ProcessingJobRecord[];
  if (jobs.length === 0) {
    return { processed: 0, succeeded: 0, failed: 0, skipped_reason: 'No pending jobs ready.', worker_id: workerId };
  }

  const prefs = await sbGetOrCreatePreferences(supabase, userId);
  const strictAi = settings.strict_ai_mode && aiIsLive;
  const concurrency = Math.max(1, Math.min(settings.concurrency, 5));
  let succeeded = 0;
  let failed = 0;

  async function executeSingleSbJob(job: ProcessingJobRecord): Promise<boolean> {
    const t0 = Date.now();
    try {
      if (job.job_type === 'scan_duplicates') {
        const res = await sbRunDuplicateScan(supabase, userId);
        await supabase.from('processing_jobs').update({ status: 'COMPLETED', locked_by: null, locked_at: null, completed_at: nowIso(), updated_at: nowIso(), result_summary: res, duration_ms: Date.now() - t0 }).eq('user_id', userId).eq('id', job.id);
        return true;
      }
      if (job.job_type === 'daily_priority_refresh') {
        await supabase.from('processing_jobs').update({ status: 'COMPLETED', locked_by: null, locked_at: null, completed_at: nowIso(), updated_at: nowIso(), result_summary: { refreshed_at: nowIso() }, duration_ms: Date.now() - t0 }).eq('user_id', userId).eq('id', job.id);
        return true;
      }
      if (!job.contact_id) throw new Error('contact_id required');
      const { data: contactRow } = await supabase.from('contacts').select('*').eq('user_id', userId).eq('id', job.contact_id).maybeSingle();
      if (!contactRow) throw new Error('Contact not found');
      const contact = contactRow as ContactRecord;

      if (job.job_type === 'analyze_contact' || job.job_type === 'refresh_score') {
        const resQuery = await supabase.from('contact_research').select('*').eq('user_id', userId).eq('contact_id', contact.id).order('researched_at', { ascending: false }).limit(1).maybeSingle();
        const latestResearch = resQuery.error ? null : (resQuery.data || null);
        const { data: cls, meta } = await runContactClassification(contact, prefs, { strictNoFallback: strictAi, latestResearch });
        const verifiedFacts = extractVerifiedFacts(contact);
        const missing = identifyMissingContactFields(contact);

        const updatePayload: Record<string, unknown> = {
          seniority: cls.seniority,
          decision_making_authority: cls.decision_making_authority_summary,
          potential_business_relevance: cls.potential_business_relevance,
          business_category: cls.categories.find((c) => c.is_primary)?.category || cls.categories[0]?.category || null,
          is_investor: Boolean(cls.investor_assessment?.is_investor || cls.categories.some((c) => c.category === 'Investor')),
          workflow_status: contact.workflow_status === 'NEW' ? 'ANALYZED' : contact.workflow_status,
          processing_status: 'READY_FOR_REVIEW',
          missing_fields: missing,
          verified_facts: verifiedFacts,
          inferred_facts: {
            seniority: cls.seniority,
            inferred_industry: cls.inferred_industry,
            decision_making_authority_summary: cls.decision_making_authority_summary,
            potential_business_relevance: cls.potential_business_relevance,
            confidence_level: cls.confidence_level || 'Low',
          },
          last_analyzed_at: nowIso(),
          ready_for_review_at: nowIso(),
        };
        if (!contact.industry && cls.inferred_industry) {
          updatePayload.industry = cls.inferred_industry;
          updatePayload.field_provenance = { ...(contact.field_provenance || {}), industry: 'ai_inferred' };
        }
        await supabase.from('contacts').update(updatePayload).eq('user_id', userId).eq('id', contact.id);

        await supabase.from('contact_classifications').delete().eq('user_id', userId).eq('contact_id', contact.id);
        await supabase.from('contact_classifications').insert(
          cls.categories.map((cat) => ({
            user_id: userId,
            contact_id: contact.id,
            category: cat.category,
            product_id: cat.product_id,
            confidence: clampScore(cat.confidence),
            is_primary: cat.is_primary,
            rationale: cat.rationale,
            source: meta.is_genuine_ai ? 'ai_inferred' : 'rules_baseline',
            prompt_version: meta.prompt_version,
          })),
        );

        await supabase.from('opportunity_scores').update({ is_latest: false }).eq('user_id', userId).eq('contact_id', contact.id).eq('is_latest', true);
        const { data: scoreRow } = await supabase.from('opportunity_scores').insert({
          user_id: userId,
          contact_id: contact.id,
          business_relevance: clampScore(cls.scores.business_relevance),
          decision_making_authority: clampScore(cls.scores.decision_making_authority),
          potential_buying_intent: clampScore(cls.scores.potential_buying_intent),
          investment_relevance: clampScore(cls.scores.investment_relevance),
          partnership_relevance: clampScore(cls.scores.partnership_relevance),
          composite_score: clampScore(cls.composite_score),
          outreach_priority: cls.outreach_priority,
          recommended_product: cls.recommended_product,
          recommended_motion: cls.recommended_motion,
          score_rationale: cls.score_rationale,
          opportunity_explanation: cls.opportunity_explanation,
          confidence_notes: cls.confidence_notes,
          confidence_level: cls.confidence_level || 'Low',
          insufficient_info: Boolean(cls.insufficient_info),
          product_matches: cls.product_matches || [],
          is_fallback: meta.is_fallback_warning,
          analysis_source: meta.is_genuine_ai ? 'ai_inferred' : 'rules_baseline',
          prompt_version: meta.prompt_version,
          is_latest: true,
        }).select('id').single();

        await supabase.from('ai_analysis_logs').insert({
          user_id: userId,
          contact_id: contact.id,
          job_id: job.id,
          operation: job.job_type,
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

        if (
          settings.auto_draft_high_priority &&
          !cls.insufficient_info &&
          cls.recommended_motion !== 'skip' &&
          (cls.outreach_priority === 'High' || cls.outreach_priority === 'Medium') &&
          contact.workflow_status !== 'NOT_INTERESTED'
        ) {
          await sbEnqueueJobs(supabase, userId, [{
            contact_id: contact.id,
            job_type: 'generate_draft',
            priority: cls.outreach_priority === 'High' ? 75 : 45,
            batch_id: job.batch_id,
            campaign_id: job.campaign_id ?? null,
            payload: job.payload?.campaign_label ? { campaign_label: job.payload.campaign_label } : {},
            version_tag: (scoreRow?.id as string) || 'v2',
          }]);
        }

        const tokensUsed = (meta.input_tokens_actual ?? meta.input_tokens_est) + (meta.output_tokens_actual ?? meta.output_tokens_est) + (meta.thought_tokens_actual ?? 0);
        await supabase.from('processing_jobs').update({
          status: 'COMPLETED', locked_by: null, locked_at: null, completed_at: nowIso(), updated_at: nowIso(),
          ai_provider: meta.provider, ai_model: meta.model, tokens_used: tokensUsed,
          estimated_cost_usd: meta.estimated_cost_usd, duration_ms: Date.now() - t0,
          result_summary: { recommended_product: cls.recommended_product, composite_score: cls.composite_score, priority: cls.outreach_priority, is_fallback: meta.is_fallback_warning, confidence: cls.confidence_level },
        }).eq('user_id', userId).eq('id', job.id);
        await sbLogActivity(supabase, userId, { contact_id: contact.id, activity_type: 'auto_analyzed', description: `Auto-analyzed ${contact.full_name} → ${cls.recommended_product} (${cls.composite_score}/100, ${cls.outreach_priority}, ${meta.provider}/${meta.model}).` });
        return true;
      }

      if (job.job_type === 'generate_draft') {
        const [{ data: scoreRow }, { data: prevMsgs }, resQuery] = await Promise.all([
          supabase.from('opportunity_scores').select('*').eq('user_id', userId).eq('contact_id', contact.id).eq('is_latest', true).maybeSingle(),
          supabase.from('conversation_messages').select('*').eq('user_id', userId).eq('contact_id', contact.id).eq('direction', 'outbound'),
          supabase.from('contact_research').select('*').eq('user_id', userId).eq('contact_id', contact.id).order('researched_at', { ascending: false }).limit(1).maybeSingle(),
        ]);
        const score = (scoreRow || null) as OpportunityScoreRecord | null;
        const latestResearch = resQuery.error ? null : (resQuery.data || null);
        const { data: msgOut, meta } = await runMessageGeneration({
          contact,
          score,
          prefs,
          language: prefs.default_language,
          previousOutbound: (prevMsgs || []) as [],
          latestResearch,
          strictNoFallback: strictAi,
        });
        const motion = score?.recommended_motion && score.recommended_motion !== 'skip' ? score.recommended_motion : 'nurture';
        const qg = evaluateMessageQuality({
          message: msgOut.recommended_message,
          contact,
          score,
          motion,
          previousOutbound: (prevMsgs || []) as [],
          conversationalObjective: msgOut.conversational_objective,
          isFallback: meta.is_fallback_warning,
        });
        const matchedProd = PRODUCT_CATALOG.find((p) => p.name === score?.recommended_product);
        await supabase.from('outreach_drafts').update({ is_active: false }).eq('user_id', userId).eq('contact_id', contact.id).eq('is_active', true);
        const baseSbInsert = {
          user_id: userId,
          contact_id: contact.id,
          product_id: matchedProd?.id || null,
          motion,
          language: prefs.default_language,
          selected_strategy: msgOut.selected_strategy,
          strategy_selection_reason: msgOut.strategy_selection_reason,
          strategies: msgOut.strategies,
          recommended_message: msgOut.recommended_message,
          alternative_message: msgOut.alternative_message,
          conversational_objective: msgOut.conversational_objective,
          supporting_evidence: msgOut.supporting_evidence || [],
          potential_objection: msgOut.potential_objection || null,
          suggested_next_step: msgOut.suggested_next_step || null,
          is_fallback: meta.is_fallback_warning,
          approval_status: qg.passed ? 'DRAFT' : 'REJECTED',
          quality_gate: qg,
          ai_provider: meta.provider,
          ai_model: meta.model,
          prompt_version: meta.prompt_version,
          ...(job.campaign_id ? { campaign_id: job.campaign_id } : {}),
          ...(typeof job.payload?.campaign_label === 'string' ? { campaign_label: job.payload.campaign_label } : {}),
          is_active: true,
        };
        const extSbInsert = {
          ...baseSbInsert,
          angle_id: msgOut.conversion_strategy?.angle_id || null,
          persuasion_dimension: msgOut.conversion_strategy?.persuasion_dimension || null,
          conversion_strategy: msgOut.conversion_strategy || null,
          channel_drafts: msgOut.channel_drafts || null,
        };
        const { error: insErr } = await supabase.from('outreach_drafts').insert(extSbInsert);
        if (insErr && (insErr.code === 'PGRST204' || /angle_id|conversion_strategy|channel_drafts|column.*does not exist/i.test(insErr.message))) {
          await supabase.from('outreach_drafts').insert(baseSbInsert);
        }
        const contactUpdate: Record<string, unknown> = {
          processing_status: 'READY_FOR_REVIEW',
          ready_for_review_at: nowIso(),
        };
        if (qg.should_send && ['NEW', 'ANALYZED'].includes(contact.workflow_status)) {
          contactUpdate.workflow_status = 'MESSAGE_READY';
        }
        await supabase.from('contacts').update(contactUpdate).eq('user_id', userId).eq('id', contact.id);

        await supabase.from('ai_analysis_logs').insert({
          user_id: userId,
          contact_id: contact.id,
          job_id: job.id,
          operation: 'generate_draft',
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

        await sbLogActivity(supabase, userId, {
          contact_id: contact.id,
          activity_type: 'auto_draft_ready',
          description: `Auto-drafted message for ${contact.full_name} (Quality Gate: ${qg.passed ? 'PASS' : 'FLAGGED'}). Ready for human review.`,
        });

        const tokensUsed = (meta.input_tokens_actual ?? meta.input_tokens_est) + (meta.output_tokens_actual ?? meta.output_tokens_est) + (meta.thought_tokens_actual ?? 0);
        await supabase.from('processing_jobs').update({ status: 'COMPLETED', locked_by: null, locked_at: null, completed_at: nowIso(), updated_at: nowIso(), ai_provider: meta.provider, ai_model: meta.model, tokens_used: tokensUsed, estimated_cost_usd: meta.estimated_cost_usd, duration_ms: Date.now() - t0, result_summary: { quality_gate_passed: qg.passed, quality_score: qg.score, is_fallback: meta.is_fallback_warning } }).eq('user_id', userId).eq('id', job.id);
        return true;
      }

      if (job.job_type === 'research_contact') {
        const productFocus =
          typeof job.payload?.product_focus === 'string' ? job.payload.product_focus : null;
        const userNotes =
          typeof job.payload?.user_supplied_notes === 'string' ? job.payload.user_supplied_notes : null;
        const researchRes = await researchAndSaveContact({
          userId,
          contactId: contact.id,
          productFocus,
          userSuppliedNotes: userNotes,
          jobId: job.id,
          strictNoFallback: false,
          supabase,
        });
        if (!researchRes.record.insufficient_info) {
          await sbEnqueueJobs(supabase, userId, [
            {
              contact_id: contact.id,
              job_type: 'analyze_contact',
              priority: 65,
              batch_id: job.batch_id,
              campaign_id: job.campaign_id ?? null,
              payload: job.payload?.campaign_label ? { campaign_label: job.payload.campaign_label } : {},
              version_tag: `research-${researchRes.record.id.slice(0, 8)}`,
            },
          ]);
        }
        await supabase.from('processing_jobs').update({
          status: 'COMPLETED', locked_by: null, locked_at: null, completed_at: nowIso(), updated_at: nowIso(),
          ai_provider: researchRes.meta.provider, ai_model: researchRes.meta.model,
          tokens_used: researchRes.meta.tokens_used, estimated_cost_usd: researchRes.meta.estimated_cost_usd,
          duration_ms: Date.now() - t0,
          result_summary: {
            findings_count: researchRes.record.findings.length,
            confidence_level: researchRes.record.confidence_level,
            insufficient_info: researchRes.record.insufficient_info,
          },
        }).eq('user_id', userId).eq('id', job.id);
        return true;
      }

      throw new Error(`Unsupported job type: ${job.job_type}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const nextStatus = job.attempts >= job.max_attempts ? 'DEAD_LETTER' : 'FAILED';
      await supabase.from('processing_jobs').update({
        status: nextStatus, locked_by: null, locked_at: null, last_error: msg,
        error_history: [...(job.error_history || []), { at: nowIso(), attempt: job.attempts, error: msg }].slice(-10),
        run_after: new Date(Date.now() + Math.min(300_000, 10_000 * 2 ** Math.max(0, job.attempts - 1))).toISOString(),
        duration_ms: Date.now() - t0,
        updated_at: nowIso(),
      }).eq('user_id', userId).eq('id', job.id);
      if (job.contact_id) {
        await supabase.from('contacts').update({ processing_status: 'FAILED' }).eq('user_id', userId).eq('id', job.contact_id);
      }
      await supabase.from('ai_analysis_logs').insert({
        user_id: userId,
        contact_id: job.contact_id,
        job_id: job.id,
        operation: job.job_type,
        provider: getAIStatus().active_provider,
        model: getAIStatus().gemini_model,
        prompt_id: job.job_type,
        prompt_version: '2.0.0',
        status: 'error',
        latency_ms: Date.now() - t0,
        input_tokens_est: null,
        output_tokens_est: null,
        estimated_cost_usd: 0,
        input_hash: null,
        error_message: msg,
      });
      return false;
    }
  }

  for (let i = 0; i < jobs.length; i += concurrency) {
    const chunk = jobs.slice(i, i + concurrency);
    const results = await Promise.all(chunk.map((job) => executeSingleSbJob(job)));
    for (const ok of results) {
      if (ok) succeeded += 1;
      else failed += 1;
    }
  }

  await supabase.from('automation_settings').update({
    last_run_at: nowIso(),
    last_run_summary: { worker_id: workerId, processed: jobs.length, succeeded, failed },
  }).eq('user_id', userId);

  return { processed: jobs.length, succeeded, failed, worker_id: workerId };
}
