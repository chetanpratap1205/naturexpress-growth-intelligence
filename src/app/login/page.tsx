'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock, ShieldCheck } from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const [authMode, setAuthMode] = useState<'loading' | 'supabase' | 'local_passcode' | 'local_open'>('loading');
  const [sbAction, setSbAction] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch('/api/auth/local')
      .then((r) => r.json())
      .then((d) => setAuthMode(d.auth_mode || 'local_passcode'))
      .catch(() => setAuthMode('local_passcode'));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const payload =
        authMode === 'supabase'
          ? { mode: 'supabase', action: sbAction, email, password }
          : { mode: 'local', passcode };
      const res = await fetch('/api/auth/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sign-in failed');
      if (data.needs_confirmation) {
        setInfo('Account created! Check your email to confirm, then sign in.');
        setSbAction('signin');
        return;
      }
      router.push('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F7F9FC] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-md shadow-[0_1px_3px_rgba(15,23,42,0.05)] w-full max-w-sm p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-md bg-blue-600 text-white flex items-center justify-center font-semibold text-xs">
            NX
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-900">NatureXpress NRI</h1>
            <p className="text-xs text-slate-500">Relationship Intelligence Workspace</p>
          </div>
        </div>

        {authMode === 'loading' ? (
          <div className="text-xs text-slate-500 py-4 text-center">Checking auth mode...</div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            {authMode === 'supabase' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="founder@naturexpress.in"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Workspace Passcode
                </label>
                <input
                  type="password"
                  required={authMode === 'local_passcode'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter NRI_ADMIN_PASSCODE"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-blue-600"
                />
              </div>
            )}

            {error && (
              <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {error}
              </div>
            )}

            {info && (
              <div className="p-2.5 rounded bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                {info}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold"
            >
              <Lock className="h-4 w-4" />
              {loading ? 'Please wait...' : authMode === 'supabase' && sbAction === 'signup' ? 'Create Account' : 'Sign In'}
            </button>

            {authMode === 'supabase' && (
              <button
                type="button"
                onClick={() => { setSbAction((a) => (a === 'signin' ? 'signup' : 'signin')); setError(null); setInfo(null); }}
                className="w-full text-xs text-blue-700 hover:underline font-medium"
              >
                {sbAction === 'signin' ? 'First time? Create your Supabase account' : 'Already have an account? Sign in'}
              </button>
            )}
          </form>
        )}

        <div className="pt-3 border-t border-slate-100 flex items-center gap-2 text-[11px] text-slate-500">
          <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
          <span>
            {authMode === 'supabase'
              ? 'Protected by Supabase Auth with per-user RLS.'
              : 'HMAC-signed expiring local session cookie.'}
          </span>
        </div>
      </div>
    </div>
  );
}
