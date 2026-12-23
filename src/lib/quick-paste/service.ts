import type { SupabaseClient } from '@supabase/supabase-js';
import { runLinkedInProfileExtraction, type AIExecutionMeta } from '@/lib/ai/engine';
import type { ProfileExtractionOutput } from '@/lib/ai/schemas';
import { findDuplicateMatch } from '@/lib/csv-import';
import type { MessageStrategy } from '@/lib/constants';
import {
  getOrCreateLocalPreferences,
  readLocalStore,
  recordActivity,
  writeLocalStore,
} from '@/lib/db/local-adapter';
import {
  classifyContactById,
  createContactRecord,
  generateDraftForContact,
  getContactDetail,
} from '@/lib/db/service';
import {
  sbClassifyContact,
  sbCreateContact,
  sbGenerateDraft,
  sbGetContactDetail,
  sbGetOrCreatePreferences,
  sbLogActivity,
  sbUpsertCompany,
} from '@/lib/db/supabase-service';
import type { ContactRecord, EnrichedContact, FieldProvenanceValue } from '@/lib/db/types';
import { normalizeEmail, normalizeFullName, normalizeLinkedInUrl, nowIso } from '@/lib/utils';

export interface QuickPasteInput {
  raw_profile_text: string;
  raw_posts_text?: string | null;
  contact_id?: string | null;
  explicit_name?: string | null;
  explicit_linkedin_url?: string | null;
  relationship_context?: string | null;
  language?: 'en' | 'hinglish';
  strategy?: MessageStrategy;
  focus_angle?: string | null;
  preserve_existing_verified?: boolean;
  skip_draft_if_low_signal?: boolean;
}

export interface QuickPasteResult {
  contact: EnrichedContact;
  extracted: ProfileExtractionOutput;
  cleaned_stats: {
    original_length: number;
    cleaned_length: number;
    removed_lines: number;
    truncated_sidebar: boolean;
    looks_like_search_results: boolean;
    detected_sections: string[];
    posts_included: boolean;
  };
  matched_existing: boolean;
  match_reason: string | null;
  classification_skipped: boolean;
  draft_skipped_reason: string | null;
  timings_ms: {
    extract_ms: number;
    upsert_ms: number;
    classify_ms: number;
    draft_ms: number;
    total_ms: number;
  };
  meta: {
    extract: AIExecutionMeta;
    classify: AIExecutionMeta | null;
    draft: AIExecutionMeta | null;
  };
}

const POST_BLOCK_MARKER = '[Verified Pasted Posts]';

function buildPostsNoteBlock(extracted: ProfileExtractionOutput): string {
  if (!extracted.recent_posts.length) return '';
  const lines = extracted.recent_posts.map((p) => {
    const when = p.date_label ? ` (${p.date_label})` : '';
    return `• Recent post${when}: ${p.topic} — ${p.summary.slice(0, 180)}`;
  });
  return `${POST_BLOCK_MARKER}\n${lines.join('\n')}`;
}

function mergeConversationNotes(existing: string | null, postsBlock: string): string | null {
  if (!postsBlock) return existing;
  const base = (existing || '').trim();
  if (!base) return postsBlock.slice(0, 3900);
  // Replace previous pasted-posts block cleanly while preserving founder conversation notes
  const markerIdx = base.indexOf(POST_BLOCK_MARKER);
  const withoutOldPosts =
    markerIdx >= 0 ? base.slice(0, markerIdx).trim() : base;
  const combined = withoutOldPosts ? `${withoutOldPosts}\n\n${postsBlock}` : postsBlock;
  return combined.slice(0, 3900);
}

function buildDraftCustomContext(
  extracted: ProfileExtractionOutput,
  focusAngle?: string | null,
): string | undefined {
  const parts: string[] = [];
  if (focusAngle?.trim()) {
    parts.push(`PRIORITY CAMPAIGN / OFFER ANGLE: ${focusAngle.trim()}`);
  }
  if (extracted.post_hooks.length > 0) {
    parts.push(
      `VERIFIED RECENT POSTS BY THIS PERSON (you may lightly reference ONE if natural — never invent extra details):\n${extracted.post_hooks.map((h) => `- ${h}`).join('\n')}`,
    );
  }
  if (extracted.headline) {
    parts.push(`LinkedIn Headline: ${extracted.headline.slice(0, 220)}`);
  }
  const combined = parts.join('\n\n').trim();
  return combined ? combined.slice(0, 980) : undefined;
}

