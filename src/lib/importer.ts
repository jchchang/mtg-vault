/**
 * Resolves imported rows (ManaBox CSV, other CSVs, text decklists) to Scryfall printings.
 * Strategy per row: Scryfall ID → set + collector number → name + set → name → front-face name → fuzzy name.
 * Foreign-language printings are normalised to the English printing + a language field (as ManaBox does).
 */
import type { ParsedLine } from './decklist';
import type { ImportRow } from './manabox';
import { getCollection, getNamed, type Identifier } from './scryfall';
import type { Board, Condition, Finish, ScryfallCard } from './types';

export interface ImportItem {
  line: number;
  label: string;
  qty: number;
  finish: Finish;
  board: Board;
  cond: Condition;
  lang: string;
  price: number | null;
  cur: string | null;
  proxy: boolean;
  altered: boolean;
  misprint: boolean;
  signed: boolean;
  addedAt?: number;
  binderName?: string;
  binderType?: ImportRow['binderType'];
  chain: Identifier[];
}

export interface ResolvedItem extends ImportItem {
  card: ScryfallCard;
  finishAdjusted?: boolean;
}

export interface ResolveResult {
  ok: ResolvedItem[];
  failed: { line: number; label: string; reason: string }[];
}

function chainFor(o: { scryfallId?: string; setCode?: string; cn?: string; name?: string }): Identifier[] {
  const c: Identifier[] = [];
  if (o.scryfallId) c.push({ id: o.scryfallId });
  if (o.setCode && o.cn) c.push({ set: o.setCode, collector_number: o.cn });
  if (o.name && o.setCode) c.push({ name: o.name, set: o.setCode });
  if (o.name) c.push({ name: o.name });
  if (o.name?.includes(' // ')) c.push({ name: o.name.split(' // ')[0] });
  return c;
}

export function itemsFromRows(rows: ImportRow[]): ImportItem[] {
  return rows.map((r) => ({
    line: r.line,
    label: r.name || r.scryfallId || `row ${r.line}`,
    qty: r.qty,
    finish: r.finish,
    board: r.board ?? 'main',
    cond: r.cond,
    lang: r.lang,
    price: r.price,
    cur: r.cur,
    proxy: r.proxy,
    altered: r.altered,
    misprint: r.misprint,
    signed: r.signed,
    addedAt: r.addedAt,
    binderName: r.binderName,
    binderType: r.binderType,
    chain: chainFor({ scryfallId: r.scryfallId, setCode: r.setCode, cn: r.cn, name: r.name }),
  }));
}

export function itemsFromLines(lines: ParsedLine[], defaults: { cond: Condition; lang: string }): ImportItem[] {
  return lines.map((l) => ({
    line: l.line,
    label: l.raw.trim(),
    qty: l.qty,
    finish: l.finish,
    board: l.board,
    cond: defaults.cond,
    lang: defaults.lang,
    price: null,
    cur: null,
    proxy: false,
    altered: false,
    misprint: false,
    signed: false,
    chain: chainFor({ setCode: l.set, cn: l.cn, name: l.name }),
  }));
}

export async function resolveItems(items: ImportItem[], onProgress?: (done: number, total: number) => void): Promise<ResolveResult> {
  const result = new Array<ScryfallCard | null>(items.length).fill(null);
  let level = items.map(() => 0);
  const total = items.length;
  // Iteratively try each identifier level for the items still unresolved.
  for (let round = 0; round < 5; round++) {
    const todo = items.map((_, i) => i).filter((i) => !result[i] && level[i] < items[i].chain.length);
    if (!todo.length) break;
    // de-duplicate identical identifiers to save requests
    const uniq = new Map<string, Identifier>();
    for (const i of todo) uniq.set(JSON.stringify(items[i].chain[level[i]]), items[i].chain[level[i]]);
    const keys = [...uniq.keys()];
    const found = await getCollection(
      keys.map((k) => uniq.get(k)!),
      (d) => onProgress?.(Math.min(total, Math.round((round * total + (d / keys.length) * total) / 2)), total),
    );
    const byKey = new Map(keys.map((k, idx) => [k, found[idx]]));
    for (const i of todo) {
      const c = byKey.get(JSON.stringify(items[i].chain[level[i]]));
      if (c) result[i] = c;
      else level[i]++;
    }
    level = [...level];
  }
  // Last resort: fuzzy name lookup (rate-limited, capped).
  const fuzzyTodo = items.map((_, i) => i).filter((i) => !result[i]);
  for (const i of fuzzyTodo.slice(0, 40)) {
    const nameId = items[i].chain.find((c): c is { name: string } => 'name' in c);
    if (!nameId) continue;
    try {
      result[i] = await getNamed(nameId.name, { fuzzy: true });
    } catch {
      /* stays failed */
    }
  }

  // Normalise foreign printings to English (prices + ManaBox-compatible Scryfall IDs).
  const foreign = result.map((c, i) => (c && c.lang !== 'en' ? i : -1)).filter((i) => i >= 0);
  if (foreign.length) {
    const en = await getCollection(foreign.map((i) => ({ set: result[i]!.set, collector_number: result[i]!.collector_number })));
    foreign.forEach((i, k) => {
      const lang = result[i]!.lang;
      if (en[k]) {
        result[i] = en[k];
        if (items[i].lang === 'en') items[i] = { ...items[i], lang };
      }
    });
  }

  const ok: ResolvedItem[] = [];
  const failed: ResolveResult['failed'] = [];
  items.forEach((it, i) => {
    const card = result[i];
    if (!card) {
      failed.push({ line: it.line, label: it.label, reason: 'Card not found on Scryfall' });
      return;
    }
    let finish = it.finish;
    let finishAdjusted = false;
    const finishes = card.finishes ?? ['nonfoil'];
    if (!finishes.includes(finish)) {
      finish = finishes.includes('nonfoil') ? 'nonfoil' : (finishes[0] as Finish);
      finishAdjusted = true;
    }
    ok.push({ ...it, card, finish, finishAdjusted });
  });
  onProgress?.(total, total);
  return { ok, failed };
}
