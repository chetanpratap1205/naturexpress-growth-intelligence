import { z } from 'zod';
import {
  INVESTOR_TYPES,
  MESSAGE_STRATEGIES,
  OPPORTUNITY_CATEGORIES,
  OUTREACH_PRIORITIES,
  SENIORITY_LEVELS,
  WORKFLOW_STATUSES,
} from '@/lib/constants';

export const PRODUCT_OPPORTUNITY_NAMES = [
  'Doctor Diary',
  'TaxoBrain',
  'EUDR Compliance',
  'Investment',
  'Strategic Partnerships',
] as const;

export const CONFIDENCE_LEVELS = ['High', 'Medium', 'Low'] as const;

export const CONVERSATION_RESPONSE_CATEGORIES = [
  'Positive response',
  'Negative response',
  'Pricing question',
  'Demo request',
  'Partnership enquiry',
  'Investment discussion',
  'Referral',
  'Follow-up request',
  'Objection',
  'Ambiguous response',
] as const;

export const productMatchSchema = z.object({
  product: z.enum(PRODUCT_OPPORTUNITY_NAMES),
  relevance_score: z.number().min(0).max(100),
  confidence: z.enum(CONFIDENCE_LEVELS),
  supporting_evidence: z.array(z.string().max(240)).max(6),
  decision_maker_likelihood: z.enum(['High', 'Medium', 'Low', 'Unknown']),
  missing_information: z.array(z.string().max(200)).max(6),
  reason_for_outreach: z.string().min(5).max(400),
  recommended_approach: z.string().min(5).max(300),
  recommend_outreach: z.boolean(),
});

export const classificationOutputSchema = z.object({
  seniority: z.enum(SENIORITY_LEVELS),
  inferred_industry: z.string().max(120).nullable(),
  decision_making_authority_summary: z.string().min(5).max(400),
  potential_business_relevance: z.string().min(5).max(500),
  confidence_level: z.enum(CONFIDENCE_LEVELS).optional(),
  insufficient_info: z.boolean().optional(),
  product_matches: z.array(productMatchSchema).max(5).optional(),
  categories: z
    .array(
      z.object({
        category: z.enum(OPPORTUNITY_CATEGORIES),
        product_id: z
          .enum(['doctor-diary', 'taxobrain', 'eudr-compliance', 'investment-partnerships'])
          .nullable(),
        confidence: z.number().min(0).max(100),
        is_primary: z.boolean(),
        rationale: z.string().min(5).max(500),
      }),
    )
    .min(1)
    .max(5),
  scores: z.object({
    business_relevance: z.number().min(0).max(100),
    decision_making_authority: z.number().min(0).max(100),
    potential_buying_intent: z.number().min(0).max(100),
    investment_relevance: z.number().min(0).max(100),
    partnership_relevance: z.number().min(0).max(100),
  }),
  composite_score: z.number().min(0).max(100),
  outreach_priority: z.enum(OUTREACH_PRIORITIES),
  recommended_product: z.string().min(2).max(120),
  recommended_motion: z.enum([
    'sales',
    'investment',
    'partnership',
    'distribution',
    'ecosystem',
    'nurture',
    'skip',
  ]),
  score_rationale: z.object({
    business_relevance: z.string().min(5).max(400),
    decision_making_authority: z.string().min(5).max(400),
    potential_buying_intent: z.string().min(5).max(400),
    investment_relevance: z.string().min(5).max(400),
    partnership_relevance: z.string().min(5).max(400),
    caution_note: z.string().max(400),
  }),
  opportunity_explanation: z.string().min(10).max(800),
  confidence_notes: z.string().max(400),
  investor_assessment: z
    .object({
      is_investor: z.boolean(),
      investor_type: z.enum(INVESTOR_TYPES).nullable(),
      investment_stage_verified: z.string().max(120).nullable(),
      sector_preferences_verified: z.array(z.string().max(80)).max(8),
      geography: z.string().max(120).nullable(),
      typical_cheque_size_verified: z.string().max(120).nullable(),
      portfolio_relevance: z.string().max(400).nullable(),
      founder_accessibility: z
        .enum(['Direct / Connected', 'Warm Intro Possible', 'Cold / Selective', 'Unknown'])
        .nullable(),
      fit_score: z.number().min(0).max(100).nullable(),
      fit_rationale: z.string().max(500).nullable(),
    })
    .nullable(),
});

