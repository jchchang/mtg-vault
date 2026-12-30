/**
 * Auto-update check on an emulated iPhone 17 Pro:
 *   node e2e/update.mjs [workDir]
 * Builds the app three times (versions e2e-a, e2e-b, e2e-c) and serves one build at a time from a local server,
 * switching builds the way a GitHub Pages deploy does. Verifies that a phone running an old version moves to the new one
 * by itself, with no manual reload:
 *   1. cold start after a deploy (app opened from the home screen)
 *   2. app left open in the background, then brought back to the foreground
 */
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { chromium, devices } from 'playwright';

const work = process.argv[2] || '/tmp/mtg-update-e2e';
const PORT = 4175;
const base = `http://127.0.0.1:${PORT}/mtg-vault/`;
const results = [];

function ok(name, cond, detail = '') {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!cond) throw new Error(`Assertion failed: ${name} ${detail}`);
}

// ---------- three real builds that differ only in their version ----------
const versions = ['e2e-a', 'e2e-b', 'e2e-c'];
for (const v of versions) {
  execFileSync('npx', ['vite', 'build', '--outDir', join(work, v), '--emptyOutDir', '--logLevel', 'error'], {
    env: { ...process.env, APP_VERSION: v },
    stdio: 'inherit',
  });
}

// ---------- static host: like GitHub Pages, one deployed build at a time ----------
let live = join(work, versions[0]);
const requests = []; // printed if a check fails
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
const server = createServer(async (req, res) => {
  const path = new URL(req.url ?? '/', base).pathname;
  requests.push(`${(performance.now() / 1000).toFixed(2)}s ${live.slice(-5)} ${req.url}`);
  if (!path.startsWith('/mtg-vault/')) return res.writeHead(404).end();
  const file = normalize(join(live, decodeURIComponent(path.slice('/mtg-vault/'.length)) || 'index.html'));
  if (!file.startsWith(live + sep)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });
let exitCode = 0;
try {
  const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'] });
  // counts the documents loaded in a tab (sessionStorage survives reloads), independent of load-event timing
  await ctx.addInitScript(() => {
    try {
      sessionStorage.setItem('e2eDocs', String(Number(sessionStorage.getItem('e2eDocs') || 0) + 1));
    } catch {
      // about:blank has no storage
    }
  });
  const errors = [];
  const open = async () => {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    return page;
  };
  const docs = (page) => page.evaluate(() => Number(sessionStorage.getItem('e2eDocs') || 0));
  const versionShown = (page) => page.locator('[data-testid=app-version]').textContent({ timeout: 30000 });
  const waitForVersion = (page, v) =>
    page.waitForFunction((want) => document.querySelector('[data-testid=app-version]')?.textContent?.includes(`Version ${want} `), v, { timeout: 30000 });

  // first visit: version A is installed for offline use
  let page = await open();
  await page.goto(`${base}#/profile`);
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 30000 });
  ok('first visit installs the app for offline use (service worker in control)', /Version e2e-a /.test(await versionShown(page)), await versionShown(page));

  // 1. a new version is deployed while the app is closed, then the app is opened from the home screen
  await page.close();
  live = join(work, versions[1]);
  page = await open();
  await page.goto(`${base}#/profile`);
  await waitForVersion(page, 'e2e-b');
  const coldDocs = await docs(page);
  ok('cold start after a deploy: the app updates itself to the new version', true, `${await versionShown(page)} · documents loaded: ${coldDocs}`);
  ok('…with exactly one automatic reload (no manual reload needed)', coldDocs === 2, `documents: ${coldDocs}`);

  // 2. the app stays open in the background, a new version is deployed, the user switches back to it.
  // Chrome runs its own update check ~1-2 s after a page load; an update() call made while that check is in flight is
  // merged into it. Let it finish first, so this checks the app's own foreground check and not Chrome's.
  await page.waitForTimeout(5000);
  const before = await docs(page);
  live = join(work, versions[2]);
  const switchedAt = requests.length;
  await page.waitForTimeout(3000);
  const early = requests.slice(switchedAt).filter((r) => r.endsWith('/sw.js'));
  ok('nothing looks for the new version while the app stays in the background', early.length === 0 && /Version e2e-b /.test(await versionShown(page)), early.join(' / ') || 'no sw.js request');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await waitForVersion(page, 'e2e-c');
  const reloads = (await docs(page)) - before;
  ok('back to the foreground after a deploy: the open app updates itself', true, `${await versionShown(page)} · reloads: ${reloads}`);
  ok('…with exactly one automatic reload', reloads === 1, `reloads: ${reloads}`);

  // offline after the update: the new version still opens
  await ctx.setOffline(true);
  await page.reload();
  await waitForVersion(page, 'e2e-c');
  ok('the updated version opens offline', true);
  await ctx.setOffline(false);
  ok('no uncaught errors', errors.length === 0, errors.slice(0, 3).join(' / '));
  await ctx.close();
} catch (e) {
  exitCode = 1;
  console.error('UPDATE E2E FAILED:', e.message);
  console.error(requests.filter((r) => !/\/data\/|icon|favicon|apple-touch|webmanifest/.test(r)).slice(-25).join('\n'));
} finally {
  await browser.close();
  server.close();
  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} checks passed`);
  process.exit(exitCode);
}
