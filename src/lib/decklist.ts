import type { Board, Entry, Finish } from './types';

export interface ParsedLine {
  qty: number;
  name: string;
  set?: string;
  cn?: string;
  finish: Finish;
  board: Board;
  line: number;
  raw: string;
}

export interface ParsedDeck {
  name?: string;
  lines: ParsedLine[];
  errors: { line: number; raw: string; reason: string }[];
}

const SECTION_MAP: [RegExp, Board | 'ignore'][] = [
  [/^(commanders?|command zone|cmdr)$/, 'commander'],
  [/^(deck|main|main ?deck|mainboard|maindeck|library|cards)$/, 'main'],
  [/^(sideboard|side ?board|side|sb)$/, 'side'],
  [/^(maybe ?board|maybe|considering|wishlist|acquireboard)$/, 'maybe'],
  [/^(companions?)$/, 'side'],
  [/^(tokens?|attractions?|stickers?|about|sideboard tokens)$/, 'ignore'],
];

function sectionFor(text: string): Board | 'ignore' | null {
  const t = text
    .replace(/^(\/\/|#+)\s*/, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/[:\s]+$/, '')
    .trim()
    .toLowerCase();
  for (const [re, board] of SECTION_MAP) if (re.test(t)) return board;
  return null;
}

const FOIL_MARKERS: [RegExp, Finish][] = [
  [/\s*\*E\*\s*/i, 'etched'],
  [/\s*\*F\*\s*/i, 'foil'],
  [/\s*\*foil\*\s*/i, 'foil'],
  [/\s*\(etched\)\s*/i, 'etched'],
  [/\s*\[etched\]\s*/i, 'etched'],
  [/\s*\(foil\)\s*/i, 'foil'],
  [/\s*\[foil\]\s*/i, 'foil'],
  [/\s*\(F\)\s*$/, 'foil'],
];

/**
 * Parses text decklists from ManaBox, MTG Arena, MTGO, Moxfield, Archidekt, Deckstats, TappedOut…
 *   "1 Sol Ring", "1x Sol Ring", "1 Sol Ring (CMM) 410", "1 Sol Ring (CMM) 410 *F*",
 *   "Sol Ring", "SB: 2 Duress", section headers "Commander" / "// Sideboard" / "SIDEBOARD:"
 */
export function parseDecklist(text: string): ParsedDeck {
  const out: ParsedDeck = { lines: [], errors: [] };
  let board: Board | 'ignore' = 'main';
  const rawLines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  rawLines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    let s = raw.trim();
    if (!s) return;
    const nameMatch = /^name\s+(.+)$/i.exec(s);
    if (nameMatch && !/^\d/.test(s)) {
      out.name = nameMatch[1].trim();
      return;
    }
    const section = sectionFor(s);
    if (section && !/^\d+\s*x?\s/i.test(s)) {
      board = section;
      return;
    }
    if (s.startsWith('//') || s.startsWith('#')) return;
    let lineBoard: Board | 'ignore' = board;
    const sb = /^SB:\s*/i.exec(s);
    if (sb) {
      lineBoard = 'side';
      s = s.slice(sb[0].length);
    }
    if (lineBoard === 'ignore') return;

    let qty = 1;
    const qm = /^(\d+)\s*[xX×]?\s+/.exec(s);
    if (qm) {
      qty = Number.parseInt(qm[1], 10);
      s = s.slice(qm[0].length);
    } else {
      const qEnd = /\s+[xX×]\s*(\d+)$/.exec(s);
      if (qEnd) {
        qty = Number.parseInt(qEnd[1], 10);
        s = s.slice(0, qEnd.index);
      }
    }
    let finish: Finish = 'nonfoil';
    for (const [re, f] of FOIL_MARKERS) {
      if (re.test(s)) {
        finish = f;
        s = s.replace(re, ' ').trim();
      }
    }
    // Archidekt/Moxfield metadata: "^Tag^", "#tag", "[Category]" (non set-code looking), "{top}"
    s = s
      .replace(/\s+\^[^^]*\^/g, '')
      .replace(/\s+#\S.*$/g, '')
      .replace(/\s+\{[^}]*\}/g, '')
      .trim();
    s = s.replace(/\s+\[([^\]]+)\]/g, (m, inner: string) => (/^[A-Z0-9]{2,6}$/.test(inner) ? m : '')).trim();

    let set: string | undefined;
    let cn: string | undefined;
    const setCn =
      /\s+\(([A-Za-z0-9]{2,6})\)\s+([A-Za-z0-9★†\-.]+?)\s*$/.exec(s) ||
      /\s+\[([A-Za-z0-9]{2,6})\]\s+([A-Za-z0-9★†\-.]+?)\s*$/.exec(s) ||
      /\s+\(([A-Za-z0-9]{2,6})[:\-#]([A-Za-z0-9★†\-.]+)\)\s*$/.exec(s);
    if (setCn) {
      set = setCn[1].toLowerCase();
      cn = setCn[2];
      s = s.slice(0, setCn.index).trim();
    } else {
      const setOnly = /\s+[([]([A-Za-z0-9]{2,6})[)\]]\s*$/.exec(s);
      if (setOnly) {
        set = setOnly[1].toLowerCase();
        s = s.slice(0, setOnly.index).trim();
      } else {
        const leadSet = /^\[([A-Za-z0-9]{2,6})\]\s+/.exec(s);
        if (leadSet) {
          set = leadSet[1].toLowerCase();
          s = s.slice(leadSet[0].length).trim();
        }
      }
    }
    // MTGO split cards "Fire/Ice" → Scryfall "Fire // Ice"
    let name = s.replace(/\s*\/\/\s*/g, ' // ');
    if (!name.includes(' // ') && /^[^/]+\/[^/]+$/.test(name)) name = name.replace(/\s*\/\s*/, ' // ');
    name = name.replace(/\s+/g, ' ').trim();
    if (!name || qty <= 0 || !Number.isFinite(qty) || /^\d+$/.test(name)) {
      out.errors.push({ line: lineNo, raw, reason: 'Could not read this line' });
      return;
    }
    out.lines.push({ qty, name, set, cn, finish, board: lineBoard, line: lineNo, raw });
  });
  return out;
}

/** Name as MTG Arena / ManaBox expects it: front face for DFC/adventure, full name for split cards. */
export function exportName(e: Pick<Entry, 'name'> & { c?: { layout?: string } }): string {
  const layout = e.c?.layout;
  if (e.name.includes(' // ') && layout && !['split', 'aftermath', 'fuse'].includes(layout)) return e.name.split(' // ')[0];
  return e.name;
}

export interface DeckTextOptions {
  includeSetInfo?: boolean;
  includeFoil?: boolean;
  includeMaybe?: boolean;
}

/** MTGA-style text export (what ManaBox's deck text import is based on). */
export function deckToText(entries: Entry[], opts: DeckTextOptions = {}): string {
  const { includeSetInfo = true, includeFoil = false, includeMaybe = false } = opts;
  const line = (e: Entry) => {
    let s = `${e.qty} ${exportName(e)}`;
    if (includeSetInfo && e.set && e.cn) s += ` (${e.set.toUpperCase()}) ${e.cn}`;
    if (includeFoil && e.finish === 'foil') s += ' *F*';
    if (includeFoil && e.finish === 'etched') s += ' *E*';
    return s;
  };
  const sections: [string, Board][] = [
    ['Commander', 'commander'],
    ['Deck', 'main'],
    ['Sideboard', 'side'],
  ];
  if (includeMaybe) sections.push(['Maybeboard', 'maybe']);
  const blocks: string[] = [];
  for (const [title, board] of sections) {
    const rows = entries
      .filter((e) => e.board === board)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(line);
    if (rows.length) blocks.push([title, ...rows].join('\n'));
  }
  return blocks.join('\n\n') + '\n';
}

/** Plain list without sections (for binders/lists or "missing cards"). */
export function listToText(entries: Entry[], opts: DeckTextOptions = {}): string {
  const { includeSetInfo = true, includeFoil = false } = opts;
  return (
    [...entries]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => {
        let s = `${e.qty} ${exportName(e)}`;
        if (includeSetInfo && e.set && e.cn) s += ` (${e.set.toUpperCase()}) ${e.cn}`;
        if (includeFoil && e.finish !== 'nonfoil') s += e.finish === 'etched' ? ' *E*' : ' *F*';
        return s;
      })
      .join('\n') + '\n'
  );
}