export type ClassificationOutput = z.infer<typeof classificationOutputSchema>;

export const messageGenerationOutputSchema = z.object({
  strategies: z.object({
    relationship_first: z.string().min(20).max(1200),
    business_opportunity: z.string().min(20).max(1200),
    direct_collaboration: z.string().min(20).max(1200),
  }),
  selected_strategy: z.enum(MESSAGE_STRATEGIES),
  strategy_selection_reason: z.string().min(10).max(500),
  recommended_message: z.string().min(20).max(1200),
  alternative_message: z.string().min(20).max(1200),
  conversational_objective: z.string().min(5).max(300),
  supporting_evidence: z.array(z.string().max(240)).max(6).optional(),
  potential_objection: z.string().max(300).nullable().optional(),
  suggested_next_step: z.string().max(300).nullable().optional(),
  conversion_strategy: z
    .object({
      vertical: z.enum(['taxobrain', 'doctor-diary', 'eudr-compliance', 'investment', 'general']),
      angle_id: z.string().max(80),
      angle_label: z.string().max(120),
      persuasion_dimension: z.enum([
        'financial_pain',
        'risk_exposure',
        'opportunity_cost',
        'competitive_pressure',
        'regulatory_urgency',
        'status_quo_cost',
        'desired_future',
      ]),
      problem_hypothesis: z.string().max(400),
      evidence_tier: z.enum([
        'verified_fact',
        'evidence_backed_inference',
        'unverified_hypothesis',
        'unknown',
      ]),
      evidence_used: z.array(z.string().max(200)).max(6),
      unknowns_to_verify: z.array(z.string().max(200)).max(6),
      why_now_trigger: z.string().max(300),
      cost_of_inaction_framing: z.string().max(300),
      likely_objection: z.string().max(300),
      recommended_cta: z.string().max(260),
      next_best_action: z.string().max(300),
    })
    .nullable()
    .optional(),
  channel_drafts: z
    .object({
      linkedin_manual: z.string().max(1200),
      whatsapp: z.string().max(1200),
      email: z.string().max(1800),
      call: z.string().max(1200),
    })
    .nullable()
    .optional(),
  guardrail_check: z.object({
    no_invented_shared_experience: z.boolean(),
    no_excessive_flattery: z.boolean(),
    single_clear_objective: z.boolean(),
  }),
});

export type MessageGenerationOutput = z.infer<typeof messageGenerationOutputSchema>;

export const conversationAnalysisOutputSchema = z.object({
  summary: z.string().min(5).max(600),
  response_category: z.enum(CONVERSATION_RESPONSE_CATEGORIES).optional(),
  what_they_mean: z.string().min(5).max(500).optional(),
  what_not_to_say: z.array(z.string().max(240)).max(6).optional(),
  interest_level: z.enum(['High', 'Medium', 'Low', 'Negative', 'Unknown']),
  intent_type: z.enum([
    'sales',
    'investment',
    'partnership',
    'networking',
    'not_interested',
    'unclear',
  ]),
  objections: z.array(z.string().max(240)).max(8),
  recommended_next_action: z.string().min(5).max(400),
  recommended_stage: z.enum(WORKFLOW_STATUSES),
  recommended_reply: z.string().max(1200),
  follow_up_in_days: z.number().int().min(0).max(90).nullable(),
  follow_up_timing: z.string().max(160).nullable().optional(),
  polite_only_warning: z.boolean().optional(),
  meeting_intent_detected: z.boolean(),
});

