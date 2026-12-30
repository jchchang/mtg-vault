import { useEffect, useState } from 'react';
import { imageFromId } from '../lib/scryfall';
import { ensureThumbs, useStore } from '../lib/store';

/**
 * The small picture in front of a card name in a type-ahead list: the whole card, of the printing that opens when the
 * name is tapped. An empty card shape while it loads, offline, or for a name too new to have one.
 */
export function NameThumb({ name }: { name: string }) {
  const id = useStore((s) => s.thumbs?.id(name) ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(ensureThumbs, []);
  return (
    <span className="name-thumb" aria-hidden>
      {/* crossOrigin: these go to their own cache (vite.config.ts), so browsing names doesn't push out collection images */}
      {id && !failed ? <img src={imageFromId(id, 'small')} alt="" crossOrigin="anonymous" decoding="async" onError={() => setFailed(true)} /> : null}
    </span>
  );
}
