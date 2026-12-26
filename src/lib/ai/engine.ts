import { GoogleGenAI } from '@google/genai';
import {
  enrichClassificationOutput,
  enrichConversationOutput,
  enrichMessageOutput,
} from '@/lib/ai/phase2-enrichment';
import {
  getCombinedClassificationPrompt,
  PROMPT_REGISTRY,
} from '@/lib/ai/prompts';
import {
  analyzeConversationWithRulesBaseline,
  classifyWithRulesBaseline,
  generateMessageWithRulesBaseline,
} from '@/lib/ai/rules-baseline';
import {
  extractProfileDeterministic,
  stripLinkedInChrome,
  type CleanedPasteResult,
} from '@/lib/ai/linkedin-paste-cleaner';
import {
  CLASSIFICATION_JSON_SCHEMA,
  classificationOutputSchema,
  CONTACT_RESEARCH_JSON_SCHEMA,
  contactResearchOutputSchema,
  CONVERSATION_ANALYSIS_JSON_SCHEMA,
  conversationAnalysisOutputSchema,
  MESSAGE_GENERATION_JSON_SCHEMA,
  messageGenerationOutputSchema,
  PROFILE_EXTRACTION_JSON_SCHEMA,
  profileExtractionOutputSchema,
  TARGET_ACCOUNT_DISCOVERY_JSON_SCHEMA,
  targetAccountDiscoveryOutputSchema,
  type ClassificationOutput,
  type ContactResearchOutput,
  type ConversationAnalysisOutput,
  type MessageGenerationOutput,
  type ProfileExtractionOutput,
  type TargetAccountDiscoveryOutput,
} from '@/lib/ai/schemas';
import type { MessageStrategy } from '@/lib/constants';
import type {
  ContactRecord,
  ContactResearchRecord,
  ConversationMessageRecord,
  OpportunityScoreRecord,
  ProductOpportunityName,
  UserPreferencesRecord,
} from '@/lib/db/types';
import {
  getVerticalIntelligencePromptBlock,
  resolveVerticalEngineId,
} from '@/lib/ai/vertical-intelligence';
import { sha256Short } from '@/lib/utils';

export type AIProviderName = 'gemini' | 'openai' | 'rules_baseline';

export interface AIExecutionMeta {
  provider: AIProviderName;
  model: string;
  prompt_id: string;
  prompt_version: string;
  status: 'success' | 'fallback' | 'error';
  is_genuine_ai: boolean;
  is_fallback_warning: boolean;
  latency_ms: number;
  input_tokens_est: number;
  output_tokens_est: number;
  input_tokens_actual: number | null;
  output_tokens_actual: number | null;
  thought_tokens_actual: number | null;
  usage_source: 'actual' | 'estimated';
  estimated_cost_usd: number;
  input_hash: string;
  error_message: string | null;
}

export interface AIResult<T> {
  data: T;
  meta: AIExecutionMeta;
}

interface UsageInfo {
  inputTokensActual: number | null;
  outputTokensActual: number | null;
  thoughtTokensActual: number | null;
}

const REQUEST_TIMEOUT_MS = 22_000;
const MAX_RETRIES = 1;

export const MODEL_PRICING_PER_1M_USD: Record<string, { input: number; output: number }> = {
  'gemini-4-hydrogen': { input: 1.5, output: 7.5 },
  'gemini-4-neon': { input: 1.5, output: 7.5 },
  'gemini-3.8-flash': { input: 0.5, output: 2.5 },
  'gemini-3.6-flash': { input: 0.4, output: 2.0 },
  'gemini-3.5-flash-lite': { input: 0.1, output: 0.4 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
};

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function calculateCostUsd(
  provider: AIProviderName,
  model: string,
  inputTokens: number,
  outputTokens: number,
  thoughtTokens = 0,
): number {
  if (provider === 'rules_baseline') return 0;
  const pricing =
    MODEL_PRICING_PER_1M_USD[model] ||
    (provider === 'gemini' ? { input: 1.5, output: 7.5 } : { input: 0.15, output: 0.6 });
  const totalOut = outputTokens + thoughtTokens;
  return Number((((inputTokens * pricing.input + totalOut * pricing.output) / 1_000_000)).toFixed(6));
}

async function withTimeoutAndRetry<T>(
  fn: () => Promise<T>,
  timeoutMs = REQUEST_TIMEOUT_MS,
  retries = MAX_RETRIES,
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`AI request timed out after ${timeoutMs}ms`)), timeoutMs),
        ),
      ]);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable = /\b(429|500|502|503|504|rate limit|timeout|overloaded|econnreset|fetch failed)\b/i.test(msg);
      if (!isRetryable || attempt === retries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 700 * 2 ** attempt));
    }
  }
  throw lastErr;
}

