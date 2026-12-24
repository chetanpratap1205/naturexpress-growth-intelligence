'use client';

import { useState } from 'react';
import { MessageCircle, Copy, Check, ExternalLink, ChevronDown } from 'lucide-react';
import {
  buildWhatsAppPresets,
  extractWhatsAppPhoneFromText,
  normalizeWhatsAppPhone,
  type WhatsAppPresetOption,
} from '@/lib/channels/whatsapp-presets';

interface WhatsAppPresetButtonProps {
  contactId: string;
  fullName: string;
  companyName?: string | null;
  product?: string | null;
  rawPhone?: string | null;
  notes?: string | null;
  onNotice?: (msg: { type: 'ok' | 'err'; text: string }) => void;
}

export function WhatsAppPresetButton({
  contactId,
  fullName,
  companyName,
  product,
  rawPhone,
  notes,
  onNotice,
}: WhatsAppPresetButtonProps) {
  const [open, setOpen] = useState(false);
  const [copiedKind, setCopiedKind] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const phone = normalizeWhatsAppPhone(rawPhone) || extractWhatsAppPhoneFromText(notes);
  const presets = buildWhatsAppPresets({
    fullName,
    companyName,
    phone,
    product: product || 'TaxoBrain',
  });

  async function handleOpenPreset(preset: WhatsAppPresetOption) {
    setBusy(true);
    try {
      if (preset.url) {
        window.open(preset.url, '_blank', 'noopener,noreferrer');
      } else {
        await navigator.clipboard.writeText(preset.message);
        setCopiedKind(preset.kind);
        setTimeout(() => setCopiedKind(null), 2000);
      }
      await fetch('/api/outreach/whatsapp-preset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: contactId,
          preset_kind: preset.kind,
          product: product || null,
          phone,
          message: preset.message,
        }),
      });
      onNotice?.({
        type: 'ok',
        text: preset.url
          ? `Opened WhatsApp (${preset.label}) for ${fullName} and logged to CRM.`
          : `No phone found for ${fullName} — copied ${preset.label} WhatsApp message.`,
      });
      setOpen(false);
    } catch {
      onNotice?.({ type: 'err', text: 'Could not launch WhatsApp preset.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        disabled={busy}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-medium"
        title={phone ? `Send 1-tap WhatsApp to +${phone}` : 'Open 1-tap WhatsApp presets (copy fallback)'}
      >
        <MessageCircle className="h-3.5 w-3.5" />
        WhatsApp Preset
        <ChevronDown className="h-3 w-3" />
      </button>

      {open && (
        <div className="absolute left-0 bottom-full mb-1.5 z-30 w-72 rounded-lg border border-slate-200 bg-white shadow-lg p-1.5 space-y-1">
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-100 flex items-center justify-between">
            <span>{phone ? `To: +${phone}` : 'No phone (copies text)'}</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-slate-400 hover:text-slate-600"
            >
              Close
            </button>
          </div>
          {presets.map((p) => (
            <button
              key={p.kind}
              type="button"
              onClick={() => handleOpenPreset(p)}
              className="w-full text-left px-2.5 py-2 rounded-md hover:bg-emerald-50 transition-colors"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                <span>{p.label}</span>
                {p.url ? (
                  <ExternalLink className="h-3 w-3 text-emerald-600" />
                ) : copiedKind === p.kind ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3 text-slate-400" />
                )}
              </div>
              <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{p.message}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
