import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, Loader2, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import { signInEmail, signInGoogle, signUpEmail } from '../api.ts';

interface AuthGateProps {
  googleOAuthEnabled: boolean;
  publicSignupEnabled?: boolean;
  turnstileSiteKey: string | null;
  onAuthenticated: () => Promise<void>;
}

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: Record<string, unknown>) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

export function AuthGate({
  googleOAuthEnabled,
  publicSignupEnabled = false,
  turnstileSiteKey,
  onAuthenticated,
}: AuthGateProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const effectiveMode = publicSignupEnabled ? mode : 'login';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const widgetRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!turnstileSiteKey || !widgetRef.current) return;

    const mount = () => {
      if (!widgetRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
      }
      widgetIdRef.current = window.turnstile.render(widgetRef.current, {
        sitekey: turnstileSiteKey,
        theme: 'dark',
        callback: (token: string) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
        'error-callback': () => setTurnstileToken(''),
      });
    };

    if (window.turnstile) {
      mount();
      return;
    }

    const existing = document.querySelector('script[data-turnstile]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.dataset.turnstile = 'true';
      script.onload = mount;
      document.head.appendChild(script);
    } else {
      existing.addEventListener('load', mount, { once: true });
    }

    return () => {
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [turnstileSiteKey, mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (turnstileSiteKey && !turnstileToken) {
      setError('Please complete the human verification challenge first.');
      return;
    }
    setBusy(true);
    try {
      if (effectiveMode === 'signup') {
        await signUpEmail({
          name: name.trim(),
          email: email.trim(),
          password,
          turnstileToken: turnstileToken || undefined,
        });
      } else {
        await signInEmail({
          email: email.trim(),
          password,
          turnstileToken: turnstileToken || undefined,
        });
      }
      await onAuthenticated();
    } catch (err) {
      setError((err as Error).message || 'Authentication failed.');
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.reset(widgetIdRef.current);
        } catch {
          // ignore
        }
        setTurnstileToken('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setBusy(true);
    try {
      await signInGoogle();
    } catch (err) {
      setError((err as Error).message || 'Google sign-in failed.');
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md border border-slate-800 bg-slate-900 rounded-lg p-6">
        <div className="mb-6">
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            DoomScroll Jobs
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            {publicSignupEnabled
              ? 'Sign in to get a personalized hiring feed for computer-based roles, matched from your CV.'
              : 'Sign in with the email and password provided by the owner.'}
          </p>
        </div>

        {publicSignupEnabled && (
          <div className="flex rounded-md border border-slate-800 bg-slate-950 p-1 mb-5" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === 'login'}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 py-1.5 text-sm font-medium rounded transition-colors focus-visible:outline-2 focus-visible:outline-sky-400 ${
                effectiveMode === 'login' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === 'signup'}
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`flex-1 py-1.5 text-sm font-medium rounded transition-colors focus-visible:outline-2 focus-visible:outline-sky-400 ${
                effectiveMode === 'signup' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Create account
            </button>
          </div>
        )}

        {publicSignupEnabled && googleOAuthEnabled && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGoogle()}
              className="w-full flex items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-sm font-medium text-slate-100 transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-sky-400"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              Continue with Google
            </button>
            <div className="my-4 flex items-center gap-3 text-xs text-slate-500">
              <div className="h-px flex-1 bg-slate-800" />
              <span>or use email</span>
              <div className="h-px flex-1 bg-slate-800" />
            </div>
          </>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          {effectiveMode === 'signup' && (
            <label className="block">
              <span className="text-xs font-medium text-slate-300">Full name</span>
              <div className="mt-1 relative">
                <User className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="w-full rounded-md border border-slate-700 bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </div>
            </label>
          )}

          <label className="block">
            <span className="text-xs font-medium text-slate-300">Email</span>
            <div className="mt-1 relative">
              <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-md border border-slate-700 bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
            </div>
          </label>

          <label className="block">
            <span className="text-xs font-medium text-slate-300">Password</span>
            <div className="mt-1 relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="password"
                required
                minLength={8}
                autoComplete={effectiveMode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={effectiveMode === 'signup' ? 'Minimum 8 characters' : 'Enter password'}
                className="w-full rounded-md border border-slate-700 bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
            </div>
          </label>

          {turnstileSiteKey && (
            <div className="pt-1">
              <div ref={widgetRef} />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 rounded-md bg-sky-600 hover:bg-sky-500 px-3 py-2 text-sm font-medium text-white transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
            {effectiveMode === 'signup' ? 'Create account & continue' : 'Sign in'}
          </button>
        </form>
        {!publicSignupEnabled && (
          <p className="mt-4 text-center text-xs text-slate-500">
            Accounts are invite-only and registered by the owner.
          </p>
        )}
      </div>
    </div>
  );
}
