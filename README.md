# MTG Vault — Magic: The Gathering decks & collection

**Live app: https://jchchang.github.io/mtg-vault/**

A mobile-first (iPhone) web app for building Magic: The Gathering decks and tracking your collection,
styled after ManaBox. It runs in Safari, can be installed to the home screen, and syncs to the cloud so you
can sign in from any device.

## Quick guide

1. **Open** https://jchchang.github.io/mtg-vault/ in Safari on your iPhone.
   *Optional:* tap **Share → Add to Home Screen** to use it like an app.
2. **Sign in:** tap **Profile → Sign in or create account → Create account**. Enter an email and a password
   (6+ characters). Use the same email/password on any other device to see the same data.
3. **Search a card:** tap **Search** and start typing. The 10 closest names appear instantly (typos are fine), each with
   a small picture of the card. Tap one to see every printing with **TCGplayer LOW / MID / MARKET** for each finish it comes
   in, under its own name: Normal, Foil, Etched, or the special finish (**Surge Foil**, Textured Foil, Galaxy Foil, …).
   **Prices & links** (closed until you tap it, on every card you open; on this page the closed row shows your main price),
   and the ↗ next to each printing, show TCGplayer, Card Kingdom and Cardmarket prices, each with an **Open** link to that exact printing on the site,
   plus links to MTGGoldfish, Dragon Shield and Scryfall.
4. **Already have it?** Before you add a card, the app shows where you already have it (like ManaBox):
   **Own 3** / **In 1 deck** badges on suggestions, results and recent cards; on the card page, in the add sheet and in the
   version picker: "You own 3 · in 1 binder · 1 deck · this printing: 1" and "*My deck* already has 1".
   Printings you own say **Own N** in the version list.
   **Add it:** tap **+** (top right, or next to a specific printing) → pick a binder or deck → quantity → **Add**.
