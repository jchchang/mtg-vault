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
3. **Search a card:** tap **Search** and start typing. The 10 closest names appear instantly (typos are fine).
   Tap one to see every printing with **TCGplayer LOW / MID / MARKET** for Normal / Foil / Etched.
   **Prices & where to buy** (and the 🛒 next to each printing) shows TCGplayer, Card Kingdom and Cardmarket prices
   with a **Buy** button that opens that exact printing in the store, plus **See** links to MTGGoldfish and Dragon Shield.
4. **Add it:** tap **+** (top right, or next to a specific printing) → pick a binder or deck → quantity → **Add**.
5. **Decks:** **Decks → +** to create one (format *Commander*), or **↑** (import) to paste a decklist.
   Inside any binder, list or deck, type in *Add card by name*: tap a name (or press Return) to **choose the version**
   (every printing with its prices, like the Search tab), or its **+** to add the default printing in one tap.
   In a Commander deck, the first legendary creature you add becomes the commander.
   The deck header shows the live **Commander bracket**; adding a Game Changer, fast mana, mass land denial, an extra-turn
   card or a two-card combo says how it changes the bracket (and warns before you add it). **Check** explains the
   bracket and legality; **Hand** draws a sample hand; **⋯ → Buy missing cards on TCGplayer** fills a TCGplayer cart.
6. **Collection value:** **Collection** shows the total value in your main and second price, per binder.
   Tap a card in a binder or deck to change its quantity, **printing** (with prices), finish, condition or language.
7. **ManaBox:** export with **⋯ → Export** (deck text or ManaBox CSV → Copy / Download / Share).
   Import ManaBox exports with **↑** on **Collection** (CSV) or **Decks** (deck text) — paste or pick the file.
8. **Game night:** **Decks → ♥** opens a 2–4 player life counter (commander damage, poison, d20).
9. **Prices (like ManaBox):** **Profile → Prices** sets the *main price* (totals, card rows, sorting) and a smaller
   *second price* — TCGplayer Market / Low / Mid, Card Kingdom or Cardmarket Trend — and the currency (**US$, NT$, €**).
   Signed in, the settings follow your account to every device ("✓ Saved to your account").
10. **Updates:** the app updates itself when it is opened or brought back to the foreground. The version is in
    **Profile → About**.

## Features

