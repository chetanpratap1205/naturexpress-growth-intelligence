import { PRODUCT_BRAIN, type ProductBrainEntry } from '@/lib/ai/product-brain';
import type { ProductOpportunityName } from '@/lib/db/types';
import { getSalutationFirstName } from '@/lib/utils';

export type WhatsAppPresetKind = 'opening' | 'followup' | 'demo_link' | 'pricing_summary';

export interface WhatsAppPresetOption {
  kind: WhatsAppPresetKind;
  label: string;
  message: string;
  url: string | null;
}

/**
 * Normalizes Indian & international phone numbers to digits-only format required by wa.me.
 * - "98765 43210"     -> "919876543210"
 * - "09876543210"     -> "919876543210"
 * - "+91 98765-43210" -> "919876543210"
 * - "+44 7700 900077" -> "447700900077"
 * Returns null if fewer than 10 digits or obviously invalid.
 */
export function normalizeWhatsAppPhone(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (!digits || digits.length < 10 || digits.length > 15) return null;

  // Bare 10-digit Indian mobile starting with 6-9
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `91${digits}`;
  }
  // Leading 0 + 10-digit Indian mobile
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    return `91${digits.slice(1)}`;
  }
  // Already has 91 country code
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    return digits;
  }
  // Other valid international number (e.g. EU importers for EUDR)
  if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith('0')) {
    return digits;
  }
  return null;
}

/**
 * Extracts the first usable WhatsApp phone number from a free-text contact string
 * (e.g., "info@firm.com · +91 98765 43210 · 0731-2555555").
 */
export function extractWhatsAppPhoneFromText(text?: string | null): string | null {
  if (!text) return null;
  const parts = text.split(/[·,;|\n]+/).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.includes('@')) continue;
    const normalized = normalizeWhatsAppPhone(part);
    if (normalized) return normalized;
  }
  return null;
}

function resolveBrainEntry(product?: ProductOpportunityName | string | null): ProductBrainEntry | null {
  const key = (product || '').toLowerCase();
  if (key.includes('doctor') || key.includes('clinic')) return PRODUCT_BRAIN['doctor-diary'];
  if (key.includes('taxo') || key.includes('chartered') || /\bca\b/.test(key) || key.includes('audit') || key.includes('gst')) return PRODUCT_BRAIN['taxobrain'];
  if (key.includes('eudr') || key.includes('export') || key.includes('coffee') || key.includes('cocoa') || key.includes('timber')) return PRODUCT_BRAIN['eudr-compliance'];
  if (key.includes('invest') || key.includes('angel') || key.includes('vc')) return PRODUCT_BRAIN['investor'];
  return null;
}

