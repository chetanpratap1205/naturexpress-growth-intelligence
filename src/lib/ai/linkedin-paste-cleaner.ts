import type { ProfileExtractionOutput } from '@/lib/ai/schemas';
import { normalizeEmail, normalizeLinkedInUrl } from '@/lib/utils';

export interface CleanedPasteResult {
  cleaned_text: string;
  original_length: number;
  cleaned_length: number;
  removed_lines: number;
  truncated_sidebar: boolean;
  looks_like_search_results: boolean;
  detected_sections: string[];
  detected_linkedin_url: string | null;
  detected_email: string | null;
}

const SIDEBAR_CUTOFF_PATTERNS: RegExp[] = [
  /^more profiles for you$/i,
  /^people also viewed$/i,
  /^people you may know$/i,
  /^you might like$/i,
  /^pages for you$/i,
  /^explore premium profiles$/i,
  /^linkedin corporation\s*©/i,
  /^about\s+accessibility\s+talent solutions/i,
  /^questions\?\s*$/i,
  /^manage your account and privacy$/i,
];

const EXACT_NOISE_LINES = new Set([
  'skip to search',
  'skip to main content',
  'keyboard shortcuts',
  'close jump menu',
  'home',
  'my network',
  'jobs',
  'messaging',
  'notifications',
  'me',
  'for business',
  'try sales nav',
  'advertise',
  'search',
  'new feed updates notifications',
  'connect',
  'message',
  'pending',
  'more',
  'follow',
  'following',
  'unfollow',
  'save to pdf',
  'build a resume',
  'open to',
  'add profile section',
  'enhance profile',
  'resources',
  'contact info',
  'like',
  'comment',
  'repost',
  'send',
  'share',
  'see more',
  '...see more',
  '…see more',
  'show more',
  'show less',
  'load more',
  'load more comments',
  'ad options',
  'promoted',
  'sponsored',
  'edit',
  'endorse',
  'endorsed',
  'highlights',
  'view full profile',
  'view my services',
  'view my newsletter',
  'view my portfolio',
  'visit my website',
  'book an appointment',
  'status is reachable',
  'status is online',
  'all activity',
  'posts',
  'comments',
  'videos',
  'images',
  'articles',
  'documents',
  'reactions',
  'newsletter',
  'newsletters',
  'events',
  'loaded all posts',
  'no more posts to show',
  'visible to anyone on or off linkedin',
  'reposted',
  'add comment',
  'add a comment…',
  'add a comment...',
]);

const NOISE_LINE_PATTERNS: RegExp[] = [
  /^\d+\s+notifications?(\s+total)?$/i,
  /^try premium(\s+for\s+.*)?$/i,
  /^reactivate premium/i,
  /^redeem\s+premium/i,
  /^show all\s+\d+\s+/i,
  /^show all\s+(experiences?|education|skills|licenses|certifications|projects|honors|awards|languages|recommendations|courses|publications|posts|activity|companies|groups|schools|interests)/i,
  /^see all\s+\d+\s+/i,
  /^\d[\d,]*\s+mutual connections?/i,
  /^\d[\d,]*\s+connections?$/i,
  /^500\+\s+connections?$/i,
  /^\d[\d,]*\s+followers?$/i,
  /^active\s+\d+[smhdw]\s+ago$/i,
  /^·?\s*(1st|2nd|3rd\+?)\s*(degree connection)?$/i,
  /^[•·]\s*(following|follow|connect)$/i,
  /^(\(he\/him\)|\(she\/her\)|\(they\/them\)|he\/him|she\/her|they\/them)$/i,
  /^promoted by\b/i,
  /^linkedin member$/i,
  /^verified profile$/i,
  /^profile enhanced with premium/i,
  /^private to you$/i,
  /^analytics$/i,
  /^suggested for you$/i,
  /^\d+\s+(reactions?|likes?|comments?|reposts?|impressions?)$/i,
  /^activate to view larger image/i,
  /^hashtag#/i,
  /^graphic$/i,
  /^feed post number \d+/i,
  /^view\s+.+['’]s\s+(profile|graphic link|verified)/i,
  /^is hiring$/i,
  /^open to work$/i,
  /^providing services$/i,
  /^copyright\s*©/i,
  /^select language$/i,
  /^english \(english\)$/i,
  /^accessibility\s*$/i,
  /^privacy & terms$/i,
  /^help center$/i,
  /^community guidelines$/i,
];

const SECTION_HEADINGS = new Set([
  'about',
  'experience',
  'education',
  'licenses & certifications',
  'skills',
  'featured',
  'activity',
  'recommendations',
  'honors & awards',
  'projects',
  'publications',
  'languages',
  'volunteering',
  'interests',
  'services',
]);

const EMPLOYMENT_SUFFIX_RE =
  /\s*·\s*(full-time|part-time|self-employed|freelance|contract|internship|apprenticeship|seasonal|founder|owner|partner).*$/i;

const DATE_RANGE_RE =
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)?\.?\s*\d{4}\s*[-–—]\s*(present|\w+\.?\s*\d{4}|\d{4})\b/i;

