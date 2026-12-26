/**
 * Zero-LLM-cost triage & org-clustering script for LinkedIn Connections.csv.
 *
 * Reads:  .nri-data/Connections.csv
 * Writes: .nri-data/linkedin-shortlist.json
 *         .nri-data/linkedin-master-shortlist.md
 *         .nri-data/linkedin-wave-1.csv
 *         .nri-data/linkedin-wave-2-reserve.csv
 *
 * All outputs stay strictly inside gitignored .nri-data/ so no PII is committed or deployed.
 */

import fs from 'node:fs';
import path from 'node:path';
import Papa from 'papaparse';

const DATA_DIR = path.resolve(process.cwd(), '.nri-data');
const INPUT_CSV = path.join(DATA_DIR, 'Connections.csv');

if (!fs.existsSync(INPUT_CSV)) {
  console.error(`Missing input CSV at ${INPUT_CSV}`);
  process.exit(1);
}

const rawText = fs.readFileSync(INPUT_CSV, 'utf8').replace(/^\uFEFF/, '');
const lines = rawText.split(/\r?\n/);
const headerIdx = lines.findIndex(
  (l) => l.toLowerCase().includes('first name') && l.toLowerCase().includes('last name'),
);
const csvBody = headerIdx > 0 ? lines.slice(headerIdx).join('\n') : rawText;

const parsed = Papa.parse(csvBody, {
  header: true,
  skipEmptyLines: 'greedy',
  transformHeader: (h) => h.trim(),
});

