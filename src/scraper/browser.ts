import { chromium, type BrowserContext, type Page } from 'playwright';

export type GateState = 'ok' | 'auth_required' | 'challenge_detected';

export async function openPersistentBrowser(
  profileDir: string,
  options: { headless?: boolean } = {}
): Promise<BrowserContext> {
  const headless = options.headless ?? false;
  return chromium.launchPersistentContext(profileDir, {
    headless,
    viewport: { width: 1280, height: 900 },
    acceptDownloads: false,
    args: ['--disable-blink-features=AutomationControlled'],
  });
}

export async function detectGateState(page: Page): Promise<{ state: GateState; reason: string | null }> {
  const url = page.url().toLowerCase();

  if (
    url.includes('/challenge') ||
    url.includes('/checkpoint') ||
    url.includes('captcha') ||
    url.includes('/two_factor')
  ) {
    return { state: 'challenge_detected', reason: `URL indicates verification gate: ${page.url()}` };
  }

  if (url.includes('/login') || url.includes('/accounts/login')) {
    return { state: 'auth_required', reason: `Redirected to login page: ${page.url()}` };
  }

  const probe = await page
    .evaluate(() => {
      const bodyText = (document.body?.innerText ?? '').toLowerCase();
      const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
      const hasLoginForm =
        hasPasswordInput ||
        (bodyText.includes('log in with instagram') && bodyText.includes('enter your password'));
      const hasChallengeText =
        bodyText.includes('confirm you are human') ||
        bodyText.includes('verify you are human') ||
        bodyText.includes('security check') ||
        bodyText.includes('suspicious activity') ||
        bodyText.includes('try again later') ||
        bodyText.includes('complete the captcha') ||
        Boolean(document.querySelector('iframe[src*="captcha"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"]'));
      return { hasLoginForm, hasChallengeText };
    })
    .catch(() => ({ hasLoginForm: false, hasChallengeText: false }));

  if (probe.hasChallengeText) {
    return { state: 'challenge_detected', reason: 'Detected verification/CAPTCHA or rate-limit challenge on page.' };
  }
  if (probe.hasLoginForm) {
    return { state: 'auth_required', reason: 'Detected login form — please run `npm run login` to refresh session.' };
  }

  return { state: 'ok', reason: null };
}

export function randomBetween(minMs: number, maxMs: number): number {
  return Math.floor(minMs + Math.random() * Math.max(0, maxMs - minMs));
}

export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