const RELATIVE_POST_DATE_RE = /^\d+\s*(m|min|mins|h|hr|hrs|d|w|wk|wks|mo|mos|y|yr|yrs)(\s*•\s*edited|\s*edited)?$/i;

export function stripLinkedInChrome(rawText: string, maxOutputChars = 24000): CleanedPasteResult {
  const original = (rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const originalLength = original.length;

  // Detect any URL/email before stripping lines (sometimes Contact info is near top)
  const urlMatch = original.match(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-zA-Z0-9-%_]+/i)
    || original.match(/(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9-%_]+/i);
  const detectedLinkedInUrl = urlMatch ? normalizeLinkedInUrl(urlMatch[0]) : null;

  const emailMatch = original.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const detectedEmail =
    emailMatch && !/@(linkedin\.com|example\.com)/i.test(emailMatch[0])
      ? normalizeEmail(emailMatch[0])
      : null;

  const rawLines = original.split('\n');
  const cleanedLines: string[] = [];
  let removedLines = 0;
  let truncatedSidebar = false;
  let connectCount = 0;
  let secondThirdCount = 0;
  const detectedSections = new Set<string>();

  for (let i = 0; i < rawLines.length; i += 1) {
    const trimmed = rawLines[i].replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      if (cleanedLines.length > 0 && cleanedLines[cleanedLines.length - 1] !== '') {
        cleanedLines.push('');
      }
      continue;
    }

    const lower = trimmed.toLowerCase();

    if (lower === 'connect') connectCount += 1;
    if (/^·?\s*(2nd|3rd\+?)\s*(degree connection)?$/i.test(trimmed)) secondThirdCount += 1;

    // Only cut sidebar noise after we already saw at least 8 meaningful lines
    if (cleanedLines.filter(Boolean).length >= 8) {
      if (SIDEBAR_CUTOFF_PATTERNS.some((re) => re.test(trimmed))) {
        truncatedSidebar = true;
        removedLines += rawLines.length - i;
        break;
      }
    }

    if (SECTION_HEADINGS.has(lower)) {
      detectedSections.add(lower);
    }

    if (EXACT_NOISE_LINES.has(lower) || NOISE_LINE_PATTERNS.some((re) => re.test(trimmed))) {
      removedLines += 1;
      continue;
    }

    // Drop duplicate adjacent identical lines (LinkedIn renders screen-reader duplicate text inside DOM!)
    const prev = cleanedLines[cleanedLines.length - 1];
    if (prev && prev.toLowerCase() === lower) {
      removedLines += 1;
      continue;
    }

    cleanedLines.push(trimmed);
  }

  let cleaned = cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (cleaned.length > maxOutputChars) {
    cleaned = cleaned.slice(0, maxOutputChars).trim();
  }

  const looksLikeSearchResults =
    connectCount >= 4 &&
    secondThirdCount >= 3 &&
    !detectedSections.has('about') &&
    !detectedSections.has('experience');

  return {
    cleaned_text: cleaned,
    original_length: originalLength,
    cleaned_length: cleaned.length,
    removed_lines: removedLines,
    truncated_sidebar: truncatedSidebar,
    looks_like_search_results: looksLikeSearchResults,
    detected_sections: Array.from(detectedSections),
    detected_linkedin_url: detectedLinkedInUrl,
    detected_email: detectedEmail,
  };
}