export type ConversationAnalysisOutput = z.infer<typeof conversationAnalysisOutputSchema>;

export const targetAccountDiscoveryOutputSchema = z.object({
  accounts: z
    .array(
      z.object({
        company_name: z.string().min(2).max(160),
        website: z.string().max(300).nullable(),
        public_contact_info: z.string().max(300).nullable(),
        source_url: z.string().max(400).nullable(),
        source_type: z.enum([
          'public_directory',
          'company_website',
          'authorized_api',
          'ai_research_grounded',
        ]),
        target_roles: z
          .array(
            z.object({
              role: z.string().max(120),
              rationale: z.string().max(260),
              verification_status: z.enum(['unverified', 'sourced']),
            }),
          )
          .max(5),
        sourced_summary: z.string().max(400),
        inferred_fit_note: z.string().max(400),
        unverified_gaps: z.array(z.string().max(220)).max(6),
        confidence: z.enum(CONFIDENCE_LEVELS),
      }),
    )
    .max(12),
});

export type TargetAccountDiscoveryOutput = z.infer<typeof targetAccountDiscoveryOutputSchema>;

export const RESEARCH_SOURCE_TYPES = [
  'company_website',
  'public_directory',
  'news',
  'authorized_api',
  'user_supplied',
  'google_search_grounded',
] as const;

export const contactResearchOutputSchema = z.object({
  company_summary: z.string().max(600).nullable(),
  industry: z.string().max(120).nullable(),
  business_model: z.string().max(400).nullable(),
  location: z.string().max(160).nullable(),
  current_role_note: z.string().max(400).nullable(),
  decision_maker_signal: z.string().max(400).nullable(),
  naturexpress_relevance: z.string().max(600).nullable(),
  recent_developments: z.array(z.string().max(260)).max(6),
  recommended_angle: z.string().max(400).nullable(),
  findings: z
    .array(
      z.object({
        claim: z.string().min(5).max(360),
        source_url: z.string().max(500).nullable(),
        source_type: z.enum(RESEARCH_SOURCE_TYPES),
        verification_status: z.enum(['sourced', 'unverified']),
        confidence: z.enum(CONFIDENCE_LEVELS),
        evidence: z.string().max(400),
      }),
    )
    .max(10),
  missing_information: z.array(z.string().max(220)).max(8),
  insufficient_info: z.boolean(),
  confidence_level: z.enum(CONFIDENCE_LEVELS),
});

export type ContactResearchOutput = z.infer<typeof contactResearchOutputSchema>;

