/**
 * Special finishes (Surge Foil, Etched…), long card names and the pictures in the search list, on an emulated iPhone 17 Pro:
 *   node e2e/finishes.mjs <baseUrl> <screenshotDir>
 * No account needed; under a minute.
 */
import { mkdir } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173/mtg-vault/';
const out = process.argv[3] || '/tmp/mtg-e2e-finishes';
await mkdir(out, { recursive: true });
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const results = [];
let step = 0;
let page = null;
function ok(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!cond) throw new Error(`Assertion failed: ${name} ${detail}`);
}
const shot = (name) => page.screenshot({ path: `${out}/${String(++step).padStart(2, '0')}-${name}.png` });
const text = async (sel) => (await page.locator(`.pane:not([hidden]) ${sel}`).first().innerText()).replace(/\s+/g, ' ').trim();

const RING_REGULAR = 'd5806e68-1054-458e-866d-1f2470f682b2'; // The One Ring LTR #246: Normal and Foil
const RING_SURGE = '6e817a37-235f-46fd-b857-9003b2264d10'; // The One Ring LTR #791: only in surge foil
const THREE = '3c5f48a9-4d6a-4ca6-b99e-d6b1dfac7e04'; // Strategic Planning STA #83: Normal, Foil and Etched
const LONG = '6904ea20-e504-47da-95a0-08739fdde260'; // Delver of Secrets // Insectile Aberration INR #60