const MONTH_MAP = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseLinkedInDate(str) {
  if (!str) return null;
  const s = String(str).trim();
  const m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  if (m) {
    const d = Number(m[1]);
    const mo = MONTH_MAP[m[2].toLowerCase()];
    const y = Number(m[3]);
    if (mo !== undefined) {
      return `${y}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return null;
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function normCompany(c) {
  if (!c) return '';
  return c
    .toLowerCase()
    .replace(/\b(pvt\.?|private|ltd\.?|limited|llp|inc\.?|corp\.?|company|co\.?|p\.l\.c\.?|plc|india)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isSelfOrGenericCompany(norm) {
  return (
    !norm ||
    [
      'self employed', 'freelance', 'freelancer', 'stealth', 'stealth startup',
      'independent', 'self', 'student', 'seeking opportunities', 'na', 'n a', 'none',
      'confidential', 'retired', 'homemaker',
    ].includes(norm)
  );
}

function hasAuthority(pos) {
  if (!pos) return { level: 'unknown', score: 0 };
  const p = pos.toLowerCase();
  if (/\b(intern|student|trainee|apprentice|fresher|aspirant|volunteer|campus ambassador)\b/.test(p)) {
    return { level: 'low', score: -2 };
  }
  if (/\b(founder|co-founder|cofounder|owner|proprietor|managing partner|managing director|ceo|chief executive|chairman|chairperson|president|joint managing director)\b/.test(p)) {
    return { level: 'high', score: 3 };
  }
  if (/\b(partner|director|designated partner|cxo|coo|cfo|cto|vp|vice president|avp|evp|head of|general manager|deputy director|principal|practice lead)\b/.test(p)) {
    return { level: 'medium_high', score: 2 };
  }
  if (/\b(chartered accountant|doctor|dentist|surgeon|physician|consultant|advisor|mentor|manager|lead|strategist|export manager)\b/.test(p)) {
    return { level: 'medium', score: 1 };
  }
  return { level: 'unknown', score: 0 };
}

function recencyScore(isoDate) {
  if (!isoDate) return 0;
  if (isoDate >= '2026-11-01') return 3;
  if (isoDate >= '2026-07-01') return 2;
  if (isoDate >= '2026-01-01') return 1;
  return 0;
}

// Strict domain patterns — avoid false positives on generic words
const RE = {
  eudrDirect: /\b(coffee|cocoa|chocolate|rubber|timber|plywood|veneer|lumber|woodwork|palm oil|soy|soya|leather|tannery|tanneries|hide|exports?|exim|overseas|agro|agri|commodity|commodities|spices?|plantation|forest|deforestation|eudr)\b/i,
  eudrEcosystem: /\b(federation of indian export|fieo|import export federation|export promotion|apeda|epc|customs|freight|logistics|supply chain|esg|carbon|sustainability|sustainable|climate|traceability|compliance)\b/i,
  taxoDirect: /\b(chartered accountant|ca\s+firm|tax\b|gst\b|tally|accounting|accountant|audit|assurance|itr\b|roc\b|bookkeeping|company secretary|indirect tax|direct tax|statutory audit)\b/i,
  taxoNamePrefix: /^(?:ca\.?\s+|c\.a\.?\s+)|\|\s*(?:ca\.?|c\.a\.?)\b/i,
  taxoFirmCo: /\b(chartered accountants|&\s*co\.?\b|and\s+co\.?\b|&\s*associates\b|and\s+associates\b|tax\b|audit\b|gst\b|tally\b|accountants|accounting|advisory llp)\b/i,
  doctorDirect: /\b(clinic|polyclinic|hospital|dental|dentist|dermatolog|orthop|pediatr|cardiolog|ophthalm|ayurved|homeopath|path\s*lab|diagnostic|medical\s+cent|health\s*care|healthcare|mbbs|bds|md\s|surgeon|physician|oncolog|gynaec|ivf|fertility|radiolog|physiotherap)\b/i,
  doctorNamePrefix: /^dr\.?\s+/i,
  investorDirect: /\b(angel investor|venture capital|ventures\b|micro[- ]?vc|seed fund|capital markets|family office|private equity|equity fund|syndicate|accelerator|incubator|incubation|startup fund|investor\b|vc\b|lp\b)\b/i,
  multiplierOrg: /\b(federation|association|chamber of commerce|cii\b|ficci\b|assocham|edii\b|entrepreneurship development|grant thornton|ey\b|ernst & young|deloitte|kpmg|pwc\b|bdo\b|drishti|iiti|incubator|incubation|accelerator|rotary|bni\b|tie\b|eki energy|climera|foundation|council|institute)\b/i,
  connectorHint: /\b(mentor|advisor|advisory|consultant|ecosystem|community|partnership|alliances|director general|network|strategist|founder's office|chief of staff)\b/i,
  noiseStudent: /\b(intern|student|trainee|undergraduate|mba candidate|bsc|b\.tech|btech|b\.com|seeking|aspiring)\b/i,
};

const contacts = [];
let skippedEmpty = 0;

for (const row of parsed.data) {
  const first = (row['First Name'] || '').trim();
  const last = (row['Last Name'] || '').trim();
  const fullName = [first, last].filter(Boolean).join(' ').replace(/\s+/g, ' ');
  const company = (row['Company'] || '').trim();
  const position = (row['Position'] || '').trim();
  const email = (row['Email Address'] || '').trim().toLowerCase();
  const url = (row['URL'] || '').trim();
  const connectedOn = parseLinkedInDate(row['Connected On']);

  if (!fullName) {
    skippedEmpty++;
    continue;
  }

  const companyNorm = normCompany(company);
  const fullText = `${fullName} | ${company} | ${position}`;
  const coPosText = `${company} | ${position}`;
  const auth = hasAuthority(position);
  const rec = recencyScore(connectedOn);

  const evidence = [];
  const unknowns = [];

  // Track detection (strictly ordered & evidence-tagged)
  const isStudentNoise = RE.noiseStudent.test(position) && auth.level === 'low';

  const hasNonEudrIndustrial = /\b(steel|rolling mill|iron|metal|textile|garment|apparel|pharmaceutical|machinery|auto parts)\b/i.test(coPosText);
  const hasNonMedicalDr = /\b(ac\s+doctor|car\s+doctor|phone\s+doctor|soad\s+media|digixpro|startuplanes|winner\s+in\s+life|digital\s+solution|power\s+menz)\b/i.test(coPosText);
  const hasEudrDirect = RE.eudrDirect.test(coPosText) && !hasNonEudrIndustrial;
  const hasEudrEco = RE.eudrEcosystem.test(coPosText);
  const hasTaxoDirect = RE.taxoDirect.test(coPosText);
  const hasCaPrefix = RE.taxoNamePrefix.test(fullName) || RE.taxoNamePrefix.test(position);
  const hasTaxoFirm = RE.taxoFirmCo.test(company);
  const hasDoctorDirect = RE.doctorDirect.test(coPosText) && !hasNonMedicalDr;
  const hasDrPrefix = RE.doctorNamePrefix.test(fullName) && !hasNonMedicalDr;
  const hasInvestorDirect = RE.investorDirect.test(coPosText);
  const hasMultiplierOrg = RE.multiplierOrg.test(company);
  const hasConnectorHint = RE.connectorHint.test(position);

  let track = 'general';
  let role = 'unclassified';
  let motionType = 'skip';
  let confidence = 'Low';
  let signalScore = 0;

  if (isStudentNoise) {
    track = 'noise';
    role = 'student_or_intern';
    motionType = 'skip';
    evidence.push(`Position indicates student/intern/trainee: "${position}"`);
  } else if (hasInvestorDirect && !/student coordinator|dreams to realty|real estate/i.test(coPosText)) {
    track = 'investment';
    role = hasMultiplierOrg || /incubat|accelerat|fitt|iit\b/i.test(coPosText) ? 'connector' : 'investor';
    motionType = 'investment';
    confidence = /\b(ventures|capital markets|angel|micro[- ]?vc|seed fund|family office|private equity|fitt|incubation)\b/i.test(coPosText) ? 'High' : 'Medium';
    signalScore = (confidence === 'High' ? 6 : 5) + auth.score + rec + (email ? 1 : 0);
    evidence.push(`Investor/capital/incubation keyword in "${company} — ${position}"`);
    unknowns.push('Check ticket size, stage focus (pre-seed/angel), and active B2B SaaS investments.');
  } else if (hasEudrEco && /fieo|federation|export promotion|council|chamber/i.test(coPosText)) {
    track = 'eudr-compliance';
    role = 'connector';
    motionType = 'ecosystem';
    confidence = 'High';
    signalScore = 7 + auth.score + rec + (email ? 1 : 0);
    evidence.push(`Institutional export federation/ecosystem connector: "${company} — ${position}"`);
    unknowns.push('Identify exact EU-export desk or regional chapter they lead for warm intros.');
  } else if (hasEudrDirect && !/chai sutta bar|franchise/i.test(coPosText)) {
    track = 'eudr-compliance';
    role = /consult|advis|esg|compliance|carbon|sustain/i.test(coPosText) ? 'multiplier' : 'buyer';
    motionType = role === 'multiplier' ? 'distribution' : 'sales';
    confidence = /\b(coffee|cocoa|rubber|timber|plywood|wood|leather|soy|palm|exports?|exim)\b/i.test(coPosText)
      ? 'High'
      : 'Medium';
    signalScore = (confidence === 'High' ? 6 : 4) + auth.score + rec + (email ? 1 : 0);
    evidence.push(`EUDR/export/agro/commodity signal in "${company} — ${position}"`);
    unknowns.push('Verify EU export exposure and exact product line (coffee/cocoa/rubber/timber/leather/soy/palm).');
  } else if (hasEudrEco) {
    track = 'eudr-compliance';
    role = 'multiplier';
    motionType = 'distribution';
    confidence = 'Medium';
    signalScore = 5 + auth.score + rec + (email ? 1 : 0);
    evidence.push(`Export/ESG/compliance ecosystem signal in "${company} — ${position}"`);
    unknowns.push('Verify whether they advise/represent EU-bound exporters or carbon-only projects.');
  } else if ((hasTaxoDirect || (hasCaPrefix && hasTaxoFirm)) && !/smart fitness|timeless trove|zohd|pentagon labs|western university|itrc technologies/i.test(company)) {
    track = 'taxobrain';
    const isBigAdvisory = /grant thornton|ey\b|ernst & young|deloitte|kpmg|pwc\b|bdo\b/i.test(company);
    const isTaxTech = /apriltax|tax.*tech|fin.*tech/i.test(company);
    role = isBigAdvisory ? 'multiplier' : isTaxTech ? 'connector' : 'buyer';
    motionType = isBigAdvisory ? 'distribution' : isTaxTech ? 'partnership' : 'sales';
    confidence = (hasCaPrefix && hasTaxoFirm) || /&\s*co|&\s*associates|chartered accountants|advisory llp/i.test(company) ? 'High' : 'Medium';
    signalScore = (confidence === 'High' ? 7 : 4) + auth.score + rec + (email ? 1 : 0);
    evidence.push(`CA/tax/audit/accounting practice signal in "${company} — ${position}"`);
    unknowns.push('Verify firm size (partners/staff/clients) and Tally/GST workflow volume.');
  } else if (hasDoctorDirect && !/student coordinator|content manager|newsletter|incubation manager/i.test(position)) {
    track = 'doctor-diary';
    const isHospitalOrChain = /hospital|fortis|apollo|max\b|manipal|path\s*lab|diagnostic|chain|network|group/i.test(company);
    role = /healthtech|platform|software|agency|consult/i.test(coPosText) ? 'multiplier' : 'buyer';
    motionType = role === 'multiplier' ? 'distribution' : 'sales';
    confidence = isHospitalOrChain ? 'High' : 'Medium';
    signalScore = (isHospitalOrChain ? 5 : 4) + auth.score + rec + (email ? 1 : 0);
    evidence.push(`Healthcare/clinic/hospital/diagnostic signal in "${company} — ${position}"`);
    unknowns.push('Verify if independent clinic, multi-doctor polyclinic, or hospital/chain decision-maker.');
  } else if (hasMultiplierOrg) {
    track = 'strategic-partnerships';
    role = hasConnectorHint || /edii|drishti|iiti|foundation|incubator|chamber|federation|rotary|bni/i.test(company)
      ? 'connector'
      : 'multiplier';
    motionType = role === 'connector' ? 'ecosystem' : 'distribution';
    confidence = 'Medium';
    signalScore = 4 + auth.score + rec + (email ? 1 : 0);
    evidence.push(`Institutional/ecosystem org detected: "${company}"`);
    unknowns.push('Confirm which specific vertical (EUDR / TaxoBrain / Doctor Diary / Investor) their network touches.');
  } else if (hasCaPrefix) {
    track = 'taxobrain';
    role = 'connector';
    motionType = 'ecosystem';
    confidence = 'Low';
    signalScore = 2 + auth.score + rec + (email ? 1 : 0);
    evidence.push(`CA credential in name ("${fullName}"), non-CA-firm company ("${company || 'blank'}")`);
    unknowns.push('Confirm if active in practice, corporate CFO/finance, or CA peer network.');
  } else if (hasDrPrefix) {
    track = 'doctor-diary';
    role = 'connector';
    motionType = 'ecosystem';
    confidence = 'Low';
    signalScore = 2 + auth.score + rec + (email ? 1 : 0);
    evidence.push(`Dr. title in name ("${fullName}"), role unclear ("${company} — ${position}")`);
    unknowns.push('Verify whether clinical doctor (MD/MBBS/BDS) vs PhD/academic.');
  } else if (!company && !position) {
    track = 'noise';
    role = 'blank';
    motionType = 'skip';
    evidence.push('No company or position in LinkedIn export.');
  } else if (auth.level === 'high') {
    track = 'ambiguous-founders';
    role = 'ambiguous_founder';
    motionType = 'nurture';
    confidence = 'Low';
    signalScore = 1 + auth.score + rec;
    evidence.push(`High decision authority title ("${position}") at "${company}", industry unknown from CSV.`);
    unknowns.push('Requires company name / website / LinkedIn About check to identify vertical.');
  } else {
    track = 'deferred';
    role = 'other';
    motionType = 'skip';
  }

  contacts.push({
    full_name: fullName,
    first_name: first || fullName.split(/\s+/)[0],
    last_name: last || null,
    linkedin_url: url || null,
    email: email || null,
    company_name: company || null,
    company_norm: companyNorm,
    position: position || null,
    connected_on: connectedOn,
    track,
    role,
    motion_type: motionType,
    authority: auth.level,
    confidence,
    signal_score: signalScore,
    evidence,
    unknowns,
  });
}

// Org clustering (non-generic companies with 2+ connections)
const orgMap = new Map();
for (const c of contacts) {
  if (isSelfOrGenericCompany(c.company_norm)) continue;
  if (!orgMap.has(c.company_norm)) orgMap.set(c.company_norm, []);
  orgMap.get(c.company_norm).push(c);
}

const orgClusters = [...orgMap.entries()]
  .filter(([, members]) => members.length >= 2)
  .map(([norm, members]) => {
    const sorted = [...members].sort((a, b) => b.signal_score - a.signal_score);
    return {
      company_norm: norm,
      display_name: sorted[0].company_name,
      count: members.length,
      best_entry: sorted[0],
      members: sorted,
    };
  })
  .sort((a, b) => b.count - a.count || b.best_entry.signal_score - a.best_entry.signal_score);

// Pick Wave 1 with strict org-cluster guardrail (max 1 entry point per non-generic org)
function sortCandidates(list) {
  return [...list].sort(
    (a, b) =>
      b.signal_score - a.signal_score ||
      (b.confidence === 'High' ? 1 : 0) - (a.confidence === 'High' ? 1 : 0) ||
      (b.connected_on || '').localeCompare(a.connected_on || ''),
  );
}

const usedOrgs = new Set();
function pickTopUnique(candidates, quota, fallbackList = []) {
  const picked = [];
  for (const c of sortCandidates([...candidates, ...fallbackList])) {
    if (picked.length >= quota) break;
    if (c.company_norm && !isSelfOrGenericCompany(c.company_norm)) {
      if (usedOrgs.has(c.company_norm)) continue;
      usedOrgs.add(c.company_norm);
    }
    picked.push(c);
  }
  return picked;
}

const taxoBuyers = contacts.filter((c) => c.track === 'taxobrain' && c.role === 'buyer');
const taxoMulti = contacts.filter((c) => c.track === 'taxobrain' && (c.role === 'multiplier' || c.role === 'connector'));
const eudrBuyers = contacts.filter((c) => c.track === 'eudr-compliance' && c.role === 'buyer');
const eudrMulti = contacts.filter((c) => c.track === 'eudr-compliance' && (c.role === 'multiplier' || c.role === 'connector'));
const doctorBuyers = contacts.filter((c) => c.track === 'doctor-diary' && c.role === 'buyer');
const doctorMulti = contacts.filter((c) => c.track === 'doctor-diary' && (c.role === 'multiplier' || c.role === 'connector'));
const investors = contacts.filter((c) => c.track === 'investment');
const strategicConnectors = contacts.filter((c) => c.track === 'strategic-partnerships');

// Weighted Wave 1 (50 total — cash + leverage first, investor track separate, max 1 per org)
const wave1 = {
  taxobrain: pickTopUnique(taxoBuyers.filter((c) => c.confidence !== 'Low'), 16, taxoMulti.filter((c) => c.confidence !== 'Low')),
  eudr: pickTopUnique(eudrBuyers.filter((c) => c.confidence !== 'Low'), 12, eudrMulti.filter((c) => c.confidence !== 'Low')),
  doctor: pickTopUnique(doctorBuyers.filter((c) => c.confidence !== 'Low'), 7, doctorMulti.filter((c) => c.confidence !== 'Low')),
  multipliers_connectors: pickTopUnique(
    [...eudrMulti, ...taxoMulti, ...strategicConnectors].filter((c) => c.confidence !== 'Low'),
    7,
  ),
  investors: pickTopUnique(investors.filter((c) => c.confidence !== 'Low'), 8),
};

const wave1Urls = new Set(
  Object.values(wave1).flat().map((c) => `${c.full_name}|${c.linkedin_url || ''}`),
);

// Wave 2 reserve (next 50 high-signal non-Wave-1)
const wave2Candidates = sortCandidates(
  contacts.filter(
    (c) =>
      !wave1Urls.has(`${c.full_name}|${c.linkedin_url || ''}`) &&
      ['taxobrain', 'eudr-compliance', 'doctor-diary', 'investment', 'strategic-partnerships'].includes(c.track) &&
      c.confidence !== 'Low',
  ),
).slice(0, 50);

const ambiguousFounders = sortCandidates(
  contacts.filter((c) => c.track === 'ambiguous-founders'),
);

// Counts summary
const countBy = (fn) => {
  const m = {};
  for (const c of contacts) {
    const k = fn(c);
    m[k] = (m[k] || 0) + 1;
  }
  return m;
};

const summary = {
  generated_at: new Date().toISOString(),
  total_parsed: contacts.length,
  skipped_empty: skippedEmpty,
  with_email: contacts.filter((c) => c.email).length,
  with_linkedin_url: contacts.filter((c) => c.linkedin_url).length,
  by_track: countBy((c) => c.track),
  by_role: countBy((c) => c.role),
  org_cluster_count: orgClusters.length,
  wave1_counts: Object.fromEntries(Object.entries(wave1).map(([k, v]) => [k, v.length])),
  wave1_total: Object.values(wave1).flat().length,
  wave2_reserve_count: wave2Candidates.length,
  ambiguous_founders_count: ambiguousFounders.length,
};

// Save JSON
fs.writeFileSync(
  path.join(DATA_DIR, 'linkedin-shortlist.json'),
  JSON.stringify({ summary, wave1, wave2_reserve: wave2Candidates, org_clusters: orgClusters.slice(0, 30) }, null, 2),
);

// Save Wave 1 CSV (compatible with app's existing CSV importer!)
function toImportCsv(rows, waveTag) {
  return Papa.unparse(
    rows.map((c) => ({
      'First Name': c.first_name || '',
      'Last Name': c.last_name || '',
      'Full Name': c.full_name,
      URL: c.linkedin_url || '',
      'Email Address': c.email || '',
      Company: c.company_name || '',
      Position: c.position || '',
      'Connected On': c.connected_on || '',
      Tags: [waveTag, `track:${c.track}`, `role:${c.role}`, `motion:${c.motion_type}`, `conf:${c.confidence.toLowerCase()}`].join(', '),
      Notes: `Evidence: ${c.evidence.join(' | ')} | Unknowns: ${c.unknowns.join(' | ')}`,
    })),
  );
}

const wave1Flat = [
  ...wave1.taxobrain.map((c) => ({ ...c, wave_group: 'TaxoBrain' })),
  ...wave1.eudr.map((c) => ({ ...c, wave_group: 'EUDR Compliance' })),
  ...wave1.doctor.map((c) => ({ ...c, wave_group: 'Doctor Diary' })),
  ...wave1.multipliers_connectors.map((c) => ({ ...c, wave_group: 'Multipliers & Connectors' })),
  ...wave1.investors.map((c) => ({ ...c, wave_group: 'Investors (Separate Track)' })),
];

fs.writeFileSync(path.join(DATA_DIR, 'linkedin-wave-1.csv'), toImportCsv(wave1Flat, 'linkedin_wave_1'));
fs.writeFileSync(path.join(DATA_DIR, 'linkedin-wave-2-reserve.csv'), toImportCsv(wave2Candidates, 'linkedin_wave_2_reserve'));

// Write readable markdown report
function mdTable(rows) {
  if (!rows.length) return '_None_\n';
  const lines = [
    '| # | Name | Company | Position | Role | Conf | Connected | Email |',
    '| - | ---- | ------- | -------- | ---- | ---- | --------- | ----- |',
  ];
  rows.forEach((c, i) => {
    const emailFlag = c.email ? c.email : '—';
    const esc = (s) => String(s || '—').replace(/\|/g, '/').replace(/\r?\n/g, ' ');
    lines.push(
      `| ${i + 1} | ${esc(c.full_name)} | ${esc(c.company_name)} | ${esc(c.position)} | \`${c.role}\` | ${c.confidence} | ${esc(c.connected_on)} | ${esc(emailFlag)} |`,
    );
  });
  return lines.join('\n') + '\n';
}

