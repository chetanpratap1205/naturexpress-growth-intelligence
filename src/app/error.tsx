'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[NRI Route Error]', error);
  }, [error]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 text-center space-y-4">
        <div className="mx-auto h-11 w-11 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center">
          <AlertTriangle className="h-5 w-5 text-rose-600" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900">Something went wrong</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            This view ran into an unexpected error. Your saved contacts and workspace data are safe.
          </p>
          {error.digest && (
            <p className="text-[11px] font-mono text-slate-400 pt-1">Ref: {error.digest}</p>
          )}
        </div>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Try Again
          </button>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium"
          >
            <Home className="h-3.5 w-3.5" />
            Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
