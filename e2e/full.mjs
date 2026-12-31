/**
 * End-to-end verification on an emulated iPhone 17 Pro:
 *   node e2e/full.mjs <baseUrl> <screenshotDir>
 * Creates a throw-away account, exercises every core feature, verifies cloud persistence from a
 * second fresh browser ("another device"), then deletes the test data and the test account.
 */
import { mkdir, writeFile } from 'node:fs/promises';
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
let current = null; // the page under test: screenshot + navigation state if something fails

function ok(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  // DEBUG_NAV=1: each tab's screens after every check
  if (process.env.DEBUG_NAV && current) void current.evaluate(() => JSON.stringify(history.state?.nav?.stacks)).then((v) => console.log(`      nav ${v}`), () => {});
  if (!cond) throw new Error(`Assertion failed: ${name} ${detail}`);
}

async function newPage() {
  const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'] });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // (the OCR engine's image library logs things like "Error in pixScanForForeground: invalid box": not app errors)
  page.on('console', (m) => m.type() === 'error' && !/favicon|ERR_|Failed to load resource|^Error in (box|pix)\w*:|diacritics|Estimating resolution/.test(m.text()) && page.errors.push(m.text()));
  return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: `${out}/${String(++step).padStart(2, '0')}-${name}.png` });
const tab = (page, name) => page.locator('nav.tabbar a', { hasText: name }).click();
// tabs remember the screen they were left on; tapping the tab you're on goes back to its first screen
async function tabRoot(page, name) {
  const root = `#/${name.toLowerCase()}`;
  await tab(page, name);
  if ((await page.evaluate(() => location.hash.split('?')[0])) !== root) await tab(page, name);
  await page.waitForFunction((h) => location.hash.split('?')[0] === h, root);
}
// every tab's screens stay loaded (hidden): only look at what is on screen
const onScreen = (sel) => `.pane:not([hidden]) ${sel}`;
const flat = (t) => t.replace(/\s+/g, ' ').trim();
/** what a card's row in a binder, list or deck has */
const rowParts = (page, name) =>
  page
    .locator('.entry-row:visible', { has: page.getByRole('button', { name: `Edit ${name}`, exact: true }) })
    .first()
    .evaluate((r, n) => ({ view: !!r.querySelector(`[aria-label="View ${n}"]`), edit: !!r.querySelector(`[aria-label="Edit ${n}"]`), mana: !!r.querySelector('.mana'), parts: [...r.querySelectorAll('.entry-main > *, .row-icons > *')].map((e) => e.className.split(' ')[0]).join(' ') }), name);