export const CLASSIFICATION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    seniority: { type: 'string', enum: [...SENIORITY_LEVELS] },
    inferred_industry: { type: ['string', 'null'] },
    decision_making_authority_summary: { type: 'string' },
    potential_business_relevance: { type: 'string' },
    confidence_level: { type: 'string', enum: [...CONFIDENCE_LEVELS] },
    insufficient_info: { type: 'boolean' },
    product_matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          product: { type: 'string', enum: [...PRODUCT_OPPORTUNITY_NAMES] },
          relevance_score: { type: 'number', description: 'Integer score from 0 to 100 (never 0-1 decimal)' },
          confidence: { type: 'string', enum: [...CONFIDENCE_LEVELS] },
          supporting_evidence: { type: 'array', items: { type: 'string' } },
          decision_maker_likelihood: { type: 'string', enum: ['High', 'Medium', 'Low', 'Unknown'] },
          missing_information: { type: 'array', items: { type: 'string' } },
          reason_for_outreach: { type: 'string' },
          recommended_approach: { type: 'string' },
          recommend_outreach: { type: 'boolean' },
        },
        required: [
          'product',
          'relevance_score',
          'confidence',
          'supporting_evidence',
          'decision_maker_likelihood',
          'missing_information',
          'reason_for_outreach',
          'recommended_approach',
          'recommend_outreach',
        ],
      },
    },
    categories: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: [...OPPORTUNITY_CATEGORIES] },
          product_id: {
            type: ['string', 'null'],
            enum: ['doctor-diary', 'taxobrain', 'eudr-compliance', 'investment-partnerships', null],
          },
          confidence: { type: 'number' },
          is_primary: { type: 'boolean' },
          rationale: { type: 'string' },
        },
        required: ['category', 'product_id', 'confidence', 'is_primary', 'rationale'],
      },
    },
    scores: {
      type: 'object',
      properties: {
        business_relevance: { type: 'number' },
        decision_making_authority: { type: 'number' },
        potential_buying_intent: { type: 'number' },
        investment_relevance: { type: 'number' },
        partnership_relevance: { type: 'number' },
      },
      required: [
        'business_relevance',
        'decision_making_authority',
        'potential_buying_intent',
        'investment_relevance',
        'partnership_relevance',
      ],
    },
    composite_score: { type: 'number' },
    outreach_priority: { type: 'string', enum: [...OUTREACH_PRIORITIES] },
    recommended_product: { type: 'string' },
    recommended_motion: {
      type: 'string',
      enum: ['sales', 'investment', 'partnership', 'distribution', 'ecosystem', 'nurture', 'skip'],
    },
    score_rationale: {
      type: 'object',
      properties: {
        business_relevance: { type: 'string' },
        decision_making_authority: { type: 'string' },
        potential_buying_intent: { type: 'string' },
        investment_relevance: { type: 'string' },
        partnership_relevance: { type: 'string' },
        caution_note: { type: 'string' },
      },
      required: [
        'business_relevance',
        'decision_making_authority',
        'potential_buying_intent',
        'investment_relevance',
        'partnership_relevance',
        'caution_note',
      ],
    },
    opportunity_explanation: { type: 'string' },
    confidence_notes: { type: 'string' },
    investor_assessment: {
      type: ['object', 'null'],
      properties: {
        is_investor: { type: 'boolean' },
        investor_type: { type: ['string', 'null'], enum: [...INVESTOR_TYPES, null] },
        investment_stage_verified: { type: ['string', 'null'] },
        sector_preferences_verified: { type: 'array', items: { type: 'string' } },
        geography: { type: ['string', 'null'] },
        typical_cheque_size_verified: { type: ['string', 'null'] },
        portfolio_relevance: { type: ['string', 'null'] },
        founder_accessibility: {
          type: ['string', 'null'],
          enum: ['Direct / Connected', 'Warm Intro Possible', 'Cold / Selective', 'Unknown', null],
        },
        fit_score: { type: ['number', 'null'] },
        fit_rationale: { type: ['string', 'null'] },
      },
      required: [
        'is_investor',
        'investor_type',
        'investment_stage_verified',
        'sector_preferences_verified',
        'geography',
        'typical_cheque_size_verified',
        'portfolio_relevance',
        'founder_accessibility',
        'fit_score',
        'fit_rationale',
      ],
    },
  },
  required: [
    'seniority',
    'inferred_industry',
    'decision_making_authority_summary',
    'potential_business_relevance',
    'confidence_level',
    'insufficient_info',
    'product_matches',
    'categories',
    'scores',
    'composite_score',
    'outreach_priority',
    'recommended_product',
    'recommended_motion',
    'score_rationale',
    'opportunity_explanation',
    'confidence_notes',
    'investor_assessment',
  ],
};

