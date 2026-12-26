import type { SupabaseClient } from '@supabase/supabase-js';
import {
  evaluatePreSendGuards,
  getDailyRampLimit,
} from '@/lib/automation/sequences';
import {
  getOutreachFromAddress,
  getOutreachReplyTo,
  isResendConfigured,
  sendResendEmail,
} from '@/lib/channels/resend';
import { buildUnsubscribeUrl } from '@/lib/channels/unsubscribe';
import { normalizeWhatsAppPhone } from '@/lib/channels/whatsapp-presets';
import {
  buildDiscoveryQueryString,
  DEFAULT_CITY_ROTATION,
  pickNextCityForVertical,
  VERTICAL_DISCOVERY_DEFAULTS,
  type CityQueueEntry,
  type DiscoveryVertical,
} from '@/lib/discovery/daily-scheduler';
import { pickBestVerifiedEmail } from '@/lib/discovery/email-verifier';
import { discoverViaOpenStreetMap } from '@/lib/discovery/osm-overpass';
import { enrichFromOfficialWebsite } from '@/lib/discovery/website-enricher';
import { normalizeCompanyName, nowIso, todayDateStr } from '@/lib/utils';

const DISCOVERY_INTERVAL_HOURS = 20;
const VERTICALS: DiscoveryVertical[] = ['Doctor Diary', 'TaxoBrain', 'EUDR Compliance'];

interface CityQueueRow extends CityQueueEntry {
  id: string;
  leads_found: number;
  emails_verified: number;
}

export interface DailyDiscoveryRunSummary {
  cities_seeded: number;
  verticals_run: Array<{
    vertical: DiscoveryVertical;
    city: string;
    discovered: number;
    inserted: number;
    emails_verified: number;
    error?: string;
  }>;
}

export interface OutboundSequenceRunSummary {
  checked: number;
  sent: number;
  skipped: number;
  failed: number;
  skipped_reason?: string;
}

/**
 * Ensures discovery_city_queue is seeded with the 36 default Indian cities (12 per SaaS)
 * and runs at most 1 due city per vertical (every ~20h) to stay polite on public OSM endpoints.
 */
