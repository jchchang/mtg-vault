import { useMemo } from 'react';
import { badgeText, type OwnedIndex, type OwnedInfo, ownedIndex, placesSummary } from '../lib/owned';
import { navigate } from '../lib/router';
import { useStore } from '../lib/store';
import type { CardList, ListType } from '../lib/types';
import { IBox, ICards, ICheck, IList } from './icons';

/** Where each card is in the user's binders, decks and lists (recomputed only when they change). */
export function useOwned(): OwnedIndex {
  const entries = useStore((s) => s.entries);
  const lists = useStore((s) => s.lists);
  return useMemo(() => ownedIndex(entries, lists), [entries, lists]);
}

const TYPE_ICON: Record<ListType, typeof IBox> = { binder: IBox, deck: ICards, list: IList };

/** Small badge on search results and suggestions: "Own 3" / "In 1 deck". */
export function OwnedBadge({ info }: { info: OwnedInfo | null | undefined }) {
  const text = badgeText(info);
  if (!text) return null;
  return (
    <span className={`badge ${info!.owned ? 'owned' : 'inlist'}`} data-testid="owned-badge">
      {text}
    </span>
  );
}

/**
 * "Already have it?" before adding: copies owned, every binder / deck / list holding the card, this printing,
 * and how many the chosen target already has. `linkable` makes the places open their list.
 */
export function OwnedPanel({ oracleId, sid, target, linkable = true }: { oracleId: string | undefined; sid?: string; target?: CardList | null; linkable?: boolean }) {
  const index = useOwned();
  const signedIn = useStore((s) => !!s.user);
  const ready = useStore((s) => s.listsReady && s.entriesReady);
  if (!signedIn || !oracleId) return null;
  if (!ready) return <div className="owned-panel small muted">Checking your lists…</div>;
  const info = index.byOracle.get(oracleId);
  if (!info) {
    return (
      <div className="owned-panel none" data-testid="owned">
        <ICheck style={{ width: 16, height: 16 }} /> Not in your collection, decks or lists yet
      </div>
    );
  }
  const here = target ? (info.places.find((p) => p.list.id === target.id)?.qty ?? 0) : 0;
  const printing = sid ? (info.bySid.get(sid) ?? 0) : null;
  return (
    <div className="owned-panel" data-testid="owned">
      <div className="small">
        <b>{info.owned ? `You own ${info.owned}` : 'Not owned yet'}</b>
        <span className="muted"> · in {placesSummary(info)}</span>
        {printing != null ? <span className="muted"> · this printing: {printing}</span> : null}
      </div>
      <div className="owned-places">
        {info.places.map(({ list, qty }) => {
          const Icon = TYPE_ICON[list.type];
          const body = (
            <>
              <Icon style={{ width: 14, height: 14 }} /> {list.name} · {qty}
            </>
          );
          return linkable ? (
            <button key={list.id} className="chip" onClick={() => navigate(`list/${list.id}`)}>
              {body}
            </button>
          ) : (
            <span key={list.id} className="chip static">
              {body}
            </span>
          );
        })}
      </div>
      {target && here ? (
        <div className="owned-target" data-testid="owned-target">
          {target.name} already has {here}
        </div>
      ) : null}
    </div>
  );
}
