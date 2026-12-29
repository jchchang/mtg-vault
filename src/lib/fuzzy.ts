/**
 * Typo-tolerant card-name search over Scryfall's full name catalog (~34k names).
 * Ranking: exact > prefix > word-prefix > token-prefix (any order) > substring > typo (Damerau-Levenshtein) > subsequence.
 */
export function normalizeForSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/æ/g, 'ae')
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface NameIndex {
  names: string[];
  norm: string[];
  wordStarts: number[][];
  maskA: Uint32Array;
  maskB: Uint32Array;
}

function bigramMask(s: string): [number, number] {
  let a = 0;
  let b = 0;
  for (let i = 0; i < s.length - 1; i++) {
    const h = (s.charCodeAt(i) * 31 + s.charCodeAt(i + 1)) & 63;
    if (h < 32) a |= 1 << h;
    else b |= 1 << (h - 32);
  }
  return [a >>> 0, b >>> 0];
}

function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function buildNameIndex(allNames: string[]): NameIndex {
  const names = allNames.filter((n) => !/^A-/.test(n) && !/^(.+) \/\/ \1$/.test(n));
  const norm = names.map(normalizeForSearch);
  const wordStarts = norm.map((n) => {
    const starts = [0];
    for (let i = 1; i < n.length; i++) if (n[i - 1] === ' ') starts.push(i);
    return starts;
  });
  const maskA = new Uint32Array(names.length);
  const maskB = new Uint32Array(names.length);
  norm.forEach((n, i) => {
    const [a, b] = bigramMask(n);
    maskA[i] = a;
    maskB[i] = b;
  });
  return { names, norm, wordStarts, maskA, maskB };
}

/** Optimal-string-alignment Damerau-Levenshtein distance with early exit. */
export function editDistance(a: string, b: string, max = 3): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  let prev2 = new Array<number>(lb + 1).fill(0);
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  let cur = new Array<number>(lb + 1).fill(0);
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [prev2, prev, cur] = [prev, cur, prev2];
  }
  return prev[lb];
}

function isSubsequence(q: string, n: string): number {
  // returns span length of the match (smaller = tighter), or -1
  let qi = 0;
  let start = -1;
  for (let i = 0; i < n.length && qi < q.length; i++) {
    if (n[i] === q[qi]) {
      if (start < 0) start = i;
      qi++;
      if (qi === q.length) return i - start + 1;
    }
  }
  return -1;
}

export function searchNames(index: NameIndex, query: string, limit = 10): string[] {
  const q = normalizeForSearch(query);
  if (!q) return [];
  const tokens = q.split(' ');
  const scored: { i: number; s: number }[] = [];
  const fuzzyCandidates: number[] = [];
  const { norm, wordStarts } = index;
  for (let i = 0; i < norm.length; i++) {
    const n = norm[i];
    let s = 0;
    if (n === q) s = 1000;
    else if (n.startsWith(q)) s = 900 - Math.min(n.length - q.length, 60);
    else {
      const idx = n.indexOf(q);
      if (idx > 0 && n[idx - 1] === ' ') s = 800 - Math.min(idx, 60) - Math.min(n.length, 60) * 0.1;
      else if (tokens.length > 1 && tokensMatch(tokens, n, wordStarts[i])) s = 720 - Math.min(n.length, 60) * 0.5;
      else if (idx > 0) s = 600 - Math.min(idx, 60);
      else fuzzyCandidates.push(i);
    }
    if (s) scored.push({ i, s });
  }
  if (scored.length < limit && q.length >= 2) {
    // Rank the remaining names by bigram-mask Jaccard (cheap popcounts), then run the
    // expensive edit-distance / Dice scoring only on the best few hundred.
    const [qa, qb] = bigramMask(q);
    const qBits = popcount(qa) + popcount(qb);
    const cand: [number, number][] = [];
    for (const i of fuzzyCandidates) {
      const shared = popcount(index.maskA[i] & qa) + popcount(index.maskB[i] & qb);
      if (shared < qBits * 0.4) continue;
      const nBits = popcount(index.maskA[i]) + popcount(index.maskB[i]);
      cand.push([i, shared / (qBits + nBits - shared)]);
    }
    cand.sort((a, b) => b[1] - a[1]);
    const top = cand.slice(0, 400);
    const taken = new Set(scored.map((x) => x.i));
    if (q.length >= 3) {
      const maxD = q.length <= 4 ? 1 : q.length <= 8 ? 2 : 3;
      for (const [i] of top) {
        const n = norm[i];
        let best = maxD + 1;
        for (const start of wordStarts[i]) {
          for (let len = q.length - 1; len <= q.length + 1; len++) {
            if (start + len > n.length + 1) continue;
            const d = editDistance(q, n.slice(start, start + len), maxD);
            if (d < best) best = d;
            if (best === 0) break;
          }
          if (best <= 1) break;
        }
        // whole-name comparison catches multi-word typos ("lightnig blot")
        if (best > maxD) best = Math.min(best, editDistance(q, n, maxD));
        if (best <= maxD) {
          scored.push({ i, s: 500 - best * 60 - Math.min(n.length, 60) * 0.2 });
          taken.add(i);
        } else if (q.length >= 4) {
          const span = isSubsequence(q, n);
          if (span > 0 && span <= q.length * 2.2) {
            scored.push({ i, s: 300 - span });
            taken.add(i);
          }
        }
      }
    }
    // Always offer `limit` suggestions: fill the remainder with the most similar names (bigram Dice).
    if (scored.length < limit) {
      const qGrams = new Set<number>();
      for (let k = 0; k < q.length - 1; k++) qGrams.add(q.charCodeAt(k) * 65536 + q.charCodeAt(k + 1));
      const fill: { i: number; s: number }[] = [];
      for (const [i] of top) {
        if (taken.has(i)) continue;
        const n = norm[i];
        const seen = new Set<number>();
        for (let k = 0; k < n.length - 1; k++) {
          const g = n.charCodeAt(k) * 65536 + n.charCodeAt(k + 1);
          if (qGrams.has(g)) seen.add(g);
        }
        if (!seen.size) continue;
        const dice = (2 * seen.size) / (qGrams.size + Math.max(1, n.length - 1));
        if (dice >= 0.25) fill.push({ i, s: 100 + dice * 100 });
      }
      fill.sort((a, b) => b.s - a.s);
      scored.push(...fill.slice(0, limit - scored.length));
    }
  }
  scored.sort((a, b) => b.s - a.s || norm[a.i].length - norm[b.i].length || norm[a.i].localeCompare(norm[b.i]));
  return scored.slice(0, limit).map((x) => index.names[x.i]);
}

function tokensMatch(tokens: string[], n: string, starts: number[]): boolean {
  return tokens.every((t) => starts.some((st) => n.startsWith(t, st)));
}
