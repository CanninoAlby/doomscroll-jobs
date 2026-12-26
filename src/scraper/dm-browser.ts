import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import type { AppPaths } from '../config.js';
import { detectGateState, openPersistentBrowser, sleep } from './browser.js';

let activeDmContext: BrowserContext | null = null;

export function isDmBrowserOpen(): boolean {
  if (!activeDmContext) return false;
  try {
    activeDmContext.pages();
    return true;
  } catch {
    activeDmContext = null;
    return false;
  }
}

export interface DmPrefillResult {
  ok: boolean;
  stage: 'prefilled' | 'profile_opened' | 'instagram_fallback' | 'auth_required' | 'challenge_detected' | 'error';
  message: string;
  profileUrl: string;
  fallbackUrl: string;
  activeUrl?: string;
}

function sanitizeHandle(rawHandle: string): string {
  return rawHandle.trim().replace(/^@+/, '');
}

async function getOrOpenDmContext(profileDir: string): Promise<BrowserContext> {
  if (activeDmContext) {
    try {
      // Check if context is still alive
      activeDmContext.pages();
      return activeDmContext;
    } catch {
      activeDmContext = null;
    }
  }
  const ctx = await openPersistentBrowser(profileDir, { headless: false });
  ctx.on('close', () => {
    if (activeDmContext === ctx) activeDmContext = null;
  });
  activeDmContext = ctx;
  return ctx;
}

async function findMessageButton(page: Page) {
  const candidates = [
    page.getByRole('button', { name: /^(?:message|send message|kirim pesan|chat)$/i }).first(),
    page.getByRole('link', { name: /^(?:message|send message|kirim pesan|chat)$/i }).first(),
    page.locator('a[href*="/direct/"], a[href*="/messages/"]').first(),
  ];
  for (const loc of candidates) {
    const visible = await loc.isVisible().catch(() => false);
    if (visible) return loc;
  }
  return null;
}

async function findMessageComposer(page: Page) {
  const candidates = [
    page.locator('div[contenteditable="true"][role="textbox"]').last(),
    page.locator('div[contenteditable="true"]').last(),
    page.locator('textarea[placeholder*="message" i], textarea[placeholder*="pesan" i]').first(),
  ];
  for (const loc of candidates) {
    const visible = await loc.isVisible().catch(() => false);
    if (visible) return loc;
  }
  return null;
}

/**
 * Diagnostic command (`npm run probe-dm -- <handle>`) to inspect real Threads/IG DM buttons & composer.
 * Never clicks Send.
 */