export function getAIStatus() {
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const openaiConfigured = Boolean(process.env.OPENAI_API_KEY?.trim());
  const defaultOverride = process.env.NRI_DEFAULT_AI_PROVIDER?.trim() as AIProviderName | undefined;
  let activeProvider: AIProviderName = 'rules_baseline';
  if (defaultOverride === 'gemini' && geminiConfigured) activeProvider = 'gemini';
  else if (defaultOverride === 'openai' && openaiConfigured) activeProvider = 'openai';
  else if (geminiConfigured) activeProvider = 'gemini';
  else if (openaiConfigured) activeProvider = 'openai';

  return {
    gemini_configured: geminiConfigured,
    openai_configured: openaiConfigured,
    active_provider: activeProvider,
    gemini_model: process.env.NRI_GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
    gemini_fallback_model: 'gemini-3.5-flash-lite',
    openai_model: process.env.NRI_OPENAI_MODEL?.trim() || 'gpt-4o-mini',
  };
}

function resolveProvider(preferred?: AIProviderName): {
  provider: AIProviderName;
  model: string;
} {
  const status = getAIStatus();
  const choice = preferred || status.active_provider;
  if (choice === 'gemini' && status.gemini_configured) {
    return { provider: 'gemini', model: status.gemini_model };
  }
  if (choice === 'openai' && status.openai_configured) {
    return { provider: 'openai', model: status.openai_model };
  }
  if (status.gemini_configured && choice !== 'rules_baseline') {
    return { provider: 'gemini', model: status.gemini_model };
  }
  if (status.openai_configured && choice !== 'rules_baseline') {
    return { provider: 'openai', model: status.openai_model };
  }
  return { provider: 'rules_baseline', model: 'deterministic-v2' };
}

function safeJsonParse(raw: string): unknown {
  const trimmed = raw.trim();
  const cleaned = trimmed
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  return JSON.parse(cleaned);
}

function extractGeminiUsage(response: unknown): UsageInfo {
  const usage = (response as { usageMetadata?: Record<string, unknown>; usage?: Record<string, unknown> });
  const meta = usage?.usageMetadata || usage?.usage;
  if (!meta || typeof meta !== 'object') {
    return { inputTokensActual: null, outputTokensActual: null, thoughtTokensActual: null };
  }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    inputTokensActual: num(meta.promptTokenCount ?? meta.total_input_tokens),
    outputTokensActual: num(meta.candidatesTokenCount ?? meta.total_output_tokens),
    thoughtTokensActual: num(meta.thoughtsTokenCount ?? meta.total_thought_tokens),
  };
}

async function callGeminiStructured<T>(params: {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  jsonSchema: Record<string, unknown>;
  validate: (input: unknown) => T;
  useGoogleSearch?: boolean;
}): Promise<{ parsed: T; rawOutput: string; usedModel: string; usage: UsageInfo }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');

  const client = new GoogleGenAI({ apiKey });
  const candidates =
    params.model === 'gemini-3.5-flash-lite'
      ? [params.model]
      : [params.model, 'gemini-3.5-flash-lite'];

  let lastErr: unknown;
  for (const modelName of candidates) {
    try {
      const result = await withTimeoutAndRetry(
        async () => {
          const timeoutForModel = params.useGoogleSearch ? 35_000 : REQUEST_TIMEOUT_MS;
          const schemaHint = `\n\nReturn ONLY valid JSON conforming to this schema:\n${JSON.stringify(params.jsonSchema)}`;
          const config: Record<string, unknown> = {
            systemInstruction: params.systemInstruction + schemaHint,
            responseMimeType: 'application/json',
            temperature: 0.25,
          };
          if (params.useGoogleSearch) {
            config.tools = [{ googleSearch: {} }];
          }

          const response = await Promise.race([
            client.models.generateContent({
              model: modelName,
              contents: params.userPrompt,
              config: config as Parameters<typeof client.models.generateContent>[0]['config'],
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`AI request timed out after ${timeoutForModel}ms on ${modelName}`)), timeoutForModel),
            ),
          ]);

          const rawText = (response as { text?: string }).text;
          if (!rawText) {
            throw new Error(`Gemini API (${modelName}) returned empty text`);
          }
          return {
            parsed: params.validate(safeJsonParse(rawText)),
            rawOutput: rawText,
            usedModel: modelName,
            usage: extractGeminiUsage(response),
          };
        },
        params.useGoogleSearch ? 35_000 : REQUEST_TIMEOUT_MS,
        modelName === params.model && candidates.length > 1 ? 0 : 1,
      );
      return result;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryableOnFallback = /\b(429|500|502|503|504|high demand|overloaded|timeout|not found|404)\b/i.test(msg);
      if (!isRetryableOnFallback) throw err;
    }
  }
  throw lastErr;
}

