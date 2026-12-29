/**
 * End-to-end verification on an emulated iPhone 17 Pro:
 *   node e2e/full.mjs <baseUrl> <screenshotDir>
 * Creates a throw-away account, exercises every core feature, verifies cloud persistence from a
 * second fresh browser ("another device"), then deletes the test data and the test account.
 */
import { mkdir } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173/mtg-vault/';
const out = process.argv[3] || '/tmp/mtg-e2e';
const API_KEY = process.env.FIREBASE_API_KEY;
const PROJECT = process.env.FIREBASE_PROJECT_ID || 'mtg-vault-26z23';
await mkdir(out, { recursive: true });
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });
const email = `e2e.${Date.now()}@mtgvault-test.dev`;
const password = `T3st-${Math.random().toString(36).slice(2, 10)}!`;
const results = [];
let step = 0;

function ok(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!cond) throw new Error(`Assertion failed: ${name} ${detail}`);
}

async function newPage() {
  const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'] });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/favicon|ERR_|Failed to load resource/.test(m.text()) && page.errors.push(m.text()));
  return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: `${out}/${String(++step).padStart(2, '0')}-${name}.png` });
const tab = (page, name) => page.locator('nav.tabbar a', { hasText: name }).click();

const DECK = `Commander
1 Atraxa, Praetors' Voice

Deck
1 Sol Ring
1 Arcane Signet
1 Command Tower
24 Forest
24 Island
24 Plains
24 Swamp`;

const MANABOX_CSV = `Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Signed,Condition,Language,Proxy,Purchase price currency,Added
Rushwood Grove,MMQ,Mercadian Masques,325,normal,uncommon,1,34085,c315c72c-3e2f-4aff-b7d7-2f709ccec332,0.53,false,false,false,near_mint,en,false,EUR,2026-01-01T00:00:00.000Z
Irrigation Ditch,INV,Invasion,324,normal,common,1,33009,977f1b44-166c-4faf-8a7b-d431707e90ce,0.21,false,false,false,good,de,false,EUR,2026-01-01T00:00:00.000Z
Irrigation Ditch,INV,Invasion,324,normal,common,2,33009,977f1b44-166c-4faf-8a7b-d431707e90ce,0.21,false,false,false,played,de,false,EUR,2026-01-01T00:00:00.000Z
`;
const MANABOX_HEADER = 'Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Signed,Condition,Language,Proxy,Purchase price currency,Added';