export function buildWaMeUrl(phone: string | null, message: string): string | null {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

/**
 * Generates 4 ready-to-send 1-Tap Preset WhatsApp messages (₹0 cost, zero Meta API required).
 * Every claim stays strictly grounded in PRODUCT_BRAIN.
 */
export function buildWhatsAppPresets(params: {
  fullName: string;
  companyName?: string | null;
  phone?: string | null;
  product?: ProductOpportunityName | string | null;
  bookingUrl?: string | null;
}): WhatsAppPresetOption[] {
  const firstName = getSalutationFirstName(params.fullName) || 'there';
  const company = params.companyName?.trim() || 'your team';
  const brain = resolveBrainEntry(params.product);
  const bookingLine = params.bookingUrl?.trim()
    ? `\n\nPick a 15-min slot here: ${params.bookingUrl.trim()}`
    : `\n\nWould a quick 10-min walkthrough this week work?`;

  let opening = '';
  let followup = '';
  let pricingSummary = '';

  if (brain && brain.id === 'doctor-diary') {
    opening =
      `Hi ${firstName}, Chetan from NatureXpress here.\n\n` +
      `We help clinics like ${company} launch their own branded patient booking app (0% commission), live waiting-room TV queue, QR print kit & automated follow-ups.\n\n` +
      `Can I share a 2-min live preview link (${brain.domain})?`;
    followup =
      `Hi ${firstName}, just checking in on our note for ${company}. ` +
      `Happy to send a quick preview of how a branded Doctor Diary setup looks with your clinic name & QR standee — reply "yes" and I'll share it here.`;
    pricingSummary =
      `Hi ${firstName}, here's the quick Doctor Diary summary for ${company}:\n` +
      `• Own branded booking app/PWA (0% commission)\n` +
      `• Live TV queue + QR kit + prescriptions & Razorpay billing\n` +
      `• ${brain.recommended_pricing}` +
      bookingLine;
  } else if (brain && brain.id === 'eudr-compliance') {
    opening =
      `Hi ${firstName}, Chetan from NatureXpress here.\n\n` +
      `With EUDR compliance deadlines active for EU-bound supply chains, we help exporters like ${company} generate Sentinel-2/SAR farm deforestation checks and shareable EU Buyer Compliance Passports (XML/GeoJSON + 5-yr audit vault).\n\n` +
      `Should I share a sample Buyer Passport link?`;
    followup =
      `Hi ${firstName}, quick follow-up for ${company} — if your team exports coffee, cocoa, timber, rubber, spices or agri commodities to the EU, we can run a sample polygon deforestation check on 1 plot so you can see the output firsthand. Interested?`;
    pricingSummary =
      `Hi ${firstName}, quick EUDR Compliance overview for ${company}:\n` +
      `• Sentinel-2 + SAR baseline checks & farm polygon registry\n` +
      `• Shareable EU Buyer Passport, PDF dossier & DDS XML/GeoJSON\n` +
      `• ${brain.recommended_pricing}` +
      bookingLine;
  } else if (brain && brain.id === 'taxobrain') {
    opening =
      `Hi ${firstName}, Chetan from NatureXpress here.\n\n` +
      `We build a firm-branded CA Practice OS & client app (TaxoBrain) for firms like ${company} — GST/2B reconciliations, Tax Audit 3CD, Bank Audit, Tally connector, and a Pay-to-Release vault so deliverables stay locked until fees clear.\n\n` +
      `Can I share a quick 2-min walkthrough link?`;
    followup =
      `Hi ${firstName}, gentle follow-up for ${company}. ` +
      `Many managing partners use TaxoBrain to cut client chasing on WhatsApp and speed up fee realization under their own firm brand. Want me to drop a quick demo link?`;
    pricingSummary =
      `Hi ${firstName}, quick TaxoBrain summary for ${company}:\n` +
      `• Dedicated firm-branded portal & client PWA (isolated data)\n` +
      `• GST 2B recon, 3CD, Bank Audit, Tally connector & Pay-to-Release\n` +
      `• ${brain.recommended_pricing}` +
      bookingLine;
  } else {
    opening =
      `Hi ${firstName}, Chetan from NatureXpress here.\n\n` +
      `We build dedicated vertical software across CA practices (TaxoBrain), clinics (Doctor Diary), and EU commodity compliance (EUDR). Open to a brief note on whether any of these overlap with ${company}?`;
    followup =
      `Hi ${firstName}, light follow-up for ${company} — let me know if any of our verticals are relevant right now, otherwise no worries.`;
    pricingSummary =
      `Hi ${firstName}, happy to share the exact scope and pricing once I confirm which workflow fits ${company} best.` +
      bookingLine;
  }

  const demoLink = brain
    ? `Hi ${firstName}, here's the quick demo link for ${brain.name}: https://${brain.domain}${bookingLine}`
    : `Hi ${firstName}, here's our overview: https://naturexpress.in${bookingLine}`;

  const phone = params.phone || null;
  const options: Array<{ kind: WhatsAppPresetKind; label: string; message: string }> = [
    { kind: 'opening', label: 'Opening Pitch', message: opening },
    { kind: 'followup', label: 'Follow-up', message: followup },
    { kind: 'demo_link', label: 'Demo Link', message: demoLink },
    { kind: 'pricing_summary', label: 'Pricing Summary', message: pricingSummary },
  ];

  return options.map((o) => ({
    ...o,
    url: buildWaMeUrl(phone, o.message),
  }));
}