async function callOpenAIStructured<T>(params: {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  validate: (input: unknown) => T;
}): Promise<{ parsed: T; rawOutput: string; usedModel: string; usage: UsageInfo }> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not configured');

  return withTimeoutAndRetry(async () => {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: params.systemInstruction },
          { role: 'user', content: params.userPrompt },
        ],
        temperature: 0.25,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI API error (${res.status}): ${errText.slice(0, 240)}`);
    }
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error('OpenAI API returned empty content');
    return {
      parsed: params.validate(safeJsonParse(content)),
      rawOutput: content,
      usedModel: params.model,
      usage: {
        inputTokensActual: payload.usage?.prompt_tokens ?? null,
        outputTokensActual: payload.usage?.completion_tokens ?? null,
        thoughtTokensActual: 0,
      },
    };
  });
}

function serializeVerifiedContact(contact: ContactRecord): string {
  return JSON.stringify(
    {
      full_name: contact.full_name,
      current_designation: contact.current_designation,
      company_name: contact.company_name,
      industry: contact.industry,
      location: contact.location,
      linkedin_url: contact.linkedin_url,
      professional_background: contact.professional_background,
      relevant_experience: contact.relevant_experience,
      relationship_context: contact.relationship_context,
      connected_on: contact.connected_on,
      last_interaction_date: contact.last_interaction_date,
      existing_conversation_notes: contact.existing_conversation_notes,
      tags: contact.tags,
      data_source: contact.data_source,
      verified_vs_inferred_fields: contact.field_provenance,
    },
    null,
    2,
  );
}

export function serializeResearchContext(research?: ContactResearchRecord | null): Record<string, unknown> | null {
  if (!research || research.insufficient_info) return null;
  const sourcedFindings = (research.findings || [])
    .filter((f) => f.verification_status === 'sourced')
    .slice(0, 6)
    .map((f) => ({
      claim: f.claim,
      source_url: f.source_url,
      source_type: f.source_type,
      confidence: f.confidence,
      evidence: f.evidence,
    }));
  const hasUsefulContent = Boolean(
    research.company_summary ||
      research.business_model ||
      research.decision_maker_signal ||
      sourcedFindings.length > 0 ||
      (research.recent_developments && research.recent_developments.length > 0),
  );
  if (!hasUsefulContent) return null;
  return {
    researched_at: research.researched_at,
    source_mode: research.source_mode,
    confidence_level: research.confidence_level,
    company_summary: research.company_summary,
    industry: research.industry,
    business_model: research.business_model,
    location: research.location,
    current_role_note: research.current_role_note,
    decision_maker_signal: research.decision_maker_signal,
    naturexpress_relevance: research.naturexpress_relevance,
    recent_developments: (research.recent_developments || []).slice(0, 4),
    recommended_angle: research.recommended_angle,
    sourced_findings: sourcedFindings,
    missing_information: (research.missing_information || []).slice(0, 5),
  };
}

function buildSuccessMeta(params: {
  provider: AIProviderName;
  usedModel: string;
  promptId: string;
  promptVersion: string;
  start: number;
  inTokEst: number;
  outTokEst: number;
  usage: UsageInfo;
  inputHash: string;
}): AIExecutionMeta {
  const hasActual = params.usage.inputTokensActual !== null && params.usage.outputTokensActual !== null;
  const inTok = hasActual ? params.usage.inputTokensActual! : params.inTokEst;
  const outTok = hasActual ? params.usage.outputTokensActual! : params.outTokEst;
  const thoughtTok = params.usage.thoughtTokensActual ?? 0;

  return {
    provider: params.provider,
    model: params.usedModel,
    prompt_id: params.promptId,
    prompt_version: params.promptVersion,
    status: 'success',
    is_genuine_ai: true,
    is_fallback_warning: false,
    latency_ms: Date.now() - params.start,
    input_tokens_est: params.inTokEst,
    output_tokens_est: params.outTokEst,
    input_tokens_actual: params.usage.inputTokensActual,
    output_tokens_actual: params.usage.outputTokensActual,
    thought_tokens_actual: params.usage.thoughtTokensActual,
    usage_source: hasActual ? 'actual' : 'estimated',
    estimated_cost_usd: calculateCostUsd(params.provider, params.usedModel, inTok, outTok, thoughtTok),
    input_hash: params.inputHash,
    error_message: null,
  };
}

function buildFallbackMeta(params: {
  promptId: string;
  promptVersion: string;
  start: number;
  inTokEst: number;
  inputHash: string;
  errorMessage: string | null;
}): AIExecutionMeta {
  return {
    provider: 'rules_baseline',
    model: 'deterministic-v2',
    prompt_id: params.promptId,
    prompt_version: params.promptVersion,
    status: 'fallback',
    is_genuine_ai: false,
    is_fallback_warning: true,
    latency_ms: Date.now() - params.start,
    input_tokens_est: params.inTokEst,
    output_tokens_est: 0,
    input_tokens_actual: null,
    output_tokens_actual: null,
    thought_tokens_actual: null,
    usage_source: 'estimated',
    estimated_cost_usd: 0,
    input_hash: params.inputHash,
    error_message: params.errorMessage,
  };
}

export async function runContactClassification(
  contact: ContactRecord,
  prefs?: Pick<UserPreferencesRecord, 'ai_provider' | 'gemini_model' | 'openai_model'>,
  options?: { strictNoFallback?: boolean; latestResearch?: ContactResearchRecord | null },
): Promise<AIResult<ClassificationOutput>> {
  const start = Date.now();
  const promptDef = PROMPT_REGISTRY['classification-engine'];
  const researchContext = serializeResearchContext(options?.latestResearch);
  const serialized = researchContext
    ? JSON.stringify(
        {
          ...JSON.parse(serializeVerifiedContact(contact)),
          public_research_context: researchContext,
        },
        null,
        2,
      )
    : serializeVerifiedContact(contact);
  const inputHash = sha256Short(serialized);
  const { provider, model } = resolveProvider(prefs?.ai_provider);
  const activeModel =
    provider === 'gemini'
      ? prefs?.gemini_model || model
      : provider === 'openai'
        ? prefs?.openai_model || model
        : model;

  if (provider === 'rules_baseline') {
    if (options?.strictNoFallback) {
      throw new Error('Strict AI mode enabled, but no Gemini or OpenAI API key is active.');
    }
    const data = enrichClassificationOutput(contact, classifyWithRulesBaseline(contact));
    return {
      data,
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: 0,
        inputHash,
        errorMessage: null,
      }),
    };
  }

  const userPrompt = `Analyze this existing LinkedIn connection for NatureXpress and populate product_matches for ALL 5 opportunities (Doctor Diary, TaxoBrain, EUDR Compliance, Investment, Strategic Partnerships). Use ONLY verified/supplied fields — do not invent facts. If insufficient info exists, set insufficient_info: true, confidence_level: "Low", and recommended_motion: "skip".\n\nCONTACT DATA:\n${serialized}`;
  const sysPrompt = getCombinedClassificationPrompt();
  const inTok = estimateTokens(sysPrompt + userPrompt);

  try {
    const res =
      provider === 'gemini'
        ? await callGeminiStructured({
            model: activeModel,
            systemInstruction: sysPrompt,
            userPrompt,
            jsonSchema: CLASSIFICATION_JSON_SCHEMA,
            validate: (v) => classificationOutputSchema.parse(v),
          })
        : await callOpenAIStructured({
            model: activeModel,
            systemInstruction: `${sysPrompt}\n\nReturn strict JSON matching this schema:\n${JSON.stringify(CLASSIFICATION_JSON_SCHEMA)}`,
            userPrompt,
            validate: (v) => classificationOutputSchema.parse(v),
          });
    const outTok = estimateTokens(res.rawOutput);
    const enriched = enrichClassificationOutput(contact, res.parsed);

    return {
      data: enriched,
      meta: buildSuccessMeta({
        provider,
        usedModel: res.usedModel,
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        outTokEst: outTok,
        usage: res.usage,
        inputHash,
      }),
    };
  } catch (err) {
    if (options?.strictNoFallback) {
      throw err instanceof Error ? err : new Error(String(err));
    }
    const fallback = enrichClassificationOutput(contact, classifyWithRulesBaseline(contact));
    return {
      data: fallback,
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        inputHash,
        errorMessage: err instanceof Error ? err.message : 'AI classification failed',
      }),
    };
  }
}

export async function runMessageGeneration(params: {
  contact: ContactRecord;
  score: OpportunityScoreRecord | null;
  prefs: Pick<
    UserPreferencesRecord,
    'founder_name' | 'company_name' | 'founder_bio' | 'signature_line' | 'ai_provider' | 'gemini_model' | 'openai_model'
  >;
  language: 'en' | 'hinglish';
  customContext?: string;
  preferredStrategy?: MessageStrategy;
  previousOutbound?: ConversationMessageRecord[];
  latestResearch?: ContactResearchRecord | null;
  learningMemoryBlock?: string;
  strictNoFallback?: boolean;
}): Promise<AIResult<MessageGenerationOutput>> {
  const start = Date.now();
  const promptDef = PROMPT_REGISTRY['message-generation'];
  const researchContext = serializeResearchContext(params.latestResearch);
  const serialized = JSON.stringify({
    contact: JSON.parse(serializeVerifiedContact(params.contact)),
    public_research_context: researchContext,
    opportunity_assessment: params.score
      ? {
          recommended_product: params.score.recommended_product,
          recommended_motion: params.score.recommended_motion,
          outreach_priority: params.score.outreach_priority,
          opportunity_explanation: params.score.opportunity_explanation,
        }
      : null,
    founder_context: {
      name: params.prefs.founder_name,
      company: params.prefs.company_name,
      bio: params.prefs.founder_bio,
      signature: params.prefs.signature_line,
    },
    previous_outbound_messages: (params.previousOutbound || []).map((m) => m.body).slice(-3),
    preferred_strategy: params.preferredStrategy || null,
    language: params.language,
    additional_user_instruction: params.customContext || null,
  });
  const inputHash = sha256Short(serialized);
  const { provider, model } = resolveProvider(params.prefs.ai_provider);
  const activeModel =
    provider === 'gemini'
      ? params.prefs.gemini_model || model
      : provider === 'openai'
        ? params.prefs.openai_model || model
        : model;

  const sig = params.prefs.signature_line?.trim() || params.prefs.founder_name || 'Founder, NatureXpress';
  const verticalId = resolveVerticalEngineId(params.score, params.contact);
  const verticalBlock = getVerticalIntelligencePromptBlock(verticalId);

  if (provider === 'rules_baseline') {
    if (params.strictNoFallback) {
      throw new Error('Strict AI mode enabled, but no Gemini or OpenAI API key is active.');
    }
    const data = enrichMessageOutput(
      params.contact,
      params.score,
      generateMessageWithRulesBaseline(
        params.contact,
        params.score,
        params.prefs,
        params.language,
        params.preferredStrategy,
      ),
      params.language,
      sig,
    );
    return {
      data,
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: 0,
        inputHash,
        errorMessage: null,
      }),
    };
  }

  const userPrompt = `Draft 3 distinct blind-spot-led LinkedIn outreach strategies (relationship_first, business_opportunity, direct_collaboration) plus supporting_evidence, potential_objection, and suggested_next_step. ${
    params.preferredStrategy ? `Prefer and select "${params.preferredStrategy}".` : 'Select the best one.'
  } Never repeat previous_outbound_messages. Never greet with a bare honorific like "Hi CA,". Language: ${
    params.language === 'hinglish' ? 'Natural professional Hindi-English (Hinglish)' : 'Crisp professional English'
  }.\n\n${verticalBlock}${params.learningMemoryBlock ? `\n\n${params.learningMemoryBlock}` : ''}\n\nCONTEXT:\n${serialized}`;
  const inTok = estimateTokens(promptDef.systemPrompt + userPrompt);

  try {
    const res =
      provider === 'gemini'
        ? await callGeminiStructured({
            model: activeModel,
            systemInstruction: promptDef.systemPrompt,
            userPrompt,
            jsonSchema: MESSAGE_GENERATION_JSON_SCHEMA,
            validate: (v) => messageGenerationOutputSchema.parse(v),
          })
        : await callOpenAIStructured({
            model: activeModel,
            systemInstruction: `${promptDef.systemPrompt}\n\nReturn strict JSON matching this schema:\n${JSON.stringify(MESSAGE_GENERATION_JSON_SCHEMA)}`,
            userPrompt,
            validate: (v) => messageGenerationOutputSchema.parse(v),
          });
    const outTok = estimateTokens(res.rawOutput);
    const enriched = enrichMessageOutput(params.contact, params.score, res.parsed, params.language, sig);

    return {
      data: enriched,
      meta: buildSuccessMeta({
        provider,
        usedModel: res.usedModel,
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        outTokEst: outTok,
        usage: res.usage,
        inputHash,
      }),
    };
  } catch (err) {
    if (params.strictNoFallback) {
      throw err instanceof Error ? err : new Error(String(err));
    }
    const fallback = enrichMessageOutput(
      params.contact,
      params.score,
      generateMessageWithRulesBaseline(
        params.contact,
        params.score,
        params.prefs,
        params.language,
        params.preferredStrategy,
      ),
      params.language,
      sig,
    );
    return {
      data: fallback,
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        inputHash,
        errorMessage: err instanceof Error ? err.message : 'Message generation failed',
      }),
    };
  }
}

export async function runConversationAnalysis(params: {
  contact: ContactRecord;
  history: ConversationMessageRecord[];
  latestInbound: string;
  prefs: Pick<UserPreferencesRecord, 'ai_provider' | 'gemini_model' | 'openai_model' | 'founder_name' | 'company_name'>;
  strictNoFallback?: boolean;
}): Promise<AIResult<ConversationAnalysisOutput>> {
  const start = Date.now();
  const promptDef = PROMPT_REGISTRY['conversation-analysis'];
  const serialized = JSON.stringify({
    contact: {
      full_name: params.contact.full_name,
      current_designation: params.contact.current_designation,
      company_name: params.contact.company_name,
      current_stage: params.contact.workflow_status,
      business_category: params.contact.business_category,
      is_investor: params.contact.is_investor,
    },
    conversation_history: params.history.map((m) => ({
      direction: m.direction,
      body: m.body,
      sent_at: m.sent_at,
    })),
    latest_inbound_message: params.latestInbound,
    founder_company: params.prefs.company_name,
  });
  const inputHash = sha256Short(serialized);
  const { provider, model } = resolveProvider(params.prefs.ai_provider);
  const activeModel =
    provider === 'gemini'
      ? params.prefs.gemini_model || model
      : provider === 'openai'
        ? params.prefs.openai_model || model
        : model;

  if (provider === 'rules_baseline') {
    if (params.strictNoFallback) {
      throw new Error('Strict AI mode enabled, but no Gemini or OpenAI API key is active.');
    }
    const data = enrichConversationOutput(
      params.latestInbound,
      analyzeConversationWithRulesBaseline(params.contact, params.history, params.latestInbound),
    );
    return {
      data,
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: 0,
        inputHash,
        errorMessage: null,
      }),
    };
  }

  const userPrompt = `Analyze the FULL multi-turn LinkedIn conversation and the latest reply. Never classify polite acknowledgements as genuine buying intent.\n\nDATA:\n${serialized}`;
  const inTok = estimateTokens(promptDef.systemPrompt + userPrompt);

  try {
    const res =
      provider === 'gemini'
        ? await callGeminiStructured({
            model: activeModel,
            systemInstruction: promptDef.systemPrompt,
            userPrompt,
            jsonSchema: CONVERSATION_ANALYSIS_JSON_SCHEMA,
            validate: (v) => conversationAnalysisOutputSchema.parse(v),
          })
        : await callOpenAIStructured({
            model: activeModel,
            systemInstruction: `${promptDef.systemPrompt}\n\nReturn strict JSON matching this schema:\n${JSON.stringify(CONVERSATION_ANALYSIS_JSON_SCHEMA)}`,
            userPrompt,
            validate: (v) => conversationAnalysisOutputSchema.parse(v),
          });
    const outTok = estimateTokens(res.rawOutput);
    const enriched = enrichConversationOutput(params.latestInbound, res.parsed);

    return {
      data: enriched,
      meta: buildSuccessMeta({
        provider,
        usedModel: res.usedModel,
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        outTokEst: outTok,
        usage: res.usage,
        inputHash,
      }),
    };
  } catch (err) {
    if (params.strictNoFallback) {
      throw err instanceof Error ? err : new Error(String(err));
    }
    const fallback = enrichConversationOutput(
      params.latestInbound,
      analyzeConversationWithRulesBaseline(params.contact, params.history, params.latestInbound),
    );
    return {
      data: fallback,
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        inputHash,
        errorMessage: err instanceof Error ? err.message : 'Conversation analysis failed',
      }),
    };
  }
}

export async function runTargetAccountDiscovery(params: {
  product: ProductOpportunityName;
  industry: string;
  geography: string;
  businessType: string;
  desiredDesignation: string;
  prefs?: Pick<UserPreferencesRecord, 'ai_provider' | 'gemini_model' | 'openai_model'>;
}): Promise<AIResult<TargetAccountDiscoveryOutput>> {
  const start = Date.now();
  const promptDef = PROMPT_REGISTRY['target-discovery'];
  const serialized = JSON.stringify({
    product: params.product,
    industry: params.industry,
    geography: params.geography,
    business_type: params.businessType,
    desired_decision_maker_designation: params.desiredDesignation,
  });
  const inputHash = sha256Short(serialized);
  const { provider, model } = resolveProvider(params.prefs?.ai_provider);

  if (provider !== 'gemini') {
    throw new Error(
      'Automated target account discovery requires GEMINI_API_KEY for grounded public web research. You can still add target accounts manually below.',
    );
  }

  const activeModel = params.prefs?.gemini_model || model;
  const userPrompt = `Research up to 6 real, publicly verifiable target organizations matching:\n- Product Focus: ${params.product}\n- Industry: ${params.industry}\n- Geography: ${params.geography}\n- Business Type: ${params.businessType}\n- Desired Decision-Maker Role: ${params.desiredDesignation}\n\nSTRICT RULES:\n- Use only public directories, official websites, or verified public search results.\n- NEVER include LinkedIn scraping data or fabricate emails/URLs.\n- Clearly mark target_roles verification_status as "unverified" unless a primary public source directly confirms the person holds that title.\n- Keep sourced_summary, inferred_fit_note, and unverified_gaps distinct.`;
  const inTok = estimateTokens(promptDef.systemPrompt + userPrompt);

  const res = await callGeminiStructured({
    model: activeModel,
    systemInstruction: promptDef.systemPrompt,
    userPrompt,
    jsonSchema: TARGET_ACCOUNT_DISCOVERY_JSON_SCHEMA,
    validate: (v) => targetAccountDiscoveryOutputSchema.parse(v),
    useGoogleSearch: true,
  });
  const outTok = estimateTokens(res.rawOutput);

  return {
    data: res.parsed,
    meta: buildSuccessMeta({
      provider: 'gemini',
      usedModel: res.usedModel,
      promptId: promptDef.id,
      promptVersion: promptDef.version,
      start,
      inTokEst: inTok,
      outTokEst: outTok,
      usage: res.usage,
      inputHash,
    }),
  };
}

/**
 * Selective public-source professional research for a single contact (Step 5).
 * Uses Gemini Google Search grounding when available; NEVER scrapes LinkedIn.
 * Strips any accidental linkedin.com source URLs from returned findings.
 */
export async function runContactPublicResearch(params: {
  contact: ContactRecord;
  productFocus?: string | null;
  userSuppliedNotes?: string | null;
  prefs?: Pick<UserPreferencesRecord, 'ai_provider' | 'gemini_model' | 'openai_model'>;
  strictNoFallback?: boolean;
}): Promise<AIResult<ContactResearchOutput>> {
  const start = Date.now();
  const promptDef = PROMPT_REGISTRY['contact-research'];
  const serialized = JSON.stringify({
    full_name: params.contact.full_name,
    current_designation: params.contact.current_designation,
    company_name: params.contact.company_name,
    industry: params.contact.industry,
    location: params.contact.location,
    professional_background: params.contact.professional_background,
    relevant_experience: params.contact.relevant_experience,
    existing_conversation_notes: params.contact.existing_conversation_notes,
    user_supplied_research_notes: params.userSuppliedNotes || null,
    target_product_focus: params.productFocus || null,
  });
  const inputHash = sha256Short(serialized);
  const { provider, model } = resolveProvider(params.prefs?.ai_provider);

  const hasCompanyOrRole = Boolean(
    params.contact.company_name?.trim() ||
      params.contact.current_designation?.trim() ||
      params.userSuppliedNotes?.trim(),
  );

  // If no identifiable company/role/notes, avoid wasting grounded search tokens
  if (!hasCompanyOrRole) {
    return {
      data: {
        company_summary: null,
        industry: params.contact.industry || null,
        business_model: null,
        location: params.contact.location || null,
        current_role_note: null,
        decision_maker_signal: null,
        naturexpress_relevance: 'Insufficient data to run public research without risking namesake mismatch.',
        recent_developments: [],
        recommended_angle: 'Inspect their LinkedIn profile manually and paste role/company context before drafting.',
        findings: [],
        missing_information: [
          'Current company name',
          'Current designation / role',
          'Industry or business focus',
        ],
        insufficient_info: true,
        confidence_level: 'Low',
      },
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: 0,
        inputHash,
        errorMessage: null,
      }),
    };
  }

  if (provider !== 'gemini') {
    if (params.strictNoFallback) {
      throw new Error('Selective public contact research requires GEMINI_API_KEY with Google Search grounding.');
    }
    const missing: string[] = [];
    if (!params.contact.company_name?.trim()) missing.push('Company name');
    if (!params.contact.current_designation?.trim()) missing.push('Current designation');
    if (!params.contact.industry?.trim()) missing.push('Verified industry');
    if (!params.contact.location?.trim()) missing.push('Location');
    missing.push('Verify decision-making authority & active product need on public sources');

    const findings: ContactResearchOutput['findings'] = [];
    if (params.userSuppliedNotes?.trim()) {
      findings.push({
        claim: 'Founder-supplied profile context added for research.',
        source_url: null,
        source_type: 'user_supplied',
        verification_status: 'sourced',
        confidence: 'Medium',
        evidence: params.userSuppliedNotes.trim().slice(0, 380),
      });
    }
    if (params.contact.company_name?.trim() || params.contact.current_designation?.trim()) {
      findings.push({
        claim: [params.contact.current_designation, params.contact.company_name].filter(Boolean).join(' at '),
        source_url: null,
        source_type: 'user_supplied',
        verification_status: 'unverified',
        confidence: 'Low',
        evidence: 'Baseline record only — configure GEMINI_API_KEY for grounded public web research.',
      });
    }

    return {
      data: {
        company_summary: params.contact.company_name
          ? `${params.contact.company_name} (not yet verified via public web search — GEMINI_API_KEY inactive)`
          : null,
        industry: params.contact.industry || null,
        business_model: null,
        location: params.contact.location || null,
        current_role_note: params.contact.current_designation || null,
        decision_maker_signal: null,
        naturexpress_relevance: null,
        recent_developments: [],
        recommended_angle: 'Paste verified public bio or company website details before approving outreach.',
        findings,
        missing_information: missing,
        insufficient_info: !params.userSuppliedNotes?.trim(),
        confidence_level: 'Low',
      },
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: 0,
        inputHash,
        errorMessage: 'GEMINI_API_KEY not active; returned structured baseline without fabricated web claims.',
      }),
    };
  }

  const activeModel = params.prefs?.gemini_model || model;
  const userPrompt = `Research publicly verifiable professional context for this contact's company and role using Google Search grounding.\nNEVER scrape or cite linkedin.com URLs. If a match is ambiguous, set insufficient_info: true.\n\nCONTACT:\n${serialized}`;
  const inTok = estimateTokens(promptDef.systemPrompt + userPrompt);

  try {
    const res = await callGeminiStructured({
      model: activeModel,
      systemInstruction: promptDef.systemPrompt,
      userPrompt,
      jsonSchema: CONTACT_RESEARCH_JSON_SCHEMA,
      validate: (v) => contactResearchOutputSchema.parse(v),
      useGoogleSearch: true,
    });
    // Safety guardrail: drop any LinkedIn URL accidentally returned as a researched source
    const sanitizedFindings = res.parsed.findings.map((f) => {
      if (f.source_url && /linkedin\.com/i.test(f.source_url)) {
        return { ...f, source_url: null, verification_status: 'unverified' as const };
      }
      return f;
    });
    const outTok = estimateTokens(res.rawOutput);
    return {
      data: { ...res.parsed, findings: sanitizedFindings },
      meta: buildSuccessMeta({
        provider: 'gemini',
        usedModel: res.usedModel,
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        outTokEst: outTok,
        usage: res.usage,
        inputHash,
      }),
    };
  } catch (err) {
    if (params.strictNoFallback) {
      throw err instanceof Error ? err : new Error(String(err));
    }
    return {
      data: {
        company_summary: null,
        industry: params.contact.industry || null,
        business_model: null,
        location: params.contact.location || null,
        current_role_note: params.contact.current_designation || null,
        decision_maker_signal: null,
        naturexpress_relevance: null,
        recent_developments: [],
        recommended_angle: 'Manual check recommended — automated public search encountered an error.',
        findings: [],
        missing_information: ['Automated public search failed; verify company & role manually.'],
        insufficient_info: true,
        confidence_level: 'Low',
      },
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        inputHash,
        errorMessage: err instanceof Error ? err.message : 'Contact research failed',
      }),
    };
  }
}