| Area | What it does |
|---|---|
| Search | Typo-tolerant type-ahead over all ~35,600 card names (best 10), plus Scryfall full-text, type and advanced-syntax search |
| Card page | Image (flip for double-faced cards), rules text, all printings grouped by set with TCGplayer Low/Mid/Market per finish, legality in 16 formats, rulings, Game Changer badge, "in your lists" |
| Prices | Main + second reference price: TCGplayer Market / Low / Mid, Card Kingdom (retail), Cardmarket (trend); shown in US$, NT$ or € (daily exchange rates). Used for totals, card rows, sorting and the version pickers |
| Where to buy | Per printing and finish: TCGplayer, Card Kingdom and Cardmarket prices with a **Buy** link to that exact printing; MTGGoldfish and Dragon Shield as links (their terms don't allow copying their prices). Decks and lists: send the (missing) cards to a TCGplayer cart (Mass Entry) |
| Collection | Binders (owned cards), lists (wishlists/trades, not counted), "All collection", total value in your main and second price, value split by binder, purchase price total, 30-day value history (TCGplayer Market) |
| Decks | Commander / Standard / Pioneer / Modern / Legacy / Vintage / Pauper / Brawl / Oathbreaker; commander, main, side and maybe boards; quick add; change printing, finish, condition, language; move/copy; proxies |
| Commander check | Comprehensive Rules (Nov 6, 2026): exactly 100 cards, legendary creature / **Vehicle / Spacecraft** commanders, all partner variants, color identity incl. **Rulebreaker**, singleton (+ "any number" / "up to N" cards), official banned list (incl. Dec 14, 2026 unbans), sideboard / companion rules |
| Bracket estimate | Commander Brackets update of **Dec 14, 2026** (1 Exhibition · 2 Battlecruiser · 3 Clash · 4 High-Power · 5 Unlimited): Game Changers incl. Permanent Fast Mana category, two-card combos (Commander Spellbook), mass land denial, extra turns, tutors (info). Lists the reasons, lets you set a target bracket, and lets you mark false positives as "not counting". Live while building: bracket badge in the deck header and on deck tiles, *GC / Fast mana / MLD / Extra turn / Combo* badges on cards, and a note on every add that changes the bracket (a warning before adding) |
| Stats | Mana curve, mana symbols by color, card types, most valuable cards |
| Sample hand | Draw 7, mulligan, draw more |
| Owned / missing | Decks show which cards aren't in your binders; export the missing list |
| Import | ManaBox CSV (binder, list or whole collection with binders), ManaBox / Arena / MTGO / Moxfield / Archidekt deck text, most collection CSVs (Moxfield, Deckbox, …) |
| Export | ManaBox CSV (exact ManaBox headers), ManaBox/Arena deck text, plain text, missing cards; copy, download or iOS share sheet |
| Sync & offline | Firebase Authentication + Cloud Firestore with on-device cache: works offline, syncs when back online, updates live across devices. The installed app updates itself (checks when opened, when brought back to the foreground and hourly) |

## ManaBox compatibility

* **CSV (binder/list):** `Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Signed,Condition,Language,Proxy,Purchase price currency,Added`
* **CSV (whole collection):** same columns prefixed by `Binder Name,Binder Type` (`binder` / `list` / `deck`).
* Values follow ManaBox: `Foil` = `normal|foil|etched`; `Condition` = `mint|near_mint|excellent|good|light_played|played|poor`;
  `Language` = `en, de, fr, …, zh_CN, zh_TW`. Like ManaBox, the `Scryfall ID` is the English printing and the language is a separate column.
* **Deck text:** MTG Arena format with `Commander` / `Deck` / `Sideboard` sections, e.g. `1 Sol Ring (CMM) 410`.

## Data sources (refreshed daily by GitHub Actions)

* Card data, images, legality, Game Changers: [Scryfall](https://scryfall.com) API (called directly from the browser).
* TCGplayer Low / Mid / Market prices: [TCGCSV](https://tcgcsv.com) (a daily mirror of TCGplayer's catalog), compacted into
  `data/prices.json` by `scripts/build-data.mjs` (~166k products).
* Card Kingdom retail prices and product links: Card Kingdom's public price list (`api.cardkingdom.com/api/v2/pricelist`).
* Cardmarket trend prices and product ids: Scryfall's daily `default_cards` bulk data. Both are compacted into
  `data/stores.json` (~102k TCGplayer products, ~0.6 MB gzipped), loaded only when a Card Kingdom / Cardmarket price is needed.
* Exchange rates (US$ → NT$ / €): [ExchangeRate-API](https://www.exchangerate-api.com) ("Rates By Exchange Rate API").
  The Bank of Taiwan rate board is tried first, but it blocks automated downloads.
* MTGGoldfish and Dragon Shield: links only. Their terms of use don't allow copying or republishing their prices.
* Two-card combos: [Commander Spellbook](https://commanderspellbook.com); mass land denial / extra turns / tutors: Scryfall Tagger.

These upstream APIs don't allow browser (CORS) access, so `.github/workflows/deploy.yml` fetches them every day at 21:35 UTC
and publishes static JSON with the site.

## Architecture

```
React 19 + TypeScript + Vite (PWA)      GitHub Pages (static hosting)
        │                                      ▲
        ├── Scryfall API (cards, prints)        │ daily: build-data.mjs → data/prices.json, stores.json,
        ├── data/*.json (prices, bracket)  ─────┘        bracket.json, meta.json (incl. exchange rates)
        └── Firebase Auth + Cloud Firestore (users/{uid}/lists, users/{uid}/entries, meta/history)
```

* `src/lib/commander.ts` – rule 903 / 702.124 validator · `src/lib/bracket.ts` – bracket estimator
* `src/lib/manabox.ts`, `src/lib/decklist.ts`, `src/lib/csv.ts` – import/export formats
* `src/lib/fuzzy.ts` – name search · `src/lib/prices.ts` – TCGplayer price table
* `src/lib/pricing.ts` – reference prices and currencies · `src/lib/stores.ts` – Card Kingdom / Cardmarket table and store links
* `src/lib/store.ts` – auth + Firestore sync · `firestore.rules` – per-user security rules

## Development

```bash
npm ci
npm run data        # fetch daily data into public/data (prices, bracket inputs)
npm run dev         # http://localhost:5173/mtg-vault/
npm test            # unit tests (rules, brackets, ManaBox formats, parsers, search, prices)
npm run typecheck
npm run build
node e2e/full.mjs <url> <screenshot-dir>   # end-to-end check on an emulated iPhone (creates & deletes a test account)
node e2e/update.mjs [work-dir]             # auto-update check: three builds, cold start + foreground update, offline
```

MTG Vault is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. Not approved/endorsed by Wizards.
Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
