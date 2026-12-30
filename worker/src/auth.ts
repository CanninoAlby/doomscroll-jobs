import { betterAuth } from 'better-auth';
import type { WorkerEnv } from './env.js';

export function isPublicSignupEnabled(env: WorkerEnv): boolean {
  return env.ALLOW_PUBLIC_SIGNUP?.trim().toLowerCase() === 'true';
}

export function createAuth(env: WorkerEnv) {
  const publicSignup = isPublicSignupEnabled(env);
  const googleEnabled =
    publicSignup && Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
  const isProd = env.BETTER_AUTH_URL.startsWith('https://');

  return betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [env.BETTER_AUTH_URL],
    emailAndPassword: {
      enabled: true,
      disableSignUp: !publicSignup,
      minPasswordLength: 8,
    },
    ...(googleEnabled
      ? {
          socialProviders: {
            google: {
              clientId: env.GOOGLE_CLIENT_ID!.trim(),
              clientSecret: env.GOOGLE_CLIENT_SECRET!.trim(),
            },
          },
        }
      : {}),
    advanced: {
      useSecureCookies: isProd,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProd,
      },
    },
  });
}

export async function verifyTurnstileToken(
  token: string | null | undefined,
  env: WorkerEnv,
  remoteIp?: string | null
): Promise<{ ok: boolean; reason?: string }> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  // When TURNSTILE_SECRET_KEY is unset (e.g. local dev without Turnstile keys), skip external verification
  if (!secret) {
    return { ok: true };
  }
  const cleaned = token?.trim();
  if (!cleaned) {
    return { ok: false, reason: 'Missing bot verification token. Please complete the challenge.' };
  }

  const form = new FormData();
  form.set('secret', secret);
  form.set('response', cleaned);
  if (remoteIp) form.set('remoteip', remoteIp);

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      return { ok: false, reason: `Turnstile verification service error (HTTP ${res.status}).` };
    }
    const outcome = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!outcome.success) {
      return {
        ok: false,
        reason: `Bot verification failed${outcome['error-codes']?.length ? ` (${outcome['error-codes'].join(', ')})` : ''}. Please retry manually.`,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Unable to reach bot verification service. Please retry.' };
  }
}

export async function getSessionUser(
  request: Request,
  env: WorkerEnv
): Promise<{ id: string; email: string; name: string } | null> {
  const auth = createAuth(env);
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user?.id) return null;
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
  };
}