export const MESSAGE_GENERATION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    strategies: {
      type: 'object',
      properties: {
        relationship_first: { type: 'string' },
        business_opportunity: { type: 'string' },
        direct_collaboration: { type: 'string' },
      },
      required: ['relationship_first', 'business_opportunity', 'direct_collaboration'],
    },
    selected_strategy: { type: 'string', enum: [...MESSAGE_STRATEGIES] },
    strategy_selection_reason: { type: 'string' },
    recommended_message: { type: 'string' },
    alternative_message: { type: 'string' },
    conversational_objective: { type: 'string' },
    supporting_evidence: { type: 'array', items: { type: 'string' } },
    potential_objection: { type: ['string', 'null'] },
    suggested_next_step: { type: ['string', 'null'] },
    guardrail_check: {
      type: 'object',
      properties: {
        no_invented_shared_experience: { type: 'boolean' },
        no_excessive_flattery: { type: 'boolean' },
        single_clear_objective: { type: 'boolean' },
      },
      required: [
        'no_invented_shared_experience',
        'no_excessive_flattery',
        'single_clear_objective',
      ],
    },
  },
  required: [
    'strategies',
    'selected_strategy',
    'strategy_selection_reason',
    'recommended_message',
    'alternative_message',
    'conversational_objective',
    'supporting_evidence',
    'potential_objection',
    'suggested_next_step',
    'guardrail_check',
  ],
};

export const CONVERSATION_ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    response_category: { type: 'string', enum: [...CONVERSATION_RESPONSE_CATEGORIES] },
    what_they_mean: { type: 'string' },
    what_not_to_say: { type: 'array', items: { type: 'string' } },
    interest_level: { type: 'string', enum: ['High', 'Medium', 'Low', 'Negative', 'Unknown'] },
    intent_type: {
      type: 'string',
      enum: ['sales', 'investment', 'partnership', 'networking', 'not_interested', 'unclear'],
    },
    objections: { type: 'array', items: { type: 'string' } },
    recommended_next_action: { type: 'string' },
    recommended_stage: { type: 'string', enum: [...WORKFLOW_STATUSES] },
    recommended_reply: { type: 'string' },
    follow_up_in_days: { type: ['integer', 'null'] },
    follow_up_timing: { type: ['string', 'null'] },
    polite_only_warning: { type: 'boolean' },
    meeting_intent_detected: { type: 'boolean' },
  },
  required: [
    'summary',
    'response_category',
    'what_they_mean',
    'what_not_to_say',
    'interest_level',
    'intent_type',
    'objections',
    'recommended_next_action',
    'recommended_stage',
    'recommended_reply',
    'follow_up_in_days',
    'follow_up_timing',
    'polite_only_warning',
    'meeting_intent_detected',
  ],
};

export const TARGET_ACCOUNT_DISCOVERY_JSON_SCHEMA = {
  type: 'object',
  properties: {
    accounts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          company_name: { type: 'string' },
          website: { type: ['string', 'null'] },
          public_contact_info: { type: ['string', 'null'] },
          source_url: { type: ['string', 'null'] },
          source_type: {
            type: 'string',
            enum: ['public_directory', 'company_website', 'authorized_api', 'ai_research_grounded'],
          },
          target_roles: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                role: { type: 'string' },
                rationale: { type: 'string' },
                verification_status: { type: 'string', enum: ['unverified', 'sourced'] },
              },
              required: ['role', 'rationale', 'verification_status'],
            },
          },
          sourced_summary: { type: 'string' },
          inferred_fit_note: { type: 'string' },
          unverified_gaps: { type: 'array', items: { type: 'string' } },
          confidence: { type: 'string', enum: [...CONFIDENCE_LEVELS] },
        },
        required: [
          'company_name',
          'website',
          'public_contact_info',
          'source_url',
          'source_type',
          'target_roles',
          'sourced_summary',
          'inferred_fit_note',
          'unverified_gaps',
          'confidence',
        ],
      },
    },
  },
  required: ['accounts'],
};

