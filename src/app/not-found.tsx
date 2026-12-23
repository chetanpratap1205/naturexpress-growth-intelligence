import Link from 'next/link';
import { ArrowLeft, SearchX } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 text-center space-y-4">
        <div className="mx-auto h-11 w-11 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center">
          <SearchX className="h-5 w-5 text-slate-500" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900">Page not found</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            The page or contact link you opened does not exist or has been moved.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Daily Intelligence
        </Link>
      </div>
    </div>
  );
}
