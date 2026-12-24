import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runReplyAgent } from '@/lib/ai/reply-agent';

const chatRequestSchema = z.object({
  product: z.enum(['Doctor Diary', 'TaxoBrain', 'EUDR Compliance']),
  message: z.string().min(1).max(1500),
  visitor_name: z.string().max(120).optional(),
  visitor_email: z.string().email().optional(),
  visitor_phone: z.string().max(25).optional(),
});

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * POST /api/public/chat
 * Lightweight website chat endpoint for doctor., ca., and eudr.naturexpress.in.
 * Strictly grounded in PRODUCT_BRAIN guardrails with Cal.com demo booking links.
 */
export async function POST(req: NextRequest) {
  const parsed = chatRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid chat payload', details: parsed.error.flatten() },
      { status: 400, headers: CORS_HEADERS },
    );
  }

  const { product, message, visitor_name } = parsed.data;
  const reply = await runReplyAgent({
    incomingMessage: message,
    senderName: visitor_name?.trim() || 'there',
    product,
    bookingUrl: process.env.CALCOM_BOOKING_URL?.trim() || null,
    mode: 'SAFE_AUTO_REPLY',
  });

  return NextResponse.json(
    {
      reply: reply.draft_reply,
      intent: reply.intent,
      booking_url: process.env.CALCOM_BOOKING_URL?.trim() || null,
      needs_human_followup: reply.decision === 'approval_required',
    },
    { status: 200, headers: CORS_HEADERS },
  );
}
