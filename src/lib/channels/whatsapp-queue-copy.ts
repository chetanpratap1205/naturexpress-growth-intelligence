import { buildWaMeUrl } from '@/lib/channels/whatsapp-presets';

export type WaAngle = 'urgent' | 'direct' | 'followup';
export type WaVertical = 'doctor-diary' | 'taxobrain' | 'eudr-compliance' | 'other';

export interface WaDraftSet {
  urgent: string;
  direct: string;
  followup: string;
}

const GENERIC_NAME_RE = /\b(team|desk|director|office|partner|manager|head|owner|committee|cell|lead|doctor|clinic|center|centre|hospital|associates|company|llp|pvt|ltd|exports?|traders?|rubbers?|coffee|cocoa|wood|furniture|certification|compliance|dental|skin|eye|ortho|netralaya|india)\b/i;

/**
 * Builds a natural, non-awkward greeting.
 * Never produces "Hi Export," or "Hi Clinic," or "Hi Partner,".
 */
export function buildWaGreeting(fullName: string, vertical: WaVertical): string {
  const clean = (fullName || '').replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Hi team';

  // If name clearly represents a clinic/firm/desk rather than a person
  if (GENERIC_NAME_RE.test(clean)) {
    const drMatch = clean.match(/^Dr\.?\s+([A-Z][a-zA-Z.]+)/);
    if (drMatch) return `Hi Dr. ${drMatch[1]}`;
    const caMatch = clean.match(/^CA\.?\s+([A-Z][a-zA-Z]+)/);
    if (caMatch) return `Hi ${caMatch[1]}`;
    return 'Hi team';
  }

  const tokens = clean.split(' ').filter(Boolean);
  if (/^dr\.?$/i.test(tokens[0]) && tokens[1]) {
    return `Hi Dr. ${tokens[1].replace(/,$/, '')}`;
  }
  if (/^ca\.?$/i.test(tokens[0]) && tokens[1]) {
    return `Hi ${tokens[1].replace(/,$/, '')}`;
  }
  const first = tokens[0].replace(/,$/, '');
  if (first.length < 2) return 'Hi team';
  if (vertical === 'doctor-diary' && !/^dr/i.test(first)) {
    return `Hi Dr. ${first}`;
  }
  return `Hi ${first}`;
}

export function cleanCompanyLabel(companyName?: string | null, fullName?: string | null): string {
  const raw = (companyName || fullName || 'your team')
    .replace(/\([^)]*desk[^)]*\)/gi, '')
    .replace(/\([^)]*team[^)]*\)/gi, '')
    .replace(/\([^)]*director[^)]*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return raw || 'your team';
}

export function resolveWaVertical(
  businessCategory?: string | null,
  recommendedProduct?: string | null,
  companyName?: string | null,
  fullName?: string | null,
): WaVertical {
  const blob = `${businessCategory || ''} ${recommendedProduct || ''} ${companyName || ''} ${fullName || ''}`.toLowerCase();
  const isNonMedicalFalsePositive = /\b(ac\s+doctor|car\s+doctor|phone\s+doctor|soad\s+media|digixpro|startuplanes|power\s+menz)\b/i.test(blob);
  const isNonEudrIndustrial = /\b(steel|rolling\s+mill|iron|metal|textile|garment)\b/i.test(blob);
  if (
    !isNonMedicalFalsePositive &&
    (blob.includes('doctor diary') ||
      blob.includes('clinic') ||
      blob.includes('dental') ||
      blob.includes('eye care') ||
      blob.includes('skin') ||
      blob.includes('ortho') ||
      blob.includes('hospital') ||
      blob.includes('ivf'))
  ) {
    return 'doctor-diary';
  }
  if (
    blob.includes('taxobrain') ||
    /\bca\b/.test(blob) ||
    blob.includes('chartered') ||
    blob.includes('audit') ||
    blob.includes('tax') ||
    blob.includes('accounting')
  ) {
    return 'taxobrain';
  }
  if (
    !isNonEudrIndustrial &&
    (blob.includes('eudr') ||
      blob.includes('export') ||
      blob.includes('coffee') ||
      blob.includes('cocoa') ||
      blob.includes('rubber') ||
      blob.includes('wood') ||
      blob.includes('timber') ||
      blob.includes('palm oil') ||
      blob.includes('soy'))
  ) {
    return 'eudr-compliance';
  }
  return 'other';
}

/**
 * Generates sharp, simple, high-urgency WhatsApp copy grounded in real loss aversion
 * (no fake stats, no fake countdowns, no spammy links on touch #1).
 */
