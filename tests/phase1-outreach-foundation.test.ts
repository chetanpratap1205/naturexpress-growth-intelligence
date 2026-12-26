import { describe, expect, it } from 'vitest';
import { classifyReplyIntentDeterministic, stripQuotedEmailReply } from '@/lib/ai/reply-agent';
import { evaluatePreSendGuards, hasSenderSelfGreeting } from '@/lib/automation/sequences';
import {
  buildWhatsAppPresets,
  extractWhatsAppPhoneFromText,
  normalizeWhatsAppPhone,
} from '@/lib/channels/whatsapp-presets';
import {
  buildDiscoveryQueryString,
  DEFAULT_CITY_ROTATION,
  pickNextCityForVertical,
  type CityQueueEntry,
} from '@/lib/discovery/daily-scheduler';
import {
  pickBestVerifiedEmail,
  verifyEmailMx,
  type MxResolverFn,
} from '@/lib/discovery/email-verifier';

const mockMxOk: MxResolverFn = async () => [{ exchange: 'mx1.hostinger.com', priority: 5 }];
const mockMxEmpty: MxResolverFn = async () => [];
const mockMxNxdomain: MxResolverFn = async () => {
  const err = new Error('queryMx ENOTFOUND') as Error & { code: string };
  err.code = 'ENOTFOUND';
  throw err;
};
const mockMxTimeout: MxResolverFn = async () => {
  throw new Error('MX lookup timeout');
};

describe('Phase 1: Free DNS MX Email Verifier', () => {
  it('validates active business email and scores named address higher than role email', async () => {
    const named = await verifyEmailMx('dr.sharma@cityclinic.in', { resolver: mockMxOk });
    const role = await verifyEmailMx('info@cityclinic.in', { resolver: mockMxOk });

    expect(named.mx_status).toBe('valid');
    expect(named.is_role_based).toBe(false);
    expect(named.quality_score).toBe(90);

    expect(role.mx_status).toBe('valid');
    expect(role.is_role_based).toBe(true);
    expect(role.quality_score).toBe(70);
    expect(named.quality_score).toBeGreaterThan(role.quality_score);
  });

  it('rejects malformed, disposable, noise, and noreply emails without DNS lookup', async () => {
    const badSyntax = await verifyEmailMx('not-an-email', { resolver: mockMxOk });
    const disposable = await verifyEmailMx('test@mailinator.com', { resolver: mockMxOk });
    const noise = await verifyEmailMx('user@wixpress.com', { resolver: mockMxOk });
    const noreply = await verifyEmailMx('noreply@company.in', { resolver: mockMxOk });

    expect(badSyntax.mx_status).toBe('invalid');
    expect(disposable.is_disposable).toBe(true);
    expect(disposable.mx_status).toBe('invalid');
    expect(noise.mx_status).toBe('invalid');
    expect(noreply.mx_status).toBe('invalid');
  });

  it('marks ENOTFOUND and empty MX domains as invalid, timeouts as unknown', async () => {
    const empty = await verifyEmailMx('hello@dead.in', { resolver: mockMxEmpty });
    const nx = await verifyEmailMx('hello@missing.in', { resolver: mockMxNxdomain });
    const timeout = await verifyEmailMx('hello@slow.in', { resolver: mockMxTimeout });

    expect(empty.mx_status).toBe('invalid');
    expect(nx.mx_status).toBe('invalid');
    expect(timeout.mx_status).toBe('unknown');
  });

  it('picks best verified email from multiple website candidates', async () => {
    const best = await pickBestVerifiedEmail(
      ['info@firm.in', 'bad-email', 'partner@firm.in', 'noreply@firm.in'],
      mockMxOk,
    );
    expect(best?.normalized_email).toBe('partner@firm.in');
    expect(best?.mx_status).toBe('valid');
  });
});

