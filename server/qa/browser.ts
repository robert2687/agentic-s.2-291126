import axe from 'axe-core';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { viewportNames, type CheckResult, type Scenario } from '../../shared/quality.js';
import type { AttachmentPayload, BundleResponse, ProjectFile } from '../../shared/types.js';

const origin = 'https://studio-render.invalid';
const viewports = {
  desktop: { width: 1440, height: 1000 },
  tablet: { width: 820, height: 1080 },
  mobile: { width: 390, height: 844 },
};
const actionTimeout = 2_500;
const limit = 60;
let browserQueue: Promise<void> = Promise.resolve();

type Review = {
  checks: CheckResult[];
  screenshots: AttachmentPayload[];
  unavailable?: string;
};

async function check(checks: CheckResult[], name: string, run: () => Promise<void>) {
  const started = Date.now();
  try {
    await run();
    checks.push({ name, status: 'passed', durationMs: Date.now() - started });
  } catch (error) {
    checks.push({ name, status: 'failed', durationMs: Date.now() - started,
      detail: (error instanceof Error ? error.message : String(error)).split('\n').slice(0, 3).join(' ').slice(0, 450) });
  }
}

async function setup(context: BrowserContext, bundle: BundleResponse, files: ProjectFile[]) {
  const assets = new Map(files.filter((file) => file.path.startsWith('public/')).map((file) => [
    '/' + file.path.slice('public/'.length), file.content,
  ]));
  await context.routeWebSocket('**/*', (socket) => socket.close());
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.method() !== 'GET') return route.abort();
    if (url.pathname === '/__studio_bundle.js') {
      return route.fulfill({ contentType: 'application/javascript', body: 'globalThis.__STUDIO_PREVIEW__ = true;\n' + bundle.js });
    }
    if (url.pathname === '/__studio_styles.css') {
      return route.fulfill({ contentType: 'text/css', body: bundle.css ?? '' });
    }
    if (url.pathname === '/__studio_axe.js') {
      return route.fulfill({ contentType: 'application/javascript', body: axe.source });
    }
    const asset = assets.get(url.pathname);
    if (asset) {
      const encoded = /^data:([\w+./-]+);base64,([A-Za-z0-9+/=]+)$/.exec(asset);
      if (encoded) return route.fulfill({ contentType: encoded[1], body: Buffer.from(encoded[2], 'base64') });
      if (url.pathname.endsWith('.svg')) return route.fulfill({ contentType: 'image/svg+xml', body: asset });
    }
    if (request.resourceType() !== 'document' || request.frame().parentFrame()) return route.abort();
    return route.fulfill({
      contentType: 'text/html',
      headers: {
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; object-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'",
        'Cross-Origin-Opener-Policy': 'same-origin',
      },
      body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Application preview</title><link rel="stylesheet" href="/__studio_styles.css"></head><body><div id="root"></div><script src="/__studio_bundle.js"></script></body></html>`,
    });
  });
}

async function assertRendered(page: Page) {
  await page.waitForFunction(() => {
    const root = document.getElementById('root');
    if (!root || !root.children.length) return false;
    const text = root.innerText.trim();
    const interactive = root.querySelector('button, input, select, [role=button], a[href]');
    return Boolean(interactive || (text && !/^(?:loading|initializing|please wait)\b[^.!?]*[.!?\s]*$/i.test(text)));
  }, undefined, { timeout: actionTimeout }).catch(() => {
    throw new Error('The application did not render useful content or stayed on a loading screen.');
  });
}

function collectRuntime(page: Page) {
  const errors = new Set<string>();
  page.on('pageerror', (error) => errors.add(error.message));
  return () => {
    if (errors.size) throw new Error([...errors].slice(0, 4).join(' | '));
  };
}

async function exercise(page: Page, scenario: Scenario) {
  for (const step of scenario.steps) {
    switch (step.action) {
      case 'click':
        await page.getByRole(step.role, { name: step.name, exact: true }).click();
        break;
      case 'fill':
        await page.getByLabel(step.label, { exact: true }).fill(step.value);
        break;
      case 'select':
        await page.getByLabel(step.label, { exact: true }).selectOption({ label: step.value });
        break;
      case 'see':
        await page.getByText(step.text, { exact: true }).first().waitFor({ state: 'visible' });
        break;
      case 'absent':
        await page.getByText(step.text, { exact: true }).first().waitFor({ state: 'hidden' });
        break;
      case 'url':
        await page.waitForURL((url) => url.origin === origin && url.pathname === step.path);
        break;
    }
  }
}

async function inspect(bundle: BundleResponse, files: ProjectFile[], scenarios: Scenario[], thorough: boolean, signal?: AbortSignal): Promise<Review> {
  const checks: CheckResult[] = [];
  const screenshots: AttachmentPayload[] = [];
  const executablePath = process.env.STUDIO_QA_CHROMIUM ||
    (process.platform === 'darwin' && await import('node:fs').then(({ existsSync }) =>
      existsSync('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'))
      ? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' : undefined);
  const browser = await chromium.launch({ executablePath, headless: true, chromiumSandbox: true, timeout: 12_000 });
  const abort = () => void browser.close().catch(() => undefined);
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const open = async (viewport: keyof typeof viewports, run: (page: Page) => Promise<void>) => {
    signal?.throwIfAborted();
    const context = await browser.newContext({ viewport: viewports[viewport], reducedMotion: 'reduce', serviceWorkers: 'block' });
    try {
      await setup(context, bundle, files);
      const page = await context.newPage();
      page.setDefaultTimeout(actionTimeout);
      page.setDefaultNavigationTimeout(5_000);
      await run(page);
    } finally {
      await context.close().catch(() => undefined);
    }
  };

  try {
    for (const name of thorough ? viewportNames : ['desktop'] as const) {
      await open(name, async (page) => {
        const assertNoRuntime = collectRuntime(page);
        await check(checks, `${name} renders`, async () => {
          await page.goto(origin, { waitUntil: 'domcontentloaded' });
          await assertRendered(page);
        });
        await check(checks, `${name} has no runtime exceptions`, async () => assertNoRuntime());
        if (!thorough) return;
        await check(checks, `${name} fits the viewport`, async () => {
          const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2);
          if (!fits) throw new Error('The page overflows horizontally.');
        });
        await check(checks, `${name} accessibility scan`, async () => {
          await page.addScriptTag({ url: origin + '/__studio_axe.js' });
          const violations = await page.evaluate(async () => {
            const result = await (window as unknown as { axe: typeof axe }).axe.run({
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
            });
            return result.violations.filter(({ impact }) => impact === 'critical' || impact === 'serious')
              .map(({ id, nodes }) => `${id} (${nodes.length})`);
          });
          if (violations.length) throw new Error(violations.join(', '));
        });
        await check(checks, `${name} screenshot captured`, async () => {
          const image = await page.screenshot({ type: 'jpeg', quality: 78, animations: 'disabled', timeout: 4_000 });
          screenshots.push({ name: `${name}.jpeg`, kind: 'image', mimeType: 'image/jpeg', data: image.toString('base64') });
        });
      });
    }
    for (const scenario of scenarios) {
      await open(scenario.viewport, async (page) => {
        await check(checks, scenario.name, async () => {
          const assertNoRuntime = collectRuntime(page);
          await page.goto(origin, { waitUntil: 'domcontentloaded' });
          await exercise(page, scenario);
          assertNoRuntime();
        });
      });
    }
  } finally {
    signal?.removeEventListener('abort', abort);
    await browser.close().catch(() => undefined);
  }
  signal?.throwIfAborted();
  return { checks: checks.slice(0, limit), screenshots };
}

export async function inspectInBrowser(bundle: BundleResponse, files: ProjectFile[], scenarios: Scenario[], thorough: boolean, signal?: AbortSignal): Promise<Review> {
  if (!bundle.ok || !bundle.js) return { checks: [], screenshots: [], unavailable: 'No compiled application' };
  const task = browserQueue.then(async () => {
    signal?.throwIfAborted();
    const budget = AbortSignal.timeout(70_000);
    const combined = signal ? AbortSignal.any([signal, budget]) : budget;
    return inspect(bundle, files, scenarios, thorough, combined);
  });
  browserQueue = task.then(() => undefined, () => undefined);
  try {
    return await task;
  } catch (error) {
    signal?.throwIfAborted();
    return { checks: [], screenshots: [], unavailable: error instanceof Error ? error.message.split('\n')[0] : 'Browser unavailable' };
  }
}