export function buildHighUrgencyWaMessages(params: {
  fullName: string;
  companyName?: string | null;
  location?: string | null;
  vertical: WaVertical;
  workflowStatus?: string | null;
}): WaDraftSet {
  const greet = buildWaGreeting(params.fullName, params.vertical);
  const co = cleanCompanyLabel(params.companyName, params.fullName);

  // Special case: already REPLIED warm lead — vertical-aware continuation (never leak EUDR copy to CA/Clinic!)
  if (params.workflowStatus === 'REPLIED') {
    if (params.vertical === 'doctor-diary') {
      return {
        urgent:
          `${greet}, Chetan here from NatureXpress. Thanks for replying earlier.\n\n` +
          `Happy to walk you through a quick 10-minute preview of how a branded booking & follow-up setup would look for ${co} — zero commission on repeat patients.\n\n` +
          `Does today or tomorrow work?`,
        direct:
          `${greet}, Chetan from NatureXpress. Following up on your reply — want a quick 10-minute branded clinic preview for ${co}?`,
        followup:
          `${greet}, quick nudge so this doesn't slip. Happy to jump on a 10-minute call for ${co} whenever convenient — yes or later?`,
      };
    }
    if (params.vertical === 'taxobrain') {
      return {
        urgent:
          `${greet}, Chetan here from NatureXpress. Thanks for replying earlier.\n\n` +
          `Happy to show you a concise 10-minute walkthrough on a sample firm — covering partner sign-off, client portal, and controlled deliverable release alongside Tally.\n\n` +
          `Does today or tomorrow work?`,
        direct:
          `${greet}, Chetan from NatureXpress. Following up on your reply — want a quick 10-minute TaxoBrain walkthrough for ${co}?`,
        followup:
          `${greet}, quick nudge so this doesn't slip. Happy to share a 10-minute slot for ${co} whenever convenient — yes or later?`,
      };
    }
    if (params.vertical === 'eudr-compliance') {
      return {
        urgent:
          `${greet}, Chetan here from NatureXpress. Thanks for replying earlier.\n\n` +
          `If any of ${co}'s regulated commodity lots ship to EU buyers, share 5 sample farm coordinates and we'll run a quick readiness check so you see the exact Buyer Passport output live.\n\n` +
          `Should I keep a 10-min slot today or tomorrow?`,
        direct:
          `${greet}, Chetan from NatureXpress. Following up on your reply — want us to run a quick 5-plot EUDR readiness check for ${co}?`,
        followup:
          `${greet}, quick nudge so this doesn't slip. Happy to jump on a 10-min call for ${co} whenever convenient — yes or later?`,
      };
    }
    return {
      urgent:
        `${greet}, Chetan here from NatureXpress. Thanks for replying earlier.\n\n` +
        `Happy to continue our conversation briefly on a 10-minute call for ${co} whenever convenient.\n\n` +
        `Would today or tomorrow work?`,
      direct:
        `${greet}, Chetan from NatureXpress. Following up on your reply — open to a quick 10-minute chat for ${co}?`,
      followup:
        `${greet}, quick nudge on my last note — yes or later for ${co}?`,
    };
  }

  if (params.vertical === 'doctor-diary') {
    return {
      urgent:
        `${greet}, quick honest question for ${co}.\n\n` +
        `Every patient who books through an aggregator takes commission AND owns your patient data — while nearby clinics are already capturing direct bookings & Google reviews automatically.\n\n` +
        `We launch your own branded clinic app, live TV queue & QR standee kit (0% commission, fully managed by us). Want a 10-min live preview branded with ${co} before this week fills up?`,
      direct:
        `${greet}, Chetan from NatureXpress. Clinics lose repeat patients & reviews to commission apps every month. We set up your own branded booking app + live TV queue + QR kit for ${co} (0% commission). Worth a 10-min look?`,
      followup:
        `${greet}, quick check on my note for ${co}. Happy to send a 10-min branded clinic demo — reply "yes" and I'll share slots, or "later" and I won't bother you.`,
    };
  }

  if (params.vertical === 'taxobrain') {
    return {
      urgent:
        `${greet}, one quick problem every CA firm faces right now.\n\n` +
        `When signed reports go out before fees clear, lakhs stay stuck in receivables — and staff lose hours every day chasing client docs on WhatsApp.\n\n` +
        `We deploy a firm-branded TaxoBrain portal for ${co} with GSTR-2B recon, 3CD, Tally Connector & Pay-to-Release (files stay locked until payment clears). Open to a crisp 10-min live demo this week?`,
      direct:
        `${greet}, Chetan from NatureXpress. Stop chasing client docs on WhatsApp and losing fees after signing — TaxoBrain gives ${co} its own branded CA portal + Pay-to-Release lock + Tally bridge. Open to a 10-min demo?`,
      followup:
        `${greet}, quick follow-up for ${co}. Should I show you a 10-min TaxoBrain demo with Pay-to-Release fee control this week, or close the loop for now?`,
    };
  }

  if (params.vertical === 'eudr-compliance') {
    return {
      urgent:
        `${greet}, urgent practical check ahead of the EUDR deadline.\n\n` +
        `One missing farm GPS polygon or deforestation check can hold an entire EU shipment — and delay buyer payments for weeks.\n\n` +
        `We run a custom-branded EUDR platform for ${co} (Sentinel-2 + radar checks, Supplier Registry & shareable EU Buyer Passport). Send 5 sample plots and we'll show you a live readiness report in 10 mins. Worth checking before your next shipment?`,
      direct:
        `${greet}, Chetan from NatureXpress. With EUDR enforcement tightening, one missing polygon check can block EU cargo. We can run a quick 5-plot live readiness check for ${co} and show you a branded EU Buyer Passport. Interested?`,
      followup:
        `${greet}, quick nudge for ${co} before year-end — don't risk an EU shipment delay on missing EUDR proof. Want a 10-min live 5-plot check or should I close the loop?`,
    };
  }

  return {
    urgent:
      `${greet}, Chetan from NatureXpress here.\n\n` +
      `We build custom-branded, fully managed SaaS systems (EUDR Compliance for exporters, TaxoBrain for CA firms, and Doctor Diary for clinics) so teams stop losing money to manual chaos.\n\n` +
      `Open to a crisp 10-min live look relevant to ${co} this week?`,
    direct:
      `${greet}, Chetan from NatureXpress. We deploy managed white-label platforms for exporters, CA firms & clinics. Worth a quick 10-min look for ${co}?`,
    followup:
      `${greet}, quick check on my note for ${co}. Open to a 10-min look or should I close the loop?`,
  };
}

export function buildWaLink(phone: string, text: string): string | null {
  return buildWaMeUrl(phone, text);
}
