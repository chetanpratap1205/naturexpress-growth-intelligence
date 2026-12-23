#!/usr/bin/env node
/**
 * NatureXpress Free Lead Collector (₹0, Zero API Keys, Zero LinkedIn Scraping)
 *
 * Queries OpenStreetMap Nominatim + Overpass API for real public businesses,
 * optionally visits their official public website (/ and /contact) to extract
 * public email & office phone, and outputs a CSV ready for:
 *   Target Account Discovery -> Import CSV (Free)
 *
 * Usage:
 *   node scripts/collect-free-leads.mjs --vertical taxobrain --city "Indore, India" --limit 50 --enrich
 *   node scripts/collect-free-leads.mjs --vertical doctor-diary --city "Indore, India" --limit 50
 *   node scripts/collect-free-leads.mjs --vertical eudr --city "Kochi, India" --limit 40
 */

import fs from 'node:fs';
import path from 'node:path';

const USER_AGENT = 'NatureXpress-Free-Lead-Collector/1.0 (compliant-public-directory)';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

function parseArgs(argv) {
  const args = {
    vertical: 'taxobrain',
    city: 'Indore, India',
    limit: 50,
    enrich: false,
    out: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--vertical' && argv[i + 1]) args.vertical = argv[++i];
    else if (a === '--city' && argv[i + 1]) args.city = argv[++i];
    else if (a === '--limit' && argv[i + 1]) args.limit = Math.max(1, Math.min(200, Number(argv[++i]) || 50));
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (a === '--enrich') args.enrich = true;
  }
  return args;
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  const isSafePhone = /^\+[\d\s\-()]{7,20}$/.test(s.trim());
  const safe = !isSafePhone && /^[=+\-@\t\r]/.test(s.trimStart()) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function buildOverpassQuery(vertical, bbox, limit) {
  const v = vertical.toLowerCase();
  const clauses = [];
  if (v === 'taxobrain' || v === 'ca') {
    clauses.push(`nwr["office"="accountant"](${bbox});`);
    clauses.push(`nwr["office"="tax_advisor"](${bbox});`);
    clauses.push(`nwr["name"~"(chartered accountant|tax consultant|tax advisor|audit firm|accountants|^CA | CA |^C[.]A[.] | C[.]A[.] )",i](${bbox});`);
  } else if (v === 'doctor-diary' || v === 'clinic' || v === 'doctor') {
    clauses.push(`nwr["amenity"="clinic"](${bbox});`);
    clauses.push(`nwr["amenity"="doctors"](${bbox});`);
    clauses.push(`nwr["amenity"="hospital"](${bbox});`);
    clauses.push(`nwr["amenity"="dentist"](${bbox});`);
  } else if (v === 'eudr' || v === 'export') {
    clauses.push(`nwr["office"~"company|export|trade|agro",i]["name"~"(export|agro|agri|coffee|cocoa|timber|wood|spice|soy|rubber|commodit|impex)",i](${bbox});`);
  } else {
    clauses.push(`nwr["office"="company"](${bbox});`);
  }
  return `[out:json][timeout:25];(\n${clauses.join('\n')}\n);out tags center ${Math.min(limit * 4, 300)};`;
}

async function fetchJson(url, init = {}, timeoutMs = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function enrichWebsite(rawUrl) {
  const withProto = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  let u;
  try {
    u = new URL(withProto);
  } catch {
    return { email: '', phone: '' };
  }
  if (u.hostname.includes('linkedin.com')) return { email: '', phone: '' };

  const urls = [u.toString(), `${u.origin}/contact`];
  const emails = new Set();
  const phones = new Set();

  for (const page of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(page, {
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const html = (await res.text()).slice(0, 200_000);
      for (const m of html.matchAll(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi)) {
        emails.add(m[1].toLowerCase());
      }
      for (const m of html.matchAll(/\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g)) {
        const e = m[1].toLowerCase();
        if (!/\.(png|jpg|jpeg|svg|webp|css|js)$/i.test(e) && !/example\.com|sentry\.io|wixpress\.com/i.test(e)) {
          emails.add(e);
        }
      }
      for (const m of html.matchAll(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g)) {
        phones.add(m[0].trim());
      }
    } catch {
      // ignore unreachable sites
    } finally {
      clearTimeout(timer);
    }
    if (emails.size > 0 && phones.size > 0) break;
  }

  return {
    email: Array.from(emails)[0] || '',
    phone: Array.from(phones)[0] || '',
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(`Searching OpenStreetMap for vertical="${args.vertical}" in "${args.city}" (limit=${args.limit})...`);

  const geoUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(args.city)}`;
  const geo = await fetchJson(geoUrl, { headers: { 'User-Agent': USER_AGENT } }, 10_000);
  if (!geo?.length || !geo[0].boundingbox) {
    console.error(`Could not locate "${args.city}" on OpenStreetMap.`);
    process.exit(1);
  }

  const [s, n, w, e] = geo[0].boundingbox.map(Number);
  const bbox = `${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)}`;
  const query = buildOverpassQuery(args.vertical, bbox, args.limit);

  let data = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      data = await fetchJson(
        endpoint,
        {
          method: 'POST',
          headers: {
            'User-Agent': USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: `data=${encodeURIComponent(query)}`,
        },
        25_000,
      );
      break;
    } catch (err) {
      console.warn(`Mirror ${endpoint} failed (${err.message}), trying next...`);
    }
  }

  if (!data) {
    console.error('All Overpass API mirrors are currently busy. Try again shortly.');
    process.exit(1);
  }

  const seen = new Set();
  const rows = [];
  for (const el of data.elements || []) {
    const tags = el.tags || {};
    const name = (tags.name || tags['name:en'] || '').trim();
    if (name.length < 2) continue;
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const website = (tags.website || tags['contact:website'] || tags.url || '').trim();
    let email = (tags.email || tags['contact:email'] || '').trim();
    let phone = (tags.phone || tags['contact:phone'] || '').trim();

    if (args.enrich && website && (!email || !phone)) {
      const extra = await enrichWebsite(website);
      if (!email) email = extra.email;
      if (!phone) phone = extra.phone;
    }

    const address = [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'], tags['addr:city'], tags['addr:postcode']]
      .filter(Boolean)
      .join(', ');

    rows.push({
      company_name: name,
      website,
      email,
      phone,
      source_url: `https://www.openstreetmap.org/${el.type}/${el.id}`,
      source_type: 'public_directory',
      notes: [tags.office || tags.amenity, address].filter(Boolean).join(' - '),
    });

    if (rows.length >= args.limit) break;
  }

  const slugCity = args.city.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const outPath = args.out || path.join(process.cwd(), `leads-${args.vertical}-${slugCity}.csv`);
  const headers = ['company_name', 'website', 'email', 'phone', 'source_url', 'source_type', 'notes'];
  const csvLines = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => csvCell(r[h])).join(',')),
  ];

  fs.writeFileSync(outPath, csvLines.join('\n'), 'utf8');
  console.log(`Saved ${rows.length} free public lead(s) to ${outPath}`);
  console.log('Next step: Open Target Discovery in the app -> click "Import CSV (Free)" -> upload this file.');
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
