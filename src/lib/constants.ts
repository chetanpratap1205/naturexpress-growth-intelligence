export const OPPORTUNITY_CATEGORIES = [
  'Doctor Diary Sales',
  'TaxoBrain Sales',
  'EUDR Sales',
  'Investor',
  'Strategic Partnership',
  'Distribution / Channel Partner',
  'Incubator / Government Ecosystem',
  'Other / Not Relevant',
] as const;

export type OpportunityCategory = (typeof OPPORTUNITY_CATEGORIES)[number];

export const WORKFLOW_STATUSES = [
  'NEW',
  'ANALYZED',
  'MESSAGE_READY',
  'APPROVED',
  'MANUALLY_SENT',
  'REPLIED',
  'QUALIFIED',
  'CONVERTED',
  'NOT_INTERESTED',
] as const;

export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export const WORKFLOW_STATUS_LABELS: Record<WorkflowStatus, string> = {
  NEW: 'New',
  ANALYZED: 'Analyzed',
  MESSAGE_READY: 'Message Ready',
  APPROVED: 'Approved',
  MANUALLY_SENT: 'Manually Sent',
  REPLIED: 'Replied',
  QUALIFIED: 'Qualified',
  CONVERTED: 'Converted',
  NOT_INTERESTED: 'Not Interested',
};

export const WORKFLOW_STATUS_COLORS: Record<WorkflowStatus, string> = {
  NEW: 'bg-slate-100 text-slate-700 border-slate-200',
  ANALYZED: 'bg-sky-50 text-sky-800 border-sky-200',
  MESSAGE_READY: 'bg-blue-50 text-blue-800 border-blue-200',
  APPROVED: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  MANUALLY_SENT: 'bg-amber-50 text-amber-800 border-amber-200',
  REPLIED: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  QUALIFIED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  CONVERTED: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  NOT_INTERESTED: 'bg-rose-50 text-rose-700 border-rose-200',
};

export const OUTREACH_PRIORITIES = ['High', 'Medium', 'Low'] as const;
export type OutreachPriority = (typeof OUTREACH_PRIORITIES)[number];

export const PRIORITY_COLORS: Record<OutreachPriority, string> = {
  High: 'bg-blue-50 text-blue-700 border-blue-200',
  Medium: 'bg-amber-50 text-amber-700 border-amber-200',
  Low: 'bg-slate-50 text-slate-600 border-slate-200',
};

export const INVESTOR_TYPES = [
  'Angel Investor',
  'Early-Stage VC',
  'Seed Fund',
  'Family Office',
  'Strategic Corporate Investor',
  'Incubator',
  'Government Funding Ecosystem',
  'Startup Mentor',
] as const;

export type InvestorType = (typeof INVESTOR_TYPES)[number];

export const INVESTOR_STAGE_STATUSES = [
  'IDENTIFIED',
  'RESEARCHED',
  'OUTREACH_DRAFTED',
  'SENT',
  'IN_CONVERSATION',
  'MEETING_BOOKED',
  'PASSED',
  'COMMITTED',
] as const;

export type InvestorStageStatus = (typeof INVESTOR_STAGE_STATUSES)[number];

export const INVESTOR_STAGE_LABELS: Record<InvestorStageStatus, string> = {
  IDENTIFIED: 'Identified',
  RESEARCHED: 'Researched',
  OUTREACH_DRAFTED: 'Outreach Drafted',
  SENT: 'Manually Sent',
  IN_CONVERSATION: 'In Conversation',
  MEETING_BOOKED: 'Meeting Booked',
  PASSED: 'Passed',
  COMMITTED: 'Committed',
};

export const MESSAGE_STRATEGIES = [
  'relationship_first',
  'business_opportunity',
  'direct_collaboration',
] as const;

export type MessageStrategy = (typeof MESSAGE_STRATEGIES)[number];

export const MESSAGE_STRATEGY_LABELS: Record<MessageStrategy, string> = {
  relationship_first: 'Relationship-First',
  business_opportunity: 'Business Opportunity',
  direct_collaboration: 'Direct Collaboration',
};