let exitCode = 0;
const browser = await chromium.launch({ proxy });
try {
  const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'] });
  page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/favicon|ERR_|Failed to load resource/.test(m.text()) && page.errors.push(m.text()));

  // ---- a card that only exists in surge foil ----
  await page.goto(`${base}#/card/${RING_SURGE}`);
  const selected = '.pane:not([hidden]) .print.selected';
  await page.waitForSelector(selected, { timeout: 30000 });
  await page.waitForFunction(() => /\$\d/.test(document.querySelector('.pane:not([hidden]) [data-testid=prices-main]')?.textContent || ''), null, { timeout: 30000 });
  const columns = (sel = selected) => page.locator(`${sel} .price-grid .h`).allInnerTexts();
  const surge = await columns();
  const closed = await text('[data-testid=prices-main]');
  // the number on the closed row is whole, however long the set name
  const number = await page.evaluate(() => {
    const el = document.querySelector('.pane:not([hidden]) .prices-set > :last-child');
    const box = el.getBoundingClientRect();
    const row = document.querySelector('.pane:not([hidden]) .prices-title').getBoundingClientRect();
    return { text: el.textContent.trim(), whole: box.right <= row.right + 0.5 && el.scrollWidth <= Math.ceil(box.width) };
  });
  ok('The One Ring #791: its only column is Surge Foil, and the closed price row says so with the whole number', surge.join() === 'Surge Foil' && /^\$\d[\d,.]* TCGplayer Market Surge Foil$/.test(closed) && number.text === '· #791' && number.whole, `columns: ${surge.join(' | ')}; row: ${number.text} ${closed}`);
  await page.locator('.pane:not([hidden]) .prices-head').click();
  await page.waitForSelector('.pane:not([hidden]) [data-testid=store-prices]');
  const chip = await text('[data-testid=store-prices] .chip');
  await shot('surge-foil');
  ok('the store prices name the finish they are for', chip === 'Surge Foil', chip);

  // ---- every version of the card, each finish under its own name ----
  const all = await page.evaluate(() => [...document.querySelectorAll('.pane:not([hidden]) .print')].map((p) => `${p.querySelector('.cn')?.textContent} ${[...p.querySelectorAll('.price-grid .h')].map((h) => h.textContent).join('+')}`));
  const names = [...new Set(all.flatMap((x) => x.replace(/^\S+ /, '').split('+')))].sort();
  ok('the versions of The One Ring have columns for Normal, Foil, Surge Foil and Serialized', ['Normal', 'Foil', 'Surge Foil', 'Serialized'].every((n) => names.includes(n)) && all.includes('#246 Normal+Foil'), `${all.length} versions: ${names.join(', ')}`);

  await page.goto(`${base}#/card/${THREE}`);
  await page.waitForFunction(() => /Strategic Planning/.test(document.querySelector('.pane:not([hidden]) .card-title')?.textContent || ''), null, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('.pane:not([hidden]) .print.selected .cn')?.textContent === '#83', null, { timeout: 30000 });
  const three = await columns();
  ok('a card in three finishes has three columns', three.join() === 'Normal,Foil,Etched', three.join(' | '));

  // ---- a double-faced card: its long name must not make the page wider than the phone, with + off the screen ----
  await page.goto(`${base}#/card/${LONG}`);
  await page.waitForFunction(() => /Delver of Secrets/.test(document.querySelector('.pane:not([hidden]) .header h1')?.textContent || ''), null, { timeout: 30000 });
  const long = await page.evaluate(() => ({ screen: screen.width, page: document.documentElement.scrollWidth, plus: Math.round(document.querySelector('.pane:not([hidden]) [aria-label="Add to a list"]').getBoundingClientRect().right) }));
  ok('a card with a long name fits the screen, with its + button', long.page === long.screen && long.plus <= long.screen, JSON.stringify(long));

  // ---- pictures in the search list ----
  await page.locator('nav.tabbar a', { hasText: 'Search' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#/search'));
  const box = page.locator('input[aria-label="Search cards"]:visible');
  await box.click();
  await box.fill('the one ring');
  const pictures = () =>
    page.waitForFunction(() => {
      const rows = [...document.querySelectorAll('.pane:not([hidden]) .suggestion')];
      return rows.length > 0 && rows.every((r) => { const i = r.querySelector('.name-thumb img'); return i && i.complete && i.naturalWidth > 0; }) ? rows.length : false;
    }, null, { timeout: 20000 });
  await page.waitForFunction(() => /The One Ring/.test(document.querySelector('.pane:not([hidden]) .suggestion')?.textContent || ''), null, { timeout: 20000 });
  const n = await (await pictures()).jsonValue();
  const src = await page.locator('.pane:not([hidden]) .suggestion .name-thumb img').first().getAttribute('src');
  await shot('search-pictures');
  await page.locator('.pane:not([hidden]) .suggestion').first().click();
  await page.waitForFunction(() => /^#\/card\/[0-9a-f-]{36}/.test(location.hash), null, { timeout: 20000 });
  const opened = (await page.evaluate(() => location.hash)).slice(7);
  ok('every suggestion has a picture; the first is of the very card that opens when tapped', n >= 5 && src.includes(opened) && opened === RING_REGULAR, `${n} pictures; ${opened}`);

  // ---- ✕ and typing the next name: the tap takes the focus away for a moment, the list must still come up ----
  await page.locator('nav.tabbar a', { hasText: 'Search' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#/search'));
  await box.click();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await page.waitForTimeout(300);
  await page.keyboard.type('sol ri', { delay: 40 });
  const again = await page
    .waitForFunction(() => document.querySelector('.pane:not([hidden]) .suggestion')?.textContent.replace(/^1/, ''), null, { timeout: 5000 })
    .then((h) => h.jsonValue(), () => 'no suggestions');
  ok('after ✕, typing again brings up suggestions', again === 'Sol Ring', again);

  // ---- offline: names still come up, without pictures or errors ----
  await ctx.setOffline(true);
  await box.click();
  await box.fill('goblin guide');
  await page.waitForFunction(() => /^1\s*Goblin Guide/.test(document.querySelector('.pane:not([hidden]) .suggestion')?.textContent.trim() || ''), null, { timeout: 10000 });
  await page.waitForTimeout(500);
  const offline = await page.evaluate(() => { const t = document.querySelector('.pane:not([hidden]) .suggestion .name-thumb'); return { shape: Math.round(t.getBoundingClientRect().height), broken: !!t.querySelector('img') }; });
  ok('offline the names still come up, with an empty card shape instead of a broken picture', offline.shape === 50 && !offline.broken, JSON.stringify(offline));
  await ctx.setOffline(false);

  // ---- Scan: rows scanned by an older version (no finish stored) and new ones ----
  await page.evaluate(([surgeId, regularId]) => {
    const row = (sid, cn, c) => ({ key: `${sid}:x`, sid, oid: `o-${cn}`, name: 'The One Ring', set: 'ltr', setName: 'The Lord of the Rings: Tales of Middle-earth', cn, qty: 2, how: 'printing', at: 1, c: { tcgE: null, usdE: null, eur: null, eurF: null, rarity: 'mythic', ...c } });
    localStorage.setItem('mtgvault:scanned', JSON.stringify([row(surgeId, '791', { tcg: 517966, usd: null, usdF: 300 }), row(regularId, '246', { tcg: 487805, usd: 100, usdF: 110 })]));
  }, [RING_SURGE, RING_REGULAR]);
  await page.reload();
  await page.locator('nav.tabbar a', { hasText: 'Scan' }).click();
  await page.waitForFunction(() => /Surge Foil/.test(document.querySelector('.pane:not([hidden]) [data-testid=scanned-row]')?.textContent || '') && /\$\d/.test(document.querySelector('.pane:not([hidden]) [data-testid=scanned-row] .price')?.textContent || ''), null, { timeout: 20000 }).catch(() => undefined);
  const rows = (await page.locator('.pane:not([hidden]) [data-testid=scanned-row]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const total = await text('[data-testid=scanned-total]');
  await shot('scanned-rows');
  const dollars = (s) => Number((s.match(/\$([\d,]+\.\d\d)/) || [])[1]?.replace(/,/g, ''));
  ok(
    'the Scanned list prices a surge-only card as Surge Foil (it said — before) and counts it in the total',
    /#791 Surge Foil/.test(rows[0]) && dollars(rows[0]) > 0 && !/Foil/.test(rows[1]) && Math.abs(dollars(total) - 2 * (dollars(rows[0]) + dollars(rows[1]))) < 0.05,
    `${rows.join(' / ')} / ${total}`,
  );
  ok('no uncaught errors', page.errors.length === 0, page.errors.slice(0, 3).join(' / '));
} catch (e) {
  exitCode = 1;
  console.error(e.message);
  if (page) await page.screenshot({ path: `${out}/zz-failure.png` }).catch(() => undefined);
} finally {
  await browser.close();
}
const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(exitCode || passed !== results.length ? 1 : 0);
