// Ad-hoc check of search quality against the real Scryfall name catalog: npx vite-node scripts/fuzz-check.mts
import { buildNameIndex, searchNames } from '../src/lib/fuzzy';
const res = await fetch('https://api.scryfall.com/catalog/card-names', { headers: { Accept: 'application/json', 'User-Agent': 'MTGVault/1.0' } });
const names: string[] = (await res.json()).data;
const t0 = performance.now();
const idx = buildNameIndex(names);
console.log(`index ${idx.names.length} names in ${(performance.now() - t0).toFixed(0)}ms`);
for (const q of ['lightnig bolt', 'sol ring', 'atraxa', 'thassas oracle', 'cyclonic', 'swrods to plow', 'jace mind', 'gaeas cradle', 'birds of paradise', 'ur dragon', 'xx', 'teferi protection', 'rhystic']) {
  const t = performance.now();
  const r = searchNames(idx, q, 10);
  console.log(`${q.padEnd(18)} ${(performance.now() - t).toFixed(1).padStart(5)}ms ${r.length} → ${r.slice(0, 5).join(' | ')}`);
}
