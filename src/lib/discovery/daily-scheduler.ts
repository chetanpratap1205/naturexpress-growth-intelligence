import type { ProductOpportunityName } from '@/lib/db/types';

export type DiscoveryVertical = 'Doctor Diary' | 'TaxoBrain' | 'EUDR Compliance';

export interface CityQueueEntry {
  vertical: DiscoveryVertical;
  city: string;
  country: string;
  priority: number;
  last_run_at: string | null;
  is_active: boolean;
}

export const DEFAULT_CITY_ROTATION: Array<{
  vertical: DiscoveryVertical;
  city: string;
  country: string;
  priority: number;
}> = [
  // Doctor Diary — strong clinic density on OpenStreetMap across Tier-1 & Tier-2 India
  { vertical: 'Doctor Diary', city: 'Indore', country: 'India', priority: 100 },
  { vertical: 'Doctor Diary', city: 'Pune', country: 'India', priority: 95 },
  { vertical: 'Doctor Diary', city: 'Jaipur', country: 'India', priority: 95 },
  { vertical: 'Doctor Diary', city: 'Ahmedabad', country: 'India', priority: 90 },
  { vertical: 'Doctor Diary', city: 'Bengaluru', country: 'India', priority: 90 },
  { vertical: 'Doctor Diary', city: 'Hyderabad', country: 'India', priority: 85 },
  { vertical: 'Doctor Diary', city: 'Surat', country: 'India', priority: 85 },
  { vertical: 'Doctor Diary', city: 'Bhopal', country: 'India', priority: 80 },
  { vertical: 'Doctor Diary', city: 'Nagpur', country: 'India', priority: 80 },
  { vertical: 'Doctor Diary', city: 'Lucknow', country: 'India', priority: 80 },
  { vertical: 'Doctor Diary', city: 'Chandigarh', country: 'India', priority: 75 },
  { vertical: 'Doctor Diary', city: 'Coimbatore', country: 'India', priority: 75 },

  // TaxoBrain — CA firm hubs across India
  { vertical: 'TaxoBrain', city: 'Indore', country: 'India', priority: 100 },
  { vertical: 'TaxoBrain', city: 'Mumbai', country: 'India', priority: 95 },
  { vertical: 'TaxoBrain', city: 'Ahmedabad', country: 'India', priority: 95 },
  { vertical: 'TaxoBrain', city: 'Pune', country: 'India', priority: 90 },
  { vertical: 'TaxoBrain', city: 'Jaipur', country: 'India', priority: 90 },
  { vertical: 'TaxoBrain', city: 'New Delhi', country: 'India', priority: 85 },
  { vertical: 'TaxoBrain', city: 'Bengaluru', country: 'India', priority: 85 },
  { vertical: 'TaxoBrain', city: 'Surat', country: 'India', priority: 80 },
  { vertical: 'TaxoBrain', city: 'Hyderabad', country: 'India', priority: 80 },
  { vertical: 'TaxoBrain', city: 'Chennai', country: 'India', priority: 75 },
  { vertical: 'TaxoBrain', city: 'Kolkata', country: 'India', priority: 75 },
  { vertical: 'TaxoBrain', city: 'Nagpur', country: 'India', priority: 70 },

  // EUDR Compliance — major coffee, cocoa, spice, timber, agri-export hubs
  { vertical: 'EUDR Compliance', city: 'Kochi', country: 'India', priority: 100 },
  { vertical: 'EUDR Compliance', city: 'Mangaluru', country: 'India', priority: 95 },
  { vertical: 'EUDR Compliance', city: 'Chikkamagaluru', country: 'India', priority: 95 },
  { vertical: 'EUDR Compliance', city: 'Coimbatore', country: 'India', priority: 90 },
  { vertical: 'EUDR Compliance', city: 'Mumbai', country: 'India', priority: 90 },
  { vertical: 'EUDR Compliance', city: 'Bengaluru', country: 'India', priority: 85 },
  { vertical: 'EUDR Compliance', city: 'Chennai', country: 'India', priority: 85 },
  { vertical: 'EUDR Compliance', city: 'Guntur', country: 'India', priority: 80 },
  { vertical: 'EUDR Compliance', city: 'Kottayam', country: 'India', priority: 80 },
  { vertical: 'EUDR Compliance', city: 'Ahmedabad', country: 'India', priority: 75 },
  { vertical: 'EUDR Compliance', city: 'Indore', country: 'India', priority: 75 },
  { vertical: 'EUDR Compliance', city: 'Nashik', country: 'India', priority: 70 },
];

export const VERTICAL_DISCOVERY_DEFAULTS: Record<
  DiscoveryVertical,
  { industry: string; businessType: string; desiredDesignation: string }
> = {
  'Doctor Diary': {
    industry: 'Healthcare & Clinics',
    businessType: 'polyclinic clinic dental hospital',
    desiredDesignation: 'Doctor / Clinic Owner',
  },
  TaxoBrain: {
    industry: 'Chartered Accountancy & Tax',
    businessType: 'chartered accountant tax audit firm',
    desiredDesignation: 'Managing Partner / CA',
  },
  'EUDR Compliance': {
    industry: 'Agri & Commodity Exports',
    businessType: 'coffee cocoa spice timber agri exporter',
    desiredDesignation: 'Export Director / Founder',
  },
};

/**
 * Selects the next city to scrape for a given vertical.
 * Never-run cities always go first (by highest priority), then the oldest-run city
 * (least recently scraped) so coverage rotates fairly across India.
 */
export function pickNextCityForVertical<T extends CityQueueEntry>(
  entries: T[],
  vertical: DiscoveryVertical | ProductOpportunityName,
): T | null {
  const candidates = entries.filter((e) => e.is_active && e.vertical === vertical);
  if (candidates.length === 0) return null;

  return [...candidates].sort((a, b) => {
    if (!a.last_run_at && b.last_run_at) return -1;
    if (a.last_run_at && !b.last_run_at) return 1;
    if (!a.last_run_at && !b.last_run_at) return b.priority - a.priority;
    const diff = Date.parse(a.last_run_at!) - Date.parse(b.last_run_at!);
    if (diff !== 0) return diff;
    return b.priority - a.priority;
  })[0];
}

export function buildDiscoveryQueryString(entry: Pick<CityQueueEntry, 'city' | 'country'>): string {
  return `${entry.city}, ${entry.country}`;
}