5. **Scan cards:** tap **Scan** (middle of the tab bar) → **Start camera** and hold a card in front of the camera. It
   doesn't have to be exactly in the frame, straight or upright; the green outline shows that it is found. After a
   fraction of a second its **card page** opens, just like from Search: price, links, *Already have it?* ("You own 2 · in
   1 binder · 1 deck"), all versions and **+** to add it. The page opens on the **exact version** you hold: the scanner
   compares the art and frame, the set symbol, the set code and number at the bottom left and the stamp of promo cards,
   and sees by the star or dot after the set code whether it is foil. When several versions fit what it saw, the page
   offers those with a picture: tap yours, and the Scanned list has it too.
   **Back** returns to the camera, which kept running. Every card also goes on the **Scanned** list below the camera, with
   its price and whether you have it. A card held in view counts once; take it away and show it again for a second copy.
   **Open card** off = cards only go on the list (fastest for a stack of cards). **Auto** off = read only when you tap the
   round button. **Photo** reads a picture instead (no camera needed). On the list, **+** adds one card (with its count),
   or **Add all…** puts the whole list in a binder, deck or list, each card in the finish shown. The Scanned list stays on
   this device until you clear it. The first start downloads the card table (about 4 MB, renewed at most once a week).
   *Camera permission:* the camera turns off when you leave the tab, or after a minute on a card page, but the app holds on
   to it, so iPhone asks only once while the app stays open. Coming back with a tap resumes it; after a back swipe, tap
   **Resume camera**. The sliders button (also **Profile → Camera (Scan)**) sets whether the camera starts when you open Scan and
   whether it is kept ready, and shows the one iPhone setting that stops the question at every launch: iPhone doesn't
   remember camera access for Home Screen apps by itself ([WebKit bug 327237](https://bugs.webkit.org/show_bug.cgi?id=327237)).
   *Tips:* no glare on the bottom left corner and the set symbol (tilt foils a little). Any language works. Without a
   connection the scanner still recognises cards, but needs Scryfall to add them; see *Scanning* below.
6. **Decks:** **Decks → +** to create one (format *Commander*), or **↑** (import) to paste a decklist.
   Inside any binder, list or deck, type in *Add card by name*: tap a name (or press Return) to **choose the version**
   (every printing with its prices, like the Search tab), or its **+** to add the default printing in one tap.
   In a Commander deck, the first legendary creature you add becomes the commander.
   The very top of a Commander deck shows its **bracket** and how many **Game Changers** it has, and how many the bracket
   (or your target bracket) allows; red means more than your target. Tap either one for the details. Both follow along
   while you add cards: a Game Changer, fast mana, mass land denial, an extra-turn card or a two-card combo says how it
   changes the bracket (and warns before you add it). The deck tiles show both, too.
   **Check** explains the bracket and legality; **Hand** draws a sample hand.
7. **Collection value:** **Collection** shows the total value in your main and second price, per binder, and
   **Prices as of …** (amber when the prices are more than 2 days old).
   In every binder, list and deck, each card row has **👁** (open the card page, like Search) and **✏️** (edit); tapping
   the row also edits. Edit changes the quantity, **printing** (with prices), finish, condition or language, in a deck also
   the board, and has *Prices & links* to unfold.
8. **ManaBox:** export with **⋯ → Export** (deck text or ManaBox CSV → Copy / Download / Share).
   Import ManaBox exports with **↑** on **Collection** (CSV) or **Decks** (deck text) — paste or pick the file.
9. **Game night:** **Decks → ♥** opens a 2–4 player life counter (commander damage, poison, d20).
10. **Prices (like ManaBox):** **Profile → Prices** sets the *main price* (totals, card rows, sorting) and a smaller
    *second price* — TCGplayer Market / Low / Mid, Card Kingdom or Cardmarket Trend — and the currency (**US$, NT$, €**).
    Signed in, the settings follow your account to every device ("✓ Saved to your account").
11. **Tabs remember where you were:** switch from a deck's *Stats* to **Profile** and back, and you are on the same deck,
    section and scroll position, with the same search text, filters, sort and open sheet. Changes made elsewhere (for
    example a new main price) show up in place without moving the layout. This also survives the app updating itself.
    Tap the tab you are on to go back to its first screen. If a deck or list is deleted (also on another device), its tab
    goes back to the list with a short note.
12. **Updates:** the app updates itself when it is opened or brought back to the foreground. The version is in
    **Profile → About**.

## Features

| Area | What it does |
|---|---|
| Search | Typo-tolerant type-ahead over all ~35,600 card names (best 10, each with a small picture; also in *Add card by name*), plus Scryfall full-text, type and advanced-syntax search |
| Card page | Image (flip for double-faced cards), rules text, all printings grouped by set with TCGplayer Low/Mid/Market per finish (Normal, Foil, Etched and ~30 special finishes such as Surge, Textured, Galaxy, Halo or Fracture Foil by name), legality in 16 formats, rulings, Game Changer badge, where you already have it |
| Already have it? | Before adding, from search or from *Add card by name*: **Own N** / **In …** badges on suggestions, results and recent cards; on the card page, the add sheet and the version picker: total owned (binders), which binders / decks / lists have it (tap to open), copies of this printing, and how many the target deck or list already has; **Own N** on owned printings. Matched by card (any printing) and by exact printing |
| Prices | Main + second reference price: TCGplayer Market / Low / Mid, Card Kingdom (retail), Cardmarket (trend); shown in US$, NT$ or € (daily exchange rates). Used for totals, card rows, sorting and the version pickers. Refreshed three times a day; "Prices as of …" on Collection |
| Scan | Camera scanner in its own tab: recognises a card by its picture in about 0.2 s, in any language, and its exact version by art, frame, set symbol, the set code and number at the bottom left, foil star and promo stamp; reads the title when the picture isn't clear. Everything runs on the device. Each card opens its card page as from Search; if more than one version fits, the page offers the likely ones to tap. Back resumes scanning at once. Open card off just collects. Auto mode reads each new card once; the shutter button reads on demand; Photo reads a picture. The Scanned list shows version, finish, price and "already have it", with View, Add (one card, with its count) and Add all to a binder, deck or list; it stays on the device. The camera is off whenever the Scan tab is not showing, except up to a minute under a card page opened from it (so Back doesn't restart it) |
| Prices & links | Per printing and finish: TCGplayer, Card Kingdom and Cardmarket prices, each with an **Open** link to that exact printing; links to MTGGoldfish, Dragon Shield and Scryfall (MTGGoldfish's and Dragon Shield's terms don't allow copying their prices). Links only: no carts. Closed until tapped wherever a card opens (card page, edit sheet of a binder, list or deck); it stays as you left it while you're on that card |
| Collection | Binders (owned cards), lists (wishlists/trades, not counted), "All collection", total value in your main and second price, value split by binder, purchase price total, 30-day value history (TCGplayer Market). Card rows, the same as in decks: **👁 View** and **✏️ Edit** |
| Tabs | Each tab keeps its own screens (e.g. Decks → deck → Stats), section, filters, sort, view mode, scroll position, search text and open sheets, also when the app updates itself (saved on the device). Live data (price settings, edits on other devices, new prices) updates in place. Tap the active tab to go back to its first screen |
| Decks | Commander / Standard / Pioneer / Modern / Legacy / Vintage / Pauper / Brawl / Oathbreaker; commander, main, side and maybe boards; bracket and number of Game Changers at the top; quick add; change printing, finish, condition, language; move/copy; proxies |
| Commander check | Comprehensive Rules (Nov 6, 2026): exactly 100 cards, legendary creature / **Vehicle / Spacecraft** commanders, all partner variants, color identity incl. **Rulebreaker**, singleton (+ "any number" / "up to N" cards), official banned list (incl. Dec 14, 2026 unbans), sideboard / companion rules |
| Bracket estimate | Commander Brackets update of **Dec 14, 2026** (1 Exhibition · 2 Battlecruiser · 3 Clash · 4 High-Power · 5 Unlimited): Game Changers incl. Permanent Fast Mana category, two-card combos (Commander Spellbook), mass land denial, extra turns, tutors (info). Lists the reasons, lets you set a target bracket, and lets you mark false positives as "not counting". Live while building: bracket and number of Game Changers (with how many are allowed) at the top of the deck and on deck tiles, *GC / Fast mana / MLD / Extra turn / Combo* badges on cards, and a note on every add that changes the bracket (a warning before adding) |
| Stats | Mana curve, mana symbols by color, card types, most valuable cards |
| Sample hand | Draw 7, mulligan, draw more |
| Owned / missing | Decks show which cards aren't in your binders; export the missing list |
| Import | ManaBox CSV (binder, list or whole collection with binders), ManaBox / Arena / MTGO / Moxfield / Archidekt deck text, most collection CSVs (Moxfield, Deckbox, …) |
| Export | ManaBox CSV (exact ManaBox headers), ManaBox/Arena deck text, plain text, missing cards; copy, download or iOS share sheet |
| Sync & offline | Firebase Authentication + Cloud Firestore with on-device cache: works offline, syncs when back online, updates live across devices. The installed app updates itself (checks when opened, when brought back to the foreground and hourly) |

## Scanning

What happens with each camera picture, from coarse to fine (`src/lib/vision/`):

1. **Small copy of the picture:** a small neural network finds the card's four corners, a second one corrects them.
2. **Which card:** the straightened card, shrunk to 40 × 56 pixels, becomes 96 numbers that are compared with those of all
   71,000 different card pictures. If it isn't clearly one of them (glare, a finger), the **title** is read as text
   ([Tesseract.js](https://github.com/naptha/tesseract.js)) while the pictures go on.
3. **Which version:** now the full picture, but only the small parts that matter: the line at the bottom left (number,
   rarity, set code, dot or star), the set symbol, and the corner of the art where promo cards have a stamp. Each version
   the card was ever printed in is scored by how well it explains all of that. A clue that can't be made out changes
   nothing, and a sign misread costs a little.
4. **Sure or not:** a card counts when two pictures agree; the version when it is at least 90% likely, or after 0.8 seconds
   the likeliest one, marked *check the version*.

The picture comes before the words because it is the quicker and surer one: a few hundredths of a second in any language,
where reading the title takes 0.1 to 0.4 seconds and gets 70–88% of them.

`e2e/scan-bench.mjs` shows 68 real card images (two from each of 34 sets, 1995–2025, all frames) to the whole app through
a pretend camera, turned, tilted, soft, dark, noisy and trembling (Chromium on a desktop processor, all numbers from
December 30, 2026):

| Pictures | Right card | Exact version | Result on the screen after (9 of 10 cards) |
|---|---|---|---|
| Good | 68 of 68 | 67 of 68 | 0.22 s (0.32 s) |
| Typical | 68 of 68 | 68 of 68 | 0.21 s (0.32 s) |
| Poor | 68 of 68 | 68 of 68 | 0.20 s (0.32 s) |

A harder test (`scripts/scan-train/measure.mjs`) takes 1,800 made-up camera pictures of 600 printings picked at random,
promos and oddities included, and looks at each only once: 99% right card and never a wrong one, 93% exact version; where
the app was certain (87% of them) it was right in 99%. 22 photos from a real iPhone 16 Pro (21 German cards, 1 English):
all 22 cards and exact versions right.

What it can't tell apart, because the cards look the same in Scryfall's pictures: 1993–1997 core sets without a set symbol
(Revised, Fourth Edition …), Alpha and Beta, prerelease promos since 2021 (Scryfall's pictures don't show their date), and
the like. Then it takes the more common one and, where several are likely, asks.

The networks are trained on simulated camera pictures made from Scryfall's card images (`scripts/scan-train/`), and are
0.35 MB in the app.

## ManaBox compatibility

* **CSV (binder/list):** `Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Signed,Condition,Language,Proxy,Purchase price currency,Added`
* **CSV (whole collection):** same columns prefixed by `Binder Name,Binder Type` (`binder` / `list` / `deck`).
* Values follow ManaBox: `Foil` = `normal|foil|etched`; `Condition` = `mint|near_mint|excellent|good|light_played|played|poor`;
  `Language` = `en, de, fr, …, zh_CN, zh_TW`. Like ManaBox, the `Scryfall ID` is the English printing and the language is a separate column.
* **Deck text:** MTG Arena format with `Commander` / `Deck` / `Sideboard` sections, e.g. `1 Sol Ring (CMM) 410`.

## Data sources (refreshed three times a day by GitHub Actions)

* Card data, images, legality, Game Changers: [Scryfall](https://scryfall.com) API (called directly from the browser).
* TCGplayer Low / Mid / Market prices: [TCGCSV](https://tcgcsv.com) (a daily mirror of TCGplayer's catalog), compacted into
  `data/prices.json` by `scripts/build-data.mjs` (~166k products).
* Card Kingdom retail prices and product links: Card Kingdom's public price list (`api.cardkingdom.com/api/v2/pricelist`).
* Cardmarket trend prices and product ids: Scryfall's daily `default_cards` bulk data. Both are compacted into
  `data/stores.json` (~102k TCGplayer products, ~0.6 MB gzipped), loaded only when a Card Kingdom / Cardmarket price is needed.
* Names of special finishes: Scryfall's `promo_types`. Newly loaded cards carry theirs; for cards saved earlier,
  `data/treatments.json` (~4 KB gzipped) has them by TCGplayer product. About 90 printings, mostly Secret Lair rainbow
  foils, have no tag at Scryfall and are shown as Foil.
* Pictures in the type-ahead lists: `data/thumbs.bin` (0.7 MB, loaded when a search box is first used, then kept for 3 days)
  says which picture belongs to a name, made from Scryfall's `oracle_cards` bulk data; the pictures (~14 KB each) come from
  Scryfall's image server, which has no rate limit. Asking the API for ten names per key press would run into its limit.
* Exchange rates (US$ → NT$ / €): [ExchangeRate-API](https://www.exchangerate-api.com) ("Rates By Exchange Rate API").
  The Bank of Taiwan rate board is tried first, but it blocks automated downloads.
* MTGGoldfish and Dragon Shield: links only. Their terms of use don't allow copying or republishing their prices.
* Two-card combos: [Commander Spellbook](https://commanderspellbook.com); mass land denial / extra turns / tutors: Scryfall Tagger.
* The scanner's card table: `data/scan.bin.gz` (3.9 MB, kept on the device for a week) has the look of all 71,000 different
  card pictures, the 108,000 printings that share them, and 1,100 set symbols by rarity. It is computed from Scryfall's
  pictures (`default_cards` bulk data and the image server, which has no rate limit); `data/scan-refs.bin` keeps the results
  for the next build, which then only reads the pictures of new cards. The first build, or one with changed networks, reads
  all of them (about 3 minutes).
* Card scanning: pictures never leave the device; only the set and number go to Scryfall to get the card's data. The text
  reader is [Tesseract.js](https://github.com/naptha/tesseract.js) 7 (Apache-2.0) with the English LSTM model, served from this
  site (`/ocr/<version>/`, copied from npm at build time, about 7 MB) and only downloaded when a title has to be read.

These upstream APIs don't allow browser (CORS) access, so `.github/workflows/deploy.yml` fetches them three times a day,
at 22:45, 06:45 and 14:45 UTC (06:45, 14:45 and 22:45 in Taipei), and publishes static JSON with the site.
TCGCSV and Scryfall publish once a day (about 20:00 and 22:00 UTC), so the 22:45 UTC run brings the new day's prices;
the other runs pick up Card Kingdom changes and cover a skipped scheduled run. The app files are built from the commit
(stamped with the commit date, not the build time), so a data-only run doesn't change them and installed apps don't reload.

## Architecture

```
React 19 + TypeScript + Vite (PWA)      GitHub Pages (static hosting)
        │                                      ▲
        ├── Scryfall API (cards, prints)        │ 3×/day: build-data.mjs → data/prices.json, stores.json,
        ├── data/* (prices, bracket, …)  ───────┘        treatments.json, thumbs.bin, scan.bin.gz, bracket.json,
        │                                                meta.json (incl. exchange rates)
        └── Firebase Auth + Cloud Firestore (users/{uid}/lists, users/{uid}/entries, meta/history)
```

* `src/lib/commander.ts` – rule 903 / 702.124 validator · `src/lib/bracket.ts` – bracket estimator
* `src/lib/manabox.ts`, `src/lib/decklist.ts`, `src/lib/csv.ts` – import/export formats
* `src/lib/fuzzy.ts` – name search · `src/lib/prices.ts` – TCGplayer price table
* `src/lib/pricing.ts` – reference prices and currencies · `src/lib/stores.ts` – Card Kingdom / Cardmarket table and store links
* `src/lib/treatments.ts` – names of special finishes · `src/lib/thumbs.ts` – name → picture table (both also used by the
  data build, `scripts/lib/catalog.mjs`)
* `src/lib/store.ts` – auth + Firestore sync · `firestore.rules` – per-user security rules
* `src/lib/nav.ts` – per-tab navigation rules · `src/lib/router.ts` – tab stacks, history, saved tab state and scroll
* `src/lib/owned.ts` – "already have it" index (by card and by printing) · `src/components/Owned.tsx` – badges and panel
* `src/lib/vision/` – the scanner: `corners.ts` finds the card, `fingerprint.ts` compares its picture, `setline.ts` and
  `symbol.ts` read the details, `version.ts` ranks the versions, `read.ts` does all of it for one picture, `tracker.ts` and
  `session.ts` add up several, `table.ts` is the card table's format (also used by the data build, `scripts/lib/scan-*.mjs`),
  `nn.ts` runs the networks, `scanner.ts` and `scan-worker.ts` keep it all off the main thread
* `src/lib/scan.ts` – card names in the title's text, camera on/off rules · `src/lib/ocr.ts` – Tesseract.js worker ·
  `src/lib/scanned.ts` – the Scanned list · `src/screens/ScanScreen.tsx` – camera UI
* `src/lib/camera.ts` – keeps one camera for the whole app and pauses it instead of stopping it, so iPhone doesn't ask again;
  the iOS rules it relies on are written there and modelled in its tests
* `src/lib/scryfall.ts` – Scryfall client within its [rate limits](https://scryfall.com/docs/api/rate-limits) (search, named
  and collection 2 per second; after a 429 nothing is sent for 30 s)

## Development

Needs Node 22.18 or newer (the data build imports some of the app's TypeScript files).

```bash
npm ci
npm run data        # fetch daily data into public/data (add -- --fallback-base <live site>/data to reuse its card table)
npm run dev         # http://localhost:5173/mtg-vault/
npm test            # unit tests (rules, brackets, ManaBox formats, parsers, search, prices, finishes, tabs, ownership, scanning, camera)
npm run typecheck
npm run build
node e2e/full.mjs <url> <screenshot-dir>   # end-to-end check on an emulated iPhone (creates & deletes a test account)
node e2e/update.mjs [work-dir]             # auto-update check: three builds, cold start + foreground update, offline
node e2e/scan.mjs <url> <work-dir>         # Scan tab with Chromium's fake camera playing a card (needs ffmpeg, ImageMagick)
node e2e/camera.mjs <url> <screenshot-dir>   # iPhone's camera rules: asked once while the app is open; camera settings
node e2e/finishes.mjs <url> <screenshot-dir> # special finishes, pictures in the search list (no account)
node e2e/scan-bench.mjs <url> <work-dir>   # how exact and how fast scanning is, on 68 real card images from 34 sets
```

MTG Vault is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. Not approved/endorsed by Wizards.
Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
