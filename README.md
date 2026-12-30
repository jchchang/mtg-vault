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
   **Prices & links** (closed until you tap it; the closed row shows your main price), and the ↗ next to each printing,
   show TCGplayer, Card Kingdom and Cardmarket prices, each with an **Open** link to that exact printing on the site,
   plus links to MTGGoldfish, Dragon Shield and Scryfall.
4. **Already have it?** Before you add a card, the app shows where you already have it (like ManaBox):
   **Own 3** / **In 1 deck** badges on suggestions, results and recent cards; on the card page, in the add sheet and in the
   version picker: "You own 3 · in 1 binder · 1 deck · this printing: 1" and "*My deck* already has 1".
   Printings you own say **Own N** in the version list.
   **Add it:** tap **+** (top right, or next to a specific printing) → pick a binder or deck → quantity → **Add**.
5. **Scan cards:** tap **Scan** (middle of the tab bar) → **Start camera** and hold one card inside the frame, name at the
   top, in good light. Each card it reads opens its **card page**, just like from Search: price, links, *Already have
   it?* ("You own 2 · in 1 binder · 1 deck"), all versions and **+** to add it. On cards printed since mid-2014 it also
   reads the set code and collector number at the bottom left, so the page opens on that exact printing; otherwise the
   page says so — pick yours under Versions. **Back** returns to the camera, which kept running, so the next card reads
   at once. Every card read also goes on the **Scanned** list below the camera, with its price and whether you have it.
   A card held in view counts once; take it away and show it again for a second copy. **Open card** off = cards only go
   on the list (faster for a stack of cards). **Auto** off = read only when you tap the round button. **Photo** reads a
   picture instead (no camera needed). On the list, **+** adds one card (with its count), or **Add all…** puts the whole
   list in a binder, deck or list (in Normal, or the only finish a card comes in). The Scanned list stays on this device
   until you clear it. The first start downloads the reader (about 5 MB, once).
   *Camera permission:* the camera turns off when you leave the tab, or after a minute on a card page, but the app holds on
   to it, so iPhone asks only once while the app stays open. Coming back with a tap resumes it; after a back swipe, tap
   **Resume camera**. The sliders button (also **Profile → Camera (Scan)**) sets whether the camera starts when you open Scan and
   whether it is kept ready, and shows the one iPhone setting that stops the question at every launch: iPhone doesn't
   remember camera access for Home Screen apps by itself ([WebKit bug 327237](https://bugs.webkit.org/show_bug.cgi?id=327237)).
   *Tips:* even light, no glare (tilt foils), the card flat and filling the outline. English cards only; cards printed
   before mid-2014 have no set line, so check their printing. In tests it named 94% of camera-like photos correctly and
   never added a wrong card when unsure (it reads nothing instead); see *Scanning accuracy* below.
6. **Decks:** **Decks → +** to create one (format *Commander*), or **↑** (import) to paste a decklist.
   Inside any binder, list or deck, type in *Add card by name*: tap a name (or press Return) to **choose the version**
   (every printing with its prices, like the Search tab), or its **+** to add the default printing in one tap.
   In a Commander deck, the first legendary creature you add becomes the commander.
   The deck header shows the live **Commander bracket**; adding a Game Changer, fast mana, mass land denial, an extra-turn
   card or a two-card combo says how it changes the bracket (and warns before you add it). **Check** explains the
   bracket and legality; **Hand** draws a sample hand.
7. **Collection value:** **Collection** shows the total value in your main and second price, per binder, and
   **Prices as of …** (amber when the prices are more than 2 days old).
   In a binder or list, each card row has **👁** (open the card page, like Search) and **✏️** (edit); tapping the row
   also edits. Edit changes the quantity, **printing** (with prices), finish, condition or language.
   Deck rows keep the mana cost; tap a deck card to edit it.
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
| Scan | Camera scanner in its own tab (on-device text recognition, Tesseract.js): reads the card name and, on cards printed since mid-2014, the set code and collector number for the exact printing. Each card read opens its card page as from Search (on that printing, or with a note to pick the printing when it wasn't read); Back resumes scanning at once. Open card off just collects. Auto mode reads each new card once; the shutter button reads on demand; Photo reads a picture. The Scanned list shows price and "already have it", with View, Add (one card, with its count) and Add all to a binder, deck or list; it stays on the device. The camera is off whenever the Scan tab is not showing, except up to a minute under a card page opened from it (so Back doesn't restart it) |
| Prices & links | Per printing and finish: TCGplayer, Card Kingdom and Cardmarket prices, each with an **Open** link to that exact printing; links to MTGGoldfish, Dragon Shield and Scryfall (MTGGoldfish's and Dragon Shield's terms don't allow copying their prices). Links only: no carts. On the card page it is closed until tapped (the closed row shows your main price) and stays as you left it while you're on that card |
| Collection | Binders (owned cards), lists (wishlists/trades, not counted), "All collection", total value in your main and second price, value split by binder, purchase price total, 30-day value history (TCGplayer Market). Binder/list rows: **👁 View** and **✏️ Edit** |
| Tabs | Each tab keeps its own screens (e.g. Decks → deck → Stats), section, filters, sort, view mode, scroll position, search text and open sheets, also when the app updates itself (saved on the device). Live data (price settings, edits on other devices, new prices) updates in place. Tap the active tab to go back to its first screen |
| Decks | Commander / Standard / Pioneer / Modern / Legacy / Vintage / Pauper / Brawl / Oathbreaker; commander, main, side and maybe boards; quick add; change printing, finish, condition, language; move/copy; proxies |
| Commander check | Comprehensive Rules (Nov 6, 2026): exactly 100 cards, legendary creature / **Vehicle / Spacecraft** commanders, all partner variants, color identity incl. **Rulebreaker**, singleton (+ "any number" / "up to N" cards), official banned list (incl. Dec 14, 2026 unbans), sideboard / companion rules |
| Bracket estimate | Commander Brackets update of **Dec 14, 2026** (1 Exhibition · 2 Battlecruiser · 3 Clash · 4 High-Power · 5 Unlimited): Game Changers incl. Permanent Fast Mana category, two-card combos (Commander Spellbook), mass land denial, extra turns, tutors (info). Lists the reasons, lets you set a target bracket, and lets you mark false positives as "not counting". Live while building: bracket badge in the deck header and on deck tiles, *GC / Fast mana / MLD / Extra turn / Combo* badges on cards, and a note on every add that changes the bracket (a warning before adding) |
| Stats | Mana curve, mana symbols by color, card types, most valuable cards |
| Sample hand | Draw 7, mulligan, draw more |
| Owned / missing | Decks show which cards aren't in your binders; export the missing list |
| Import | ManaBox CSV (binder, list or whole collection with binders), ManaBox / Arena / MTGO / Moxfield / Archidekt deck text, most collection CSVs (Moxfield, Deckbox, …) |
| Export | ManaBox CSV (exact ManaBox headers), ManaBox/Arena deck text, plain text, missing cards; copy, download or iOS share sheet |
| Sync & offline | Firebase Authentication + Cloud Firestore with on-device cache: works offline, syncs when back online, updates live across devices. The installed app updates itself (checks when opened, when brought back to the foreground and hourly) |

## Scanning accuracy

Measured with `e2e/scan-bench.mjs` on 68 cards (two from each of 34 sets, 1995–2025, all frames) through the photo
reader, which uses the same text recognition and matching as the camera:

| Pictures | Card named correctly | Exact printing (cards since mid-2014) |
|---|---|---|
| Clean card images (Scryfall scans) | 68 of 68 (100%) | 58 of 58 (100%) |
| Camera-like photos (62% size, turned up to 2.4°, soft, noisy, JPEG, on a table) | 64 of 68 (94%) | 55 of 58 (95%) |

No wrong card in either set: the misses are 1995–2001 frames (different fonts), which the scanner leaves unread rather
than guessing. A real phone camera gives a sharper picture than the camera-like set, but glare on foils, low light and
a moving card make it worse; the camera adds a card only when it reads the same name twice in a row (or reads a long
name exactly). These are test pictures, not a measurement on a real iPhone.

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
* Card scanning: [Tesseract.js](https://github.com/naptha/tesseract.js) 7 (Apache-2.0) with the English LSTM model, served from
  this site (`/ocr/<version>/`, copied from npm at build time). Pictures are read on the device and never uploaded; only the
  card name / set / number go to Scryfall to look the card up.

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
        ├── data/* (prices, bracket, …)  ───────┘        treatments.json, thumbs.bin, bracket.json,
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
* `src/lib/scan.ts` – name matching, set / collector-number parsing, camera read and on/off rules · `src/lib/ocr.ts` – Tesseract.js worker
  and image preparation · `src/lib/scanned.ts` – the Scanned list · `src/screens/ScanScreen.tsx` – camera UI
* `src/lib/camera.ts` – keeps one camera for the whole app and pauses it instead of stopping it, so iPhone doesn't ask again;
  the iOS rules it relies on are written there and modelled in its tests
* `src/lib/scryfall.ts` – Scryfall client within its [rate limits](https://scryfall.com/docs/api/rate-limits) (search, named
  and collection 2 per second; after a 429 nothing is sent for 30 s)

## Development

Needs Node 22.18 or newer (the data build imports two of the app's TypeScript files).

```bash
npm ci
npm run data        # fetch daily data into public/data (prices, bracket inputs)
npm run dev         # http://localhost:5173/mtg-vault/
npm test            # unit tests (rules, brackets, ManaBox formats, parsers, search, prices, finishes, tabs, ownership, scanning, camera)
npm run typecheck
npm run build
node e2e/full.mjs <url> <screenshot-dir>   # end-to-end check on an emulated iPhone (creates & deletes a test account)
node e2e/update.mjs [work-dir]             # auto-update check: three builds, cold start + foreground update, offline
node e2e/scan.mjs <url> <work-dir>         # Scan tab with Chromium's fake camera playing a card (needs ffmpeg, ImageMagick)
node e2e/camera.mjs <url> <screenshot-dir>   # iPhone's camera rules: asked once while the app is open; camera settings
node e2e/finishes.mjs <url> <screenshot-dir> # special finishes, pictures in the search list (no account)
node e2e/scan-bench.mjs <url> <work-dir>   # scan accuracy on 68 real cards from 34 sets, clean and camera-like
```

MTG Vault is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. Not approved/endorsed by Wizards.
Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
