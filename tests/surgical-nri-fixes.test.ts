import { describe, expect, it } from 'vitest';
import { serializeResearchContext } from '@/lib/ai/engine';
import { classifyWithRulesBaseline } from '@/lib/ai/rules-baseline';
import { buildWhatsAppPresets } from '@/lib/channels/whatsapp-presets';
import { buildHighUrgencyWaMessages, resolveWaVertical } from '@/lib/channels/whatsapp-queue-copy';
import type { ContactRecord, ContactResearchRecord } from '@/lib/db/types';

function makeContact(overrides: Partial<ContactRecord>): ContactRecord {
  const ts = '2026-12-26T00:00:00.000Z';
  return {
    id: 'c-test',
    user_id: 'u-test',
    company_id: null,
    full_name: 'Test Contact',
    first_name: 'Test',
    last_name: 'Contact',
    linkedin_url: null,
    normalized_linkedin_url: null,
    email: null,
    normalized_email: null,
    current_designation: null,
    company_name: null,
    industry: null,
    location: null,
    professional_background: null,
    seniority: null,
    relevant_experience: null,
    decision_making_authority: null,
    business_category: null,
    potential_business_relevance: null,
    relationship_context: null,
    connected_on: null,
    last_interaction_date: null,
    existing_conversation_notes: null,
    workflow_status: 'NEW',
    data_source: 'manual',
    field_provenance: {},
    tags: [],
    is_investor: false,
    is_duplicate: false,
    duplicate_of_id: null,
    meeting_scheduled: false,
    deal_value_inr: null,
    archived_at: null,
    created_at: ts,
    updated_at: ts,
    ...overrides,
  };
}

describe('Surgical NRI fixes', () => {
  it('detects CA partners when "CA " prefix is in full_name rather than designation', () => {
    const contact = makeContact({
      full_name: 'CA Milind Nyati',
      current_designation: 'Designated Partner',
      company_name: 'MILIND NYATI & CO LLP',
    });
    const result = classifyWithRulesBaseline(contact);
    expect(result.recommended_product).toBe('TaxoBrain');
    expect(result.recommended_motion).toBe('sales');
    expect(result.categories.some((c) => c.category === 'TaxoBrain Sales')).toBe(true);
    expect(result.scores.decision_making_authority).toBeGreaterThanOrEqual(75);
  });

  it('still rejects US state "CA" as a Chartered Accountant signal', () => {
    const contact = makeContact({
      full_name: 'Jane Smith',
      current_designation: 'VP Marketing',
      company_name: 'Acme Cloud',
      location: 'San Francisco, CA',
    });
    const result = classifyWithRulesBaseline(contact);
    expect(result.recommended_product).not.toBe('TaxoBrain');
  });

  it('blocks non-medical "AC Doctor" and agency "Dr." false positives from Doctor Diary', () => {
    const acDoctor = makeContact({
      full_name: 'Irshaad Mubeen',
      current_designation: 'Co-Founder & CEO',
      company_name: 'AC Doctor',
    });
    expect(classifyWithRulesBaseline(acDoctor).recommended_product).not.toBe('Doctor Diary');

    const mediaDr = makeContact({
      full_name: 'Dr Soha Girdhar',
      current_designation: 'Founder',
      company_name: 'SoAd Media',
    });
    expect(classifyWithRulesBaseline(mediaDr).recommended_product).not.toBe('Doctor Diary');
  });

  it('serializes only useful sourced contact_research context for AI prompts', () => {
    const research: ContactResearchRecord = {
      id: 'r-1',
      user_id: 'u-test',
      contact_id: 'c-test',
      source_mode: 'gemini_google_search',
      company_summary: 'Independent coffee exporter in Ethiopia.',
      industry: 'Coffee Exports',
      business_model: 'B2B Specialty Arabica',
      location: 'Addis Ababa',
      current_role_note: 'CEO & Founder',
      decision_maker_signal: 'Founder-led export decisions',
      naturexpress_relevance: 'Strong EUDR traceability fit if shipping to EU',
      recent_developments: ['Launched traceable lot program'],
      recommended_angle: 'Ask about EU shipment share',
      findings: [
        {
          claim: 'Exports traceable Arabica coffee',
          source_url: 'https://coffeesevenexports.com',
          source_type: 'company_website',
          verification_status: 'sourced',
          confidence: 'High',
          evidence: 'Homepage explicitly describes specialty Arabica exports.',
        },
        {
          claim: 'Unverified rumour about volume',
          source_url: null,
          source_type: 'google_search_grounded',
          verification_status: 'unverified',
          confidence: 'Low',
          evidence: 'Unconfirmed',
        },
      ],
      missing_information: ['EU buyer share'],
      insufficient_info: false,
      confidence_level: 'High',
      ai_provider: 'gemini',
      ai_model: 'gemini-3.5-flash-lite',
      prompt_version: '1.0.0',
      researched_at: '2026-12-26T00:00:00.000Z',
      created_at: '2026-12-26T00:00:00.000Z',
      updated_at: '2026-12-26T00:00:00.000Z',
    };
    const serialized = serializeResearchContext(research);
    expect(serialized).not.toBeNull();
    expect(serialized?.company_summary).toBe('Independent coffee exporter in Ethiopia.');
    expect((serialized?.sourced_findings as Array<{ claim: string }>).length).toBe(1);
    expect(serializeResearchContext({ ...research, insufficient_info: true })).toBeNull();
  });

  it('prevents REPLIED WhatsApp copy from leaking EUDR text to CA and clinic contacts', () => {
    const caReply = buildHighUrgencyWaMessages({
      fullName: 'CA Milind Nyati',
      companyName: 'Milind Nyati & Co LLP',
      vertical: 'taxobrain',
      workflowStatus: 'REPLIED',
    });
    expect(caReply.urgent).not.toMatch(/eudr/i);
    expect(caReply.urgent).toMatch(/TaxoBrain|sign-off|Tally/i);

    const clinicReply = buildHighUrgencyWaMessages({
      fullName: 'Dr. Akash Bargaje',
      companyName: 'Dr Akash Dental Care',
      vertical: 'doctor-diary',
      workflowStatus: 'REPLIED',
    });
    expect(clinicReply.urgent).not.toMatch(/eudr/i);
    expect(clinicReply.urgent).toMatch(/clinic|repeat patients/i);
  });

  it('prevents resolveWaVertical from misclassifying steel, AC Doctor, or generic Associates', () => {
    expect(resolveWaVertical(null, null, 'KJ Steel Rolling Mills', 'Ishan Panjwani')).toBe('other');
    expect(resolveWaVertical(null, null, 'AC Doctor', 'Irshaad Mubeen')).toBe('other');
    expect(resolveWaVertical(null, null, 'Acme Design Associates', 'Rohan Verma')).toBe('other');
    expect(resolveWaVertical(null, null, 'Milind Nyati & Co LLP', 'CA Milind Nyati')).toBe('taxobrain');
  });

  it('does not silently default unknown WhatsApp presets to TaxoBrain', () => {
    const presets = buildWhatsAppPresets({
      fullName: 'Rohan Verma',
      companyName: 'Verma Ventures',
      product: null,
    });
    expect(presets[0].message).not.toMatch(/Pay-to-Release|GSTR-2B/i);
    expect(presets[3].message).not.toMatch(/GSTR-2B|₹75,000/i);
  });
});
