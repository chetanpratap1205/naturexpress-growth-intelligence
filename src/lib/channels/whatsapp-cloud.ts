import crypto from 'node:crypto';
import { normalizeWhatsAppPhone } from '@/lib/channels/whatsapp-presets';

const META_GRAPH_VERSION = 'v21.0';

export interface WhatsAppSendResult {
  ok: boolean;
  message_id: string | null;
  status: number;
  error: string | null;
  skipped_unconfigured?: boolean;
}

export function isWhatsAppCloudConfigured(): boolean {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
      process.env.WHATSAPP_PHONE_NUMBER_ID?.trim(),
  );
}

/**
 * Verifies Meta X-Hub-Signature-256 webhook header using WHATSAPP_APP_SECRET.
 */
export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret) return false;
  if (!signatureHeader.startsWith('sha256=')) return false;

  const expected =
    'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(signatureHeader);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Sends a free-form text message inside an open 24-hour customer care window.
 * Zero BSP markup — direct Meta Graph API.
 */
export async function sendWhatsAppCloudText(params: {
  to: string;
  body: string;
}): Promise<WhatsAppSendResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token || !phoneNumberId) {
    return {
      ok: false,
      message_id: null,
      status: 503,
      error: 'WhatsApp Cloud API credentials are not configured yet. Use 1-Tap Preset WhatsApp instead.',
      skipped_unconfigured: true,
    };
  }

  const normalizedTo = normalizeWhatsAppPhone(params.to);
  if (!normalizedTo) {
    return { ok: false, message_id: null, status: 400, error: 'Invalid recipient phone number.' };
  }

  const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${phoneNumberId}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: normalizedTo,
        type: 'text',
        text: { preview_url: true, body: params.body.slice(0, 4096) },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        message_id: null,
        status: res.status,
        error: data.error?.message || `Meta Graph HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      message_id: data.messages?.[0]?.id || null,
      status: res.status,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      message_id: null,
      status: 500,
      error: err instanceof Error ? err.message : 'Network error calling Meta Graph API',
    };
  }
}

/**
 * Sends a pre-approved Meta template message (required to initiate conversations outside 24h window).
 */
export async function sendWhatsAppCloudTemplate(params: {
  to: string;
  templateName: string;
  languageCode?: string;
  bodyParameters?: string[];
}): Promise<WhatsAppSendResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token || !phoneNumberId) {
    return {
      ok: false,
      message_id: null,
      status: 503,
      error: 'WhatsApp Cloud API credentials are not configured yet.',
      skipped_unconfigured: true,
    };
  }

  const normalizedTo = normalizeWhatsAppPhone(params.to);
  if (!normalizedTo) {
    return { ok: false, message_id: null, status: 400, error: 'Invalid recipient phone number.' };
  }

  const components =
    params.bodyParameters && params.bodyParameters.length > 0
      ? [
          {
            type: 'body',
            parameters: params.bodyParameters.map((text) => ({ type: 'text', text })),
          },
        ]
      : undefined;

  const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${phoneNumberId}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: normalizedTo,
        type: 'template',
        template: {
          name: params.templateName,
          language: { code: params.languageCode || 'en' },
          components,
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        message_id: null,
        status: res.status,
        error: data.error?.message || `Meta Graph HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      message_id: data.messages?.[0]?.id || null,
      status: res.status,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      message_id: null,
      status: 500,
      error: err instanceof Error ? err.message : 'Network error calling Meta Graph API',
    };
  }
}