const md = [
  `# NatureXpress — LinkedIn Master Shortlist (Zero-Cost Triage)`,
  `Generated: ${summary.generated_at}`,
  ``,
  `> Stored strictly inside gitignored \`.nri-data/\`. Never commit or copy into \`public/\`.`,
  ``,
  `## 1. Audit Summary (All ${summary.total_parsed} Connections)`,
  `- **With LinkedIn URL:** ${summary.with_linkedin_url}`,
  `- **With Email:** ${summary.with_email}`,
  `- **Org Clusters (2+ people at same non-generic org):** ${summary.org_cluster_count}`,
  `- **By Track:** \`${JSON.stringify(summary.by_track)}\``,
  `- **By Role:** \`${JSON.stringify(summary.by_role)}\``,
  `- **Ambiguous Founders (saved for Wave 2+ web/manual check):** ${summary.ambiguous_founders_count}`,
  ``,
  `## 2. Wave 1 Selected (${summary.wave1_total} Contacts — Max 1 Entry Point per Org)`,
  ``,
  `### A. TaxoBrain — Direct Buyers (${wave1.taxobrain.length})`,
  mdTable(wave1.taxobrain),
  `### B. EUDR Compliance — Exporters & Agro (${wave1.eudr.length})`,
  mdTable(wave1.eudr),
  `### C. Doctor Diary — Clinics, Hospitals & Diagnostics (${wave1.doctor.length})`,
  mdTable(wave1.doctor),
  `### D. Multipliers & Strategic Connectors (${wave1.multipliers_connectors.length})`,
  mdTable(wave1.multipliers_connectors),
  `### E. Investor Track — Separate Ranking (${wave1.investors.length})`,
  mdTable(wave1.investors),
  `## 3. Top Org Clusters (Approach ONLY Best Entry Point First)`,
  `| Org | Headcount | Best Entry Point | Position | Track |`,
  `| --- | --------- | ---------------- | -------- | ----- |`,
  ...orgClusters.slice(0, 20).map((o) =>
    `| ${String(o.display_name || '').replace(/\|/g, '/')} | ${o.count} | ${o.best_entry.full_name} | ${String(o.best_entry.position || '—').replace(/\|/g, '/')} | \`${o.best_entry.track}\` |`,
  ),
  ``,
  `## 4. Files Created (All Gitignored)`,
  `- \`.nri-data/linkedin-shortlist.json\` — structured JSON with evidence & unknowns`,
  `- \`.nri-data/linkedin-wave-1.csv\` — approved Wave 1 import CSV (${summary.wave1_total} rows)`,
  `- \`.nri-data/linkedin-wave-2-reserve.csv\` — Wave 2 reserve (${summary.wave2_reserve_count} rows)`,
].join('\n');

fs.writeFileSync(path.join(DATA_DIR, 'linkedin-master-shortlist.md'), md);

console.log('SUMMARY:', JSON.stringify(summary, null, 2));
