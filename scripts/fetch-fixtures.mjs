// Refreshes src/lib/__fixtures__/cards.json from Scryfall (run manually: node scripts/fetch-fixtures.mjs)
import { writeFile } from 'node:fs/promises';

const NAMES = [
  "Atraxa, Praetors' Voice", 'Sol Ring', 'Arcane Signet', 'Command Tower', 'Forest', 'Island', 'Plains', 'Swamp', 'Mountain',
  'Snow-Covered Forest', 'Wastes', 'Thrasios, Triton Hero', 'Tymna the Weaver', 'Bjorna, Nightfall Alchemist', 'Cecily, Haunted Mage',
  'Alisaie Leveilleur', 'Alphinaud Leveilleur', "Abdel Adrian, Gorion's Ward", 'Acolyte of Bahamut', 'Ace, Fearless Rebel',
  'The Eleventh Doctor', 'Seluma, Light of Aysen', 'Aurelia, the Warleader', 'Grizzlegom, Hurloon Hero', 'Watery Grave',
  'Relentless Rats', 'Seven Dwarves', 'Griselbrand', 'Jeweled Lotus', 'Mana Crypt', 'Dockside Extortionist', 'Mox Opal',
  'Demonic Tutor', "Thassa's Oracle", 'Demonic Consultation', 'Armageddon', 'Time Warp', 'Temporal Manipulation', 'Rhystic Study',
  'Cyclonic Rift', 'Smothering Tithe', 'Ancient Tomb', 'Chrome Mox', 'Mana Vault', 'Grim Monolith', "Esika's Chariot",
  'Candela, Aegis of Adagia', 'Deep Space 9', 'Llanowar Elves', 'Lurrus of the Dream-Den', 'Yorion, Sky Nomad', 'Booster Tutor',
  'Teferi, Temporal Archmage', 'Delver of Secrets', 'Exquisite Blood', 'Sanguine Bond', 'Lightning Bolt', 'Counterspell',
  'Fire // Ice', 'Bonecrusher Giant', 'Krenko, Mob Boss', 'Goblin Guide', 'Kenrith, the Returned King', 'Archangel Avacyn',
  'Gyruda, Doom of Depths', 'Lutri, the Spellchaser', 'Valko Indorian', 'Maular, the Next Evolution',
];

const out = [];
for (let i = 0; i < NAMES.length; i += 75) {
  const res = await fetch('https://api.scryfall.com/cards/collection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'MTGVault-tests/1.0' },
    body: JSON.stringify({ identifiers: NAMES.slice(i, i + 75).map((name) => ({ name })) }),
  });
  const j = await res.json();
  if (j.not_found?.length) console.warn('not found:', j.not_found);
  out.push(...j.data);
}
const slim = out.map((c) => {
  const { purchase_uris: _p, related_uris: _r, image_uris, card_faces, ...rest } = c;
  return {
    ...rest,
    image_uris: image_uris ? { normal: image_uris.normal } : undefined,
    card_faces: card_faces?.map(({ image_uris: fi, ...f }) => ({ ...f, image_uris: fi ? { normal: fi.normal } : undefined })),
  };
});
await writeFile(new URL('../src/lib/__fixtures__/cards.json', import.meta.url), JSON.stringify(slim, null, 1));
console.log('saved', slim.length, 'cards');