/** Prices & links in the open edit sheet: closed at first? how many links once tapped? (left open) */
async function sheetPrices(page) {
  const head = page.locator('.sheet .prices-head');
  await head.waitFor();
  const closed = (await head.getAttribute('aria-expanded')) === 'false' && (await page.locator('.sheet [data-testid=store-prices]').count()) === 0;
  await head.click();
  await page.waitForSelector('.sheet [data-testid=store-prices]', { timeout: 30000 });
  return { closed, links: await page.locator('.sheet [data-testid=store-prices] a[aria-label^="Open on "]').count() };
}
/** the top of a Commander deck's page: bracket and Game Changers, and what is the first thing under the header */
const deckFacts = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector('.pane:not([hidden])');
    const text = (id) => pane.querySelector(`[data-testid=${id}]`)?.innerText.replace(/\s+/g, ' ').trim() ?? '';
    const top = (id) => pane.querySelector(`[data-testid=${id}]`)?.getBoundingClientRect().top ?? Infinity;
    return { bracket: text('deck-bracket'), gameChangers: text('deck-gamechangers'), aboveValue: Math.max(top('deck-bracket'), top('deck-gamechangers')) < top('list-value') };
  });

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
  current = page;
  await page.goto(base);
  await page.waitForSelector('text=Find any Magic card');
  ok('app loads on iPhone viewport', true, `${page.viewportSize().width}x${page.viewportSize().height}`);

  // type-ahead: best 10 suggestions
  await page.fill('input[aria-label="Search cards"]:visible', 'atrxa praetor');
  await page.waitForSelector('[role="option"]:visible');
  await page.waitForTimeout(400);
  const sugg = await page.$$eval(onScreen('[role="option"]'), (els) => els.map((e) => e.querySelector('.grow')?.textContent.trim() ?? e.textContent.replace(/^\d+/, '').trim()));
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
  await page.waitForSelector('.binder-row:visible >> text=My Binder', { timeout: 30000 });
  ok('account created and starter binder synced from Firestore', true, email);
  await shot(page, 'collection-empty');

  // search → card → versions with TCG prices → add to binder
  await tab(page, 'Search');
  // the Search tab still has the earlier text: wait for the suggestions of the new text before tapping
  await page.fill('input[aria-label="Search cards"]:visible', 'sol ring');
  await page.waitForFunction(() => /^1\s*Sol Ring/.test(document.querySelector('.pane:not([hidden]) [role="option"]')?.textContent.trim() || ''), null, { timeout: 30000 });
  await page.locator('[role="option"]:visible').first().click();
  await page.waitForSelector('.print', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('.print').length > 20, null, { timeout: 30000 });
  const printTexts = (await page.locator('.print:visible').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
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
  await page.waitForFunction(() => /You own 2/.test(document.querySelector('.pane:not([hidden]) [data-testid=owned]')?.textContent || ''), null, { timeout: 30000 });
  const ownedCard = (await page.locator('[data-testid=owned]:visible').innerText()).replace(/\s+/g, ' ');
  await shot(page, 'card-owned');
  ok('card page shows what you already have (copies owned, where, this printing)', /You own 2/.test(ownedCard) && /My Binder · 2/.test(ownedCard) && /this printing: 2/.test(ownedCard), ownedCard);
  // Prices & links: closed until tapped, the closed row shows the main price; once opened it stays open on this page
  const pricesHead = page.locator(onScreen('.prices-head'));
  const closedPrices = {
    expanded: await pricesHead.getAttribute('aria-expanded'),
    lists: await page.locator(onScreen('[data-testid=store-prices]')).count(),
    main: (await page.locator(onScreen('[data-testid=prices-main]')).innerText()).replace(/\s+/g, ' '),
  };
  await pricesHead.click();
  await page.waitForSelector(onScreen('[data-testid=store-prices]'));
  const storeRows = await page.locator(onScreen('[data-testid=store-prices] .store-row')).count();
  const openLinks = await page.locator(onScreen('[data-testid=store-prices] a[aria-label^="Open on "]')).count();
  await shot(page, 'card-prices-open');
  await tab(page, 'Decks');
  await tab(page, 'Search');
  await page.waitForSelector(onScreen('.prices-head'));
  const keptOpen = await page.locator(onScreen('.prices-head')).getAttribute('aria-expanded');
  ok(
    'card page: Prices & links is closed until tapped (the closed row shows the main price); tapped, it lists every store with an Open link and stays open after a tab switch',
    closedPrices.expanded === 'false' && closedPrices.lists === 0 && /^\$\d[\d,]*\.\d\d TCGplayer Market$/.test(closedPrices.main) && storeRows === 6 && openLinks === 6 && keptOpen === 'true',
    `closed row: ${closedPrices.main}; opened: ${storeRows} sites, ${openLinks} Open links; after a tab switch: open ${keptOpen}`,
  );
  await page.getByRole('button', { name: 'Back' }).click();
  const keptQuery = await page.inputValue('input[aria-label="Search cards"]:visible');
  await page.click('input[aria-label="Search cards"]:visible');
  await page.waitForSelector('[role="option"]:visible');
  const ownedSugg = (await page.locator('[role="option"]:visible').first().innerText()).replace(/\s+/g, ' ');
  ok('Back keeps the search text; suggestions mark cards you own', keptQuery === 'sol ring' && /Sol Ring/.test(ownedSugg) && /Own 2/.test(ownedSugg), `"${keptQuery}" · ${ownedSugg}`);
  // the same card opened again is a new card page: Prices & links starts closed again
  await page.locator('[role="option"]:visible').first().click();
  await page.waitForSelector(onScreen('.prices-head'), { timeout: 30000 });
  const reopenedPrices = await page.locator(onScreen('.prices-head')).getAttribute('aria-expanded');
  await page.getByRole('button', { name: 'Back' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#/search'));
  ok('a card page opened again starts with Prices & links closed', reopenedPrices === 'false', `open ${reopenedPrices}`);

  // collection totals
  await tab(page, 'Collection');
  await page.waitForSelector('[data-testid=collection-value]');
  await page.waitForFunction(() => /\$[1-9]/.test(document.querySelector('[data-testid=collection-value]')?.textContent || ''), null, { timeout: 30000 });
  const value = await page.textContent('[data-testid=collection-value]');
  const lowText = await page.locator('.panel:visible').first().innerText();
  ok('collection shows total TCG Market value and TCG Low', /\$\d/.test(value) && /TCGplayer Low \$\d/.test(lowText.replace(/\s+/g, ' ')), `${value} | ${lowText.replace(/\s+/g, ' ').slice(0, 80)}`);
  await shot(page, 'collection-value');

  // switch the owned copy to another printing from the entry sheet's version picker
  const setCn = (t) => (t.replace(/\s+/g, ' ').match(/\b[A-Z0-9]{2,6} #\S+/) || [''])[0];
  await page.locator('.binder-row:visible', { hasText: 'My Binder' }).click();
  await page.waitForSelector('.entry-row:visible', { timeout: 30000 });
  const beforeVer = setCn(await page.locator('.entry-row:visible .meta').first().innerText());
  const row = await rowParts(page, 'Sol Ring');
  await shot(page, 'binder-row-icons');
  await page.getByRole('button', { name: 'View Sol Ring' }).click();
  await page.waitForSelector('.header h1 >> text=Sol Ring', { timeout: 30000 });
  const viewHash = await page.evaluate(() => location.hash);
  const viewTab = (await page.locator('nav.tabbar a.active').innerText()).trim();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.waitForSelector('.header h1 >> text=My Binder');
  ok('binder rows: 👁 View (opens the card page in Collection; Back returns) and ✏️ Edit, no mana cost', row.view && row.edit && !row.mana && /^#\/card\//.test(viewHash) && viewTab === 'Collection', JSON.stringify({ ...row, viewHash, viewTab }));
  await page.getByRole('button', { name: 'Edit Sol Ring' }).click();
  const binderPrices = await sheetPrices(page);
  ok('binder: a card opens with Prices & links closed; tapped, it lists every store with an Open link', binderPrices.closed && binderPrices.links === 6, JSON.stringify(binderPrices));
  await page.getByRole('button', { name: 'Change version' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.sheet .panel .list-row').length > 20, null, { timeout: 30000 });
  const versionRows = (await page.locator('.sheet .panel .list-row').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const versionPriced = versionRows.filter((t) => /M \$\d/.test(t)).length;
  const target = versionRows.findIndex((t) => setCn(t) && setCn(t) !== beforeVer && /M \$\d/.test(t));
  const targetVer = setCn(versionRows[target] ?? '');
  await shot(page, 'change-version');
  await page.locator('.sheet .panel .list-row').nth(target).click();
  await page.waitForSelector('text=Version changed', { timeout: 30000 });
  await page.waitForFunction((want) => [...document.querySelectorAll('.pane:not([hidden]) .entry-row .meta')].some((m) => m.textContent.replace(/\s+/g, ' ').includes(want)), targetVer, { timeout: 30000 });
  const afterRows = (await page.locator('.entry-row:visible').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  ok('entry sheet lists printings with Low/Market and switches the owned copy to another version', target >= 0 && afterRows.length === 1 && afterRows[0].includes(targetVer) && /^2×/.test(afterRows[0]) && versionPriced / versionRows.length > 0.6, `${beforeVer} → ${targetVer}; ${versionPriced}/${versionRows.length} versions priced; row "${afterRows[0]}"`);
  await shot(page, 'version-changed');

  // Add card by name inside the binder → choose the exact version from the same list (with prices) as the card page
  await page.fill('input[aria-label="Add card by name"]:visible', 'lightning bolt');
  await page.waitForSelector('.dropdown:visible .suggestion-row');
  const dropPictures = await page
    .waitForFunction(() => { const r = [...document.querySelectorAll('.pane:not([hidden]) .dropdown .suggestion-row')]; return r.length > 0 && r.every((x) => x.querySelector('.name-thumb img')?.naturalWidth > 0) ? r.length : false; }, null, { timeout: 20000 })
    .then((h) => h.jsonValue(), () => 0);
  await shot(page, 'quick-add-dropdown');
  // this binder is short: the list floats over the end of the page, and its last row must still come clear of the tab bar
  const lastRow = await page.evaluate(() => {
    window.scrollTo(0, 1e6);
    const row = [...document.querySelectorAll('.pane:not([hidden]) .dropdown .suggestion-row')].at(-1).getBoundingClientRect();
    const bar = document.querySelector('nav.tabbar').getBoundingClientRect();
    window.scrollTo(0, 0);
    return { bottom: Math.round(row.bottom), tabBar: Math.round(bar.top) };
  });
  ok('Add card by name: every suggestion shows a picture of the card, and the last one can be scrolled clear of the tab bar', dropPictures > 0 && lastRow.bottom <= lastRow.tabBar, `${dropPictures} suggestions with pictures; last row ends at ${lastRow.bottom}, tab bar starts at ${lastRow.tabBar}`);
  await page.locator('.dropdown:visible .suggestion', { hasText: 'Lightning Bolt' }).first().click();
  await page.waitForFunction(() => document.querySelectorAll('.sheet .print').length > 20, null, { timeout: 30000 });
  const pickRows = (await page.locator('.sheet .print').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const pickPriced = pickRows.filter((t) => /LOW .*\$\d.*MARKET .*\$\d/.test(t)).length;
  const thumbLoaded = await page
    .waitForFunction(() => { const i = document.querySelector('.sheet .print img'); return !!i && i.complete && i.naturalWidth > 0; }, null, { timeout: 30000 })
    .then(() => true, () => false);
  await shot(page, 'picker-versions');
  // every store's price + a link to its page for this exact printing (Magic 2010 #146) — links only, no buying
  await page.getByRole('button', { name: 'Prices and links for Magic 2010 #146', exact: true }).click();
  const store = page.locator('.sheet').last().locator('[data-testid=store-prices]');
  await store.waitFor();
  await page.waitForFunction(() => /cardkingdom\.com\/mtg\//.test([...document.querySelectorAll('.sheet')].pop()?.querySelector('a[aria-label="Open on Card Kingdom"]')?.href || ''), null, { timeout: 30000 });
  const sites = ['TCGplayer', 'Card Kingdom', 'Cardmarket', 'MTGGoldfish', 'Dragon Shield', 'Scryfall'];
  const hrefs = Object.fromEntries(await Promise.all(sites.map(async (n) => [n, await store.getByRole('link', { name: `Open on ${n}`, exact: true }).getAttribute('href')])));
  const storeText = (await store.innerText()).replace(/\s+/g, ' ');
  await shot(page, 'store-prices');
  ok(
    'each printing: every store price, plus Open links (no Buy) to that exact printing incl. Scryfall',
    hrefs['TCGplayer'] === 'https://www.tcgplayer.com/product/32656?Printing=Normal' &&
      hrefs['Card Kingdom'] === 'https://www.cardkingdom.com/mtg/2010-core-set/lightning-bolt' &&
      hrefs['Cardmarket'] === 'https://www.cardmarket.com/en/Magic/Products?idProduct=21192' &&
      hrefs['MTGGoldfish'] === 'https://www.mtggoldfish.com/price/Magic+2010/Lightning+Bolt' &&
      hrefs['Dragon Shield'] === 'https://mtg.dragonshield.com/card/m10_146_LightningBolt' &&
      hrefs['Scryfall'] === 'https://scryfall.com/card/m10/146' &&
      /Card Kingdom Retail \$\d/i.test(storeText) && /Cardmarket Trend \$\d/i.test(storeText) && /Market \$\d/i.test(storeText) &&
      !/\bBuy\b|cart/i.test(storeText),
    `${storeText.slice(0, 150)} | ${JSON.stringify(hrefs)}`,
  );
  await page.locator('.sheet').last().getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Add Magic 2010 #146', exact: true }).click();
  await page.waitForSelector('.sheet button.primary >> text=Add 1 to My Binder');
  const addHead = (await page.locator('.sheet').last().innerText()).replace(/\s+/g, ' ');
  // stacked sheets, DOM order: picker backdrop, picker sheet, add backdrop, add sheet — each layer must sit above the previous
  const zs = await page.$$eval('.sheet-backdrop, .sheet', (els) => els.map((e) => Number(getComputedStyle(e).zIndex)));
  const stackOk = zs.length === 4 && zs.every((z, i) => i === 0 || z > zs[i - 1]);
  await shot(page, 'picker-add-sheet');
  await page.locator('.sheet button.primary', { hasText: 'Add 1 to My Binder' }).click();
  await page.waitForSelector('text=Added 1× Lightning Bolt to My Binder');
  await page.waitForFunction(() => [...document.querySelectorAll('.pane:not([hidden]) .entry-row')].some((r) => r.textContent.includes('Lightning Bolt') && r.textContent.includes('M10 #146')), null, { timeout: 30000 });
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
  await page.waitForFunction(() => /Battlecruiser/.test(document.querySelector('[data-testid=deck-bracket]')?.textContent || ''), null, { timeout: 30000 });
  const facts2 = await deckFacts(page);
  ok('the top of a deck shows its bracket and number of Game Changers, above the value', facts2.bracket === 'Bracket 2 Battlecruiser' && facts2.gameChangers === 'Game Changers 0 none allowed' && facts2.aboveValue, JSON.stringify(facts2));
  // the cards of a deck look and open as in Collection
  const deckRow = await rowParts(page, 'Sol Ring');
  await shot(page, 'deck-cards');
  await page.getByRole('button', { name: 'View Sol Ring' }).click();
  await page.waitForSelector(onScreen('.prices-head'), { timeout: 30000 });
  const deckView = {
    hash: await page.evaluate(() => location.hash),
    tab: (await page.locator('nav.tabbar a.active').innerText()).trim(),
    pricesOpen: await page.locator(onScreen('.prices-head')).getAttribute('aria-expanded'),
  };
  await page.getByRole('button', { name: 'Back' }).click();
  await page.waitForSelector('.header h1 >> text=E2E Atraxa');
  ok(
    'deck rows are laid out as in a binder; 👁 View opens the card page in Decks with Prices & links closed, Back returns to the deck',
    deckRow.parts === row.parts && deckRow.view && deckRow.edit && !deckRow.mana && /^#\/card\//.test(deckView.hash) && deckView.tab === 'Decks' && deckView.pricesOpen === 'false',
    JSON.stringify({ ...deckRow, ...deckView }),
  );
  await page.getByRole('button', { name: 'Edit Sol Ring' }).click();
  const deckPrices = await sheetPrices(page);
  await shot(page, 'deck-edit-prices-open');
  await page.locator('.sheet').getByRole('button', { name: 'Close' }).click();
  await page.locator('.entry-row:visible .entry-main', { hasText: 'Arcane Signet' }).click(); // the row itself opens the same sheet
  const nextClosed = (await page.locator('.sheet .prices-head').getAttribute('aria-expanded')) === 'false';
  await shot(page, 'deck-edit');
  await page.locator('.sheet').getByRole('button', { name: 'Close' }).click();
  ok('deck: a card opens with Prices & links closed; tapped, it lists every store with an Open link; the next card starts closed again', deckPrices.closed && deckPrices.links === 6 && nextClosed, JSON.stringify({ ...deckPrices, nextClosed }));

  // legality + bracket
  await page.locator('.tabs button:visible', { hasText: 'Check' }).click();
  await page.waitForSelector('text=Legal Commander deck', { timeout: 60000 });
  const b1 = await page.textContent('.bracket-num');
  const b1name = await page.locator('.bracket-num + .grow .bold').textContent();
  ok('legal 100-card deck → Bracket 2 Battlecruiser', b1.trim() === '2' && b1name.trim() === 'Battlecruiser', `${b1} ${b1name}`);
  await shot(page, 'deck-check-legal');

  // add a Game Changer via quick add → 101 cards + Bracket 3
  await page.locator('.tabs button:visible', { hasText: 'Cards' }).click();
  await page.fill('input[aria-label="Add card by name"]:visible', 'demonic tutor');
  await page.getByRole('button', { name: 'Quick add Demonic Tutor', exact: true }).click(); // one-tap path, default printing
  await page.waitForSelector('text=Added Demonic Tutor');
  const addToast = (await page.locator('.toast').innerText()).replace(/\s+/g, ' ');
  await page.waitForFunction(() => /Clash/.test(document.querySelector('[data-testid=deck-bracket]')?.textContent || ''), null, { timeout: 30000 });
  const facts3 = await deckFacts(page);
  ok(
    'adding a Game Changer explains the bracket change and updates the top of the deck',
    /Game Changer \(Tutor\) → Bracket 3 Clash \(was 2\)/.test(addToast) && facts3.bracket === 'Bracket 3 Clash' && facts3.gameChangers === 'Game Changers 1 of 3 allowed',
    `${addToast} | ${facts3.bracket} | ${facts3.gameChangers}`,
  );
  await shot(page, 'bracket-toast');
  // the number is a shortcut to which ones they are
  await page.locator(onScreen('[data-testid=deck-gamechangers]')).click();
  const gcList = page.locator(onScreen('.check-part'), { has: page.locator('h3', { hasText: 'Game Changers (1)' }) });
  await gcList.waitFor({ timeout: 60000 });
  await page.waitForTimeout(900); // smooth scroll
  const gcView = await gcList.evaluate((el) => ({ top: Math.round(el.getBoundingClientRect().top), header: Math.round(document.querySelector('.pane:not([hidden]) .header').getBoundingClientRect().bottom), text: el.innerText.replace(/\s+/g, ' ').slice(0, 40), screen: innerHeight }));
  await shot(page, 'game-changers-list');
  ok('tapping the number of Game Changers shows which cards they are', /Demonic Tutor/.test(gcView.text) && gcView.top >= gcView.header && gcView.top < gcView.screen / 2, JSON.stringify(gcView));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator(onScreen('.tabs button'), { hasText: 'Cards' }).click();
  // return key → versions of the best match, with a warning before adding Permanent Fast Mana
  await page.fill('input[aria-label="Add card by name"]:visible', 'mana vault');
  await page.waitForFunction(() => /^Mana Vault/.test(document.querySelector('.pane:not([hidden]) .dropdown .suggestion-row')?.textContent.trim() || ''), null, { timeout: 30000 });
  await page.press('input[aria-label="Add card by name"]:visible', 'Enter');
  await page.waitForSelector('[data-testid=bracket-impact]', { timeout: 30000 });
  const warn = (await page.textContent('[data-testid=bracket-impact]')).replace(/\s+/g, ' ');
  const pickerTitle = await page.locator('.sheet .sheet-head h2').first().innerText();
  await page.waitForSelector('.sheet [data-testid=owned]', { timeout: 30000 });
  const vaultOwned = (await page.locator('.sheet [data-testid=owned]').first().innerText()).replace(/\s+/g, ' ');
  await shot(page, 'bracket-warning');
  ok(
    'return key opens the versions; restricted cards warn before adding; a card you don’t have says so',
    pickerTitle === 'Mana Vault' && /Game Changer \(Permanent Fast Mana\) → Bracket 4 High-Power \(was 3\)/.test(warn) && /Not in your collection, decks or lists yet/.test(vaultOwned),
    `${pickerTitle}: ${warn} | ${vaultOwned}`,
  );
  // an open sheet covers the tab bar (like iOS), so it can't be left by switching tabs — but it survives an app reload
  const tabBarCovered = await page.evaluate(() => {
    const a = document.querySelector('nav.tabbar a');
    const r = a.getBoundingClientRect();
    return !a.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  await page.reload();
  await page.waitForSelector('[data-testid=bracket-impact]', { timeout: 30000 });
  const pickerAgain = await page.locator('.sheet .sheet-head h2').first().innerText();
  ok('an open version picker covers the tab bar and is still open after an app reload', tabBarCovered && pickerAgain === 'Mana Vault', `tab bar covered: ${tabBarCovered}; after reload: ${pickerAgain}`);
  await page.locator('.sheet').last().getByRole('button', { name: 'Close' }).click();
  // before adding: what you own, and what this deck already has
  await page.fill('input[aria-label="Add card by name"]:visible', 'sol ring');
  await page.waitForFunction(() => /^Sol Ring/.test(document.querySelector('.pane:not([hidden]) .dropdown .suggestion-row')?.textContent.trim() || ''), null, { timeout: 30000 });
  const solSugg = (await page.locator('.dropdown:visible .suggestion-row').first().innerText()).replace(/\s+/g, ' ');
  await page.press('input[aria-label="Add card by name"]:visible', 'Enter');
  await page.waitForSelector('.sheet [data-testid=owned-target]', { timeout: 30000 });
  const solOwned = (await page.locator('.sheet [data-testid=owned]').first().innerText()).replace(/\s+/g, ' ');
  await shot(page, 'owned-picker');
  ok('suggestions and the version picker show copies owned and how many this deck already has', /Own 2/.test(solSugg) && /You own 2/.test(solOwned) && /E2E Atraxa already has 1/.test(solOwned), `${solSugg} | ${solOwned}`);
  await page.locator('.sheet').last().getByRole('button', { name: 'Close' }).click();
  await page.fill('input[aria-label="Add card by name"]:visible', '');
  // links only: nothing to buy in the deck menu
  await page.getByRole('button', { name: 'More actions' }).click();
  const menuText = (await page.locator('.sheet').last().innerText()).replace(/\s+/g, ' ');
  ok('no buy or cart options in the deck menu', !/\bbuy\b|cart/i.test(menuText), menuText.slice(0, 160));
  await page.locator('.sheet').last().getByRole('button', { name: 'Close' }).click();
  await page.locator('.tabs button:visible', { hasText: 'Check' }).click();
  await page.waitForSelector('text=1 problem found', { timeout: 60000 });
  const issues = await page.locator('.issue.error').allInnerTexts();
  await page.waitForFunction(() => document.querySelector('.bracket-num')?.textContent?.trim() === '3', null, { timeout: 30000 });
  const gcPanel = await page.locator('.panel', { hasText: 'Game Changers (1)' }).innerText();
  ok('101 cards flagged and Game Changer → Bracket 3 Clash', issues.some((t) => /101 cards/.test(t)) && /Demonic Tutor/.test(gcPanel), issues.join(' / '));
  await shot(page, 'deck-check-bracket3');

  // stats tab renders
  await page.locator('.tabs button:visible', { hasText: 'Stats' }).click();
  await page.waitForSelector('svg.chart');
  ok('deck stats chart renders', await page.locator('svg.chart').count() > 0);
  await shot(page, 'deck-stats');

  // sample opening hand
  await page.locator('.tabs button:visible', { hasText: 'Hand' }).click();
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

  // import a ManaBox CSV into a new binder (Collection still shows My Binder: tap the tab again for its first screen)
  await tab(page, 'Collection');
  await page.waitForSelector('.header h1 >> text=My Binder');
  await tabRoot(page, 'Collection');
  await page.getByRole('button', { name: 'Import CSV' }).click();
  await page.fill('textarea[aria-label="Paste list"]', MANABOX_CSV);
  await page.waitForSelector('.sheet >> text=ManaBox CSV');
  await page.locator('.sheet .pill', { hasText: 'New binder' }).click();
  await page.fill('input[aria-label="Name for the new list"]', 'From ManaBox');
  await page.locator('.sheet button.primary').click();
  await page.waitForSelector('text=line(s) matched', { timeout: 60000 });
  await page.locator('.sheet button.primary', { hasText: 'Import 4 cards' }).click();
  await page.waitForSelector('.header h1 >> text=From ManaBox', { timeout: 30000 });
  await page.waitForSelector('.header .sub >> text=4 cards', { timeout: 30000 });
  const rows = await page.locator('.entry-row:visible').allInnerTexts();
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
  await tabRoot(page, 'Decks');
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

  // ---------- each tab keeps its screen; a setting changed on another tab updates it in place ----------
  await page.locator('.deck-tile', { hasText: 'E2E Atraxa' }).click();
  await page.waitForSelector('.header h1 >> text=E2E Atraxa', { timeout: 30000 });
  await page.locator('.tabs button:visible', { hasText: 'Stats' }).click();
  await page.waitForSelector(onScreen('svg.chart'));
  await page.evaluate(() => window.scrollTo(0, 420));
  await page.waitForTimeout(300);
  const y1 = await page.evaluate(() => window.scrollY);
  const valueBefore = (await page.locator('[data-testid=list-value]:visible').innerText()).trim();

  // reference price settings (like ManaBox): Card Kingdom in NT$
  await tab(page, 'Profile');
  const version = (await page.textContent('[data-testid=app-version]')).trim();
  ok('Profile → About shows the app version', /^Version [0-9a-z.-]{3,}( · .+)?$/.test(version), version);
  await page.locator('[data-testid=price-settings] .field', { hasText: 'Main price' }).getByRole('button', { name: 'Card Kingdom', exact: true }).click();
  await page.locator('[data-testid=price-settings] .field', { hasText: 'Currency' }).getByRole('button', { name: 'NT$', exact: true }).click();
  // the change must reach the server before this "device" goes away (Firestore only resends it when the app is open again)
  await page.waitForSelector('[data-testid=settings-sync] >> text=Saved to your account', { timeout: 30000 });
  ok('price settings confirmed saved to the account', true, (await page.textContent('[data-testid=settings-sync]')).trim());
  await shot(page, 'price-settings');
  await tab(page, 'Decks');
  await page.waitForFunction(() => /NT\$[1-9]/.test(document.querySelector('.pane:not([hidden]) [data-testid=list-value]')?.textContent || ''), null, { timeout: 30000 });
  await page.waitForTimeout(500);
  const kept = await page.evaluate(() => {
    const pane = document.querySelector('.pane:not([hidden])');
    return {
      y: window.scrollY,
      head: pane?.querySelector('.header h1 > span')?.textContent.trim(),
      section: pane?.querySelector('.tabs button.active')?.textContent.trim(),
      label: [...(pane?.querySelectorAll('.small.muted') ?? [])].map((e) => e.textContent).find((t) => t.startsWith('Value (')),
      mostValuable: [...(pane?.querySelectorAll('h3') ?? [])].map((h) => h.textContent).find((t) => t.startsWith('Most valuable')),
    };
  });
  const valueAfter = (await page.locator('[data-testid=list-value]:visible').innerText()).trim();
  await shot(page, 'deck-kept-repriced');
  ok(
    'back on Decks: same deck, same Stats section and scroll position — prices now Card Kingdom in NT$',
    kept.head === 'E2E Atraxa' && kept.section === 'Stats' && Math.abs(kept.y - y1) <= 4 && kept.label === 'Value (Card Kingdom)' && /Card Kingdom/.test(kept.mostValuable) && /^\$/.test(valueBefore) && /^NT\$[1-9]/.test(valueAfter),
    JSON.stringify({ y1, ...kept, valueBefore, valueAfter }),
  );
  // the same after an app reload (e.g. the automatic update)
  await page.reload();
  await page.waitForSelector('.header h1 >> text=E2E Atraxa', { timeout: 30000 });
  await page.waitForSelector(onScreen('svg.chart'), { timeout: 30000 });
  await page.waitForFunction((y) => Math.abs(window.scrollY - y) <= 4, y1, { timeout: 8000 }).catch(() => {});
  const reloaded = await page.evaluate(() => ({ y: window.scrollY, hash: location.hash, section: document.querySelector('.pane:not([hidden]) .tabs button.active')?.textContent.trim() }));
  ok('after an app reload: same deck, section and scroll position', reloaded.section === 'Stats' && Math.abs(reloaded.y - y1) <= 4 && /^#\/list\//.test(reloaded.hash), JSON.stringify({ y1, ...reloaded }));

  await tabRoot(page, 'Collection');
  // "…" while Card Kingdom prices load, then the real (non-zero) total
  await page.waitForFunction(() => /NT\$[1-9]/.test(document.querySelector('[data-testid=collection-value]')?.textContent || ''), null, { timeout: 30000 });
  const ckPanel = (await page.locator('.panel:visible').first().innerText()).replace(/\s+/g, ' ');
  ok(
    'main price Card Kingdom + NT$ applies to the collection (cards Card Kingdom doesn\'t sell are listed)',
    /Collection value · Card Kingdom NT\$[1-9][\d,]*/.test(ckPanel) && /TCGplayer Low NT\$[1-9][\d,]*/.test(ckPanel) && /2 cards with no Card Kingdom price \(counted as 0\)/.test(ckPanel),
    ckPanel.slice(0, 200),
  );
  await shot(page, 'collection-ck-twd');
  const asOf = (await page.locator('[data-testid=prices-asof]:visible').innerText()).trim();
  ok('Collection shows when the prices were published (and they are fresh)', /^Prices as of /.test(asOf) && !/not refreshed/.test(asOf), asOf);

  ok('no uncaught errors on device 1', page.errors.length === 0, page.errors.slice(0, 3).join(' / '));
  await ctx.close();

  // ---------- device 2: fresh browser, same account ----------
  const d2 = await newPage();
  current = d2.page;
  await d2.page.goto(`${base}#/login`);
  await d2.page.fill('input[type=email]', email);
  await d2.page.fill('input[type=password]', password);
  await d2.page.locator('form button[type=submit]').click();
  await d2.page.waitForSelector('.binder-row:visible >> text=From ManaBox', { timeout: 30000 });
  // settings arrive with the account (user doc); Card Kingdom prices load on demand
  await d2.page.waitForFunction(() => /NT\$[1-9]/.test(document.querySelector('[data-testid=collection-value]')?.textContent || ''), null, { timeout: 30000 }).catch(() => {});
  const collText = (await d2.page.locator('.screen:visible').innerText()).replace(/\s+/g, ' ');
  ok('second device sees binders synced from the cloud', /My Binder/.test(collText) && /From ManaBox/.test(collText), collText.slice(0, 140));
  ok('price settings sync to the second device (Card Kingdom, NT$)', /Collection value · Card Kingdom NT\$[1-9]/.test(collText), collText.slice(0, 80));
  ok('ManaBox purchase prices keep their currency (EUR shown as €, not $)', /Paid €1\.16/.test(collText) && !/Paid \$/.test(collText), (collText.match(/Paid [^A-Z]*/) || ['no Paid'])[0]);
  await shot(d2.page, 'device2-collection');
  await tab(d2.page, 'Decks');
  await d2.page.waitForSelector('.deck-tile', { timeout: 30000 });
  await d2.page.waitForFunction(() => /Bracket \d/.test(document.querySelector('.deck-tile')?.getAttribute('aria-label') || ''), null, { timeout: 30000 }).catch(() => {});
  const tile = await d2.page.locator('.deck-tile').first().getAttribute('aria-label');
  ok('second device sees the deck with all 101 cards', /E2E Atraxa, 101 cards/.test(tile), tile);
  // (the mana symbols used to lie on top of the number of cards)
  const tileParts = await d2.page.locator('.deck-tile').first().evaluate((t) => {
    const box = (s) => t.querySelector(s).getBoundingClientRect();
    return { tags: t.querySelector('.fmt').innerText.replace(/\s+/g, ' ').trim(), count: t.querySelector('.bottom .small').textContent, symbols: t.querySelectorAll('.bottom .mana img').length, clear: box('.bottom .small').right <= box('.bottom .mana').left && [...t.querySelectorAll('.bottom .mana img')].every((i) => i.getBoundingClientRect().left >= box('.bottom .small').right) };
  });
  ok('deck tile shows the bracket, the number of Game Changers, and the card count clear of the mana symbols', /Bracket 3, 1 Game Changer$/.test(tile) && tileParts.tags === '3 Clash 1 GC' && /^101 · /.test(tileParts.count) && tileParts.symbols === 4 && tileParts.clear, `${tile} | ${JSON.stringify(tileParts)}`);
  await shot(d2.page, 'device2-decks');

  // ---------- Scan tab (photo): the scanned card's page opens with already-have-it; Add one, Add all ----------
  const solImg = await (await fetch('https://api.scryfall.com/cards/c21/263', { headers: { 'User-Agent': 'mtg-vault-e2e/1.0', Accept: 'application/json' } })).json();
  await writeFile(`${out}/scan-sol-ring.jpg`, Buffer.from(await (await fetch(solImg.image_uris.large, { headers: { 'User-Agent': 'mtg-vault-e2e/1.0' } })).arrayBuffer()));
  const scanRow = () => d2.page.locator(onScreen('[data-testid="scanned-row"]')).first();
  /** reads the photo; the card's page opens (as from Search): what it says, then Back to the Scan tab */
  const scanPhoto = async (shotName) => {
    await d2.page.setInputFiles(onScreen('[data-testid="scan-photo"]'), `${out}/scan-sol-ring.jpg`);
    await d2.page.waitForFunction((id) => location.hash.startsWith(`#/card/${id}`), solImg.id, { timeout: 60000 });
    await d2.page.waitForSelector(onScreen('[data-testid="owned"]'), { timeout: 30000 });
    const head = (await d2.page.locator(onScreen('.card-head')).innerText()).replace(/\s+/g, ' ');
    const owned = (await d2.page.locator(onScreen('[data-testid="owned"]')).innerText()).replace(/\s+/g, ' ');
    if (shotName) await shot(d2.page, shotName);
    await d2.page.locator(onScreen('button[aria-label="Back"]')).click();
    await d2.page.waitForFunction(() => location.hash === '#/scan', null, { timeout: 10000 });
    return { head, owned };
  };
  await tab(d2.page, 'Scan');
  const scan1 = await scanPhoto('scan-owned');
  const rowText = (await scanRow().innerText()).replace(/\s+/g, ' ');
  ok('a scanned card opens its page, which shows whether you already have it, and where', /C21 · #263/.test(scan1.head) && /You own 2 · in 1 binder · 1 deck/.test(scan1.owned) && /Own 2/.test(rowText), `${scan1.owned} | ${rowText}`);
  await d2.page.getByRole('button', { name: 'Add Sol Ring' }).click();
  await d2.page.waitForSelector('.sheet [data-testid="owned"]');
  const addSheetOwned = (await d2.page.locator('.sheet [data-testid="owned"]').innerText()).replace(/\s+/g, ' ');
  await d2.page.locator('.sheet button.chip', { hasText: 'My Binder' }).click();
  await d2.page.locator('.sheet button.primary', { hasText: 'Add 1 to My Binder' }).click();
  await d2.page.waitForFunction(() => /Own 3/.test(document.querySelector('.pane:not([hidden]) [data-testid="scanned-row"]')?.textContent || ''), null, { timeout: 15000 });
  ok('Add from the Scanned list: the sheet shows what you have, then the row says Own 3', /You own 2/.test(addSheetOwned), addSheetOwned);
  await d2.page.getByRole('button', { name: 'Add all…' }).click();
  await d2.page.locator('.sheet button.chip', { hasText: 'My Binder' }).click();
  await d2.page.locator('.sheet button.primary', { hasText: 'Add 1 to My Binder' }).click();
  await d2.page.waitForSelector(onScreen('[data-testid="scanned-row"]'), { state: 'detached', timeout: 15000 });
  await d2.page.waitForSelector('.toast.error', { state: 'detached', timeout: 10000 }).catch(() => undefined);
  const scan2 = await scanPhoto();
  ok('Add all puts the scanned cards in the binder and empties the Scanned list', /You own 4/.test(scan2.owned), scan2.owned);

  // a card that only exists in surge foil, scanned by an older version of the app (no finish stored): Add all saves it as
  // what it is (it used to become a Normal copy without a price)
  await d2.page.evaluate(() => {
    const c = { tcg: 517966, tcgE: null, usd: null, usdF: 300, usdE: null, eur: null, eurF: null, rarity: 'mythic' };
    localStorage.setItem('mtgvault:scanned', JSON.stringify([{ key: 'ring:1', sid: '6e817a37-235f-46fd-b857-9003b2264d10', oid: 'ring', name: 'The One Ring', set: 'ltr', setName: 'The Lord of the Rings: Tales of Middle-earth', cn: '791', qty: 1, how: 'printing', at: 1, c }]));
  });
  await d2.page.reload();
  await d2.page.waitForFunction(() => /#791 Surge Foil/.test(document.querySelector('.pane:not([hidden]) [data-testid="scanned-row"]')?.textContent.replace(/\s+/g, ' ') || ''), null, { timeout: 30000 });
  await d2.page.getByRole('button', { name: 'Add all…' }).click();
  await d2.page.locator('.sheet button.chip', { hasText: 'My Binder' }).click();
  await d2.page.locator('.sheet button.primary', { hasText: 'Add 1 to My Binder' }).click();
  await d2.page.locator('.toast button', { hasText: 'View' }).click();
  await d2.page.waitForSelector('.header h1 >> text=My Binder');
  const ring = d2.page.locator('.entry-row:visible', { hasText: 'The One Ring' });
  await ring.waitFor({ timeout: 30000 });
  await d2.page.waitForFunction(() => /\$[1-9]/.test([...document.querySelectorAll('.pane:not([hidden]) .entry-row')].find((r) => /The One Ring/.test(r.textContent))?.querySelector('.price')?.textContent || ''), null, { timeout: 30000 }).catch(() => undefined);
  const ringRow = (await ring.innerText()).replace(/\s+/g, ' ');
  await shot(d2.page, 'surge-foil-in-binder');
  await d2.page.getByRole('button', { name: 'Edit The One Ring' }).click();
  await d2.page.locator('.sheet .field', { hasText: 'Finish' }).locator('.chip', { hasText: 'Surge Foil' }).waitFor({ timeout: 30000 });
  const finishChips = await d2.page.locator('.sheet .field', { hasText: 'Finish' }).locator('.chip').allInnerTexts();
  await d2.page.locator('.sheet').last().getByRole('button', { name: 'Close' }).click();
  await d2.page.getByRole('button', { name: 'More actions' }).click();
  await d2.page.locator('.sheet .list-row', { hasText: 'Export' }).click();
  const ringCsv = (await d2.page.inputValue('textarea[aria-label="Export preview"]')).split('\n').find((l) => l.startsWith('The One Ring')) ?? '';
  await d2.page.locator('.sheet').last().getByRole('button', { name: 'Close' }).click();
  ok(
    'Scan → Add all saves a surge-only card as Surge Foil with its price; ManaBox export still says foil',
    /LTR #791 Surge Foil/.test(ringRow) && /\$[1-9]/.test(ringRow) && finishChips.join() === 'Surge Foil' && /^The One Ring,LTR,[^,]+(?:,[^,]+)*,791,foil,/.test(ringCsv),
    `${ringRow} | finishes: ${finishChips.join(', ')} | ${ringCsv.slice(0, 90)}`,
  );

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
  if (current) {
    await current.screenshot({ path: `${out}/zz-failure.png` }).catch(() => {});
    console.error('  at', await current.evaluate(() => location.hash).catch(() => '?'), '| errors:', current.errors.slice(0, 3).join(' / '));
    console.error('  nav', await current.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('mtgvault:nav') || '{}').nav)).catch(() => '?'));
  }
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
        // a run that stopped early leaves its data behind: delete it (as the test user) before the account
        const userPath = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/users/${j.localId}`;
        const H = { Authorization: `Bearer ${j.idToken}` };
        let removed = 0;
        for (const col of ['lists', 'entries', 'meta']) {
          for (let page = 0; page < 20; page++) {
            const docs = (await (await fetch(`${userPath}/${col}?pageSize=300`, { headers: H })).json().catch(() => ({}))).documents ?? [];
            if (!docs.length) break;
            await Promise.all(docs.map((d) => fetch(`https://firestore.googleapis.com/v1/${d.name}`, { method: 'DELETE', headers: H })));
            removed += docs.length;
          }
        }
        await fetch(userPath, { method: 'DELETE', headers: H });
        if (removed) console.log(`cleanup: ${removed} leftover test documents deleted`);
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
