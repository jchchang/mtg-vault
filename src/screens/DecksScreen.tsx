import { useMemo, useState } from 'react';
import { ICards, IHeart, IPlus, ISearch, IUpload } from '../components/icons';
import { ImportSheet, ListEditSheet } from '../components/ListSheets';
import { ColorPips, Empty, Loading } from '../components/ui';
import { bracketForEntries } from '../lib/bracket';
import { useEntriesByList, usePricing } from '../lib/hooks';
import { totalsFor } from '../lib/pricing';
import { navigate, usePaneState } from '../lib/router';
import { useStore } from '../lib/store';
import { FORMATS } from '../lib/types';
import { SignedOut } from './SignedOut';

export default function DecksScreen() {
  const user = useStore((s) => s.user);
  const lists = useStore((s) => s.lists);
  const ready = useStore((s) => s.listsReady && s.entriesReady);
  const pricing = usePricing();
  const bracketData = useStore((s) => s.bracketData);
  const byList = useEntriesByList();
  const [q, setQ] = usePaneState('q', '');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);

  const decks = useMemo(
    () =>
      lists
        .filter((l) => l.type === 'deck' && l.name.toLowerCase().includes(q.trim().toLowerCase()))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [lists, q],
  );

  if (!user) return <SignedOut title="Decks" icon={<ICards />} text="Build decks, check Commander legality and brackets, and export them to ManaBox." />;
  if (!ready) return <div className="screen"><div className="large-title" style={{ marginTop: 'calc(var(--safe-top) + 6px)' }}>Decks</div><Loading /></div>;

  return (
    <div className="screen">
      <div className="row-between" style={{ marginTop: 'calc(var(--safe-top) + 6px)' }}>
        <div className="large-title" style={{ margin: '6px 0' }}>Decks</div>
        <div className="row" style={{ gap: 0 }}>
          <button className="icon-btn" aria-label="Life counter" onClick={() => navigate('life')}><IHeart /></button>
          <button className="icon-btn" aria-label="Import deck" onClick={() => setImporting(true)}><IUpload /></button>
          <button className="icon-btn accent" aria-label="New deck" onClick={() => setCreating(true)}><IPlus /></button>
        </div>
      </div>
      {lists.some((l) => l.type === 'deck') ? (
        <div className="search-box" style={{ marginBottom: 12 }}>
          <ISearch className="lead" />
          <input className="input" placeholder="Search decks" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search decks" />
        </div>
      ) : null}
      <div className="deck-grid">
        {decks.map((d) => {
          const es = byList.get(d.id) ?? [];
          const cmd = es.filter((e) => e.board === 'commander');
          const art = cmd[0]?.c.art ?? [...es].sort((a, b) => (b.c.usd ?? 0) - (a.c.usd ?? 0))[0]?.c.art;
          const ci = [...new Set((cmd.length ? cmd : es).flatMap((e) => e.c.ci))];
          const t = totalsFor(es, pricing, { boards: ['main', 'commander'] });
          // estimated bracket (live, from the deck's cards) next to the target the user set
          const b = (d.format ?? 'commander') === 'commander' && es.length && bracketData ? bracketForEntries(es, bracketData, { ignored: d.ignored, target: d.targetBracket }) : null;
          const over = !!(b && d.targetBracket && b.bracket > d.targetBracket);
          const gc = b?.gameChangers.length ?? 0;
          return (
            <button key={d.id} className="deck-tile" onClick={() => navigate(`list/${d.id}`)} aria-label={`${d.name}, ${t.cards} cards${b ? `, Bracket ${b.bracket}, ${gc} Game Changer${gc === 1 ? '' : 's'}` : ''}`}>
              {art ? <img src={art} alt="" loading="lazy" /> : null}
              <div className="top">
                <div className="nm">{d.name}</div>
                <div className="fmt">
                  {b ? (
                    <>
                      <span className={`bracket-pill ${over ? 'over' : ''}`} title={over ? `Above your target Bracket ${d.targetBracket}` : undefined}>
                        <span className="n">{b.bracket}</span>
                        {b.name}
                      </span>
                      <span className="bracket-pill">{gc} GC</span>
                      {d.targetBracket ? <span className="bracket-pill">target {d.targetBracket}</span> : null}
                    </>
                  ) : (
                    <>
                      {FORMATS.find((f) => f.value === d.format)?.label ?? 'Deck'}
                      {d.targetBracket ? ` · B${d.targetBracket}` : ''}
                    </>
                  )}
                </div>
              </div>
              <div className="bottom">
                <span className="small" style={{ textShadow: '0 1px 3px #000' }}>{t.cards} · {pricing.fmtOf(t.main, pricing.main, { compact: true })}</span>
                {es.length ? <ColorPips colors={ci} size={15} /> : null}
              </div>
            </button>
          );
        })}
      </div>
      {decks.length === 0 ? (
        <Empty icon={<ICards />} title={q ? 'No decks match' : 'No decks yet'}>
          {!q ? (
            <>
              <p>Create a deck and add cards, or paste a decklist exported from ManaBox, Moxfield or Arena.</p>
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn primary" onClick={() => setCreating(true)}><IPlus /> New deck</button>
                <button className="btn" onClick={() => setImporting(true)}><IUpload /> Import</button>
              </div>
            </>
          ) : null}
        </Empty>
      ) : null}
      <ListEditSheet open={creating} onClose={() => setCreating(false)} type="deck" onCreated={(id) => navigate(`list/${id}`)} />
      <ImportSheet open={importing} onClose={() => setImporting(false)} defaultType="deck" />
    </div>
  );
}
