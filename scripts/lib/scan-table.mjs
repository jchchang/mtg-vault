/**
 * The scanner's card table (data/scan.bin.gz, format: src/lib/vision/table.ts): which printings of Scryfall's bulk data
 * it has, which of them look the same on the table, and how it is kept up to date without fetching every picture anew.
 */
import { createHash } from 'node:crypto';
import { FP_BYTES } from '../../src/lib/vision/fingerprint.ts';
import { encodeTable, SYMBOL_SIZE } from '../../src/lib/vision/table.ts';

/** cards printed from this day on (Magic 2015) have the set code and number at the bottom left */
const SET_LINE_FROM = '2014-07-18';
const NOT_CARDS = new Set(['art_series', 'front_card', 'vanguard', 'planar', 'scheme']);

function rarityOf(c) {
  if (c.set_type === 'token' || c.layout === 'token' || c.layout === 'double_faced_token' || c.layout === 'emblem') return 'token';
  return ['common', 'uncommon', 'rare', 'mythic'].includes(c.rarity) ? c.rarity : 'special';
}

/** The stamp on the picture of a promo. The date of prerelease cards is only on Scryfall's pictures from 2008 to early 2021. */
function stampOf(c) {
  const t = c.promo_types ?? [];
  if (t.includes('stamped') || t.includes('planeswalkerstamped')) return 'mark';
  if (t.includes('datestamped')) return c.released_at > '2008' && c.released_at < '2021-03' ? 'date' : 'date?';
  return undefined;
}

/** What the scanner needs to know about one printing. */
function printing(c) {
  const stamp = stampOf(c);
  return {
    set: c.set,
    cn: c.collector_number,
    rarity: rarityOf(c),
    finishes: ['nonfoil', 'foil', 'etched'].filter((f) => c.finishes?.includes(f)),
    line: c.frame === '2015' && c.released_at >= SET_LINE_FROM,
    ...(stamp && { stamp }),
    // Summer Magic was withdrawn; collectors' editions, 30th Anniversary Edition, championship decks; numbered copies; misprints
    ...((c.set === 'sum' || c.set_type === 'memorabilia' || c.promo_types?.includes('serialized') || c.variation) && { scarce: true }),
  };
}

/**
 * The different looks of all cards: printings with the same art in the same frame are one look, with one picture to
 * compare with. Both sides of a double-faced card are looks of it.
 */
export function scanLooks(cards) {
  const looks = new Map();
  for (const c of cards) {
    if (!c.games?.includes('paper') || c.oversized || NOT_CARDS.has(c.layout) || c.image_status === 'missing' || c.image_status === 'placeholder') continue;
    const sides = c.image_uris ? [c] : (c.card_faces ?? []);
    sides.forEach((side, i) => {
      if (!side.image_uris) return;
      const key = [c.name, side.illustration_id ?? c.id, i, c.frame, c.border_color, [...(c.frame_effects ?? [])].sort().join('+'), !!c.full_art, c.lang === 'en' ? '' : c.lang].join('|');
      const good = c.image_status === 'highres_scan';
      const l = looks.get(key);
      if (l) {
        l.cards.push(printing(c));
        if (good && !l.good) Object.assign(l, { id: c.id, thumb: side.image_uris.thumb, good });
      } else looks.set(key, { key, name: c.name, id: c.id, back: i > 0, thumb: side.image_uris.thumb, good, cards: [printing(c)] });
    });
  }
  return [...looks.values()];
}

/** A short name for a look that stays the same from day to day, so its fingerprint is only computed once. */
export const lookHash = (look) => createHash('sha1').update(look.key).digest('hex').slice(0, 16);

/** cards with their symbol at the end of the type line (old core sets have none; the network knows what that looks like) */
const SYMBOL_LAYOUTS = new Set(['normal', 'transform', 'adventure', 'modal_dfc', 'meld', 'class', 'mutate', 'leveler', 'case', 'prototype']);
/** pictures per set symbol and rarity; their average is less dependent on the art behind it */
const SYMBOL_CARDS = 3;

/** 0 for a plain card, 1 for one in another frame or finish (its symbol may be harder to see) */
const special = (c) => +(c.border_color === 'borderless' || !!c.promo_types?.some((t) => t !== 'universesbeyond') || !!c.frame_effects?.some((e) => e !== 'legendary'));

/** Which cards to look at to learn each set symbol in each rarity colour: plain ones, if there are any, with the symbol where it belongs. */
export function symbolCards(cards, sets) {
  const out = new Map();
  for (const c of cards) {
    if (!c.games?.includes('paper') || c.oversized || c.image_status !== 'highres_scan' || !SYMBOL_LAYOUTS.has(c.layout) || !sets[c.set]) continue;
    if (c.full_art || stampOf(c) || c.set === 'plst' || c.set_type === 'token' || c.set_type === 'memorabilia' || c.frame_effects?.includes('showcase')) continue;
    const thumb = (c.image_uris ?? c.card_faces?.[0]?.image_uris)?.thumb;
    if (!thumb) continue;
    const { icon } = sets[c.set];
    const rarity = rarityOf(c);
    const key = `${icon}:${rarity}`;
    if (!out.has(key)) out.set(key, { key, icon, rarity, cards: [] });
    out.get(key).cards.push({ id: c.id, picture: thumb.replace('/thumb/', '/display/'), special: special(c) });
  }
  for (const s of out.values()) s.cards = s.cards.sort((a, b) => a.special - b.special || (a.id < b.id ? -1 : 1)).slice(0, SYMBOL_CARDS);
  return [...out.values()];
}

