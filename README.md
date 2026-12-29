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
4. **Add it:** tap **+** (top right, or next to a specific printing) → pick a binder or deck → quantity → **Add**.
5. **Decks:** **Decks → +** to create one (format *Commander*), or **↑** (import) to paste a decklist.
   Inside any binder, list or deck, type in *Add card by name*: tap a name to **choose the version** (every printing
   with TCG Low / Mid / Market, like the Search tab), or its **+** to add the default printing in one tap.
   In a Commander deck, the first legendary creature you add becomes the commander.
   Open the **Check** tab for legality and the estimated **Commander bracket**; **Hand** draws a sample hand.
6. **Collection value:** **Collection** shows total TCG Market and TCG Low value, per binder.
   Tap a card in a binder or deck to change its quantity, **printing** (with prices), finish, condition or language.
7. **ManaBox:** export with **⋯ → Export** (deck text or ManaBox CSV → Copy / Download / Share).
   Import ManaBox exports with **↑** on **Collection** (CSV) or **Decks** (deck text) — paste or pick the file.
8. **Game night:** **Decks → ♥** opens a 2–4 player life counter (commander damage, poison, d20).

## Features

| Area | What it does |
|---|---|
| Search | Typo-tolerant type-ahead over all ~35,600 card names (best 10), plus Scryfall full-text, type and advanced-syntax search |
| Card page | Image (flip for double-faced cards), rules text, all printings grouped by set with TCGplayer Low/Mid/Market per finish, legality in 16 formats, rulings, Game Changer badge, links to TCGplayer / Card Kingdom / Scryfall, "in your lists" |
| Collection | Binders (owned cards), lists (wishlists/trades, not counted), "All collection", total value as TCG Market and Low, value split by binder, purchase price total, 30-day value history |
| Decks | Commander / Standard / Pioneer / Modern / Legacy / Vintage / Pauper / Brawl / Oathbreaker; commander, main, side and maybe boards; quick add; change printing, finish, condition, language; move/copy; proxies |
| Commander check | Comprehensive Rules (Nov 6, 2026): exactly 100 cards, legendary creature / **Vehicle / Spacecraft** commanders, all partner variants, color identity incl. **Rulebreaker**, singleton (+ "any number" / "up to N" cards), official banned list (incl. Dec 14, 2026 unbans), sideboard / companion rules |
| Bracket estimate | Commander Brackets update of **Dec 14, 2026** (1 Exhibition · 2 Battlecruiser · 3 Clash · 4 High-Power · 5 Unlimited): Game Changers incl. Permanent Fast Mana category, two-card combos (Commander Spellbook), mass land denial, extra turns, tutors (info). Lists the reasons, lets you set a target bracket, and lets you mark false positives as "not counting" |
| Stats | Mana curve, mana symbols by color, card types, most valuable cards |
| Sample hand | Draw 7, mulligan, draw more |
| Owned / missing | Decks show which cards aren't in your binders; export the missing list |
| Import | ManaBox CSV (binder, list or whole collection with binders), ManaBox / Arena / MTGO / Moxfield / Archidekt deck text, most collection CSVs (Moxfield, Deckbox, …) |
| Export | ManaBox CSV (exact ManaBox headers), ManaBox/Arena deck text, plain text, missing cards; copy, download or iOS share sheet |
| Sync & offline | Firebase Authentication + Cloud Firestore with on-device cache: works offline, syncs when back online, updates live across devices |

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
* Two-card combos: [Commander Spellbook](https://commanderspellbook.com); mass land denial / extra turns / tutors: Scryfall Tagger.

These upstream APIs don't allow browser (CORS) access, so `.github/workflows/deploy.yml` fetches them every day at 21:35 UTC
and publishes static JSON with the site.

## Architecture

```
React 19 + TypeScript + Vite (PWA)      GitHub Pages (static hosting)
        │                                      ▲
        ├── Scryfall API (cards, prints)        │ daily: build-data.mjs → data/prices.json, bracket.json
        ├── data/*.json (prices, bracket)  ─────┘
        └── Firebase Auth + Cloud Firestore (users/{uid}/lists, users/{uid}/entries, meta/history)
```

* `src/lib/commander.ts` – rule 903 / 702.124 validator · `src/lib/bracket.ts` – bracket estimator
* `src/lib/manabox.ts`, `src/lib/decklist.ts`, `src/lib/csv.ts` – import/export formats
* `src/lib/fuzzy.ts` – name search · `src/lib/prices.ts` – TCGplayer price table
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
```

MTG Vault is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. Not approved/endorsed by Wizards.
Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