let exitCode = 0;
try {
  // ---------- device 1 ----------
  const { ctx, page } = await newPage();
  await page.goto(base);
  await page.waitForSelector('text=Find any Magic card');
  ok('app loads on iPhone viewport', true, `${page.viewportSize().width}x${page.viewportSize().height}`);

  // type-ahead: best 10 suggestions
  await page.fill('input[aria-label="Search cards"]', 'atrxa praetor');
  await page.waitForSelector('[role="option"]');
  await page.waitForTimeout(400);
  const sugg = await page.$$eval('[role="option"]', (els) => els.map((e) => e.textContent.replace(/^\d+/, '').trim()));
  ok('type-ahead returns ≤10 suggestions, best match first despite typos', sugg.length >= 1 && sugg.length <= 10 && sugg[0] === "Atraxa, Praetors' Voice", JSON.stringify(sugg.slice(0, 3)));
  await shot(page, 'typeahead');

  // sign up
  await tab(page, 'Profile');
  await page.getByRole('button', { name: 'Sign in or create account' }).click();
  await page.getByRole('button', { name: 'Create account' }).first().click();
  await page.fill('input[type=email]', email);
  await page.fill('input[type=password]', password);
  await shot(page, 'signup');
  await page.locator('form button[type=submit]').click();
  await page.waitForSelector('text=My Binder', { timeout: 30000 });
  ok('account created and starter binder synced from Firestore', true, email);
  await shot(page, 'collection-empty');

  // search → card → versions with TCG prices → add to binder
  await tab(page, 'Search');
  await page.fill('input[aria-label="Search cards"]', 'sol ring');
  await page.waitForSelector('[role="option"]');
  await page.locator('[role="option"]').first().click();
  await page.waitForSelector('.print', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('.print').length > 20, null, { timeout: 30000 });
  const printTexts = (await page.locator('.print').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const prints = printTexts.length;
  const priced = printTexts.filter((t) => /LOW \$\d/.test(t) && /MARKET \$\d/.test(t) || /LOW .*\$\d.*MARKET .*\$\d/.test(t));
  ok('card page lists printings with TCGplayer LOW / MID / MARKET', prints > 20 && priced.length / prints > 0.6, `${prints} printings, ${priced.length} priced; e.g. "${priced[0]}"`);
  await shot(page, 'card-versions');
  await page.getByRole('button', { name: 'Add to a list' }).click();
  await page.locator('.sheet .chip', { hasText: 'My Binder' }).click();
  await page.getByRole('button', { name: 'Increase' }).click();
  await shot(page, 'add-sheet');
  await page.locator('.sheet button.primary', { hasText: 'Add 2 to My Binder' }).click();
  await page.waitForSelector('text=Added 2× Sol Ring to My Binder');
  ok('added 2× Sol Ring to binder', true);

  // collection totals
  await tab(page, 'Collection');
  await page.waitForSelector('[data-testid=collection-value]');
  await page.waitForFunction(() => /\$[1-9]/.test(document.querySelector('[data-testid=collection-value]')?.textContent || ''), null, { timeout: 30000 });
  const value = await page.textContent('[data-testid=collection-value]');
  const lowText = await page.locator('.panel').first().innerText();
  ok('collection shows total TCG Market value and TCG Low', /\$\d/.test(value) && /TCG Low \$\d/.test(lowText.replace(/\s+/g, ' ')), `${value} | ${lowText.replace(/\s+/g, ' ').slice(0, 80)}`);
  await shot(page, 'collection-value');

  // switch the owned copy to another printing from the entry sheet's version picker
  const setCn = (t) => (t.replace(/\s+/g, ' ').match(/\b[A-Z0-9]{2,6} #\S+/) || [''])[0];
  await page.locator('.binder-row', { hasText: 'My Binder' }).click();
  await page.waitForSelector('.entry-row', { timeout: 30000 });
  const beforeVer = setCn(await page.locator('.entry-row .meta').first().innerText());
  await page.locator('.entry-row').first().click();
  await page.getByRole('button', { name: 'Change version' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.sheet .panel .list-row').length > 20, null, { timeout: 30000 });
  const versionRows = (await page.locator('.sheet .panel .list-row').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const versionPriced = versionRows.filter((t) => /M \$\d/.test(t)).length;
  const target = versionRows.findIndex((t) => setCn(t) && setCn(t) !== beforeVer && /M \$\d/.test(t));
  const targetVer = setCn(versionRows[target] ?? '');
  await shot(page, 'change-version');
  await page.locator('.sheet .panel .list-row').nth(target).click();
  await page.waitForSelector('text=Version changed', { timeout: 30000 });
  await page.waitForFunction((want) => [...document.querySelectorAll('.entry-row .meta')].some((m) => m.textContent.replace(/\s+/g, ' ').includes(want)), targetVer, { timeout: 30000 });
  const afterRows = (await page.locator('.entry-row').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  ok('entry sheet lists printings with Low/Market and switches the owned copy to another version', target >= 0 && afterRows.length === 1 && afterRows[0].includes(targetVer) && /^2×/.test(afterRows[0]) && versionPriced / versionRows.length > 0.6, `${beforeVer} → ${targetVer}; ${versionPriced}/${versionRows.length} versions priced; row "${afterRows[0]}"`);
  await shot(page, 'version-changed');

  // Add card by name inside the binder → choose the exact version from the same list (with prices) as the card page
  await page.fill('input[aria-label="Add card by name"]', 'lightning bolt');
  await page.waitForSelector('.dropdown .suggestion-row');
  await shot(page, 'quick-add-dropdown');
  await page.locator('.dropdown .suggestion', { hasText: 'Lightning Bolt' }).first().click();
  await page.waitForFunction(() => document.querySelectorAll('.sheet .print').length > 20, null, { timeout: 30000 });
  const pickRows = (await page.locator('.sheet .print').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const pickPriced = pickRows.filter((t) => /LOW .*\$\d.*MARKET .*\$\d/.test(t)).length;
  const thumbLoaded = await page
    .waitForFunction(() => { const i = document.querySelector('.sheet .print img'); return !!i && i.complete && i.naturalWidth > 0; }, null, { timeout: 30000 })
    .then(() => true, () => false);
  await shot(page, 'picker-versions');
  await page.getByRole('button', { name: 'Add Magic 2010 #146', exact: true }).click();
  await page.waitForSelector('.sheet button.primary >> text=Add 1 to My Binder');
  const addHead = (await page.locator('.sheet').last().innerText()).replace(/\s+/g, ' ');
  // stacked sheets, DOM order: picker backdrop, picker sheet, add backdrop, add sheet — each layer must sit above the previous
  const zs = await page.$$eval('.sheet-backdrop, .sheet', (els) => els.map((e) => Number(getComputedStyle(e).zIndex)));
  const stackOk = zs.length === 4 && zs.every((z, i) => i === 0 || z > zs[i - 1]);
  await shot(page, 'picker-add-sheet');
  await page.locator('.sheet button.primary', { hasText: 'Add 1 to My Binder' }).click();
  await page.waitForSelector('text=Added 1× Lightning Bolt to My Binder');
  await page.waitForFunction(() => [...document.querySelectorAll('.entry-row')].some((r) => r.textContent.includes('Lightning Bolt') && r.textContent.includes('M10 #146')), null, { timeout: 30000 });
  const sheetsLeft = await page.locator('.sheet').count();
  const scrollLocked = await page.evaluate(() => document.body.style.overflow === 'hidden');
  ok(
    'Add card by name → choose version: printings with LOW/MARKET, add sheet aimed at this binder, exact printing added',
    pickRows.length > 20 && pickPriced / pickRows.length > 0.6 && thumbLoaded && stackOk && /Magic 2010 · #146/.test(addHead) && /Market \$\d/.test(addHead) && sheetsLeft === 0 && !scrollLocked,
    `${pickPriced}/${pickRows.length} versions priced; thumbs load ${thumbLoaded}; z-stack ${zs.join('<')}; "${addHead.slice(0, 60)}"; sheets left ${sheetsLeft}, scroll locked ${scrollLocked}`,
  );
  await shot(page, 'picker-added');

  // import a Commander deck (text)
  await tab(page, 'Decks');
  await page.getByRole('button', { name: 'Import deck' }).click();
  await page.fill('textarea[aria-label="Paste list"]', DECK);
  await page.fill('input[aria-label="Name for the new list"]', 'E2E Atraxa');
  await page.locator('.sheet button.primary').click(); // Check lines
  await page.waitForSelector('text=line(s) matched', { timeout: 60000 });
  await shot(page, 'import-review');
  await page.locator('.sheet button.primary', { hasText: 'Import' }).click();
  await page.waitForSelector('.header h1 >> text=E2E Atraxa', { timeout: 30000 });
  await page.waitForSelector('.header .sub >> text=100 cards', { timeout: 30000 });
  ok('deck text imported (commander section recognised, 100 cards)', true);
  await shot(page, 'deck-cards');

  // legality + bracket
  await page.locator('.tabs button', { hasText: 'Check' }).click();
  await page.waitForSelector('text=Legal Commander deck', { timeout: 60000 });
  const b1 = await page.textContent('.bracket-num');
  const b1name = await page.locator('.bracket-num + .grow .bold').textContent();
  ok('legal 100-card deck → Bracket 2 Battlecruiser', b1.trim() === '2' && b1name.trim() === 'Battlecruiser', `${b1} ${b1name}`);
  await shot(page, 'deck-check-legal');

  // add a Game Changer via quick add → 101 cards + Bracket 3
  await page.locator('.tabs button', { hasText: 'Cards' }).click();
  await page.fill('input[aria-label="Add card by name"]', 'demonic tutor');
  await page.getByRole('button', { name: 'Quick add Demonic Tutor', exact: true }).click(); // one-tap path, default printing
  await page.waitForSelector('text=Added Demonic Tutor');
  await page.locator('.tabs button', { hasText: 'Check' }).click();
  await page.waitForSelector('text=1 problem found', { timeout: 60000 });
  const issues = await page.locator('.issue.error').allInnerTexts();
  await page.waitForFunction(() => document.querySelector('.bracket-num')?.textContent?.trim() === '3', null, { timeout: 30000 });
  const gcPanel = await page.locator('.panel', { hasText: 'Game Changers (1)' }).innerText();
  ok('101 cards flagged and Game Changer → Bracket 3 Clash', issues.some((t) => /101 cards/.test(t)) && /Demonic Tutor/.test(gcPanel), issues.join(' / '));
  await shot(page, 'deck-check-bracket3');

  // stats tab renders
  await page.locator('.tabs button', { hasText: 'Stats' }).click();
  await page.waitForSelector('svg.chart');
  ok('deck stats chart renders', await page.locator('svg.chart').count() > 0);
  await shot(page, 'deck-stats');

  // sample opening hand
  await page.locator('.tabs button', { hasText: 'Hand' }).click();
  await page.waitForSelector('.hand img');
  const handSize = await page.locator('.hand img').count();
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  const afterDraw = await page.locator('.hand img').count();
  const handLoaded = await page
    .waitForFunction(() => [...document.querySelectorAll('.hand img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 30000 })
    .then(() => true, () => false);
  ok('sample hand deals 7 cards, Draw adds one, card images load', handSize === 7 && afterDraw === 8 && handLoaded, `${handSize} → ${afterDraw}, images loaded: ${handLoaded}`);
  await shot(page, 'sample-hand');

  // export deck text (ManaBox / Arena)
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.locator('.sheet .list-row', { hasText: 'Export' }).click();
  const deckText = await page.inputValue('textarea[aria-label="Export preview"]');
  ok('deck exports as ManaBox/Arena text with sections and set codes', /^Commander\n1 Atraxa, Praetors' Voice \([A-Z0-9]+\) \S+\n\nDeck\n/.test(deckText) && /\n1 Demonic Tutor \(/.test(deckText), deckText.split('\n').slice(0, 4).join(' | '));
  await shot(page, 'export-deck');
  await page.locator('.sheet .chip', { hasText: 'ManaBox CSV' }).click();
  const deckCsv = await page.inputValue('textarea[aria-label="Export preview"]');
  ok('ManaBox CSV export has the exact ManaBox header', deckCsv.split('\n')[0] === MANABOX_HEADER);
  await page.getByRole('button', { name: 'Close' }).click();

  // import a ManaBox CSV into a new binder
  await tab(page, 'Collection');
  await page.getByRole('button', { name: 'Import CSV' }).click();
  await page.fill('textarea[aria-label="Paste list"]', MANABOX_CSV);
  await page.waitForSelector('text=ManaBox CSV');
  await page.locator('.sheet .pill', { hasText: 'New binder' }).click();
  await page.fill('input[aria-label="Name for the new list"]', 'From ManaBox');
  await page.locator('.sheet button.primary').click();
  await page.waitForSelector('text=line(s) matched', { timeout: 60000 });
  await page.locator('.sheet button.primary', { hasText: 'Import 4 cards' }).click();
  await page.waitForSelector('.header h1 >> text=From ManaBox', { timeout: 30000 });
  await page.waitForSelector('.header .sub >> text=4 cards', { timeout: 30000 });
  const rows = await page.locator('.entry-row').allInnerTexts();
  ok('ManaBox CSV imported with condition & language preserved', rows.length === 3 && rows.some((r) => /DE/.test(r) && /GD/.test(r)) && rows.some((r) => /PL/.test(r)), rows.map((r) => r.replace(/\s+/g, ' ')).join(' / '));
  await shot(page, 'imported-binder');

  // round-trip: export that binder as ManaBox CSV
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.locator('.sheet .list-row', { hasText: 'Export' }).click();
  const binderCsv = await page.inputValue('textarea[aria-label="Export preview"]');
  const lines = binderCsv.trim().split('\n');
  ok('binder → ManaBox CSV round-trip keeps Scryfall IDs, conditions, languages', lines[0] === MANABOX_HEADER && lines.length === 4 && binderCsv.includes('977f1b44-166c-4faf-8a7b-d431707e90ce') && binderCsv.includes(',good,de,') && binderCsv.includes(',played,de,'), lines.slice(1).join(' | '));
  await page.getByRole('button', { name: 'Close' }).click();

  // life counter: tap the lower half of a player's panel, survive a reload, back to Decks
  await tab(page, 'Decks');
  await page.getByRole('button', { name: 'Life counter' }).click();
  await page.waitForSelector('text=Player 4');
  await page.getByRole('button', { name: 'Player 3 minus one life' }).click();
  await page.getByRole('button', { name: 'Player 3 minus one life' }).click();
  // the toast host is also aria-live (an earlier "Imported 4 cards" toast can still be on screen)
  const lifeTotals = () => page.$$eval('[aria-live=polite]:not(.toast-wrap)', (els) => els.map((e) => Number(e.textContent)));
  const life1 = await lifeTotals();
  await shot(page, 'life-counter');
  await page.reload();
  await page.waitForSelector('text=Player 4');
  const life2 = await lifeTotals();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.waitForSelector('.deck-tile', { timeout: 30000 });
  ok('life counter: 4 players at 40, taps change life and survive a reload', JSON.stringify(life1) === '[40,40,38,40]' && JSON.stringify(life2) === '[40,40,38,40]', `${JSON.stringify(life1)} → reload → ${JSON.stringify(life2)}`);

  ok('no uncaught errors on device 1', page.errors.length === 0, page.errors.slice(0, 3).join(' / '));
  await ctx.close();

  // ---------- device 2: fresh browser, same account ----------
  const d2 = await newPage();
  await d2.page.goto(`${base}#/login`);
  await d2.page.fill('input[type=email]', email);
  await d2.page.fill('input[type=password]', password);
  await d2.page.locator('form button[type=submit]').click();
  await d2.page.waitForSelector('text=From ManaBox', { timeout: 30000 });
  const collText = (await d2.page.locator('.screen').innerText()).replace(/\s+/g, ' ');
  ok('second device sees binders synced from the cloud', /My Binder/.test(collText) && /From ManaBox/.test(collText), collText.slice(0, 140));
  ok('ManaBox purchase prices keep their currency (EUR shown as €, not $)', /Paid €1\.16/.test(collText) && !/Paid \$/.test(collText), (collText.match(/Paid [^A-Z]*/) || ['no Paid'])[0]);
  await shot(d2.page, 'device2-collection');
  await tab(d2.page, 'Decks');
  await d2.page.waitForSelector('.deck-tile', { timeout: 30000 });
  const tile = await d2.page.locator('.deck-tile').first().getAttribute('aria-label');
  ok('second device sees the deck with all 101 cards', /E2E Atraxa, 101 cards/.test(tile), tile);
  await shot(d2.page, 'device2-decks');

  // cleanup: delete data via the app
  await tab(d2.page, 'Profile');
  await d2.page.getByRole('button', { name: 'Delete all my data' }).click();
  await d2.page.waitForSelector('text=All data deleted', { timeout: 30000 });
  ok('test data deleted', true);

  // check Firestore itself (REST API, signed in as the test user) — nothing may be left under users/{uid}
  if (API_KEY) {
    const s = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    })).json();
    const userPath = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/users/${s.localId}`;
    const H = { Authorization: `Bearer ${s.idToken}` };
    const userDocStatus = (await fetch(userPath, { headers: H })).status;
    const left = {};
    for (const col of ['lists', 'entries', 'meta']) {
      const r = await fetch(`${userPath}/${col}?pageSize=50`, { headers: H });
      left[col] = r.ok ? ((await r.json()).documents ?? []).length : `HTTP ${r.status}`;
    }
    ok('"Delete all my data" leaves nothing in Firestore (profile doc, lists, entries, history)', userDocStatus === 404 && Object.values(left).every((n) => n === 0), `users/{uid} → HTTP ${userDocStatus}; ${JSON.stringify(left)}`);
  }
  ok('no uncaught errors on device 2', d2.page.errors.length === 0, d2.page.errors.slice(0, 3).join(' / '));
  await d2.ctx.close();
} catch (e) {
  exitCode = 1;
  console.error('E2E FAILED:', e.message);
} finally {
  // delete the throw-away auth account
  if (API_KEY) {
    try {
      const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      });
      const j = await r.json();
      if (j.idToken) {
        await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${API_KEY}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: j.idToken }),
        });
        console.log('cleanup: test account deleted');
      }
    } catch (err) {
      console.warn('cleanup failed', err.message);
    }
  }
  await browser.close();
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  process.exit(exitCode);
}
