// Quick visual smoke test: node e2e/smoke.mjs [baseUrl] [outDir]
import { mkdir } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173/mtg-vault/';
const out = process.argv[3] || '/tmp/mtg-shots';
await mkdir(out, { recursive: true });
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });
const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));

await page.goto(base);
await page.waitForSelector('text=Search');
await page.screenshot({ path: `${out}/01-search-empty.png` });
await page.fill('input[aria-label="Search cards"]', 'lightnig bolt');
await page.waitForSelector('[role="option"]', { timeout: 20000 });
const sugg = await page.$$eval('[role="option"]', (els) => els.map((e) => e.textContent?.trim()));
console.log('suggestions:', sugg);
await page.screenshot({ path: `${out}/02-suggestions.png` });
await page.click('[role="option"] >> nth=0');
await page.waitForSelector('.card-title', { timeout: 20000 });
await page.waitForSelector('.print', { timeout: 30000 });
await page.waitForTimeout(1500);
console.log('title:', await page.textContent('.card-title'));
console.log('prints:', await page.locator('.print').count());
console.log('first print prices:', (await page.locator('.print').first().innerText()).replace(/\s+/g, ' '));
await page.screenshot({ path: `${out}/03-card.png` });
await page.evaluate(() => window.scrollTo(0, 700));
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/04-card-versions.png` });
console.log('errors:', errors.slice(0, 10));
await browser.close();