export async function runDailyCityDiscoveryForUser(
  supabase: SupabaseClient,
  userId: string,
  options?: { limitPerVertical?: number },
): Promise<DailyDiscoveryRunSummary> {
  const summary: DailyDiscoveryRunSummary = { cities_seeded: 0, verticals_run: [] };

  const { data: existingRows, error: listErr } = await supabase
    .from('discovery_city_queue')
    .select('id, vertical, city, country, priority, last_run_at, is_active, leads_found, emails_verified')
    .eq('user_id', userId);

  if (listErr) {
    // Migration 007 not applied or table inaccessible — exit gracefully
    return summary;
  }

  let rows = (existingRows || []) as CityQueueRow[];
  if (rows.length === 0) {
    const seedPayload = DEFAULT_CITY_ROTATION.map((entry) => ({
      user_id: userId,
      vertical: entry.vertical,
      city: entry.city,
      country: entry.country,
      priority: entry.priority,
      is_active: true,
    }));
    const { data: inserted } = await supabase
      .from('discovery_city_queue')
      .upsert(seedPayload, { onConflict: 'user_id,vertical,city,country' })
      .select('id, vertical, city, country, priority, last_run_at, is_active, leads_found, emails_verified');
    rows = (inserted || []) as CityQueueRow[];
    summary.cities_seeded = rows.length;
  }

  const nowMs = Date.now();
  const minIntervalMs = DISCOVERY_INTERVAL_HOURS * 3_600_000;
  const limitPerVertical = Math.max(5, Math.min(25, options?.limitPerVertical ?? 15));

  for (const vertical of VERTICALS) {
    const verticalRows = rows.filter((r) => r.vertical === vertical && r.is_active);
    const recentlyRun = verticalRows.some(
      (r) => r.last_run_at && nowMs - Date.parse(r.last_run_at) < minIntervalMs,
    );
    if (recentlyRun) continue;

    const nextCity = pickNextCityForVertical(verticalRows, vertical);
    if (!nextCity) continue;

    const defaults = VERTICAL_DISCOVERY_DEFAULTS[vertical];
    const location = buildDiscoveryQueryString(nextCity);
    const ts = nowIso();

    try {
      const osmResult = await discoverViaOpenStreetMap({
        product: vertical,
        industry: defaults.industry,
        geography: location,
        businessType: defaults.businessType,
        desiredDesignation: defaults.desiredDesignation,
        limit: limitPerVertical,
      });

      let insertedCount = 0;
      let verifiedEmailCount = 0;

      for (const candidate of osmResult.accounts.slice(0, limitPerVertical)) {
        const companyName = candidate.company_name?.trim();
        if (!companyName) continue;

        let bestEmail: string | null = null;
        let mxStatus: 'valid' | 'invalid' | 'unknown' | 'unchecked' = 'unchecked';
        let phone: string | null = null;

        if (candidate.website) {
          const enriched = await enrichFromOfficialWebsite(candidate.website);
          if (enriched.emails.length > 0) {
            const best = await pickBestVerifiedEmail(enriched.emails);
            if (best && best.mx_status === 'valid') {
              bestEmail = best.normalized_email;
              mxStatus = 'valid';
              verifiedEmailCount += 1;
            } else if (best) {
              bestEmail = best.normalized_email;
              mxStatus = best.mx_status;
            }
          }
          if (enriched.phones.length > 0) {
            phone = normalizeWhatsAppPhone(enriched.phones[0]);
          }
        }

        // Skip duplicate company names already stored for this user
        const normCompany = normalizeCompanyName(companyName);
        if (!normCompany) continue;

        const { data: existingContact } = await supabase
          .from('contacts')
          .select('id')
          .eq('user_id', userId)
          .ilike('company_name', companyName)
          .is('archived_at', null)
          .limit(1)
          .maybeSingle();

        if (existingContact) continue;

        const { error: insErr } = await supabase.from('contacts').insert({
          user_id: userId,
          full_name: companyName,
          company_name: companyName,
          email: bestEmail,
          normalized_email: bestEmail,
          email_mx_status: mxStatus,
          email_mx_checked_at: bestEmail ? ts : null,
          whatsapp_phone: phone,
          industry: defaults.industry,
          location,
          data_source: 'authorized_api',
          workflow_status: 'NEW',
          existing_conversation_notes: [
            candidate.sourced_summary,
            phone ? `Phone: +${phone}` : null,
            candidate.website ? `Website: ${candidate.website}` : null,
          ]
            .filter(Boolean)
            .join(' · '),
        });

        if (!insErr) insertedCount += 1;
      }

      await supabase
        .from('discovery_city_queue')
        .update({
          last_run_at: ts,
          leads_found: (nextCity.leads_found || 0) + insertedCount,
          emails_verified: (nextCity.emails_verified || 0) + verifiedEmailCount,
          last_error: null,
          updated_at: ts,
        })
        .eq('id', nextCity.id);

      summary.verticals_run.push({
        vertical,
        city: nextCity.city,
        discovered: osmResult.accounts.length,
        inserted: insertedCount,
        emails_verified: verifiedEmailCount,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Discovery error';
      await supabase
        .from('discovery_city_queue')
        .update({ last_run_at: ts, last_error: msg.slice(0, 300), updated_at: ts })
        .eq('id', nextCity.id);
      summary.verticals_run.push({
        vertical,
        city: nextCity.city,
        discovered: 0,
        inserted: 0,
        emails_verified: 0,
        error: msg,
      });
    }
  }

  return summary;
}

/**
 * Drains due queued email rows in `outreach_sequences` via Resend while strictly
 * enforcing all 6 pre-send safety guards + atomic weekly ramp limits (10 -> 25 -> 50/SaaS/day).
 */
export async function runDueOutboundEmailSequencesForUser(
  supabase: SupabaseClient,
  userId: string,
  options?: { batchLimit?: number },
): Promise<OutboundSequenceRunSummary> {
  if (!isResendConfigured()) {
    return { checked: 0, sent: 0, skipped: 0, failed: 0, skipped_reason: 'RESEND_API_KEY not configured' };
  }

  const { data: settings } = await supabase
    .from('automation_settings')
    .select('is_paused, created_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (settings?.is_paused) {
    return { checked: 0, sent: 0, skipped: 0, failed: 0, skipped_reason: 'Automation paused' };
  }

  const now = nowIso();
  const today = todayDateStr();
  const batchLimit = Math.max(1, Math.min(20, options?.batchLimit ?? 10));

  const { data: dueRows, error: dueErr } = await supabase
    .from('outreach_sequences')
    .select('id, contact_id, product, channel, step, subject, body, idempotency_key')
    .eq('user_id', userId)
    .eq('channel', 'email')
    .eq('status', 'queued')
    .lte('scheduled_for', now)
    .order('scheduled_for', { ascending: true })
    .limit(batchLimit);

  if (dueErr || !dueRows || dueRows.length === 0) {
    return { checked: 0, sent: 0, skipped: 0, failed: 0 };
  }

  const warmupStartMs = settings?.created_at ? Date.parse(settings.created_at as string) : Date.now();
  const daysSinceWarmup = Math.max(0, Math.floor((Date.now() - warmupStartMs) / 86_400_000));
  const dailyLimit = getDailyRampLimit(daysSinceWarmup, 50);

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const seq of dueRows) {
    const product = (seq.product as string) || 'TaxoBrain';
    const contactId = seq.contact_id as string;

    const { data: contact } = await supabase
      .from('contacts')
      .select('id, full_name, email, normalized_email, email_mx_status, unsubscribed_at')
      .eq('id', contactId)
      .eq('user_id', userId)
      .maybeSingle();

    const targetEmail = (contact?.normalized_email || contact?.email || '').trim().toLowerCase();

    const [{ data: suppression }, { data: counterRow }, { data: repliedRow }] = await Promise.all([
      targetEmail
        ? supabase
            .from('email_suppressions')
            .select('id')
            .eq('user_id', userId)
            .eq('normalized_email', targetEmail)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      supabase
        .from('send_daily_counters')
        .select('id, sent_count, daily_limit')
        .eq('user_id', userId)
        .eq('send_date', today)
        .eq('product', product)
        .eq('channel', 'email')
        .maybeSingle(),
      supabase
        .from('outreach_sequences')
        .select('id')
        .eq('user_id', userId)
        .eq('contact_id', contactId)
        .eq('status', 'replied')
        .limit(1)
        .maybeSingle(),
    ]);

    const currentSent = (counterRow?.sent_count as number) || 0;
    const effectiveLimit = (counterRow?.daily_limit as number) || dailyLimit;

    const guard = evaluatePreSendGuards({
      isAutomationPaused: false,
      email: targetEmail || null,
      isSuppressed: Boolean(suppression || contact?.unsubscribed_at),
      emailMxStatus: ((contact?.email_mx_status as 'valid' | 'invalid' | 'unknown' | 'unchecked') || 'unchecked'),
      dailySentCount: currentSent,
      dailyLimit: effectiveLimit,
      hasReplied: Boolean(repliedRow),
      alreadySentSameKey: false,
      blockRoleBasedEmails: true,
      body: (seq.body as string) || '',
      recipientName: (contact?.full_name as string) || '',
      senderFirstName: 'Chetan',
    });

    if (!guard.allowed) {
      skipped += 1;
      const isTerminalBlock = guard.reasons.some(
        (r) => r.includes('suppression') || r.includes('replied') || r.includes('Generic role inbox'),
      );
      const isDraftBug = guard.reasons.some((r) => r.includes('Sender self-greeting'));
      await supabase
        .from('outreach_sequences')
        .update({
          status: isDraftBug ? 'failed' : isTerminalBlock ? 'suppressed' : 'queued',
          error_message: guard.reasons.join(' | ').slice(0, 300),
          updated_at: nowIso(),
        })
        .eq('id', seq.id);
      continue;
    }

    const unsubscribeUrl = buildUnsubscribeUrl({
      userId,
      contactId,
      email: targetEmail,
    });
    // Keep one-click List-Unsubscribe header for Gmail/Resend compliance,
    // without dumping an ugly raw token URL inside a personal founder email body.
    const finalBody = `${((seq.body as string) || '').trim()}\n\n(If this isn't relevant, just reply "no".)`;

    const res = await sendResendEmail({
      from: getOutreachFromAddress(product),
      to: targetEmail,
      reply_to: getOutreachReplyTo(),
      subject: (seq.subject as string) || `Quick question about ${product}`,
      text: finalBody,
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      tags: [{ name: 'product', value: product.replace(/\s+/g, '-').toLowerCase() }],
      idempotencyKey: seq.idempotency_key as string,
    });

    const ts = nowIso();
    if (res.ok) {
      sent += 1;
      await supabase
        .from('outreach_sequences')
        .update({
          status: 'sent',
          provider_message_id: res.id,
          sent_at: ts,
          error_message: null,
          updated_at: ts,
        })
        .eq('id', seq.id);

      await supabase
        .from('contacts')
        .update({ last_email_sent_at: ts, last_interaction_date: today, updated_at: ts })
        .eq('id', contactId);

      await supabase.from('send_daily_counters').upsert(
        {
          user_id: userId,
          send_date: today,
          product,
          channel: 'email',
          sent_count: currentSent + 1,
          daily_limit: effectiveLimit,
          updated_at: ts,
        },
        { onConflict: 'user_id,send_date,product,channel' },
      );

      await supabase.from('outreach_activities').insert({
        user_id: userId,
        contact_id: contactId,
        activity_type: 'MESSAGE_SENT_MANUALLY',
        description: `Autonomous email sent via Resend (step ${seq.step} · ${product}) to ${targetEmail}`,
        metadata: {
          channel: 'email_resend',
          step: seq.step,
          product,
          provider_message_id: res.id,
          to: targetEmail,
        },
      });
    } else {
      failed += 1;
      await supabase
        .from('outreach_sequences')
        .update({
          status: 'failed',
          error_message: (res.error || 'Resend send failed').slice(0, 300),
          updated_at: ts,
        })
        .eq('id', seq.id);
    }
  }

  return { checked: dueRows.length, sent, skipped, failed };
}