function computeMergePatch(
  existing: ContactRecord,
  extracted: ProfileExtractionOutput,
  input: QuickPasteInput,
  mergedNotes: string | null,
): {
  patch: Partial<ContactRecord>;
  provenance: Record<string, FieldProvenanceValue>;
} {
  const preserve = input.preserve_existing_verified !== false;
  const prov: Record<string, FieldProvenanceValue> = { ...(existing.field_provenance || {}) };
  const patch: Partial<ContactRecord> = {};

  const shouldFill = (currentVal: string | null | undefined, newVal: string | null | undefined, field: string) => {
    if (!newVal || !newVal.trim()) return false;
    if (!currentVal || !currentVal.trim()) return true;
    if (!preserve) return true;
    // Never overwrite a verified/manual CSV field unless empty; allow refreshing ai_inferred or missing
    return prov[field] === 'missing' || prov[field] === 'ai_inferred' || !prov[field];
  };

  if (shouldFill(existing.full_name, extracted.full_name, 'full_name') && extracted.full_name) {
    patch.full_name = extracted.full_name.trim().slice(0, 160);
    prov.full_name = 'user_supplied';
  }
  const incomingUrl = input.explicit_linkedin_url
    ? normalizeLinkedInUrl(input.explicit_linkedin_url)
    : extracted.linkedin_url
      ? normalizeLinkedInUrl(extracted.linkedin_url)
      : null;
  if (shouldFill(existing.linkedin_url, incomingUrl, 'linkedin_url') && incomingUrl) {
    patch.linkedin_url = incomingUrl;
    patch.normalized_linkedin_url = incomingUrl;
    prov.linkedin_url = 'user_supplied';
  }
  const incomingEmail = extracted.email ? normalizeEmail(extracted.email) : null;
  if (shouldFill(existing.email, incomingEmail, 'email') && incomingEmail) {
    patch.email = incomingEmail;
    patch.normalized_email = incomingEmail;
    prov.email = 'user_supplied';
  }
  if (extracted.current_designation?.trim() && shouldFill(existing.current_designation, extracted.current_designation, 'current_designation')) {
    patch.current_designation = extracted.current_designation.trim().slice(0, 200);
    prov.current_designation = 'user_supplied';
  }
  if (extracted.company_name?.trim() && shouldFill(existing.company_name, extracted.company_name, 'company_name')) {
    patch.company_name = extracted.company_name.trim().slice(0, 200);
    prov.company_name = 'user_supplied';
  }
  if (extracted.industry?.trim() && shouldFill(existing.industry, extracted.industry, 'industry')) {
    patch.industry = extracted.industry.trim().slice(0, 120);
    prov.industry = 'user_supplied';
  }
  if (extracted.location?.trim() && shouldFill(existing.location, extracted.location, 'location')) {
    patch.location = extracted.location.trim().slice(0, 160);
    prov.location = 'user_supplied';
  }
  if (extracted.professional_background?.trim()) {
    // Always refresh bio/background when founder pastes the latest profile text
    patch.professional_background = extracted.professional_background.trim().slice(0, 2900);
    prov.professional_background = 'user_supplied';
  }
  if (extracted.relevant_experience?.trim()) {
    patch.relevant_experience = extracted.relevant_experience.trim().slice(0, 1950);
    prov.relevant_experience = 'user_supplied';
  }
  if (input.relationship_context?.trim()) {
    patch.relationship_context = input.relationship_context.trim().slice(0, 980);
    prov.relationship_context = 'user_supplied';
  }
  if (mergedNotes && mergedNotes !== existing.existing_conversation_notes) {
    patch.existing_conversation_notes = mergedNotes;
    prov.existing_conversation_notes = 'user_supplied';
  }

  return { patch, provenance: prov };
}

