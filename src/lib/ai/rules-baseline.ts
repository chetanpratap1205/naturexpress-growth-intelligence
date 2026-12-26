import type {
  ClassificationOutput,
  ConversationAnalysisOutput,
  MessageGenerationOutput,
} from '@/lib/ai/schemas';
import type {
  ContactRecord,
  ConversationMessageRecord,
  OpportunityScoreRecord,
  UserPreferencesRecord,
} from '@/lib/db/types';
import type {
  InvestorType,
  MessageStrategy,
  OpportunityCategory,
  SeniorityLevel,
} from '@/lib/constants';
import { clampScore, getSalutationFirstName, priorityFromComposite } from '@/lib/utils';

function roleAndCompanyText(contact: ContactRecord): string {
  return [
    contact.current_designation,
    contact.company_name,
    contact.industry,
    contact.professional_background,
    contact.relevant_experience,
    contact.existing_conversation_notes,
    contact.relationship_context,
    contact.tags.join(' '),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function hasAny(haystack: string, keywords: string[]): string[] {
  return keywords.filter((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, 'i').test(haystack);
  });
}

function hasCAKeyword(hay: string, designation: string, fullName = ''): string[] {
  const strong = hasAny(hay, [
    'chartered accountant',
    'chartered accountants',
    'ca firm',
    'ca partner',
    'ca practice',
    'practicing ca',
    'icai',
    'gst',
    'taxation',
    'tax consultant',
    'tax advisory',
    'tax partner',
    'statutory audit',
    'audit firm',
    'accounting firm',
    'accounting software',
    'bookkeeping',
    'cpa',
    'assurance',
    'direct tax',
    'indirect tax',
    'designated partner',
  ]);
  // Guard against US state "CA" (e.g. "San Francisco, CA" / "Los Angeles, CA")
  const isUsCalifornia = /california|san francisco|los angeles|san diego|bay area/i.test(hay);
  const nameHasCaPrefix = /^(?:ca\.?|c\.a\.?)\s+[a-z]/i.test(fullName.trim());
  const explicitCaPrefix =
    nameHasCaPrefix ||
    /(^|\s|,|\|)ca\s+[a-z]/i.test(designation) ||
    /\bca\b/i.test(designation.replace(/,\s*ca\b/gi, ''));
  const standaloneCa = explicitCaPrefix && !isUsCalifornia;
  if (standaloneCa) strong.push('ca');
  // Treat "& Co" / "& Associates" firms as CA signal when paired with CA prefix or tax/audit words
  if (
    standaloneCa &&
    /(&\s*co\.?|and\s+co\.?|&\s*associates|and\s+associates|advisory\s+llp)/i.test(hay) &&
    !strong.includes('ca firm')
  ) {
    strong.push('ca firm');
  }
  const taxAudit = hasAny(hay, ['tax', 'audit', 'accounting']);
  for (const t of taxAudit) {
    if (!strong.includes(t)) strong.push(t);
  }
  return strong;
}

function inferAuthorityAndRole(contact: ContactRecord): {
  seniority: SeniorityLevel;
  authScore: number;
  isStudentOrIntern: boolean;
  isJuniorEmployee: boolean;
  isVcAssociate: boolean;
  reason: string;
} {
  const designation = contact.current_designation?.trim() || '';
  if (!designation) {
    return {
      seniority: 'Unknown',
      authScore: 20,
      isStudentOrIntern: false,
      isJuniorEmployee: false,
      isVcAssociate: false,
      reason: 'Designation is missing; decision-making authority cannot be determined.',
    };
  }
  const d = designation.toLowerCase();

  // Check students, interns, trainees, residents FIRST (must NOT be scored as buyers!)
  if (
    hasAny(d, [
      'student',
      'intern',
      'article assistant',
      'articled clerk',
      'trainee',
      'resident',
      'mbbs student',
      'fellow',
      'graduate',
      'fresher',
      'aspirant',
      'seeking',
    ]).length
  ) {
    return {
      seniority: 'Individual Contributor',
      authScore: 8,
      isStudentOrIntern: true,
      isJuniorEmployee: true,
      isVcAssociate: false,
      reason: `Title "${designation}" indicates student/trainee status with no purchase or investment authority.`,
    };
  }

  // VC Associate / Analyst (evaluates deals, does NOT usually sign final partner cheque!)
  if (
    hasAny(d, ['associate', 'analyst']).length &&
    hasAny(roleAndCompanyText(contact), ['vc', 'venture', 'fund', 'capital', 'investment', 'seed', 'equity']).length
  ) {
    return {
      seniority: 'Individual Contributor',
      authScore: 38,
      isStudentOrIntern: false,
      isJuniorEmployee: false,
      isVcAssociate: true,
      reason: `Title "${designation}" indicates deal-sourcing/diligence role rather than final investment committee partner authority.`,
    };
  }

  // Junior employees / staff
  if (hasAny(d, ['executive', 'associate', 'staff', 'assistant', 'clerk', 'junior', 'engineer', 'developer', 'analyst', 'officer', 'coordinator']).length &&
      !hasAny(d, ['chief executive', 'founder', 'owner', 'partner', 'director', 'head', 'vp', 'managing']).length) {
    return {
      seniority: 'Individual Contributor',
      authScore: 24,
      isStudentOrIntern: false,
      isJuniorEmployee: true,
      isVcAssociate: false,
      reason: `Title "${designation}" suggests staff/employee role; typically an internal user or referral contact rather than budget owner.`,
    };
  }

  // Check "MD" carefully — medical doctor degree "MD (Medicine)" != "Managing Director"!
  const isMedicalMd = /\bmd\b/i.test(d) && hasAny(d, ['doctor', 'dr', 'medicine', 'physician', 'derma', 'pediatric', 'cardio', 'surgeon', 'mbbs', 'internal', 'clinic', 'hospital']).length > 0 && !d.includes('managing director');

  if (
    !isMedicalMd &&
    hasAny(d, ['founder', 'co-founder', 'cofounder', 'ceo', 'chief executive', 'owner', 'proprietor', 'managing director', 'chairman', 'clinic owner']).length
  ) {
    return {
      seniority: 'C-Suite / Founder',
      authScore: 84,
      isStudentOrIntern: false,
      isJuniorEmployee: false,
      isVcAssociate: false,
      reason: `Title "${designation}" indicates founder/owner seniority. Budget control and active need remain unverified until discussed.`,
    };
  }

  if (hasAny(d, ['managing partner', 'general partner', 'senior partner', 'partner', 'director', 'principal']).length) {
    return {
      seniority: 'Partner / Director',
      authScore: 78,
      isStudentOrIntern: false,
      isJuniorEmployee: false,
      isVcAssociate: false,
      reason: `Title "${designation}" suggests partner/director-level evaluation authority; actual budget ownership should be verified.`,
    };
  }

  if (hasAny(d, ['angel', 'investor', 'advisor', 'mentor', 'board member', 'venture partner']).length) {
    return {
      seniority: 'Advisor / Investor',
      authScore: 68,
      isStudentOrIntern: false,
      isJuniorEmployee: false,
      isVcAssociate: false,
      reason: `Title "${designation}" signals advisory/angel involvement; cheque size and active investing status are unverified.`,
    };
  }

  if (hasAny(d, ['vp', 'vice president', 'head', 'chief', 'cto', 'cfo', 'coo', 'administrator', 'medical superintendent']).length) {
    return {
      seniority: 'VP / Head',
      authScore: 68,
      isStudentOrIntern: false,
      isJuniorEmployee: false,
      isVcAssociate: false,
      reason: `Title "${designation}" suggests operational/functional leadership with strong evaluation influence.`,
    };
  }

  if (hasAny(d, ['manager', 'lead', 'consultant', 'specialist', 'representative', 'program manager']).length) {
    return {
      seniority: 'Manager / Lead',
      authScore: 48,
      isStudentOrIntern: false,
      isJuniorEmployee: false,
      isVcAssociate: false,
      reason: `Title "${designation}" indicates influencer/champion level rather than sole final buyer.`,
    };
  }

  return {
    seniority: 'Individual Contributor',
    authScore: 30,
    isStudentOrIntern: false,
    isJuniorEmployee: false,
    isVcAssociate: false,
    reason: `Title "${designation}" does not confirm budget or purchase authority.`,
  };
}

export function classifyWithRulesBaseline(contact: ContactRecord): ClassificationOutput {
  const hay = roleAndCompanyText(contact);
  const designation = (contact.current_designation || '').trim();
  const designationLower = designation.toLowerCase();
  const { seniority, authScore, isStudentOrIntern, isJuniorEmployee, isVcAssociate, reason: authReason } =
    inferAuthorityAndRole(contact);

  // Insufficient profile guard — refuse to hallucinate relevance from almost-empty records
  const signalLength = [
    contact.current_designation,
    contact.company_name,
    contact.industry,
    contact.professional_background,
    contact.relevant_experience,
    contact.existing_conversation_notes,
  ]
    .filter(Boolean)
    .join(' ')
    .trim().length;

  if (signalLength < 8) {
    return {
      seniority: 'Unknown',
      inferred_industry: null,
      decision_making_authority_summary: 'Insufficient profile information supplied.',
      potential_business_relevance: 'Insufficient information — add designation, company, or background before classifying.',
      categories: [
        {
          category: 'Other / Not Relevant',
          product_id: null,
          confidence: 20,
          is_primary: true,
          rationale: 'Insufficient profile information supplied to assess relevance honestly.',
        },
      ],
      scores: {
        business_relevance: 0,
        decision_making_authority: 0,
        potential_buying_intent: 0,
        investment_relevance: 0,
        partnership_relevance: 0,
      },
      composite_score: 0,
      outreach_priority: 'Low',
      recommended_product: 'Insufficient Information',
      recommended_motion: 'skip',
      score_rationale: {
        business_relevance: 'No role, company, or background supplied.',
        decision_making_authority: 'Cannot assess without designation.',
        potential_buying_intent: 'No data supplied.',
        investment_relevance: 'No data supplied.',
        partnership_relevance: 'No data supplied.',
        caution_note: 'Insufficient profile data. Enrich manually before drafting any outreach.',
      },
      opportunity_explanation: 'Insufficient profile information to determine business relevance. Do not send outreach yet.',
      confidence_notes: 'Deterministic rules baseline (non-LLM). Marked insufficient information rather than guessing.',
      investor_assessment: null,
    };
  }

  // Healthcare signals — distinguish real clinic owners vs non-medical "Dr."/"AC Doctor" false positives
  const isNonMedicalFalsePositive =
    /\b(ac\s+doctor|car\s+doctor|phone\s+doctor|laptop\s+doctor|bike\s+doctor|soad\s+media|digixpro|startuplanes|winner\s+in\s+life|digital\s+solution|power\s+menz)\b/i.test(
      hay,
    );
  const strongClinicalHits = hasAny(hay, [
    'clinic',
    'polyclinic',
    'hospital',
    'healthcare',
    'medical director',
    'medical superintendent',
    'dentist',
    'dental',
    'physician',
    'surgeon',
    'pediatric',
    'dermatolog',
    'ayurveda',
    'ophthalm',
    'healthtech',
    'health tech',
    'mbbs',
    'bds',
    'mds',
    'pathology',
    'diagnostics',
  ]);
  const drTitleHits = !isNonMedicalFalsePositive
    ? hasAny(hay, ['doctor', 'dr'])
    : [];
  const doctorHits =
    strongClinicalHits.length > 0
      ? [...strongClinicalHits, ...drTitleHits]
      : isNonMedicalFalsePositive
        ? []
        : drTitleHits;
  const isClinicOwner =
    strongClinicalHits.length > 0 &&
    !isStudentOrIntern &&
    hasAny(hay, ['clinic owner', 'own clinic', 'founder', 'co-founder', 'proprietor', 'private practice', 'dental clinic', 'polyclinic', 'medical director', 'owner']).length > 0;
  const isHospitalEmployedOnly =
    doctorHits.length > 0 &&
    !isClinicOwner &&
    hasAny(hay, ['resident', 'staff physician', 'hospital-employed', 'salaried', 'employed', 'consultant doctor at', 'government hospital', 'aiims', 'medical college', 'professor', 'assistant professor', 'faculty']).length > 0;
  const isHealthcareConsultantOrAdmin =
    doctorHits.length > 0 &&
    !isClinicOwner &&
    !isHospitalEmployedOnly &&
    hasAny(hay, ['administrator', 'healthcare consultant', 'hospital operations', 'superintendent', 'health advisor']).length > 0;

  // CA / TaxoBrain signals (California-safe + catches "CA " prefix in full_name!)
  const caHits = hasCAKeyword(hay, designation, contact.full_name || '');
  const isResellerOrChannel =
    hasAny(hay, ['reseller', 'distributor', 'channel partner', 'implementation partner', 'tally partner', 'erp partner', 'zoho partner', 'software dealer', 'value added reseller', 'var', 'referral partner']).length > 0;
  const isCaPartner =
    caHits.length > 0 &&
    !isStudentOrIntern &&
    !isJuniorEmployee &&
    hasAny(designationLower, ['managing partner', 'designated partner', 'partner', 'founder', 'proprietor', 'owner', 'practicing', 'principal']).length > 0;

  // EUDR signals — strictly avoid labeling domestic cafes or general environmentalists as EU exporters!
  const strongEudrHits = hasAny(hay, [
    'eudr',
    'deforestation',
    'export',
    'exporter',
    'exporters',
    'exports',
    'importer',
    'importers',
    'eu importer',
    'commodity trader',
    'commodity traders',
    'commodity trading',
    'commodities',
    'traceability',
    'supply chain compliance',
    'coffee trader',
    'coffee traders',
    'cocoa trader',
    'cocoa traders',
    'rubber trader',
    'timber exporter',
    'eu regulation',
    'green deal',
    'international trade',
  ]);
  const commodityHits = hasAny(hay, ['coffee', 'cocoa', 'rubber', 'timber', 'wood', 'soy', 'palm oil', 'spices', 'agri', 'agriculture', 'plantation']);
  const isSustainabilityConsultant =
    hasAny(hay, ['sustainability consultant', 'esg consultant', 'compliance consultant', 'sustainability advisor', 'sustainability advisory']).length > 0;
  const isDomesticCafeOnly =
    hasAny(hay, ['cafe', 'coffee shop', 'barista', 'roastery', 'bakery', 'restaurant']).length > 0 &&
    strongEudrHits.length === 0;
  const isGeneralEnvironmentalOnly =
    !isSustainabilityConsultant &&
    hasAny(hay, ['environmental', 'climate', 'sustainability', 'esg', 'biodiversity', 'waste', 'solar', 'renewable', 'recycling']).length > 0 &&
    strongEudrHits.length === 0 &&
    commodityHits.length === 0;
  const eudrHits = isDomesticCafeOnly || isGeneralEnvironmentalOnly
    ? []
    : [
        ...strongEudrHits,
        ...(strongEudrHits.length > 0 || isSustainabilityConsultant ? commodityHits : []),
        ...(isSustainabilityConsultant && strongEudrHits.length === 0 ? ['sustainability consultant'] : []),
      ];

  // Investor & Incubator signals
  const investorHits = hasAny(hay, [
    'angel investor',
    'angel',
    'vc',
    'venture capital',
    'venture partner',
    'general partner',
    'seed fund',
    'micro vc',
    'family office',
    'early stage investor',
    'corporate venture',
    'cvc',
    'strategic investor',
    'private equity',
  ]);
  const incubatorHits = hasAny(hay, [
    'incubator',
    'accelerator',
    'startup india',
    'dpiit',
    't-hub',
    'nsrcel',
    'grant',
    'ecosystem',
    'innovation hub',
    'startup mentor',
    'government funding',
  ]);
  const partnerHits = hasAny(hay, [
    'channel',
    'distributor',
    'reseller',
    'alliance',
    'implementation',
    'association',
    'partnership',
    'partnerships',
    'erp',
    'software dealer',
  ]);

  const categories: ClassificationOutput['categories'] = [];

  // Medical students & CA interns get Other / Not Relevant with honest rationale
  if (isStudentOrIntern) {
    categories.push({
      category: 'Other / Not Relevant',
      product_id: null,
      confidence: 82,
      is_primary: true,
      rationale: `Role "${designation}" is a student/trainee/intern position — no current SaaS purchasing or investing authority.`,
    });
  } else {
    if (isResellerOrChannel && caHits.length > 0) {
      categories.push({
        category: 'Distribution / Channel Partner',
        product_id: 'taxobrain',
        confidence: 82,
        is_primary: false,
        rationale: `Accounting/software reseller profile — stronger fit as TaxoBrain channel/distribution partner than single-firm buyer.`,
      });
    } else if (isResellerOrChannel && doctorHits.length > 0) {
      categories.push({
        category: 'Distribution / Channel Partner',
        product_id: 'doctor-diary',
        confidence: 78,
        is_primary: false,
        rationale: `Healthcare distributor/channel profile — better positioned to refer or resell Doctor Diary.`,
      });
    } else if (isResellerOrChannel && eudrHits.length > 0) {
      categories.push({
        category: 'Distribution / Channel Partner',
        product_id: 'eudr-compliance',
        confidence: 76,
        is_primary: false,
        rationale: `Trade/compliance reseller profile — potential EUDR implementation or distribution partner.`,
      });
    }

    if (doctorHits.length > 0) {
      const conf = isClinicOwner ? 86 : isHealthcareConsultantOrAdmin ? 68 : isHospitalEmployedOnly ? 38 : 54;
      categories.push({
        category: isHealthcareConsultantOrAdmin && !isClinicOwner ? 'Strategic Partnership' : 'Doctor Diary Sales',
        product_id: 'doctor-diary',
        confidence: conf,
        is_primary: false,
        rationale: isClinicOwner
          ? `Clinic owner / founder signal (${doctorHits.slice(0, 3).join(', ')}) — direct Doctor Diary target.`
          : isHospitalEmployedOnly
            ? `Appears hospital-employed or academic rather than independent clinic owner — low direct buying fit.`
            : isHealthcareConsultantOrAdmin
              ? `Healthcare administrator / consultant — stronger fit for multi-clinic pilots or partnership intros.`
              : `Healthcare role matched (${doctorHits.slice(0, 3).join(', ')}); verify clinic ownership before pitching.`,
      });
    }

    if (caHits.length > 0) {
      const conf = isCaPartner ? 88 : isJuniorEmployee ? 32 : isResellerOrChannel ? 48 : 66;
      categories.push({
        category: 'TaxoBrain Sales',
        product_id: 'taxobrain',
        confidence: conf,
        is_primary: false,
        rationale: isCaPartner
          ? `CA partner / firm owner matched (${caHits.slice(0, 4).join(', ')}) — primary TaxoBrain buyer persona.`
          : isJuniorEmployee
            ? `CA firm employee / staff role — low purchase authority; better as insider insight than sales target.`
            : `CA / tax / accounting practice signal (${caHits.slice(0, 3).join(', ')}). Confirm partner role and firm size.`,
      });
    }

    if (eudrHits.length > 0) {
      const conf = strongEudrHits.length > 0 ? clampScore(64 + strongEudrHits.length * 8) : isSustainabilityConsultant ? 58 : 42;
      categories.push({
        category: isSustainabilityConsultant && strongEudrHits.length === 0 ? 'Strategic Partnership' : 'EUDR Sales',
        product_id: 'eudr-compliance',
        confidence: conf,
        is_primary: false,
        rationale:
          strongEudrHits.length > 0
            ? `Trade/export/compliance signals (${strongEudrHits.slice(0, 4).join(', ')}). Verify EU export exposure in conversation.`
            : isSustainabilityConsultant
              ? `Sustainability/ESG consultant — potential EUDR implementation partner or exporter introducer.`
              : `Agri/commodity mention without verified EU export exposure.`,
      });
    }

    if (investorHits.length > 0) {
      categories.push({
        category: 'Investor',
        product_id: 'investment-partnerships',
        confidence: isVcAssociate ? 62 : clampScore(64 + investorHits.length * 10),
        is_primary: false,
        rationale: isVcAssociate
          ? `VC associate/analyst — useful deal-sourcing gatekeeper, though not final IC partner.`
          : `Matched investor terms (${investorHits.slice(0, 4).join(', ')}). Verify active stage, sector mandate, and cheque size manually.`,
      });
    }

    if (incubatorHits.length > 0) {
      categories.push({
        category: 'Incubator / Government Ecosystem',
        product_id: 'investment-partnerships',
        confidence: clampScore(56 + incubatorHits.length * 10),
        is_primary: false,
        rationale: `Matched incubator/accelerator/ecosystem keywords (${incubatorHits.slice(0, 3).join(', ')}).`,
      });
    }

    if (partnerHits.length > 0 && !categories.some((c) => c.category === 'Distribution / Channel Partner')) {
      categories.push({
        category: categories.length > 0 ? 'Distribution / Channel Partner' : 'Strategic Partnership',
        product_id: categories[0]?.product_id || null,
        confidence: clampScore(44 + partnerHits.length * 10),
        is_primary: false,
        rationale: `Partnership/channel signals (${partnerHits.slice(0, 3).join(', ')}); evaluate referral or distribution leverage.`,
      });
    }
  }

  if (categories.length === 0) {
    categories.push({
      category: 'Other / Not Relevant',
      product_id: null,
      confidence: isGeneralEnvironmentalOnly ? 65 : isDomesticCafeOnly ? 72 : 45,
      is_primary: true,
      rationale: isDomesticCafeOnly
        ? 'Domestic coffee cafe/roastery without EU commodity export or deforestation-compliance exposure.'
        : isGeneralEnvironmentalOnly
          ? 'General environmental/ESG profile with no EU commodity export or EUDR compliance linkage.'
          : 'No clear fit for Doctor Diary, TaxoBrain, EUDR Compliance, or Investors from supplied fields.',
    });
  } else {
    categories.sort((a, b) => b.confidence - a.confidence);
    categories[0].is_primary = true;
  }

  const primary = categories[0];
  const hasNotes = Boolean(contact.existing_conversation_notes?.trim());
  const hasInteraction = Boolean(contact.last_interaction_date);

  const productRelevanceBase =
    primary.category === 'Other / Not Relevant'
      ? 14
      : primary.category === 'Investor' || primary.category === 'Incubator / Government Ecosystem'
        ? 64
        : primary.confidence;

  const investmentRelevance = isStudentOrIntern
    ? 0
    : investorHits.length > 0
      ? isVcAssociate
        ? 58
        : clampScore(64 + investorHits.length * 10)
      : incubatorHits.length > 0
        ? clampScore(50 + incubatorHits.length * 10)
        : 8;

  const partnershipRelevance = isStudentOrIntern
    ? 0
    : isResellerOrChannel
      ? 84
      : isSustainabilityConsultant || isHealthcareConsultantOrAdmin
        ? 72
        : partnerHits.length > 0
          ? clampScore(48 + partnerHits.length * 12)
          : categories.some((c) => c.category === 'Incubator / Government Ecosystem')
            ? 64
            : primary.category !== 'Other / Not Relevant'
              ? 35
              : 10;

  // Strictly calibrated conservative buying intent — NEVER equate seniority with buying intent!
  const buyingIntent =
    primary.category === 'Other / Not Relevant' ||
    primary.category === 'Investor' ||
    isStudentOrIntern ||
    isJuniorEmployee ||
    isHospitalEmployedOnly
      ? 10
      : clampScore(
          20 +
            (hasNotes ? 16 : 0) +
            (hasInteraction ? 6 : 0) +
            (isClinicOwner || isCaPartner || strongEudrHits.length > 0 ? 12 : 0),
        );

  const composite =
    primary.category === 'Other / Not Relevant'
      ? clampScore(Math.min(24, productRelevanceBase * 0.5 + authScore * 0.15))
      : clampScore(
          Math.max(productRelevanceBase, investmentRelevance, partnershipRelevance * 0.9) * 0.48 +
            authScore * 0.24 +
            buyingIntent * 0.16 +
            partnershipRelevance * 0.12,
        );

  const motionMap: Record<OpportunityCategory, ClassificationOutput['recommended_motion']> = {
    'Doctor Diary Sales': isHospitalEmployedOnly ? 'nurture' : 'sales',
    'TaxoBrain Sales': isJuniorEmployee ? 'nurture' : 'sales',
    'EUDR Sales': 'sales',
    Investor: 'investment',
    'Strategic Partnership': 'partnership',
    'Distribution / Channel Partner': 'distribution',
    'Incubator / Government Ecosystem': 'ecosystem',
    'Other / Not Relevant': 'skip',
  };

  const productNameMap: Record<string, string> = {
    'doctor-diary': 'Doctor Diary',
    taxobrain: 'TaxoBrain',
    'eudr-compliance': 'EUDR Compliance',
    'investment-partnerships': 'Investment & Strategic Partnerships',
  };

  const recommendedProduct = primary.product_id
    ? productNameMap[primary.product_id]
    : 'Not Relevant';

  let investorAssessment: ClassificationOutput['investor_assessment'] = null;
  if (!isStudentOrIntern && (investorHits.length > 0 || incubatorHits.length > 0)) {
    let investorType: InvestorType = 'Angel Investor';
    if (hasAny(hay, ['family office']).length) investorType = 'Family Office';
    else if (hasAny(hay, ['incubator', 'accelerator']).length) investorType = 'Incubator';
    else if (hasAny(hay, ['government funding', 'dpiit', 'startup india', 'grant', 'ministry']).length) investorType = 'Government Funding Ecosystem';
    else if (hasAny(hay, ['corporate venture', 'strategic corporate', 'strategic investor', 'cvc']).length) investorType = 'Strategic Corporate Investor';
    else if (hasAny(hay, ['seed fund', 'micro vc']).length) investorType = 'Seed Fund';
    else if (hasAny(hay, ['vc', 'venture capital', 'venture partner', 'general partner']).length) investorType = 'Early-Stage VC';
    else if (hasAny(hay, ['startup mentor', 'mentor']).length && !hasAny(hay, ['angel', 'vc', 'seed fund']).length) investorType = 'Startup Mentor';

    investorAssessment = {
      is_investor: true,
      investor_type: investorType,
      investment_stage_verified: null,
      sector_preferences_verified: [],
      geography: contact.location || null,
      typical_cheque_size_verified: null,
      portfolio_relevance: null,
      founder_accessibility: contact.connected_on || contact.last_interaction_date ? 'Direct / Connected' : 'Unknown',
      fit_score: clampScore(investmentRelevance * 0.65 + authScore * 0.35),
      fit_rationale: isVcAssociate
        ? `Rules baseline flagged as ${investorType} (Associate/Analyst role — sourcing/diligence contact). Verify active stage and mandate manually.`
        : `Rules baseline flagged as ${investorType}. Mandate, stage, and cheque size are NOT verified and left null.`,
    };
  }

  return {
    seniority,
    inferred_industry: contact.industry || null,
    decision_making_authority_summary: authReason,
    potential_business_relevance:
      primary.category === 'Other / Not Relevant'
        ? primary.rationale
        : `Primary match: ${primary.category} (${recommendedProduct}). ${primary.rationale}`,
    categories,
    scores: {
      business_relevance: clampScore(productRelevanceBase),
      decision_making_authority: clampScore(authScore),
      potential_buying_intent: buyingIntent,
      investment_relevance: investmentRelevance,
      partnership_relevance: partnershipRelevance,
    },
    composite_score: composite,
    outreach_priority: priorityFromComposite(composite),
    recommended_product: recommendedProduct,
    recommended_motion: motionMap[primary.category],
    score_rationale: {
      business_relevance: primary.rationale,
      decision_making_authority: authReason,
      potential_buying_intent:
        isStudentOrIntern || isJuniorEmployee || isHospitalEmployedOnly
          ? 'Scored very low because role does not indicate clinic/firm buying ownership.'
          : primary.category === 'Investor'
            ? 'N/A for SaaS buying intent — evaluate on investment relevance track instead.'
            : 'Scored conservatively: seniority alone does NOT imply active buying intent.',
      investment_relevance:
        investmentRelevance > 20
          ? 'Investor/ecosystem signal detected; mandate and cheque size remain unverified.'
          : 'No verified investor signal.',
      partnership_relevance:
        partnershipRelevance > 45
          ? 'Profile suggests channel, reseller, referral, or ecosystem partnership potential.'
          : 'No strong channel/partnership signal found.',
      caution_note:
        'Generated by deterministic rules baseline (non-LLM). Configure GEMINI_API_KEY for full contextual AI reasoning.',
    },
    opportunity_explanation:
      primary.category === 'Other / Not Relevant'
        ? `No outreach recommended. ${primary.rationale}`
        : `${contact.full_name} matches ${primary.category}${contact.company_name ? ` at ${contact.company_name}` : ''}. Recommended motion: ${motionMap[primary.category]}.`,
    confidence_notes:
      'Deterministic rules baseline (non-LLM). Verify role, EU exposure, or investor mandate before outreach.',
    investor_assessment: investorAssessment,
  };
}

export function generateMessageWithRulesBaseline(
  contact: ContactRecord,
  score: OpportunityScoreRecord | null,
  prefs: Pick<UserPreferencesRecord, 'founder_name' | 'company_name' | 'signature_line'>,
  language: 'en' | 'hinglish',
  preferredStrategy?: MessageStrategy,
): MessageGenerationOutput {
  const firstName = getSalutationFirstName(contact.full_name, contact.first_name);
  const role = contact.current_designation?.trim();
  const company = contact.company_name?.trim();
  const product = score?.recommended_product || 'NatureXpress';
  const motion = score?.recommended_motion || 'nurture';
  const notesWithoutPastedPosts = (contact.existing_conversation_notes || '')
    .replace(/\[Verified Pasted Posts\][\s\S]*$/i, '')
    .trim();
  const hasPrior = Boolean(contact.last_interaction_date || notesWithoutPastedPosts);
  const sig = prefs.signature_line?.trim() || prefs.founder_name || 'Founder, NatureXpress';

  const contextPhrase = role && company
    ? `${role} at ${company}`
    : company
      ? `with ${company}`
      : role
        ? `working as ${role}`
        : '';

  let relationshipFirst: string;
  let businessOpportunity: string;
  let directCollaboration: string;
  let objective: string;

  if (motion === 'skip' || product === 'Not Relevant' || product === 'Insufficient Information') {
    objective = 'Do not send unsolicited outreach unless additional verified context emerges.';
    relationshipFirst = `Hi ${firstName}, glad to be connected on LinkedIn. I'm building vertical SaaS products under ${prefs.company_name}. What are you currently focused on? — ${sig}`;
    businessOpportunity = `Hi ${firstName}, sharing a brief note so we stay in touch—at ${prefs.company_name} we build B2B SaaS for clinics, CA firms, and EUDR export compliance. Let me know if any of those ever overlap with your network. — ${sig}`;
    directCollaboration = `Hi ${firstName}, always good to keep context with connections here. Open to a brief exchange if our paths overlap? — ${sig}`;
  } else if (motion === 'investment') {
    objective = 'Open a founder-to-investor conversation to verify sector/stage alignment before sharing a deck.';
    if (language === 'hinglish') {
      relationshipFirst = `Hi ${firstName}, ${hasPrior ? 'hope things are going well since we last spoke.' : 'glad we are connected on LinkedIn.'} Main ${prefs.company_name} build kar raha hoon — hum vertical SaaS products operate karte hain (Doctor Diary clinics ke liye, TaxoBrain CA firms ke liye, aur EUDR Compliance exporters ke liye). Abhi aap kis stage aur sectors par focus kar rahe hain? — ${sig}`;
      businessOpportunity = `Hi ${firstName}, ${contextPhrase ? `${contextPhrase} ke context mein ` : ''}socha ek brief founder intro share karun. ${prefs.company_name} teen focused B2B SaaS verticals run karta hai — clinics, CA firms, aur EU export compliance. Agar yeh thesis aapke focus se align karta hai, kya short overview share karun? — ${sig}`;
      directCollaboration = `Hi ${firstName}, ${prefs.company_name} par hum India-built vertical SaaS products scale kar rahe hain. Kya next week ek short 15-minute intro call possible hoga to check if there is mutual fit? — ${sig}`;
    } else {
      relationshipFirst = `Hi ${firstName}, ${hasPrior ? 'hope things are going well since we last spoke.' : 'glad we are connected here.'} I'm building ${prefs.company_name}, operating vertical SaaS products across clinics (Doctor Diary), CA firms (TaxoBrain), and EUDR export compliance. What stages and themes are you prioritizing right now? — ${sig}`;
      businessOpportunity = `Hi ${firstName}, ${contextPhrase ? `given your work as ${contextPhrase}, ` : ''}wanted to share a concise founder intro. At ${prefs.company_name}, we build B2B SaaS for underserved workflows in healthcare clinics, CA practices, and EU deforestation compliance. Worth sending a brief overview if relevant? — ${sig}`;
      directCollaboration = `Hi ${firstName}, I'm the founder of ${prefs.company_name} (vertical SaaS for clinics, CA firms, and EUDR compliance). Would you be open to a brief 15-minute intro call to verify whether there's alignment with your focus? — ${sig}`;
    }
  } else if (motion === 'distribution') {
    objective = `Explore whether ${product} fits their client portfolio as a referral or distribution partner.`;
    relationshipFirst = `Hi ${firstName}, ${hasPrior ? 'hope things are going well.' : 'glad to be connected.'} Given your work${company ? ` at ${company}` : ''}, curious whether your clients are asking for simpler workflows around ${product}? — ${sig}`;
    businessOpportunity = `Hi ${firstName}, we're building ${product} under ${prefs.company_name} and selectively adding channel and implementation partners. Could this be a useful addition for the firms you already advise? — ${sig}`;
    directCollaboration = `Hi ${firstName}, would you be open to a short 15-minute conversation to see if a partner or referral arrangement around ${product} makes sense for your clients? — ${sig}`;
  } else if (product === 'TaxoBrain') {
    objective = 'Expose partner sign-off / unpaid-fee blind spots before introducing TaxoBrain.';
    if (language === 'hinglish') {
      relationshipFirst = `Hi ${firstName}, ${hasPrior ? 'hope practice achhi chal rahi hai.' : 'quick question —'} ${company ? `${company} jaise growing CA practices` : 'CA practices'} mein do quiet leaks hote hain: staff ke beech WhatsApp par GSTR-2B/3CD docs chase karna, aur fees clear hone se pehle signed deliverables bhej dena. Aapke firm mein sign-off control abhi kaise hota hai? — ${sig}`;
      businessOpportunity = `Hi ${firstName}, ${company ? `${company} jaise practices ` : 'CA practices '}ke liye humne TaxoBrain banaya hai — apke firm brand ke under dedicated portal with GSTR-2B/3CD workpapers + Pay-to-Release fee gate (payment verify hone tak final file lock). Worth a 10-min live preview? — ${sig}`;
      directCollaboration = `Hi ${firstName}, TaxoBrain par hum selected CA partners ko unke firm name ke saath 10-min live branded preview dikha rahe hain (Tally sync + fee gatekeeper). Open to seeing how it compares with your current workflow? — ${sig}`;
    } else {
      relationshipFirst = `Hi ${firstName}, ${hasPrior ? 'hope the practice has been running smoothly.' : 'quick question —'} in growing CA practices${company ? ` like ${company}` : ''}, the two quietest leaks are chasing GSTR-2B/3CD docs on WhatsApp across staff and sending signed deliverables before fees clear. How are you controlling both before partner sign-off? — ${sig}`;
      businessOpportunity = `Hi ${firstName}, ${company ? `for practices like ${company}, ` : ''}we built TaxoBrain so your firm owns one branded portal with GSTR-2B/3CD workpapers, local Tally sync, and a Pay-to-Release gate that holds final downloads until fees clear. Worth a 10-minute live preview under your firm name? — ${sig}`;
      directCollaboration = `Hi ${firstName}, I'm walking CA partners through a 10-minute live TaxoBrain preview using their own firm name — focused on stopping staff follow-up drift and unpaid fee leakage. Open to taking a look this week? — ${sig}`;
    }
  } else if (product === 'Doctor Diary') {
    objective = 'Expose aggregator patient-ownership / repeat-visit leakage before pitching Doctor Diary.';
    if (language === 'hinglish') {
      relationshipFirst = `Hi Dr. ${firstName}, ${hasPrior ? 'hope clinic accha chal raha hai.' : 'quick observation —'} jab patients online specialty compare karte hain, bina apne 0%-commission booking link aur automated follow-up loop ke aggregators repeat patients own kar lete hain. Abhi repeat bookings direct aati hain ya walk-in/aggregators se? — ${sig}`;
      businessOpportunity = `Hi Dr. ${firstName}, ${contextPhrase ? `${contextPhrase} ke context mein ` : ''}Doctor Diary clinics ko unka khud ka branded booking PWA, live TV queue aur QR standee kit deta hai — 0% patient commission. Worth a 10-min preview using your clinic name? — ${sig}`;
      directCollaboration = `Hi Dr. ${firstName}, hum clinics ko aggregators ke commission se nikaal kar unke own-brand patient loop par shift kar rahe hain. Open to a 10-minute live preview? — ${sig}`;
    } else {
      relationshipFirst = `Hi Dr. ${firstName}, ${hasPrior ? 'hope things have been going well.' : 'quick question —'} patients compare clinics online before calling, and without your own 0%-commission booking link and follow-up loop, aggregator apps end up owning your repeat patient. Are most repeat visits booking direct today or via walk-in/aggregators? — ${sig}`;
      businessOpportunity = `Hi Dr. ${firstName}, ${contextPhrase ? `given your role as ${contextPhrase}, ` : ''}Doctor Diary gives clinics their own branded booking PWA, live waiting-room TV queue, and QR standees — 0% commission so you own every repeat patient. Worth a 10-minute branded preview? — ${sig}`;
      directCollaboration = `Hi Dr. ${firstName}, I'm showing clinic owners a 10-minute live preview of how they keep repeat patients off commission-taking aggregators. Open to taking a quick look? — ${sig}`;
    }
  } else if (product === 'EUDR Compliance') {
    objective = 'Verify EU export exposure and offer a 5-plot satellite check ahead of Dec 30, 2026.';
    if (language === 'hinglish') {
      relationshipFirst = `Hi ${firstName}, ${hasPrior ? 'hope business achha chal raha hai.' : 'quick check —'} agar ${company ? `${company} ke` : 'aapke'} koi shipments EU buyers ko jaate hain, Dec 30, 2026 EUDR deadline se pehle sabse bada bottleneck plot-level Dec-2020 polygons hain. Kya aapke EU lanes iske scope mein aate hain? — ${sig}`;
      businessOpportunity = `Hi ${firstName}, ${company ? `${company} ke export context mein ` : ''}hum EU-bound exporters ke liye complimentary 5-plot Sentinel-2 + SAR satellite check (shade-coffee safe) kar rahe hain taaki buyer DDS maangne se pehle gaps dikh jaayein. Relevant for your shipments? — ${sig}`;
      directCollaboration = `Hi ${firstName}, hum exporters ko shareable EU Buyer Compliance Passport + reusable plot registry de rahe hain. Open to a free 5-plot live check on one lane? — ${sig}`;
    } else {
      relationshipFirst = `Hi ${firstName}, ${hasPrior ? 'hope things are going well.' : 'quick question —'} if any of ${company ? `${company}'s` : 'your'} lots go to EU buyers, the real bottleneck ahead of Dec 30, 2026 isn't EUDR theory—it's having reusable Dec-2020-verified farm polygons before a buyer asks. Do any of your current commodities ship into the EU? — ${sig}`;
      businessOpportunity = `Hi ${firstName}, ${company ? `given your work with ${company}, ` : ''}we run Sentinel-2 + SAR deforestation checks (with shade-coffee false-positive mitigation) and hand exporters a shareable EU Buyer Passport. Open to a complimentary 5-plot live check on one real lane? — ${sig}`;
      directCollaboration = `Hi ${firstName}, happy to run a free 5-plot EUDR satellite check so you can spot polygon or land-use gaps before an EU shipment stalls. Relevant for your current volume? — ${sig}`;
    }
  } else {
    objective = 'Open a low-pressure reconnection to learn about current priorities without forcing a pitch.';
    relationshipFirst = `Hi ${firstName}, ${hasPrior ? 'hope things are going well since we last spoke.' : 'glad we are connected here.'} I'm building vertical SaaS products under ${prefs.company_name}. What are you focused on right now${company ? ` at ${company}` : ''}? — ${sig}`;
    businessOpportunity = `Hi ${firstName}, wanted to share briefly what we're building at ${prefs.company_name}—SaaS across clinics, CA firms, and EUDR export compliance. Do any of those spaces intersect with your work? — ${sig}`;
    directCollaboration = `Hi ${firstName}, would you be open to a short catch-up over the next couple of weeks to compare notes? — ${sig}`;
  }

  const strategies = {
    relationship_first: relationshipFirst,
    business_opportunity: businessOpportunity,
    direct_collaboration: directCollaboration,
  };

  const selectedStrategy: MessageStrategy =
    preferredStrategy ||
    (hasPrior ? 'relationship_first' : motion === 'sales' ? 'relationship_first' : 'business_opportunity');

  const altStrategy: MessageStrategy =
    selectedStrategy === 'relationship_first'
      ? 'business_opportunity'
      : selectedStrategy === 'business_opportunity'
        ? 'direct_collaboration'
        : 'relationship_first';

  return {
    strategies,
    selected_strategy: selectedStrategy,
    strategy_selection_reason: preferredStrategy
      ? `Explicitly regenerated using "${preferredStrategy.replace(/_/g, ' ')}" strategy as requested.`
      : hasPrior
        ? 'Prior context exists; relationship-first avoids repeating a cold pitch.'
        : 'Defaulted to low-friction opening that verifies need before pitching features.',
    recommended_message: strategies[selectedStrategy],
    alternative_message: strategies[altStrategy],
    conversational_objective: objective,
    guardrail_check: {
      no_invented_shared_experience: true,
      no_excessive_flattery: true,
      single_clear_objective: true,
    },
  };
}

export function analyzeConversationWithRulesBaseline(
  contact: ContactRecord,
  history: ConversationMessageRecord[],
  latestInbound: string,
): ConversationAnalysisOutput {
  const lower = latestInbound.toLowerCase();
  const firstName = getSalutationFirstName(contact.full_name, contact.first_name);

  // Full-thread context awareness
  const combinedPriorOutbound = history
    .filter((m) => m.direction === 'outbound')
    .map((m) => m.body.toLowerCase())
    .join(' ');
  const isInvestorContext =
    contact.is_investor ||
    /\b(raise|raising|seed round|investor|deck|thesis)\b/.test(combinedPriorOutbound);

  const declineInvest = hasAny(lower, ['passing on', 'pass on this', 'not investing', 'outside our mandate', 'not a fit for our fund', 'too early for us', 'don\'t invest in']);
  const negativeHits = hasAny(lower, ['not interested', 'no thanks', 'unsubscribe', 'stop messaging', 'don\'t message', 'dont message', 'not relevant', 'no need', 'remove me']);
  const referralHits = hasAny(lower, ['reach out to', 'talk to my', 'connect you with', 'loop in', 'my partner', 'my colleague', 'better person', 'forwarding this', 'handle software']);
  const proposalHits = hasAny(lower, ['proposal', 'quote', 'quotation', 'sow', 'commercials', 'agreement', 'contract']);
  const pricingHits = hasAny(lower, ['price', 'pricing', 'cost', 'charges', 'plans', 'subscription', 'how much', 'fees']);
  const demoHits = hasAny(lower, ['demo', 'walkthrough', 'show me how', 'product tour', 'see it live']);
  const meetingHits = hasAny(lower, ['call', 'meet', 'meeting', 'zoom', 'calendar', 'calendly', 'schedule', 'tomorrow', 'next week', 'available on', 'time slot']);
  const investTractionHits = hasAny(lower, ['deck', 'pitch deck', 'traction', 'revenue', 'arr', 'mrr', 'metrics', 'unit economics', 'raise', 'round', 'valuation', 'how much are you raising', 'memo']);
  const followUpLaterHits = hasAny(lower, ['later', 'next month', 'next quarter', 'after diwali', 'busy right now', 'check back', 'revisit', 'in a few weeks', 'not right now']);
  const politeOnlyHits = /^(hi|hello|hey|thanks|thank you|sure|great|nice connecting|happy to connect|good to know|all the best|interesting)[!.,\s]*$/i.test(latestInbound.trim());

  const objections: string[] = [];
  if (lower.includes('already have') || lower.includes('currently using') || lower.includes('existing software')) {
    objections.push('Already using an existing tool/process');
  }
  if (pricingHits.length || lower.includes('expensive') || lower.includes('budget')) {
    if (lower.includes('expensive') || lower.includes('budget') || lower.includes('tight')) {
      objections.push('Budget / pricing sensitivity mentioned');
    }
  }
  if (followUpLaterHits.length) objections.push('Timing / bandwidth constraint');
  if (declineInvest.length) objections.push('Investment mandate / stage mismatch');
  if (referralHits.length) objections.push('Not the primary decision maker — referral offered');

  // Strict priority order so declines and polite-only replies NEVER get inflated into buying intent!
  if (declineInvest.length || (isInvestorContext && negativeHits.length)) {
    return {
      summary: `Turn ${history.length + 1}: Investor politely declined / flagged mandate mismatch.`,
      interest_level: 'Negative',
      intent_type: 'not_interested',
      objections,
      recommended_next_action: 'Acknowledge graciously, keep them on occasional quarterly milestone updates only if invited.',
      recommended_stage: 'NOT_INTERESTED',
      recommended_reply: `Appreciate the clarity, ${firstName}. Thanks for taking a look — wishing you and the team the best ahead.`,
      follow_up_in_days: null,
      meeting_intent_detected: false,
    };
  }

  if (negativeHits.length) {
    return {
      summary: `Turn ${history.length + 1}: Contact declined outreach explicitly.`,
      interest_level: 'Negative',
      intent_type: 'not_interested',
      objections,
      recommended_next_action: 'Close gracefully and suppress future outreach.',
      recommended_stage: 'NOT_INTERESTED',
      recommended_reply: `Understood, ${firstName} — appreciate the direct reply. Wishing you the best ahead.`,
      follow_up_in_days: null,
      meeting_intent_detected: false,
    };
  }

  if (referralHits.length) {
    return {
      summary: `Turn ${history.length + 1}: Contact offered or pointed to a referral / better stakeholder.`,
      interest_level: 'Medium',
      intent_type: 'partnership',
      objections,
      recommended_next_action: 'Ask for the referral name/intro and log the new contact separately.',
      recommended_stage: 'REPLIED',
      recommended_reply: `Thanks for pointing me in the right direction, ${firstName}. Would you mind sharing their name or making a quick intro so I have the right context?`,
      follow_up_in_days: 3,
      meeting_intent_detected: false,
    };
  }

  if (followUpLaterHits.length && !proposalHits.length && !demoHits.length) {
    return {
      summary: `Turn ${history.length + 1}: Contact requested revisiting later (timing deferment, not active buying intent).`,
      interest_level: 'Low',
      intent_type: isInvestorContext ? 'investment' : 'unclear',
      objections,
      recommended_next_action: 'Respect timing, schedule a single low-pressure check-in in 30 days.',
      recommended_stage: 'REPLIED',
      recommended_reply: `Makes complete sense, ${firstName}. I won't crowd your inbox right now — mind if I check back next month?`,
      follow_up_in_days: 30,
      meeting_intent_detected: false,
    };
  }

  if (politeOnlyHits) {
    return {
      summary: `Turn ${history.length + 1}: Polite acknowledgement only — do NOT classify as active buying or investing intent.`,
      interest_level: 'Unknown',
      intent_type: 'networking',
      objections: [],
      recommended_next_action: 'Ask one brief qualifying question or pause; avoid pitching immediately.',
      recommended_stage: 'REPLIED',
      recommended_reply: `Thanks for replying, ${firstName}. Quick question — is this area something on your radar right now, or better left for later?`,
      follow_up_in_days: 7,
      meeting_intent_detected: false,
    };
  }

  if (investTractionHits.length || (isInvestorContext && meetingHits.length)) {
    return {
      summary: `Turn ${history.length + 1}: Investor requested traction/deck details or an intro call.`,
      interest_level: 'High',
      intent_type: 'investment',
      objections,
      recommended_next_action: 'Share verified founder memo/deck (no unverified projections) and offer 2 time slots.',
      recommended_stage: 'QUALIFIED',
      recommended_reply: `Thanks, ${firstName}. I'll share a concise summary with our current traction, vertical breakdown, and raise focus — would a 15-minute call Thursday or Friday afternoon work to walk through questions?`,
      follow_up_in_days: 2,
      meeting_intent_detected: meetingHits.length > 0,
    };
  }

  if (proposalHits.length || pricingHits.length || demoHits.length) {
    const askType = proposalHits.length ? 'proposal' : pricingHits.length ? 'pricing' : 'product demo';
    return {
      summary: `Turn ${history.length + 1}: High-intent sales reply requesting ${askType}.`,
      interest_level: 'High',
      intent_type: 'sales',
      objections,
      recommended_next_action: `Prepare accurate ${askType} scoped to their practice/clinic/export volume and confirm a walkthrough call.`,
      recommended_stage: 'QUALIFIED',
      recommended_reply: `Happy to share ${askType} details, ${firstName}. To make it relevant instead of generic, could we do a quick 15-minute call (or share your team size here) so I tailor it properly?`,
      follow_up_in_days: 2,
      meeting_intent_detected: demoHits.length > 0 || meetingHits.length > 0,
    };
  }

  if (meetingHits.length) {
    return {
      summary: `Turn ${history.length + 1}: Positive reply open to scheduling a call.`,
      interest_level: 'High',
      intent_type: isInvestorContext ? 'investment' : 'sales',
      objections,
      recommended_next_action: 'Propose 2 concrete IST time slots with one clear agenda.',
      recommended_stage: 'QUALIFIED',
      recommended_reply: `Great, ${firstName}. Would Thursday or Friday afternoon work for a quick 15-minute conversation? I'll send an invite once a slot works for you.`,
      follow_up_in_days: 2,
      meeting_intent_detected: true,
    };
  }

  if (/\b(tell me more|sounds good|open to|share more|let's discuss|lets discuss|happy to explore|yes please|sure, let's)\b/i.test(lower)) {
    return {
      summary: `Turn ${history.length + 1}: Moderately positive reply showing openness to learn more.`,
      interest_level: 'Medium',
      intent_type: isInvestorContext ? 'investment' : 'sales',
      objections,
      recommended_next_action: 'Share a concise 2-sentence overview tailored to their context and ask for a brief call.',
      recommended_stage: 'REPLIED',
      recommended_reply: `Glad it caught your interest, ${firstName}. Happy to keep it brief — would you prefer a 2-minute summary over message first, or a quick 15-minute call?`,
      follow_up_in_days: 4,
      meeting_intent_detected: false,
    };
  }

  return {
    summary: `Turn ${history.length + 1}: Ambiguous reply — human review needed before updating commercial intent.`,
    interest_level: 'Unknown',
    intent_type: 'unclear',
    objections,
    recommended_next_action: 'Review message nuance manually and send a short clarifying question.',
    recommended_stage: 'REPLIED',
    recommended_reply: `Thanks for getting back, ${firstName}. Just to make sure I respond usefully — what would be most helpful to share from my side?`,
    follow_up_in_days: 5,
    meeting_intent_detected: false,
  };
}