export const CONTACT_RESEARCH_JSON_SCHEMA = {
  type: 'object',
  properties: {
    company_summary: { type: ['string', 'null'] },
    industry: { type: ['string', 'null'] },
    business_model: { type: ['string', 'null'] },
    location: { type: ['string', 'null'] },
    current_role_note: { type: ['string', 'null'] },
    decision_maker_signal: { type: ['string', 'null'] },
    naturexpress_relevance: { type: ['string', 'null'] },
    recent_developments: { type: 'array', items: { type: 'string' } },
    recommended_angle: { type: ['string', 'null'] },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          claim: { type: 'string' },
          source_url: { type: ['string', 'null'] },
          source_type: { type: 'string', enum: [...RESEARCH_SOURCE_TYPES] },
          verification_status: { type: 'string', enum: ['sourced', 'unverified'] },
          confidence: { type: 'string', enum: [...CONFIDENCE_LEVELS] },
          evidence: { type: 'string' },
        },
        required: [
          'claim',
          'source_url',
          'source_type',
          'verification_status',
          'confidence',
          'evidence',
        ],
      },
    },
    missing_information: { type: 'array', items: { type: 'string' } },
    insufficient_info: { type: 'boolean' },
    confidence_level: { type: 'string', enum: [...CONFIDENCE_LEVELS] },
  },
  required: [
    'company_summary',
    'industry',
    'business_model',
    'location',
    'current_role_note',
    'decision_maker_signal',
    'naturexpress_relevance',
    'recent_developments',
    'recommended_angle',
    'findings',
    'missing_information',
    'insufficient_info',
    'confidence_level',
  ],
};

export const extractedPostSchema = z.object({
  topic: z.string().min(2).max(120),
  summary: z.string().min(5).max(320),
  date_label: z.string().max(40).nullable(),
  hook_angle: z.string().min(5).max(220),
});

export const profileExtractionOutputSchema = z.object({
  full_name: z.string().max(160).nullable(),
  headline: z.string().max(260).nullable(),
  current_designation: z.string().max(200).nullable(),
  company_name: z.string().max(200).nullable(),
  industry: z.string().max(120).nullable(),
  location: z.string().max(160).nullable(),
  linkedin_url: z.string().max(400).nullable(),
  email: z.string().max(200).nullable(),
  professional_background: z.string().max(2800).nullable(),
  relevant_experience: z.string().max(1900).nullable(),
  recent_posts: z.array(extractedPostSchema).max(5),
  post_hooks: z.array(z.string().max(260)).max(3),
  missing_fields: z.array(z.string().max(120)).max(10),
  source_warnings: z.array(z.string().max(260)).max(6),
  extraction_confidence: z.enum(CONFIDENCE_LEVELS),
});

export type ProfileExtractionOutput = z.infer<typeof profileExtractionOutputSchema>;

export const PROFILE_EXTRACTION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    full_name: { type: ['string', 'null'] },
    headline: { type: ['string', 'null'] },
    current_designation: { type: ['string', 'null'] },
    company_name: { type: ['string', 'null'] },
    industry: { type: ['string', 'null'] },
    location: { type: ['string', 'null'] },
    linkedin_url: { type: ['string', 'null'] },
    email: { type: ['string', 'null'] },
    professional_background: { type: ['string', 'null'] },
    relevant_experience: { type: ['string', 'null'] },
    recent_posts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
          summary: { type: 'string' },
          date_label: { type: ['string', 'null'] },
          hook_angle: { type: 'string' },
        },
        required: ['topic', 'summary', 'date_label', 'hook_angle'],
      },
    },
    post_hooks: { type: 'array', items: { type: 'string' } },
    missing_fields: { type: 'array', items: { type: 'string' } },
    source_warnings: { type: 'array', items: { type: 'string' } },
    extraction_confidence: { type: 'string', enum: [...CONFIDENCE_LEVELS] },
  },
  required: [
    'full_name',
    'headline',
    'current_designation',
    'company_name',
    'industry',
    'location',
    'linkedin_url',
    'email',
    'professional_background',
    'relevant_experience',
    'recent_posts',
    'post_hooks',
    'missing_fields',
    'source_warnings',
    'extraction_confidence',
  ],
};