export async function probeDmUi(paths: AppPaths, rawHandle: string): Promise<string> {
  const handle = sanitizeHandle(rawHandle);
  const profileUrl = `https://www.threads.com/@${handle}`;
  const context = await openPersistentBrowser(paths.profileDir, { headless: false });

  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await sleep(3500);

    const gate = await detectGateState(page);
    const controls = await page
      .evaluate(() => {
        const els = Array.from(document.querySelectorAll('button, a[role="button"], a[href]'));
        return els
          .map((el) => ({
            tag: el.tagName.toLowerCase(),
            text: (el.textContent ?? '').trim().slice(0, 60),
            ariaLabel: el.getAttribute('aria-label') ?? '',
            href: el.getAttribute('href') ?? '',
          }))
          .filter(
            (item) =>
              /message|pesan|dm|direct|chat|instagram/i.test(item.text) ||
              /message|pesan|dm|direct|chat|instagram/i.test(item.ariaLabel) ||
              /direct|message/i.test(item.href)
          )
          .slice(0, 25);
      })
      .catch(() => []);

    const report = {
      probedAt: new Date().toISOString(),
      handle,
      profileUrl,
      finalUrl: page.url(),
      gate,
      candidateDmControls: controls,
    };

    const outPath = path.join(paths.logsDir, `probe-dm-${Date.now()}.json`);
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[PROBE-DM] Gate: ${gate.state}${gate.reason ? ` (${gate.reason})` : ''}`);
    console.log(`[PROBE-DM] Found ${controls.length} candidate DM/Instagram controls.`);
    console.log(`[PROBE-DM] Report saved to ${outPath}`);
    return outPath;
  } finally {
    await context.close();
  }
}

/**
 * Assisted DM Pre-fill:
 * Opens the recruiter's Threads profile in headed Chromium, attempts to open the DM composer
 * (falling back gracefully to Instagram profile if Threads doesn't expose a web composer),
 * fills the draft text, and STOPS so the user inspects and clicks Send manually.
 * NEVER clicks Send or presses Enter.
 */
export async function openAndPrefillDm(
  paths: AppPaths,
  rawHandle: string,
  draftText: string
): Promise<DmPrefillResult> {
  const handle = sanitizeHandle(rawHandle);
  const profileUrl = `https://www.threads.com/@${handle}`;
  const fallbackUrl = `https://www.instagram.com/${handle}/`;

  try {
    const context = await getOrOpenDmContext(paths.profileDir);
    const page = await context.newPage();
    await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await sleep(3000);

    const gate = await detectGateState(page);
    if (gate.state !== 'ok') {
      return {
        ok: false,
        stage: gate.state,
        message: gate.reason ?? 'Authentication or verification gate detected.',
        profileUrl,
        fallbackUrl,
        activeUrl: page.url(),
      };
    }

    let targetPage = page;
    const msgBtn = await findMessageButton(page);
    if (msgBtn) {
      const popupPromise = context.waitForEvent('page', { timeout: 4000 }).catch(() => null);
      await msgBtn.click();
      const popup = await popupPromise;
      if (popup) {
        targetPage = popup;
        await targetPage.waitForLoadState('domcontentloaded').catch(() => {});
      }
      await sleep(2500);
    }

    let composer = await findMessageComposer(targetPage);

    // Fallback to Instagram profile if Threads didn't expose a DM composer directly
    if (!composer && !targetPage.url().includes('instagram.com')) {
      const igPage = await context.newPage();
      await igPage.goto(fallbackUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await sleep(3000);

      const igGate = await detectGateState(igPage);
      if (igGate.state === 'ok') {
        const igMsgBtn = await findMessageButton(igPage);
        if (igMsgBtn) {
          await igMsgBtn.click();
          await sleep(2500);
          composer = await findMessageComposer(igPage);
          targetPage = igPage;
        } else {
          return {
            ok: false,
            stage: 'instagram_fallback',
            message:
              'No direct Message button detected on Threads or Instagram web. Both profile pages are open — copy the draft and send manually.',
            profileUrl,
            fallbackUrl,
            activeUrl: igPage.url(),
          };
        }
      }
    }

    if (!composer) {
      return {
        ok: false,
        stage: 'profile_opened',
        message:
          'Opened profile in Chromium, but no editable DM composer was found (run `npm run probe-dm -- ' +
          handle +
          '` to inspect selectors). Copy the draft and paste it manually.',
        profileUrl,
        fallbackUrl,
        activeUrl: targetPage.url(),
      };
    }

    await composer.click();
    await composer.fill(draftText).catch(async () => {
      // Some contenteditable composers ignore .fill(); type via clipboard-safe insertText (never Enter!)
      await targetPage.keyboard.insertText(draftText);
    });

    return {
      ok: true,
      stage: 'prefilled',
      message: 'Draft pre-filled in Chromium composer (NOT sent). Review carefully and click Send manually.',
      profileUrl,
      fallbackUrl,
      activeUrl: targetPage.url(),
    };
  } catch (err) {
    const msg = (err as Error).message;
    const lockHint = /processsingleton|profile.*in use|user data directory/i.test(msg)
      ? ' (Is a scrape currently running and locking data/browser-profile?)'
      : '';
    return {
      ok: false,
      stage: 'error',
      message: `Could not open browser pre-fill: ${msg}${lockHint}`,
      profileUrl,
      fallbackUrl,
    };
  }
}
