import type {
  InvestorStageStatus,
  InvestorType,
  MessageStrategy,
  OpportunityCategory,
  OutreachPriority,
  SeniorityLevel,
  WorkflowStatus,
} from '@/lib/constants';

export type FieldProvenanceValue = 'verified' | 'ai_inferred' | 'user_supplied' | 'missing';

export type DataSource = 'linkedin_export' | 'csv_upload' | 'manual' | 'authorized_api';

export type MotionType =
  | 'sales'
  | 'investment'
  | 'partnership'
  | 'distribution'
  | 'ecosystem'
  | 'nurture'
  | 'skip';

export type ProductOpportunityName =
  | 'Doctor Diary'
  | 'TaxoBrain'
  | 'EUDR Compliance'
  | 'Investment'
  | 'Strategic Partnerships';

export type ConfidenceLevel = 'High' | 'Medium' | 'Low';

export type ContactProcessingStatus =
  | 'IDLE'
  | 'QUEUED'
  | 'PROCESSING'
  | 'READY_FOR_REVIEW'
  | 'FAILED'
  | 'SKIPPED';

export type JobType =
  | 'analyze_contact'
  | 'generate_draft'
  | 'analyze_conversation'
  | 'scan_duplicates'
  | 'refresh_score'
  | 'daily_priority_refresh'
  | 'research_contact'
  | 'discover_daily'
  | 'verify_email_mx'
  | 'send_email'
  | 'process_inbound_reply';

export type JobStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'DEAD_LETTER';

export type ConversationResponseCategory =
  | 'Positive response'
  | 'Negative response'
  | 'Pricing question'
  | 'Demo request'
  | 'Partnership enquiry'
  | 'Investment discussion'
  | 'Referral'
  | 'Follow-up request'
  | 'Objection'
  | 'Ambiguous response';

export interface ProductMatchRecord {
  product: ProductOpportunityName;
  relevance_score: number;
  confidence: ConfidenceLevel;
  supporting_evidence: string[];
  decision_maker_likelihood: 'High' | 'Medium' | 'Low' | 'Unknown';
  missing_information: string[];
  reason_for_outreach: string;
  recommended_approach: string;
  recommend_outreach: boolean;
}