// ---------------- from day to day ----------------

const REFS_MAGIC = 0x3152564d; // "MVR1"
/** per look: its hash (8 bytes), whether the picture was a good scan (1), its fingerprint */
const ROW = 9 + FP_BYTES;

/** What the next build needs to know of this one (data/scan-refs.bin): the fingerprints by look, the symbols by name. */
function writeScanRefs({ nets, prints, symbols }) {
  let head = Buffer.from(JSON.stringify({ v: 1, nets, symbols: [...symbols].map(([key, s]) => [key, s.n, Buffer.from(s.code.buffer, s.code.byteOffset, SYMBOL_SIZE).toString('base64')]) }));
  head = Buffer.concat([head, Buffer.alloc(-head.length & 3, ' ')]);
  const out = Buffer.alloc(8 + head.length + prints.size * ROW);
  out.writeUInt32LE(REFS_MAGIC, 0);
  out.writeUInt32LE(head.length, 4);
  head.copy(out, 8);
  let o = 8 + head.length;
  for (const [hash, p] of prints) {
    out.write(hash, o, 'hex');
    out[o + 8] = p.good ? 1 : 0;
    out.set(p.print, o + 9);
    o += ROW;
  }
  return new Uint8Array(out);
}

export function readScanRefs(file) {
  const b = Buffer.from(file.buffer ?? file, file.byteOffset ?? 0, file.byteLength);
  const len = b.length >= 8 && b.readUInt32LE(0) === REFS_MAGIC ? b.readUInt32LE(4) : -1;
  if (len < 0 || 8 + len > b.length || (b.length - 8 - len) % ROW) throw new Error('scan-refs.bin is damaged');
  const head = JSON.parse(b.toString('utf8', 8, 8 + len));
  const prints = new Map();
  for (let o = 8 + len; o < b.length; o += ROW) prints.set(b.toString('hex', o, o + 8), { good: b[o + 8] === 1, print: new Uint8Array(b.subarray(o + 9, o + ROW)) });
  const symbols = new Map(head.symbols.map(([key, n, code]) => [key, { n, code: new Int8Array(new Uint8Array(Buffer.from(code, 'base64')).buffer) }]));
  return { nets: head.nets, prints, symbols };
}

/** The average of a few symbol codes, in 8-bit numbers. */
function meanCode(codes) {
  const sum = new Float64Array(SYMBOL_SIZE);
  for (const c of codes) for (let i = 0; i < SYMBOL_SIZE; i++) sum[i] += c[i];
  const top = Math.max(...sum.map(Math.abs)) || 1;
  return Int8Array.from(sum, (v) => Math.round((v / top) * 127));
}

/**
 * Builds the table. `refs`: what the last build left (or null); pictures it already knows are not fetched again, except
 * when Scryfall has a better scan by now. `nets`: a name for the networks in use; other networks, other numbers.
 * `compute(kind, urls)` fetches pictures and gives per picture its fingerprint ('print') or symbol code ('symbol'), or
 * null when it can't be had.
 */
export async function buildScanTable({ cards, sets, refs, nets, compute, built = new Date().toISOString() }) {
  const old = refs?.nets === nets ? refs : { prints: new Map(), symbols: new Map() };
  const looks = scanLooks(cards).map((look) => ({ look, hash: lookHash(look) }));
  const prints = new Map();
  const todo = [];
  for (const l of looks) {
    const known = old.prints.get(l.hash);
    if (known) prints.set(l.hash, known);
    if (!known || (l.look.good && !known.good)) todo.push(l);
  }
  const made = todo.length ? await compute('print', todo.map((l) => l.look.thumb)) : [];
  todo.forEach((l, i) => made[i] && prints.set(l.hash, { good: l.look.good, print: made[i] }));

  const symbols = new Map();
  const wanted = [];
  for (const s of symbolCards(cards, sets)) {
    const known = old.symbols.get(s.key);
    if (known) symbols.set(s.key, known);
    if (!known || known.n < s.cards.length) wanted.push(s);
  }
  const pictures = wanted.flatMap((s) => s.cards.map((c) => c.picture));
  const codes = pictures.length ? await compute('symbol', pictures) : [];
  let at = 0;
  for (const s of wanted) {
    const seen = codes.slice(at, (at += s.cards.length)).filter(Boolean);
    if (seen.length) symbols.set(s.key, { n: seen.length, code: meanCode(seen) });
  }

  const known = looks.filter((l) => prints.has(l.hash));
  const table = encodeTable({
    built,
    sets: Object.fromEntries([...new Set(known.flatMap((l) => l.look.cards.map((c) => c.set)))].map((code) => [code, { icon: sets[code]?.icon ?? code }])),
    looks: known.map((l) => ({ name: l.look.name, print: prints.get(l.hash).print, cards: l.look.cards })),
    symbols: [...symbols].map(([key, s]) => ({ icon: key.slice(0, key.lastIndexOf(':')), rarity: key.slice(key.lastIndexOf(':') + 1), code: s.code })),
  });
  return {
    table,
    refs: writeScanRefs({ nets, prints: new Map(known.map((l) => [l.hash, prints.get(l.hash)])), symbols }),
    stats: { looks: known.length, printings: known.reduce((n, l) => n + l.look.cards.length, 0), symbols: symbols.size, fetched: todo.length + pictures.length, failed: made.filter((m) => !m).length + codes.filter((c) => !c).length },
  };
}