export async function runLinkedInProfileExtraction(params: {
  rawProfileText: string;
  rawPostsText?: string | null;
  explicitName?: string | null;
  explicitUrl?: string | null;
  prefs?: Pick<UserPreferencesRecord, 'ai_provider' | 'gemini_model' | 'openai_model'>;
}): Promise<
  AIResult<ProfileExtractionOutput> & {
    cleaned_profile: CleanedPasteResult;
    cleaned_posts: CleanedPasteResult | null;
  }
> {
  const start = Date.now();
  const promptDef = PROMPT_REGISTRY['linkedin-profile-extract'];

  const cleanedProfile = stripLinkedInChrome(params.rawProfileText, 24000);
  const cleanedPosts = params.rawPostsText?.trim()
    ? stripLinkedInChrome(params.rawPostsText, 12000)
    : null;

  const inputHash = sha256Short(
    `${params.explicitName || ''}|${params.explicitUrl || ''}|${cleanedProfile.cleaned_text}|${cleanedPosts?.cleaned_text || ''}`,
  );
  const { provider, model } = resolveProvider(params.prefs?.ai_provider);
  const activeModel =
    provider === 'gemini'
      ? params.prefs?.gemini_model || model
      : provider === 'openai'
        ? params.prefs?.openai_model || model
        : model;

  const baselineExtract = () =>
    extractProfileDeterministic({
      cleanedProfile,
      cleanedPosts,
      explicitName: params.explicitName,
      explicitUrl: params.explicitUrl,
    });

  if (provider === 'rules_baseline' || cleanedProfile.cleaned_text.length < 20) {
    const data = baselineExtract();
    return {
      data,
      cleaned_profile: cleanedProfile,
      cleaned_posts: cleanedPosts,
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: estimateTokens(cleanedProfile.cleaned_text),
        inputHash,
        errorMessage:
          provider === 'rules_baseline'
            ? 'No LLM API key active; parsed using deterministic LinkedIn paste extractor.'
            : 'Pasted text was too short to send to AI extractor.',
      }),
    };
  }

  const userPrompt = [
    params.explicitName ? `KNOWN CONTACT NAME HINT: ${params.explicitName.trim()}` : null,
    params.explicitUrl ? `KNOWN LINKEDIN URL: ${params.explicitUrl.trim()}` : null,
    cleanedProfile.detected_linkedin_url
      ? `DETECTED LINKEDIN URL IN PASTE: ${cleanedProfile.detected_linkedin_url}`
      : null,
    cleanedProfile.detected_email
      ? `DETECTED EMAIL IN PASTE: ${cleanedProfile.detected_email}`
      : null,
    '',
    '=== CLEANED PROFILE TEXT (Ctrl+A paste) ===',
    cleanedProfile.cleaned_text,
    cleanedPosts?.cleaned_text ? '\n=== CLEANED ACTIVITY / POSTS TEXT ===\n' + cleanedPosts.cleaned_text : '',
  ]
    .filter((v) => v !== null)
    .join('\n');

  const inTok = estimateTokens(promptDef.systemPrompt + userPrompt);

  try {
    const res =
      provider === 'gemini'
        ? await callGeminiStructured({
            model: activeModel,
            systemInstruction: promptDef.systemPrompt,
            userPrompt,
            jsonSchema: PROFILE_EXTRACTION_JSON_SCHEMA,
            validate: (v) => profileExtractionOutputSchema.parse(v),
          })
        : await callOpenAIStructured({
            model: activeModel,
            systemInstruction: `${promptDef.systemPrompt}\n\nReturn strict JSON matching this schema:\n${JSON.stringify(PROFILE_EXTRACTION_JSON_SCHEMA)}`,
            userPrompt,
            validate: (v) => profileExtractionOutputSchema.parse(v),
          });

    const mergedWarnings = [...res.parsed.source_warnings];
    if (cleanedProfile.truncated_sidebar && !mergedWarnings.some((w) => /sidebar|people also viewed/i.test(w))) {
      mergedWarnings.push('Removed LinkedIn sidebar ("People also viewed" / footer) before extraction.');
    }
    if (cleanedProfile.looks_like_search_results && !mergedWarnings.some((w) => /search/i.test(w))) {
      mergedWarnings.push('Paste appears to be a search results page rather than one individual profile.');
    }

    const outTok = estimateTokens(res.rawOutput);
    return {
      data: {
        ...res.parsed,
        full_name: res.parsed.full_name?.trim() || params.explicitName?.trim() || null,
        linkedin_url:
          res.parsed.linkedin_url?.trim() ||
          params.explicitUrl?.trim() ||
          cleanedProfile.detected_linkedin_url,
        email: res.parsed.email?.trim() || cleanedProfile.detected_email,
        source_warnings: mergedWarnings.slice(0, 6),
        extraction_confidence: cleanedProfile.looks_like_search_results
          ? 'Low'
          : res.parsed.extraction_confidence,
      },
      cleaned_profile: cleanedProfile,
      cleaned_posts: cleanedPosts,
      meta: buildSuccessMeta({
        provider,
        usedModel: res.usedModel,
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        outTokEst: outTok,
        usage: res.usage,
        inputHash,
      }),
    };
  } catch (err) {
    const fallback = baselineExtract();
    const errMsg = err instanceof Error ? err.message : 'Profile extraction failed';
    const shortErr = errMsg.length > 140 ? `${errMsg.slice(0, 140)}…` : errMsg;
    fallback.source_warnings = [
      ...fallback.source_warnings,
      `AI extractor unavailable (${shortErr}); used deterministic parser fallback — review fields before sending.`,
    ].slice(0, 6);
    return {
      data: fallback,
      cleaned_profile: cleanedProfile,
      cleaned_posts: cleanedPosts,
      meta: buildFallbackMeta({
        promptId: promptDef.id,
        promptVersion: promptDef.version,
        start,
        inTokEst: inTok,
        inputHash,
        errorMessage: errMsg,
      }),
    };
  }
}