describe('Phase 1: 1-Tap Preset WhatsApp (₹0 Day 1)', () => {
  it('normalizes Indian and international phone numbers accurately', () => {
    expect(normalizeWhatsAppPhone('98765 43210')).toBe('919876543210');
    expect(normalizeWhatsAppPhone('09876543210')).toBe('919876543210');
    expect(normalizeWhatsAppPhone('+91 98765-43210')).toBe('919876543210');
    expect(normalizeWhatsAppPhone('+44 7700 900077')).toBe('447700900077');
    expect(normalizeWhatsAppPhone('12345')).toBeNull();
    expect(normalizeWhatsAppPhone('info@company.com')).toBeNull();
  });

  it('extracts usable phone from mixed public contact strings', () => {
    expect(extractWhatsAppPhoneFromText('info@clinic.in · +91 98260 12345')).toBe('919826012345');
    expect(extractWhatsAppPhoneFromText('only@email.com')).toBeNull();
  });

  it('builds grounded wa.me preset links for all three SaaS products', () => {
    const doctor = buildWhatsAppPresets({
      fullName: 'Dr. Ramesh Gupta',
      companyName: 'Gupta Clinic',
      phone: '9826012345',
      product: 'Doctor Diary',
      bookingUrl: 'https://cal.com/chetan/demo',
    });
    expect(doctor).toHaveLength(4);
    expect(doctor[0].url).toContain('https://wa.me/919826012345?text=');
    expect(doctor[0].message).toContain('0% commission');
    expect(doctor[2].message).toContain('https://cal.com/chetan/demo');

    const taxo = buildWhatsAppPresets({
      fullName: 'CA Neha Jain',
      companyName: 'Jain & Associates',
      phone: null,
      product: 'TaxoBrain',
    });
    expect(taxo[0].url).toBeNull();
    expect(taxo[0].message).toContain('TaxoBrain');

    const eudr = buildWhatsAppPresets({
      fullName: 'Arjun Nair',
      companyName: 'Malabar Coffee Exports',
      phone: '+91 94470 11223',
      product: 'EUDR Compliance',
    });
    expect(eudr[0].url).toContain('https://wa.me/919447011223?text=');
    expect(eudr[0].message).toContain('Buyer Compliance Passports');
  });
});

describe('Phase 2: Daily City Rotation Scheduler', () => {
  it('seeds 12 cities for each of the 3 SaaS verticals with no duplicates', () => {
    const verticals = ['Doctor Diary', 'TaxoBrain', 'EUDR Compliance'] as const;
    for (const v of verticals) {
      const list = DEFAULT_CITY_ROTATION.filter((c) => c.vertical === v);
      expect(list.length).toBe(12);
      const uniqueCities = new Set(list.map((c) => c.city.toLowerCase()));
      expect(uniqueCities.size).toBe(list.length);
    }
  });

  it('picks never-run highest-priority city first, then oldest-run city', () => {
    const queue: CityQueueEntry[] = [
      { vertical: 'TaxoBrain', city: 'Mumbai', country: 'India', priority: 95, last_run_at: '2026-12-20T00:00:00Z', is_active: true },
      { vertical: 'TaxoBrain', city: 'Indore', country: 'India', priority: 100, last_run_at: null, is_active: true },
      { vertical: 'TaxoBrain', city: 'Pune', country: 'India', priority: 90, last_run_at: '2026-12-18T00:00:00Z', is_active: true },
      { vertical: 'TaxoBrain', city: 'Disabled', country: 'India', priority: 999, last_run_at: null, is_active: false },
    ];

    const first = pickNextCityForVertical(queue, 'TaxoBrain');
    expect(first?.city).toBe('Indore');
    expect(buildDiscoveryQueryString(first!)).toBe('Indore, India');

    queue[1].last_run_at = '2026-12-23T00:00:00Z';
    const second = pickNextCityForVertical(queue, 'TaxoBrain');
    expect(second?.city).toBe('Pune');
  });
});