function splitIntoSections(cleanedText: string): Record<string, string[]> {
  const sections: Record<string, string[]> = { _header: [] };
  let current = '_header';

  for (const rawLine of cleanedText.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const lower = line.toLowerCase();
    if (SECTION_HEADINGS.has(lower)) {
      current = lower;
      if (!sections[current]) sections[current] = [];
      continue;
    }
    sections[current].push(line);
  }
  return sections;
}

function cleanCompanyToken(raw: string): string {
  return raw
    .replace(EMPLOYMENT_SUFFIX_RE, '')
    .replace(/\s*·\s*(hybrid|remote|on-site|onsite).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeLocation(line: string): boolean {
  if (line.length < 3 || line.length > 72) return false;
  if (/[|@?!]/.test(line)) return false;
  if (/\b(founder|director|partner|manager|ceo|cto|doctor|consultant|chartered|exporter|helping|building)\b/i.test(line)) {
    return false;
  }
  if (/^greater\s+.+\s+area$/i.test(line) || /\b(metropolitan area|division)\b/i.test(line)) {
    return true;
  }
  if (/,\s*(india|united states|usa|uk|united kingdom|uae|dubai|singapore|germany|netherlands|europe|maharashtra|karnataka|gujarat|kerala|tamil nadu|delhi|telangana|west bengal|rajasthan|punjab|haryana|uttar pradesh)/i.test(line)) {
    return true;
  }
  if (/^(mumbai|bengaluru|bangalore|delhi|new delhi|pune|hyderabad|chennai|kolkata|ahmedabad|kochi|jaipur|surat|indore|noida|gurgaon|gurugram|chandigarh|nagpur|coimbatore|vadodara|dubai|london|singapore)$/i.test(line)) {
    return true;
  }
  return false;
}

function cleanNameLine(line: string): string {
  return line
    .replace(/\s*[·•]\s*(1st|2nd|3rd\+?)\b.*$/i, '')
    .replace(/\s*\((he\/him|she\/her|they\/them)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikePersonName(line: string): boolean {
  const cleaned = line
    .replace(/,\s*(ph\.?d|md|mbbs|ca|fca|cfa|mba|cs|llb|cpa)\b\.?/gi, '')
    .replace(/^(dr\.?|ca\.?|mr\.?|ms\.?|mrs\.?)\s+/i, '')
    .trim();
  if (cleaned.length < 2 || cleaned.length > 60) return false;
  if (/[|@:\/•·()0-9]/.test(cleaned)) return false;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 5) return false;
  if (/\b(about|experience|education|home|network|linkedin|premium|profile|search|summary|activity|contact|connections)\b/i.test(cleaned)) {
    return false;
  }
  // At least one capitalized word (helps skip lowercase junk lines)
  return words.some((w) => /^[A-Z]/.test(w));
}

function inferIndustryFromText(text: string): string | null {
  const lower = text.toLowerCase();
  if (/\b(chartered accountant|icai|taxation|gst|statutory audit|accounting firm|tax advisory|ca firm)\b/.test(lower)) {
    return 'Accounting & CA Practice';
  }
  if (/\b(clinic|hospital|mbbs|healthcare|medical director|dentist|dermatolog|pediatric|orthopedic|physician|doctor)\b/.test(lower)) {
    return 'Hospital & Health Care';
  }
  if (/\b(eudr|deforestation|coffee|cocoa|timber|wood export|wood products?|rubber|palm oil|soy|agri export|commodity trader|sustainability consultant|esg)\b/.test(lower)) {
    return 'Agriculture / Commodity Exports & Sustainability';
  }
  if (/\b(venture capital|seed fund|angel investor|private equity|family office|incubator|accelerator)\b/.test(lower)) {
    return 'Venture Capital & Private Equity';
  }
  if (/\b(saas|software|fintech|healthtech|edtech|ai startup|technology)\b/.test(lower)) {
    return 'Information Technology & SaaS';
  }
  if (/\b(export|import|international trade|logistics|supply chain)\b/.test(lower)) {
    return 'International Trade and Development';
  }
  return null;
}

const GROUPED_TENURE_RE =
  /^(?:(full-time|part-time|self-employed|freelance|contract|internship)\s*[·•]\s*)?\d+\s*(yr|yrs|mo|mos)\b/i;

function parseExperienceBlock(expLines: string[]): {
  currentRole: string | null;
  currentCompany: string | null;
  experienceSummary: string | null;
} {
  if (!expLines.length) {
    return { currentRole: null, currentCompany: null, experienceSummary: null };
  }

  // Group entries across both flat and LinkedIn grouped multi-role layouts
  const entries: Array<{ title: string; company: string | null; dates: string | null; isCurrent: boolean }> = [];
  let activeGroupedCompany: string | null = null;
  let i = 0;
  while (i < expLines.length && entries.length < 6) {
    const line = expLines[i];
    if (DATE_RANGE_RE.test(line) || looksLikeLocation(line)) {
      i += 1;
      continue;
    }

    const next1 = expLines[i + 1] || '';
    const next2 = expLines[i + 2] || '';

    // Grouped company header: "Acme Exports Pvt Ltd" followed by "Full-time · 6 yrs 4 mos" (or "6 yrs 4 mos")
    if (next1 && GROUPED_TENURE_RE.test(next1) && !DATE_RANGE_RE.test(next1)) {
      activeGroupedCompany = cleanCompanyToken(line);
      i += 2;
      continue;
    }

    if (next1 && DATE_RANGE_RE.test(next1)) {
      entries.push({
        title: line.replace(EMPLOYMENT_SUFFIX_RE, '').trim(),
        company: activeGroupedCompany,
        dates: next1,
        isCurrent: /present/i.test(next1),
      });
      i += 2;
      continue;
    }

    if (next1 && next2 && DATE_RANGE_RE.test(next2)) {
      activeGroupedCompany = null;
      entries.push({
        title: line.replace(EMPLOYMENT_SUFFIX_RE, '').trim(),
        company: cleanCompanyToken(next1),
        dates: next2,
        isCurrent: /present/i.test(next2),
      });
      i += 3;
      continue;
    }

    // Handle "Title at Company" inline lines
    const atMatch = line.match(/^(.{3,80}?)\s+(?:at|@)\s+(.{2,80})$/i);
    if (atMatch && entries.length < 3) {
      activeGroupedCompany = null;
      entries.push({
        title: atMatch[1].trim(),
        company: cleanCompanyToken(atMatch[2]),
        dates: next1 && DATE_RANGE_RE.test(next1) ? next1 : null,
        isCurrent: /present/i.test(next1),
      });
      i += 1;
      continue;
    }

    i += 1;
  }

  // Fallback: if no date ranges matched, take top 2 lines cleanly
  if (entries.length === 0) {
    const filtered = expLines.filter((l) => l.length > 2 && l.length < 110 && !looksLikeLocation(l));
    if (filtered.length >= 2) {
      return {
        currentRole: filtered[0].replace(EMPLOYMENT_SUFFIX_RE, '').trim(),
        currentCompany: cleanCompanyToken(filtered[1]),
        experienceSummary: filtered.slice(0, 4).join(' | ').slice(0, 1200),
      };
    }
    return {
      currentRole: filtered[0] || null,
      currentCompany: null,
      experienceSummary: expLines.slice(0, 6).join(' | ').slice(0, 1200) || null,
    };
  }

  const primary = entries.find((e) => e.isCurrent) || entries[0];
  const summaryLines = entries.slice(0, 5).map((e) => {
    const head = e.company ? `${e.title} @ ${e.company}` : e.title;
    return e.dates ? `${head} (${e.dates})` : head;
  });

  return {
    currentRole: primary.title || null,
    currentCompany: primary.company || null,
    experienceSummary: summaryLines.join('; ').slice(0, 1800) || null,
  };
}

const COMMENT_ACTIVITY_NOISE_RE =
  /(\bcommented on\s+.+?['’]s\s+post\b|\breplied to\s+.+?['’]s\s+comment\b|\bliked\s+.+?['’]s\s+post\b|\bcelebrated\s+this\b|\b\d+\s*reaction\d*|\bshow all\b)/i;

function sanitizeActivityBody(raw: string): string {
  return raw
    .replace(/\bcommented on\s+.+?['’]s\s+post\b.*$/i, '')
    .replace(/\breplied to\s+.+?['’]s\s+comment\b.*$/i, '')
    .replace(/\b\d+\s*reactions?\d*(?:\s+\d+)*\s*$/i, '')
    .replace(/\bshow all\b\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPostsFromLines(lines: string[], targetName?: string | null): Array<{
  topic: string;
  summary: string;
  date_label: string | null;
  hook_angle: string;
}> {
  if (!lines.length) return [];
  const posts: Array<{ topic: string; summary: string; date_label: string | null; hook_angle: string }> = [];
  const normalizedName = targetName?.toLowerCase().trim() || '';

  let dateLabel: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    const rawBody = buffer.join(' ').replace(/\s+/g, ' ').trim();
    // Skip lines that are clearly someone else's comment activity or UI counters
    if (COMMENT_ACTIVITY_NOISE_RE.test(rawBody)) {
      const cleanedBody = sanitizeActivityBody(rawBody);
      // If it looked like a comment on another person's post, drop it completely to avoid fake post hooks
      if (/\bcommented on\b|\breplied to\b|\bliked\s+.+?['’]s\s+post\b/i.test(rawBody) || cleanedBody.length < 45) {
        buffer = [];
        return;
      }
      buffer = [cleanedBody];
    }
    const body = buffer.join(' ').replace(/\s+/g, ' ').trim();
    if (body.length >= 45 && body.length <= 2200) {
      const firstSentence = body.split(/(?<=[.!?])\s+/)[0]?.slice(0, 150) || body.slice(0, 140);
      const topic = firstSentence.slice(0, 72).replace(/[.,;:]+$/, '');
      posts.push({
        topic,
        summary: body.slice(0, 260),
        date_label: dateLabel,
        hook_angle: `Reference their post on "${topic}" only as a natural opener.`,
      });
    }
    buffer = [];
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (buffer.join(' ').length >= 80) flush();
      continue;
    }
    if (RELATIVE_POST_DATE_RE.test(line)) {
      if (buffer.length > 0 && buffer.join(' ').length >= 45) flush();
      dateLabel = line.replace(/\s*•.*$/, '').trim();
      continue;
    }
    if (normalizedName && line.toLowerCase() === normalizedName) {
      if (buffer.join(' ').length >= 45) flush();
      continue;
    }
    if (/^(reposted this|posted this|commented on this|liked this|show all)$/i.test(line)) {
      buffer = [];
      continue;
    }
    if (/\bcommented on\s+.+?['’]s\s+post\b/i.test(line) || /\breplied to\s+.+?['’]s\s+comment\b/i.test(line)) {
      buffer = [];
      continue;
    }
    if (/^\d+\s*(reactions?|likes?|comments?|reposts?)\d*(\s+\d+)*$/i.test(line)) {
      continue;
    }
    buffer.push(line);
    if (posts.length >= 5) break;
  }
  if (posts.length < 5) flush();

  return posts.slice(0, 5);
}

export function extractProfileDeterministic(params: {
  cleanedProfile: CleanedPasteResult;
  cleanedPosts?: CleanedPasteResult | null;
  explicitName?: string | null;
  explicitUrl?: string | null;
}): ProfileExtractionOutput {
  const sections = splitIntoSections(params.cleanedProfile.cleaned_text);
  const headerLines = sections._header || [];

  // 1. Name
  let fullName: string | null = params.explicitName?.trim() || null;
  let nameIdx = -1;
  if (!fullName) {
    for (let i = 0; i < Math.min(headerLines.length, 6); i += 1) {
      const candidate = cleanNameLine(headerLines[i]);
      if (looksLikePersonName(candidate)) {
        fullName = candidate;
        nameIdx = i;
        break;
      }
    }
  } else {
    nameIdx = headerLines.findIndex((l) => cleanNameLine(l).toLowerCase().includes(fullName!.toLowerCase()));
  }

  // 2. Headline & Location from header lines right after name
  const afterName = nameIdx >= 0 ? headerLines.slice(nameIdx + 1, nameIdx + 6) : headerLines.slice(0, 5);
  let headline: string | null = null;
  let location: string | null = null;
  for (const line of afterName) {
    if (!location && looksLikeLocation(line)) {
      location = line;
      continue;
    }
    if (!headline && line.length >= 4 && line.length <= 220 && !/^https?:\/\//i.test(line)) {
      headline = line;
    }
  }

  // 3. Experience parsing
  const expParsed = parseExperienceBlock(sections.experience || []);

  // 4. Derive role & company (prefer Experience current role; fall back to headline parsing)
  let currentDesignation = expParsed.currentRole || null;
  let companyName = expParsed.currentCompany || null;

  if (headline) {
    const atMatch = headline.match(/^(.{3,90}?)\s+(?:at|@)\s+([^|•·]{2,80})/i);
    const sepMatch = headline.match(
      /^((?:co-?)?founder|managing\s+partner|partner|director|ceo|owner|principal|proprietor|head\s+of\s+[a-z\s]+|medical\s+director|vp)\s*(?:\||—|–|-|,)\s*([^|•·]{3,72})/i,
    );
    if (atMatch) {
      if (!currentDesignation) currentDesignation = atMatch[1].trim();
      if (!companyName) companyName = cleanCompanyToken(atMatch[2]);
    } else if (sepMatch) {
      if (!currentDesignation) currentDesignation = sepMatch[1].trim();
      const maybeCompany = cleanCompanyToken(sepMatch[2].replace(/^building\s+/i, ''));
      if (
        !companyName &&
        maybeCompany.length >= 3 &&
        !/\b(helping|scaling|empowering|passionate|speaker|author|mentor)\b/i.test(maybeCompany)
      ) {
        companyName = maybeCompany;
      }
    } else if (!currentDesignation) {
      currentDesignation = headline.slice(0, 180).trim();
    }
  }

  // 5. About / background
  const aboutLines = sections.about || [];
  const professionalBackground = aboutLines.length
    ? aboutLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 2200)
    : headline
      ? headline.slice(0, 400)
      : null;

  // 6. Posts (prefer explicit Posts tab paste; fall back to Activity section)
  const postSourceLines =
    params.cleanedPosts?.cleaned_text
      ? params.cleanedPosts.cleaned_text.split('\n')
      : sections.activity || [];
  const recentPosts = extractPostsFromLines(postSourceLines, fullName);
  const postHooks = recentPosts.map((p) =>
    p.date_label ? `Recent post (${p.date_label}): ${p.topic}` : `Recent post: ${p.topic}`,
  );

  // 7. Industry inference
  const combinedForIndustry = [headline, currentDesignation, companyName, professionalBackground, expParsed.experienceSummary]
    .filter(Boolean)
    .join(' ');
  const industry = inferIndustryFromText(combinedForIndustry);

  // 8. Missing fields & warnings
  const missingFields: string[] = [];
  if (!fullName) missingFields.push('Full Name');
  if (!currentDesignation) missingFields.push('Current Role / Designation');
  if (!companyName) missingFields.push('Current Company');
  if (!location) missingFields.push('Location');
  if (!professionalBackground) missingFields.push('About / Background');
  if (recentPosts.length === 0) missingFields.push('Recent Posts / Activity');

  const warnings: string[] = [];
  if (params.cleanedProfile.looks_like_search_results) {
    warnings.push('This paste looks like a LinkedIn search results page, not a single person profile. Open one profile, press Ctrl+A, and paste again.');
  }
  if (params.cleanedProfile.truncated_sidebar) {
    warnings.push('Removed LinkedIn sidebar ("People also viewed" / footer) so other people are not mixed into this contact.');
  }
  if (!sections.experience?.length) {
    warnings.push('No Experience section detected — scroll down to Experience on the profile before pressing Ctrl+A for better accuracy.');
  }

  let confidence: 'High' | 'Medium' | 'Low' = 'Low';
  if (fullName && currentDesignation && companyName && !params.cleanedProfile.looks_like_search_results) {
    confidence = 'High';
  } else if (fullName && (currentDesignation || companyName || professionalBackground)) {
    confidence = 'Medium';
  }

  return {
    full_name: fullName,
    headline,
    current_designation: currentDesignation,
    company_name: companyName,
    industry,
    location,
    linkedin_url: params.explicitUrl
      ? normalizeLinkedInUrl(params.explicitUrl)
      : params.cleanedProfile.detected_linkedin_url,
    email: params.cleanedProfile.detected_email,
    professional_background: professionalBackground,
    relevant_experience: expParsed.experienceSummary,
    recent_posts: recentPosts,
    post_hooks: postHooks.slice(0, 3),
    missing_fields: missingFields,
    source_warnings: warnings,
    extraction_confidence: confidence,
  };
}
