'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="font-sans bg-[#F7F9FC] text-slate-800 antialiased min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 text-center space-y-4">
          <h2 className="text-base font-semibold text-slate-900">
            NatureXpress Relationship Intelligence
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            A critical application error occurred. Reload or try again to restore your workspace.
          </p>
          {error.digest && (
            <p className="text-[11px] font-mono text-slate-400">Ref: {error.digest}</p>
          )}
          <button
            type="button"
            onClick={reset}
            className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            Reload Workspace
          </button>
        </div>
      </body>
    </html>
  );
}
