import { betterAuth } from 'better-auth';
import type { WorkerEnv } from './env.js';

export function isPublicSignupEnabled(env: WorkerEnv): boolean {
  return env.ALLOW_PUBLIC_SIGNUP?.trim().toLowerCase() === 'true';
}

export function isProdHttpsDeployment(env: WorkerEnv): boolean {
  return env.BETTER_AUTH_URL.trim().toLowerCase().startsWith('https://');
}

export function createAuth(env: WorkerEnv) {
  const publicSignup = isPublicSignupEnabled(env);
  const googleEnabled =
    publicSignup && Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
  const isProd = isProdHttpsDeployment(env);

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
    rateLimit: {
      enabled: true,
      storage: 'database',
      modelName: 'rateLimit',
      window: 60,
      max: 60,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 300, max: 3 },
      },
    },
    advanced: {
      useSecureCookies: isProd,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProd,
      },
      ipAddress: {
        ipAddressHeaders: ['cf-connecting-ip'],
      },
    },
  });
}

export async function verifyTurnstileToken(
  token: string | null | undefined,
  env: WorkerEnv,
  remoteIp?: string | null
): Promise<{ ok: boolean; reason?: string; status?: number }> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  const mustEnforce = isProdHttpsDeployment(env) || isPublicSignupEnabled(env);

  if (!secret) {
    if (!mustEnforce) {
      // Allow local non-HTTPS invite-only dev without Turnstile keys
      return { ok: true };
    }
    return {
      ok: false,
      status: 503,
      reason: 'Bot verification is not configured on this deployment.',
    };
  }

  const cleaned = token?.trim();
  if (!cleaned) {
    return {
      ok: false,
      status: 403,
      reason: 'Missing bot verification token. Please complete the challenge.',
    };
  }

  const form = new FormData();
  form.set('secret', secret);
  form.set('response', cleaned);
  if (remoteIp) form.set('remoteip', remoteIp);

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 403,
        reason: `Turnstile verification service error (HTTP ${res.status}).`,
      };
    }
    const outcome = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!outcome.success) {
      return {
        ok: false,
        status: 403,
        reason: `Bot verification failed${outcome['error-codes']?.length ? ` (${outcome['error-codes'].join(', ')})` : ''}. Please retry manually.`,
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 403,
      reason: 'Unable to reach bot verification service. Please retry.',
    };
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
