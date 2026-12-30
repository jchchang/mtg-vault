import { useStore } from '../lib/store';
import { PLAIN, savedFinishLabel } from '../lib/treatments';
import type { CardSnap, Finish } from '../lib/types';

/** The finish of a saved or scanned card: Foil, Surge Foil, Etched… (nothing for Normal). */
export function FinishBadge({ finish, c }: { finish: Finish; c: Pick<CardSnap, 'tcg' | 'tcgE' | 'ft'> }) {
  const treatments = useStore((s) => s.treatments);
  const label = savedFinishLabel(finish, c, treatments);
  return label === PLAIN.nonfoil ? null : <span className={`badge ${finish}`}>{label}</span>;
}