function buildMissingFieldsList(extracted: ProfileExtractionOutput): string[] {
  return extracted.missing_fields.slice(0, 10);
}

export async function runQuickPastePipeline(params: {
  userId: string;
  input: QuickPasteInput;
  supabase?: SupabaseClient | null;
}): Promise<QuickPasteResult> {
  const tStart = Date.now();
  const { userId, input, supabase } = params;
  const ts = nowIso();

  // Resolve preferences & optional target contact hint
  let prefs;
  let explicitContact: ContactRecord | null = null;

  if (supabase) {
    prefs = await sbGetOrCreatePreferences(supabase, userId);
    if (input.contact_id) {
      const { data } = await supabase
        .from('contacts')
        .select('*')
        .eq('user_id', userId)
        .eq('id', input.contact_id)
        .is('archived_at', null)
        .maybeSingle();
      if (!data) throw new Error('Target contact not found.');
      explicitContact = data as ContactRecord;
    }
  } else {
    const state = readLocalStore();
    prefs = getOrCreateLocalPreferences(state, userId);
    if (input.contact_id) {
      explicitContact =
        state.contacts.find((c) => c.user_id === userId && c.id === input.contact_id && !c.archived_at) || null;
      if (!explicitContact) throw new Error('Target contact not found.');
    }
  }

  // 1. EXTRACT
  const tExtract = Date.now();
  const extractResult = await runLinkedInProfileExtraction({
    rawProfileText: input.raw_profile_text,
    rawPostsText: input.raw_posts_text,
    explicitName: input.explicit_name || explicitContact?.full_name || null,
    explicitUrl: input.explicit_linkedin_url || explicitContact?.linkedin_url || null,
    prefs,
  });
  const extractMs = Date.now() - tExtract;
  const extracted = extractResult.data;

  const fallbackName =
    extracted.full_name?.trim() ||
    input.explicit_name?.trim() ||
    explicitContact?.full_name ||
    '';

  if (!fallbackName) {
    throw new Error(
      'Could not detect the person’s name from the pasted text. Please enter the contact name or paste from the top of their LinkedIn profile.',
    );
  }
  extracted.full_name = fallbackName;

  // Wrong-tab safety guard: warn & protect existing URL if pasted text contains a different LinkedIn URL
  const pastedDetectedUrl = extractResult.cleaned_profile.detected_linkedin_url;
  if (
    explicitContact?.normalized_linkedin_url &&
    pastedDetectedUrl &&
    pastedDetectedUrl !== explicitContact.normalized_linkedin_url
  ) {
    extracted.linkedin_url = explicitContact.linkedin_url;
    if (!extracted.source_warnings.some((w) => /different linkedin url/i.test(w))) {
      extracted.source_warnings = [
        `Warning: pasted text contains a different LinkedIn URL (${pastedDetectedUrl}) than ${explicitContact.full_name}. Kept the existing URL — double-check you copied the right tab.`,
        ...extracted.source_warnings,
      ].slice(0, 6);
    }
  }

  const normalizedInputUrl = input.explicit_linkedin_url
    ? normalizeLinkedInUrl(input.explicit_linkedin_url)
    : extracted.linkedin_url
      ? normalizeLinkedInUrl(extracted.linkedin_url)
      : null;

  const postsBlock = buildPostsNoteBlock(extracted);

  // 2. UPSERT / MERGE
  const tUpsert = Date.now();
  let contactId: string;
  let matchedExisting = false;
  let matchReason: string | null = null;

  if (supabase) {
    let target = explicitContact;
    if (!target) {
      const { data: existingRows } = await supabase
        .from('contacts')
        .select('*')
        .eq('user_id', userId)
        .is('archived_at', null);
      const dup = findDuplicateMatch(
        {
          full_name: fallbackName,
          linkedin_url: normalizedInputUrl,
          email: extracted.email,
          company_name: extracted.company_name,
        },
        (existingRows || []) as ContactRecord[],
      );
      if (dup) {
        target = dup.match;
        matchedExisting = true;
        matchReason = dup.reason;
      }
    } else {
      matchedExisting = true;
      matchReason = 'selected contact';
    }

    if (target) {
      const mergedNotes = mergeConversationNotes(target.existing_conversation_notes, postsBlock);
      const { patch, provenance } = computeMergePatch(target, extracted, input, mergedNotes);
      const updateObj: Record<string, unknown> = {
        ...patch,
        field_provenance: provenance,
        missing_fields: buildMissingFieldsList(extracted),
      };
      if (patch.company_name) {
        updateObj.company_id = await sbUpsertCompany(supabase, userId, patch.company_name, {
          industry: (patch.industry ?? target.industry) || null,
          location: (patch.location ?? target.location) || null,
        });
      }
      const { error: updErr } = await supabase
        .from('contacts')
        .update(updateObj)
        .eq('user_id', userId)
        .eq('id', target.id);
      if (updErr) {
        if (updErr.code === 'PGRST204' || /missing_fields|column.*does not exist/i.test(updErr.message)) {
          delete updateObj.missing_fields;
          const { error: retryErr } = await supabase
            .from('contacts')
            .update(updateObj)
            .eq('user_id', userId)
            .eq('id', target.id);
          if (retryErr) throw new Error(retryErr.message);
        } else {
          throw new Error(updErr.message);
        }
      }
      contactId = target.id;
    } else {
      const created = await sbCreateContact(
        supabase,
        userId,
        {
          full_name: fallbackName,
          linkedin_url: normalizedInputUrl,
          email: extracted.email ? normalizeEmail(extracted.email) : null,
          current_designation: extracted.current_designation?.slice(0, 200) || null,
          company_name: extracted.company_name?.slice(0, 200) || null,
          industry: extracted.industry?.slice(0, 120) || null,
          location: extracted.location?.slice(0, 160) || null,
          professional_background: extracted.professional_background?.slice(0, 2900) || null,
          relevant_experience: extracted.relevant_experience?.slice(0, 1950) || null,
          relationship_context: input.relationship_context?.slice(0, 980) || null,
          existing_conversation_notes: postsBlock ? postsBlock.slice(0, 3900) : null,
          tags: extracted.recent_posts.length > 0 ? ['quick-paste', 'has-posts'] : ['quick-paste'],
          data_source: 'manual',
        },
        { allowDuplicateFlag: true },
      );
      contactId = created.contact.id;
      // Persist missing_fields cleanly on newly created contact (ignore if migration 003 not yet applied)
      await supabase
        .from('contacts')
        .update({ missing_fields: buildMissingFieldsList(extracted) })
        .eq('user_id', userId)
        .eq('id', contactId);
    }

    await supabase.from('ai_analysis_logs').insert({
      user_id: userId,
      contact_id: contactId,
      operation: 'extract_linkedin_profile',
      provider: extractResult.meta.provider,
      model: extractResult.meta.model,
      prompt_id: extractResult.meta.prompt_id,
      prompt_version: extractResult.meta.prompt_version,
      status: extractResult.meta.status,
      latency_ms: extractResult.meta.latency_ms,
      input_tokens_est: extractResult.meta.input_tokens_est,
      output_tokens_est: extractResult.meta.output_tokens_est,
      input_tokens_actual: extractResult.meta.input_tokens_actual,
      output_tokens_actual: extractResult.meta.output_tokens_actual,
      thought_tokens_actual: extractResult.meta.thought_tokens_actual,
      usage_source: extractResult.meta.usage_source,
      estimated_cost_usd: extractResult.meta.estimated_cost_usd,
      input_hash: extractResult.meta.input_hash,
      error_message: extractResult.meta.error_message,
    });
    await sbLogActivity(supabase, userId, {
      contact_id: contactId,
      activity_type: 'quick_paste_processed',
      description: `Quick-pasted LinkedIn profile for ${fallbackName} (${extracted.recent_posts.length} post(s), confidence: ${extracted.extraction_confidence}${matchedExisting ? `, merged with existing by ${matchReason}` : ''}).`,
    });
  } else {
    const state = readLocalStore();
    let target = explicitContact
      ? state.contacts.find((c) => c.user_id === userId && c.id === explicitContact!.id && !c.archived_at) || null
      : null;

    if (!target) {
      const existingRows = state.contacts.filter((c) => c.user_id === userId && !c.archived_at);
      const dup = findDuplicateMatch(
        {
          full_name: fallbackName,
          linkedin_url: normalizedInputUrl,
          email: extracted.email,
          company_name: extracted.company_name,
        },
        existingRows,
      );
      if (dup) {
        target = dup.match;
        matchedExisting = true;
        matchReason = dup.reason;
      }
    } else {
      matchedExisting = true;
      matchReason = 'selected contact';
    }

    if (target) {
      const mergedNotes = mergeConversationNotes(target.existing_conversation_notes, postsBlock);
      const { patch, provenance } = computeMergePatch(target, extracted, input, mergedNotes);
      Object.assign(target, patch);
      target.field_provenance = provenance;
      target.missing_fields = buildMissingFieldsList(extracted);
      if (extracted.recent_posts.length > 0 && !target.tags.includes('has-posts')) {
        target.tags = [...target.tags, 'has-posts'];
      }
      if (!target.tags.includes('quick-paste')) {
        target.tags = [...target.tags, 'quick-paste'];
      }
      target.updated_at = ts;
      contactId = target.id;
      recordActivity(state, userId, {
        contact_id: contactId,
        activity_type: 'quick_paste_processed',
        description: `Quick-pasted & enriched ${target.full_name} (${extracted.recent_posts.length} post(s), merged by ${matchReason}).`,
      });
      state.ai_analysis_logs.unshift({
        id: crypto.randomUUID(),
        user_id: userId,
        contact_id: contactId,
        operation: 'extract_linkedin_profile',
        provider: extractResult.meta.provider,
        model: extractResult.meta.model,
        prompt_id: extractResult.meta.prompt_id,
        prompt_version: extractResult.meta.prompt_version,
        status: extractResult.meta.status,
        latency_ms: extractResult.meta.latency_ms,
        input_tokens_est: extractResult.meta.input_tokens_est,
        output_tokens_est: extractResult.meta.output_tokens_est,
        input_tokens_actual: extractResult.meta.input_tokens_actual,
        output_tokens_actual: extractResult.meta.output_tokens_actual,
        thought_tokens_actual: extractResult.meta.thought_tokens_actual,
        usage_source: extractResult.meta.usage_source,
        estimated_cost_usd: extractResult.meta.estimated_cost_usd,
        input_hash: extractResult.meta.input_hash,
        error_message: extractResult.meta.error_message,
        created_at: ts,
      });
      writeLocalStore(state);
    } else {
      const created = createContactRecord(
        userId,
        {
          full_name: fallbackName,
          first_name: fallbackName.split(/\s+/)[0] || null,
          last_name: fallbackName.split(/\s+/).slice(1).join(' ') || null,
          linkedin_url: normalizedInputUrl,
          email: extracted.email ? normalizeEmail(extracted.email) : null,
          current_designation: extracted.current_designation?.slice(0, 200) || null,
          company_name: extracted.company_name?.slice(0, 200) || null,
          industry: extracted.industry?.slice(0, 120) || null,
          location: extracted.location?.slice(0, 160) || null,
          professional_background: extracted.professional_background?.slice(0, 2900) || null,
          relevant_experience: extracted.relevant_experience?.slice(0, 1950) || null,
          relationship_context: input.relationship_context?.slice(0, 980) || null,
          existing_conversation_notes: postsBlock ? postsBlock.slice(0, 3900) : null,
          tags: extracted.recent_posts.length > 0 ? ['quick-paste', 'has-posts'] : ['quick-paste'],
          data_source: 'manual',
        },
        { allowDuplicateFlag: true },
      );
      contactId = created.contact.id;

      // Record extraction log & name-normalization consistency
      const st2 = readLocalStore();
      st2.ai_analysis_logs.unshift({
        id: crypto.randomUUID(),
        user_id: userId,
        contact_id: contactId,
        operation: 'extract_linkedin_profile',
        provider: extractResult.meta.provider,
        model: extractResult.meta.model,
        prompt_id: extractResult.meta.prompt_id,
        prompt_version: extractResult.meta.prompt_version,
        status: extractResult.meta.status,
        latency_ms: extractResult.meta.latency_ms,
        input_tokens_est: extractResult.meta.input_tokens_est,
        output_tokens_est: extractResult.meta.output_tokens_est,
        input_tokens_actual: extractResult.meta.input_tokens_actual,
        output_tokens_actual: extractResult.meta.output_tokens_actual,
        thought_tokens_actual: extractResult.meta.thought_tokens_actual,
        usage_source: extractResult.meta.usage_source,
        estimated_cost_usd: extractResult.meta.estimated_cost_usd,
        input_hash: extractResult.meta.input_hash,
        error_message: extractResult.meta.error_message,
        created_at: ts,
      });
      const rec = st2.contacts.find((c) => c.user_id === userId && c.id === contactId);
      if (rec) {
        rec.missing_fields = buildMissingFieldsList(extracted);
      }
      recordActivity(st2, userId, {
        contact_id: contactId,
        activity_type: 'quick_paste_processed',
        description: `Quick-pasted LinkedIn profile for ${normalizeFullName(fallbackName) ? fallbackName : 'contact'} (${extracted.recent_posts.length} post(s), confidence: ${extracted.extraction_confidence}).`,
      });
      writeLocalStore(st2);
    }
  }
  const upsertMs = Date.now() - tUpsert;

  // 3. CLASSIFY & SCORE
  const tClassify = Date.now();
  const classifyResult = supabase
    ? await sbClassifyContact(supabase, userId, contactId)
    : await classifyContactById(userId, contactId);
  const classifyMs = Date.now() - tClassify;

  // 4. AUTO-DRAFT
  let draftMeta: AIExecutionMeta | null = null;
  let draftSkippedReason: string | null = null;
  const tDraft = Date.now();
  const lowSignalSearchPage = extractResult.cleaned_profile.looks_like_search_results;
  if (input.skip_draft_if_low_signal && lowSignalSearchPage) {
    draftSkippedReason = 'Paste looks like a LinkedIn search page rather than a single profile.';
  } else {
    const customContext = buildDraftCustomContext(extracted, input.focus_angle);
    const draftResult = supabase
      ? await sbGenerateDraft(supabase, userId, contactId, {
          language: input.language || prefs.default_language,
          customContext,
          strategy: input.strategy,
        })
      : await generateDraftForContact(userId, contactId, {
          language: input.language || prefs.default_language,
          customContext,
          strategy: input.strategy,
        });
    draftMeta = draftResult?.meta || null;
  }
  const draftMs = Date.now() - tDraft;

  // 5. FETCH ENRICHED CONTACT DETAIL
  const detail = supabase
    ? await sbGetContactDetail(supabase, userId, contactId)
    : getContactDetail(userId, contactId);
  if (!detail) throw new Error('Failed to reload contact after Quick Paste pipeline.');

  return {
    contact: detail.contact,
    extracted,
    cleaned_stats: {
      original_length: extractResult.cleaned_profile.original_length,
      cleaned_length: extractResult.cleaned_profile.cleaned_length,
      removed_lines:
        extractResult.cleaned_profile.removed_lines + (extractResult.cleaned_posts?.removed_lines || 0),
      truncated_sidebar: extractResult.cleaned_profile.truncated_sidebar,
      looks_like_search_results: extractResult.cleaned_profile.looks_like_search_results,
      detected_sections: extractResult.cleaned_profile.detected_sections,
      posts_included: Boolean(input.raw_posts_text?.trim() || extracted.recent_posts.length > 0),
    },
    matched_existing: matchedExisting,
    match_reason: matchReason,
    classification_skipped: !classifyResult,
    draft_skipped_reason: draftSkippedReason,
    timings_ms: {
      extract_ms: extractMs,
      upsert_ms: upsertMs,
      classify_ms: classifyMs,
      draft_ms: draftMs,
      total_ms: Date.now() - tStart,
    },
    meta: {
      extract: extractResult.meta,
      classify: classifyResult?.meta || null,
      draft: draftMeta,
    },
  };
}
