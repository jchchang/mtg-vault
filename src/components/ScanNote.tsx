import { chooseVersion, type ScanHow, useScanned } from '../lib/scanned';
import { cardImage } from '../lib/scryfall';
import type { ScryfallCard } from '../lib/types';
import { toast } from './ui';

/** Sets the version of a row of the Scanned list, on the card page opened from it. */
export function pickScanned(rowKey: string, card: ScryfallCard) {
  if (chooseVersion(rowKey, card)) toast(`Scanned list: ${card.set.toUpperCase()} #${card.collector_number}`);
}

/**
 * On a card page opened from the Scan tab, when the scanner isn't certain which version it saw: the likeliest ones, to
 * tap the right one. The choice changes the row of the Scanned list (and so what "Add all" adds).
 */
export function ScanNote({ how, rowKey, card, prints, onPick }: { how: ScanHow; rowKey: string | null; card: ScryfallCard; prints: ScryfallCard[] | null; onPick: (p: ScryfallCard) => void }) {
  const row = useScanned().find((r) => r.key === rowKey);
  if (how === 'printing') return null;
  const maybe = (row?.maybe ?? []).flatMap((m) => prints?.find((p) => p.set === m.set && p.collector_number === m.cn) ?? []);
  return (
    <div className="scan-note" role="note" data-testid="scan-note">
      {how === 'name'
        ? 'Only the name was read. Pick your version under Versions.'
        : maybe.length > 1
          ? 'These versions fit what the camera saw. Tap yours; others are under Versions.'
          : 'The camera couldn’t tell for certain which version this is. Compare it with the others under Versions.'}
      {maybe.length > 1 ? (
        <div className="scan-picks">
          {maybe.map((p) => (
            <button key={p.id} className={`scan-pick${p.id === card.id ? ' active' : ''}`} onClick={() => onPick(p)} aria-label={`${p.set_name} #${p.collector_number}`} data-testid="scan-pick">
              <img className="thumb" src={cardImage(p, 'small') ?? ''} alt="" loading="lazy" />
              <span>
                {p.set.toUpperCase()} #{p.collector_number}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