export const SENIORITY_LEVELS = [
  'C-Suite / Founder',
  'Partner / Director',
  'VP / Head',
  'Manager / Lead',
  'Individual Contributor',
  'Advisor / Investor',
  'Unknown',
] as const;

export type SeniorityLevel = (typeof SENIORITY_LEVELS)[number];

export const PRODUCT_CATALOG = [
  {
    id: 'doctor-diary',
    slug: 'doctor-diary',
    name: 'Doctor Diary',
    shortName: 'Doctor Diary',
    domain: 'doctor.naturexpress.in',
    category: 'Doctor Diary Sales' as OpportunityCategory,
    tagline: 'White-label Digital Clinic OS (0% commission)',
    description:
      'Custom-branded clinic booking PWA, live TV queue, QR print kit, digital/PDF Rx, billing, and GMB review booster — run end-to-end by NatureXpress for polyclinics, specialty chains, OPD hospitals, and pharma partners.',
    target_audience: [
      'Independent doctors',
      'Clinic owners',
      'Healthcare entrepreneurs',
      'Hospital administrators',
      'Healthcare consultants',
    ],
    objectives: [
      'Acquire paying clinics',
      'Build channel partners',
      'Form strategic healthcare partnerships',
    ],
  },
  {
    id: 'taxobrain',
    slug: 'taxobrain',
    name: 'TaxoBrain',
    shortName: 'TaxoBrain',
    domain: 'ca.naturexpress.in',
    category: 'TaxoBrain Sales' as OpportunityCategory,
    tagline: 'White-label CA Practice OS & Client PWA',
    description:
      'Dedicated firm-branded practice cockpit and installable client portal covering GSTR-2B reconciliation, Tax Audit 3CD, Schedule III/CARO, Bank Audit, Tally Connector, and Pay-to-Release fee control — managed by NatureXpress.',
    target_audience: [
      'Chartered Accountants',
      'CA firm partners',
      'Managing partners',
      'Tax professionals',
      'Accounting firms',
    ],
    objectives: [
      'Acquire CA firms',
      'Build strategic partners',
      'Unlock distribution opportunities',
    ],
  },
  {
    id: 'eudr-compliance',
    slug: 'eudr-compliance',
    name: 'EUDR Compliance',
    shortName: 'EUDR',
    domain: 'eudr.naturexpress.in',
    category: 'EUDR Sales' as OpportunityCategory,
    tagline: 'White-label EUDR traceability & EU Buyer Passport',
    description:
      'Custom-branded EU Deforestation Regulation (2023/1115) platform with Sentinel-2/SAR agroforestry checks, farm polygon registry, Supplier & Kisan Passports, EU Buyer Passport, and TRACES-NT SOAP XML bridge — managed by NatureXpress.',
    target_audience: [
      'Exporters',
      'Coffee traders',
      'Agricultural businesses',
      'Commodity traders',
      'Sustainability consultants',
      'Importers',
      'Compliance professionals',
    ],
    objectives: [
      'Acquire paying businesses',
      'Build implementation partners',
      'Establish international partnerships',
    ],
  },
  {
    id: 'investment-partnerships',
    slug: 'investment-partnerships',
    name: 'Investment & Strategic Partnerships',
    shortName: 'Investors',
    domain: 'naturexpress.in',
    category: 'Investor' as OpportunityCategory,
    tagline: 'Capital raising and strategic ecosystem partnerships',
    description:
      'Founder-level relationship track for angel investors, VCs, family offices, incubators, startup ecosystem leaders, and strategic corporate investors.',
    target_audience: [
      'Angel investors',
      'Venture capitalists',
      'Family offices',
      'Incubators',
      'Startup ecosystem leaders',
      'Business owners',
      'Strategic investors',
    ],
    objectives: [
      'Raise capital',
      'Find strategic partners',
      'Establish meaningful investor relationships',
    ],
  },
] as const;

export const COMPLIANCE_CHARTER = {
  noScraping: 'Zero unauthorized LinkedIn scraping or automated profile extraction.',
  noAutoSend: 'Zero unattended or automated LinkedIn messaging or bulk sending.',
  humanInTheLoop: 'Every outreach message requires founder review, copy, and manual send on LinkedIn.',
  provenanceRequired: 'Verified source facts are stored separately from AI-generated inferences.',
};
