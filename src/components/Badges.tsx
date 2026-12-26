'use client';

import {
  PRIORITY_COLORS,
  WORKFLOW_STATUS_COLORS,
  WORKFLOW_STATUS_LABELS,
  type OutreachPriority,
  type WorkflowStatus,
} from '@/lib/constants';
import type { ConfidenceLevel, FieldProvenanceValue } from '@/lib/db/types';
import { cn } from '@/lib/utils';

export function StatusBadge({ status }: { status: WorkflowStatus }) {
  return (
    <span
      className={cn(
        'inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border whitespace-nowrap',
        WORKFLOW_STATUS_COLORS[status],
      )}
    >
      {WORKFLOW_STATUS_LABELS[status]}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: OutreachPriority }) {
  return (
    <span
      className={cn(
        'inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border whitespace-nowrap',
        PRIORITY_COLORS[priority],
      )}
    >
      {priority}
    </span>
  );
}

export function ConfidenceBadge({ level }: { level?: ConfidenceLevel | null }) {
  const val = level || 'Low';
  const cls =
    val === 'High'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : val === 'Medium'
        ? 'bg-amber-50 text-amber-700 border-amber-200'
        : 'bg-slate-50 text-slate-600 border-slate-200';
  return (
    <span className={cn('inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border whitespace-nowrap', cls)}>
      {val} Confidence
    </span>
  );
}

export function AiSourceBadge({
  isFallback,
  provider,
  source,
}: {
  isFallback?: boolean;
  provider?: string;
  source?: string | null;
}) {
  if (source === 'user_verified') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
        User Verified
      </span>
    );
  }
  if (isFallback || provider === 'rules_baseline' || source === 'rules_baseline') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap">
        Rules Fallback
      </span>
    );
  }
  if (provider === 'openai') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 whitespace-nowrap">
        OpenAI
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
      Gemini AI
    </span>
  );
}

export function ProvenanceTag({ value }: { value?: FieldProvenanceValue }) {
  if (!value || value === 'missing') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-50 text-slate-500 border border-slate-200">
        Missing
      </span>
    );
  }
  if (value === 'verified') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
        Verified
      </span>
    );
  }
  if (value === 'user_supplied') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
        Supplied
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
      AI Inferred
    </span>
  );
}

export function ScoreBar({
  label,
  value,
  rationale,
}: {
  label: string;
  value: number;
  rationale?: string;
}) {
  const barColor =
    value >= 70 ? 'bg-blue-600' : value >= 45 ? 'bg-amber-500' : 'bg-slate-300';
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="font-semibold tabular-nums text-slate-900">{value}/100</span>
      </div>
      <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
        <div
          className={cn('h-full rounded-full transition-all duration-300', barColor)}
          style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        />
      </div>
      {rationale && <p className="text-[11px] text-slate-500 leading-snug">{rationale}</p>}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-5 mb-6 border-b border-slate-200">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
        <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