describe('Inbound Reply Agent: Quoted Footer Protection', () => {
  it('ignores "stop emailing" and "unsubscribe" inside quoted Gmail/Outlook threads', () => {
    const gmailReply = [
      'Dear Sir, Please inform how this will be working. What is the cost of operation?',
      'With regards, John P John',
      '',
      'On Wed, Dec 24, 2026 at 2:20 PM Chetan Pratap <eudr@mail.naturexpress.in> wrote:',
      '> Reply "stop emailing" or click Unsubscribe to opt out.',
    ].join('\n');

    expect(stripQuotedEmailReply(gmailReply)).toContain('cost of operation');
    expect(stripQuotedEmailReply(gmailReply).toLowerCase()).not.toContain('unsubscribe');
    expect(classifyReplyIntentDeterministic(gmailReply).intent).toBe('pricing_question');

    const outlookReply = [
      'Interested, can we schedule a demo tomorrow?',
      '',
      '-----Original Message-----',
      'From: Chetan Pratap',
      'Sent: Wednesday, December 24, 2026 2:20 PM',
      'To unsubscribe or stop emailing, reply STOP.',
    ].join('\n');

    expect(classifyReplyIntentDeterministic(outlookReply).intent).toBe('interested_demo');
  });

  it('still suppresses genuine unsubscribe requests in the fresh reply body', () => {
    const genuine = 'Please unsubscribe me and remove me from your list.\n\nOn Wed, Dec 24 wrote:\n> Hello';
    expect(classifyReplyIntentDeterministic(genuine).intent).toBe('unsubscribe_or_stop');
  });
});

describe('Pre-send guards: role inboxes & sender self-greeting protection', () => {
  it('blocks info@, contact@, and reception@ from automated cold sends when enabled', async () => {
    for (const addr of ['info@clinic.in', 'contact@firm.in', 'reception@hospital.in']) {
      const verified = await verifyEmailMx(addr, { resolver: mockMxOk });
      expect(verified.is_role_based).toBe(true);

      const guard = evaluatePreSendGuards({
        isAutomationPaused: false,
        email: addr,
        isSuppressed: false,
        emailMxStatus: 'valid',
        dailySentCount: 0,
        dailyLimit: 30,
        hasReplied: false,
        alreadySentSameKey: false,
        blockRoleBasedEmails: true,
      });
      expect(guard.allowed).toBe(false);
      expect(guard.reasons.some((r) => r.includes('Generic role inbox'))).toBe(true);
    }

    const namedGuard = evaluatePreSendGuards({
      isAutomationPaused: false,
      email: 'john@agroproductsagencies.com',
      isSuppressed: false,
      emailMxStatus: 'valid',
      dailySentCount: 0,
      dailyLimit: 30,
      hasReplied: false,
      alreadySentSameKey: false,
      blockRoleBasedEmails: true,
      body: 'Hi John,\n\nQuick follow-up on EUDR readiness?',
      recipientName: 'John P John',
      senderFirstName: 'Chetan',
    });
    expect(namedGuard.allowed).toBe(true);
  });

  it('blocks accidental "Hi Chetan," sender self-greetings unless recipient is actually Chetan', () => {
    expect(hasSenderSelfGreeting('Hi Chetan,\n\nDec 30 is just 6 days away.', 'John P John', 'Chetan')).toBe(true);
    expect(hasSenderSelfGreeting('Hi Chetan,\n\nQuick check.', 'Chetan Sharma', 'Chetan')).toBe(false);

    const guard = evaluatePreSendGuards({
      isAutomationPaused: false,
      email: 'john@agroproductsagencies.com',
      isSuppressed: false,
      emailMxStatus: 'valid',
      dailySentCount: 0,
      dailyLimit: 30,
      hasReplied: false,
      alreadySentSameKey: false,
      blockRoleBasedEmails: true,
      body: 'Hi Chetan,\n\nDec 30 is just 6 days away.',
      recipientName: 'John P John',
      senderFirstName: 'Chetan',
    });
    expect(guard.allowed).toBe(false);
    expect(guard.reasons.some((r) => r.includes('Sender self-greeting'))).toBe(true);
  });
});
