import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { PageHeader } from '@/components/Badges';
import { QuickPasteWorkbench } from '@/components/QuickPasteWorkbench';

export default function QuickPastePage() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Quick Paste Cockpit"
        subtitle="Paste raw LinkedIn Ctrl+A profile text (plus optional recent posts) → auto-extract role, company, experience & post hooks → classify across all 5 tracks → draft a human-reviewed message in seconds."
        actions={
          <Link
            href="/outreach"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            Outreach Queue <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        }
      />
      <QuickPasteWorkbench />
    </div>
  );
}