export interface ProductRecord {
  id: string;
  user_id: string | null;
  slug: string;
  name: string;
  domain: string | null;
  tagline: string;
  description: string;
  target_audience: string[];
  objectives: string[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CompanyRecord {
  id: string;
  user_id: string;
  name: string;
  normalized_name: string;
  industry: string | null;
  website: string | null;
  location: string | null;
  size_band: string | null;
  description: string | null;
  data_source: DataSource | 'ai_inferred';
  created_at: string;
  updated_at: string;
}

export interface ContactRecord {
  id: string;
  user_id: string;
  company_id: string | null;
  full_name: string;
  first_name: string | null;
  last_name: string | null;
  linkedin_url: string | null;
  normalized_linkedin_url: string | null;
  email: string | null;
  normalized_email: string | null;
  whatsapp_phone?: string | null;
  last_wa_clicked_at?: string | null;
  current_designation: string | null;
  company_name: string | null;
  industry: string | null;
  location: string | null;
  professional_background: string | null;
  seniority: SeniorityLevel | null;
  relevant_experience: string | null;
  decision_making_authority: string | null;
  business_category: string | null;
  potential_business_relevance: string | null;
  relationship_context: string | null;
  connected_on: string | null;
  last_interaction_date: string | null;
  existing_conversation_notes: string | null;
  workflow_status: WorkflowStatus;
  processing_status?: ContactProcessingStatus;
  missing_fields?: string[];
  verified_facts?: Record<string, string | null>;
  inferred_facts?: Record<string, string | string[] | null>;
  last_analyzed_at?: string | null;
  last_researched_at?: string | null;
  ready_for_review_at?: string | null;
  data_source: DataSource;
  field_provenance: Record<string, FieldProvenanceValue>;
  tags: string[];
  is_investor: boolean;
  is_duplicate: boolean;
  duplicate_of_id: string | null;
  meeting_scheduled: boolean;
  deal_value_inr: number | null;
  raw_import_data?: Record<string, string> | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContactClassificationRecord {
  id: string;
  user_id: string;
  contact_id: string;
  category: OpportunityCategory;
  product_id: string | null;
  confidence: number;
  is_primary: boolean;
  rationale: string;
  source: 'ai_inferred' | 'rules_baseline' | 'user_verified';
  prompt_version: string | null;
  created_at: string;
}

export interface ScoreRationaleMap {
  business_relevance?: string;
  decision_making_authority?: string;
  potential_buying_intent?: string;
  investment_relevance?: string;
  partnership_relevance?: string;
  caution_note?: string;
}

export interface OpportunityScoreRecord {
  id: string;
  user_id: string;
  contact_id: string;
  business_relevance: number;
  decision_making_authority: number;
  potential_buying_intent: number;
  investment_relevance: number;
  partnership_relevance: number;
  composite_score: number;
  outreach_priority: OutreachPriority;
  recommended_product: string;
  recommended_motion: MotionType;
  score_rationale: ScoreRationaleMap;
  opportunity_explanation: string;
  confidence_notes: string | null;
  confidence_level?: ConfidenceLevel;
  insufficient_info?: boolean;
  product_matches?: ProductMatchRecord[];
  is_fallback?: boolean;
  analysis_source: 'ai_inferred' | 'rules_baseline' | 'user_verified';
  prompt_version: string | null;
  is_latest: boolean;
  created_at: string;
}

export interface StrategyDraftBundle {
  relationship_first: string;
  business_opportunity: string;
  direct_collaboration: string;
}

export interface MessageQualityGateResult {
  passed: boolean;
  score: number;
  should_send: boolean;
  issues: string[];
  warnings: string[];
  checks: {
    no_flattery_cliches: boolean;
    no_unsupported_claims: boolean;
    brevity_ok: boolean;
    has_clear_objective: boolean;
    motion_consistent: boolean;
    not_repetitive: boolean;
    contact_eligible: boolean;
  };
  word_count: number;
}

export interface OutreachDraftRecord {
  id: string;
  user_id: string;
  contact_id: string;
  product_id: string | null;
  motion: Exclude<MotionType, 'skip'>;
  language: 'en' | 'hinglish';
  selected_strategy: MessageStrategy;
  strategy_selection_reason: string;
  strategies: StrategyDraftBundle;
  recommended_message: string;
  alternative_message: string;
  conversational_objective: string;
  supporting_evidence?: string[];
  potential_objection?: string | null;
  suggested_next_step?: string | null;
  angle_id?: string | null;
  persuasion_dimension?: string | null;
  conversion_strategy?: import('@/lib/ai/vertical-intelligence').ConversionStrategy | null;
  channel_drafts?: import('@/lib/ai/vertical-intelligence').ChannelDrafts | null;
  is_fallback?: boolean;
  approval_status: 'DRAFT' | 'APPROVED' | 'EDITED' | 'REJECTED' | 'MANUALLY_SENT';
  approved_at: string | null;
  manually_sent_at: string | null;
  quality_gate?: MessageQualityGateResult | null;
  ai_provider: string;
  ai_model: string;
  prompt_version: string;
  campaign_id?: string | null;
  campaign_label?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ConversationRecord {
  id: string;
  user_id: string;
  contact_id: string;
  subject: string | null;
  channel: 'linkedin_manual' | 'email' | 'whatsapp' | 'call' | 'other';
  intent_type: 'sales' | 'investment' | 'partnership' | 'networking' | 'not_interested' | 'unclear' | null;
  response_category?: ConversationResponseCategory | null;
  interest_level: 'High' | 'Medium' | 'Low' | 'Negative' | 'Unknown' | null;
  objections: string[];
  latest_summary: string | null;
  what_they_mean?: string | null;
  what_not_to_say?: string[];
  recommended_next_action: string | null;
  recommended_reply: string | null;
  recommended_stage: WorkflowStatus | null;
  follow_up_timing?: string | null;
  polite_only_warning?: boolean;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConversationMessageRecord {
  id: string;
  user_id: string;
  conversation_id: string;
  contact_id: string;
  direction: 'outbound' | 'inbound';
  body: string;
  sent_at: string;
  ai_analysis: Record<string, unknown> | null;
  created_at: string;
}

export interface OutreachActivityRecord {
  id: string;
  user_id: string;
  contact_id: string | null;
  activity_type: string;
  description: string;
  previous_status: string | null;
  new_status: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface FollowUpRecord {
  id: string;
  user_id: string;
  contact_id: string;
  title: string;
  notes: string | null;
  due_date: string;
  priority: OutreachPriority;
  status: 'PENDING' | 'COMPLETED' | 'SNOOZED' | 'CANCELLED';
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvestorProfileRecord {
  id: string;
  user_id: string;
  contact_id: string;
  investor_type: InvestorType;
  investment_stage: string | null;
  sector_preferences: string[];
  geography: string | null;
  typical_cheque_size: string | null;
  cheque_size_verified: boolean;
  portfolio_relevance: string | null;
  founder_accessibility: 'Direct / Connected' | 'Warm Intro Possible' | 'Cold / Selective' | 'Unknown' | null;
  strategic_value_notes: string | null;
  fit_score: number | null;
  fit_rationale: string | null;
  stage_status: InvestorStageStatus;
  verified_facts: Record<string, unknown>;
  inferred_notes: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface AIAnalysisLogRecord {
  id: string;
  user_id: string;
  contact_id: string | null;
  job_id?: string | null;
  operation: string;
  provider: string;
  model: string;
  prompt_id: string;
  prompt_version: string;
  status: 'success' | 'fallback' | 'error';
  latency_ms: number | null;
  input_tokens_est?: number | null;
  output_tokens_est?: number | null;
  input_tokens_actual?: number | null;
  output_tokens_actual?: number | null;
  thought_tokens_actual?: number | null;
  usage_source?: 'actual' | 'estimated';
  estimated_cost_usd?: number | null;
  input_hash: string | null;
  error_message: string | null;
  created_at: string;
}

export interface ProcessingJobRecord {
  id: string;
  user_id: string;
  contact_id: string | null;
  job_type: JobType;
  idempotency_key: string;
  status: JobStatus;
  priority: number;
  attempts: number;
  max_attempts: number;
  locked_by: string | null;
  locked_at: string | null;
  run_after: string;
  started_at: string | null;
  completed_at: string | null;
  last_error: string | null;
  error_history: Array<{ at: string; attempt: number; error: string }>;
  payload: Record<string, unknown>;
  result_summary: Record<string, unknown> | null;
  batch_id: string | null;
  campaign_id?: string | null;
  ai_provider: string | null;
  ai_model: string | null;
  tokens_used: number | null;
  estimated_cost_usd: number | null;
  duration_ms: number | null;
  created_at: string;
  updated_at: string;
}

export interface AutomationSettingsRecord {
  id: string;
  user_id: string;
  is_paused: boolean;
  auto_analyze_on_import: boolean;
  auto_draft_high_priority: boolean;
  auto_dedupe_on_import: boolean;
  auto_followup_suggestions: boolean;
  daily_priority_refresh: boolean;
  strict_ai_mode: boolean;
  batch_size: number;
  concurrency: number;
  max_jobs_per_minute: number;
  daily_ai_cost_limit_usd: number;
  last_run_at: string | null;
  last_run_summary: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface TargetAccountRecord {
  id: string;
  user_id: string;
  company_name: string;
  normalized_name: string;
  product_focus: ProductOpportunityName;
  industry: string | null;
  geography: string | null;
  business_type: string | null;
  desired_designation: string | null;
  website: string | null;
  public_contact_info: string | null;
  target_roles: Array<{ role: string; rationale: string; verification_status: 'unverified' | 'sourced' }>;
  source_type: 'public_directory' | 'company_website' | 'authorized_api' | 'user_supplied' | 'ai_research_grounded';
  source_url: string | null;
  sourced_facts: Record<string, string | null>;
  inferred_notes: Record<string, string | null>;
  unverified_gaps: string[];
  existing_contact_ids: string[];
  research_status: 'IDENTIFIED' | 'VERIFIED' | 'CONTACT_LINKED' | 'ARCHIVED';
  confidence: ConfidenceLevel;
  created_at: string;
  updated_at: string;
}

export interface DailyPriorityOpportunity {
  contact_id: string;
  full_name: string;
  company_name: string | null;
  current_designation: string | null;
  linkedin_url: string | null;
  recommended_product: string;
  priority_score: number;
  priority_band: OutreachPriority;
  why_it_matters: string;
  best_conversation_strategy: string;
  recommended_message: string | null;
  next_action: string;
  workflow_status: WorkflowStatus;
  confidence_level: ConfidenceLevel;
  is_fallback: boolean;
  analysis_source?: 'ai_inferred' | 'rules_baseline' | 'user_verified' | null;
  raw_composite_score?: number;
  factors: {
    business_relevance: number;
    decision_authority: number;
    relationship_history: number;
    conversation_status: number;
    outreach_recency: number;
    opportunity_urgency: number;
    follow_up_bonus: number;
    data_quality: number;
  };
  evidence_tags: string[];
}

export interface UserPreferencesRecord {
  id: string;
  user_id: string;
  founder_name: string;
  company_name: string;
  founder_bio: string;
  default_language: 'en' | 'hinglish';
  ai_provider: 'gemini' | 'openai' | 'rules_baseline';
  gemini_model: string;
  openai_model: string;
  signature_line: string;
  daily_outreach_target: number;
  require_explicit_approval: boolean;
  created_at: string;
  updated_at: string;
}

export interface EnrichedContact extends ContactRecord {
  classifications: ContactClassificationRecord[];
  latest_score: OpportunityScoreRecord | null;
  active_draft: OutreachDraftRecord | null;
  investor_profile: InvestorProfileRecord | null;
  pending_follow_ups: FollowUpRecord[];
  conversation_count: number;
  latest_research?: ContactResearchRecord | null;
}

export interface ResearchFinding {
  claim: string;
  source_url: string | null;
  source_type: 'company_website' | 'public_directory' | 'news' | 'authorized_api' | 'user_supplied' | 'google_search_grounded';
  verification_status: 'sourced' | 'unverified';
  confidence: ConfidenceLevel;
  evidence: string;
}

export interface ContactResearchRecord {
  id: string;
  user_id: string;
  contact_id: string;
  source_mode: 'gemini_google_search' | 'user_supplied' | 'company_website' | 'authorized_api';
  company_summary: string | null;
  industry: string | null;
  business_model: string | null;
  location: string | null;
  current_role_note: string | null;
  decision_maker_signal: string | null;
  naturexpress_relevance: string | null;
  recent_developments: string[];
  recommended_angle: string | null;
  findings: ResearchFinding[];
  missing_information: string[];
  insufficient_info: boolean;
  confidence_level: ConfidenceLevel;
  ai_provider: string | null;
  ai_model: string | null;
  prompt_version: string | null;
  researched_at: string;
  created_at: string;
  updated_at: string;
}

export type CampaignStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';

export interface CampaignRecord {
  id: string;
  user_id: string;
  name: string;
  product_focus: ProductOpportunityName;
  target_audience: string | null;
  location: string | null;
  min_score_threshold: number;
  daily_research_limit: number;
  daily_draft_limit: number;
  status: CampaignStatus;
  selected_contact_ids: string[];
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CampaignFunnelMetrics {
  selected_contacts: number;
  contacts_researched: number;
  opportunities_identified: number;
  drafts_prepared: number;
  messages_approved: number;
  messages_manually_sent: number;
  replies: number;
  positive_replies: number;
  negative_replies: number;
  meetings: number;
  converted: number;
  revenue_inr: number;
  investment_conversations: number;
  reply_rate_pct: number;
  meeting_rate_pct: number;
  conversion_rate_pct: number;
  sample_size_warning: string | null;
}

export interface DashboardMetrics {
  total_imported_contacts: number;
  contacts_analyzed: number;
  high_priority_opportunities: number;
  doctor_diary_prospects: number;
  taxobrain_prospects: number;
  eudr_prospects: number;
  investor_prospects: number;
  partnership_prospects: number;
  distribution_prospects: number;
  ecosystem_prospects: number;
  messages_prepared: number;
  messages_approved: number;
  messages_manually_sent: number;
  replies_received: number;
  interested_prospects: number;
  meetings_generated: number;
  paying_customers: number;
  investment_conversations: number;
  overdue_follow_ups: number;
  due_today_follow_ups: number;
  duplicates_detected: number;
  pipeline_by_status: Record<WorkflowStatus, number>;
}
