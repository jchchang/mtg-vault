import { useEffect, useMemo, useRef, useState } from 'react';
import { ColumnChart, RankedBars, SegmentedBar, TableView } from '../components/charts';
import { IAlert, ICheck, IErr, IInfo } from '../components/icons';
import { errorToast, Loading, SymbolImg, Toggle } from '../components/ui';
import { BRACKETS, estimateBracket, GC_CATEGORY_LABEL } from '../lib/bracket';
import { checkCommanderDeck, type CommanderCheckResult, type DeckCard, type Issue } from '../lib/commander';
import { checkConstructed } from '../lib/constructed';
import { navigate } from '../lib/router';
import { usePricing } from '../lib/hooks';
import { getCollection } from '../lib/scryfall';
import { COLOR_KEYS, COLOR_NAMES, deckStats, isLandEntry, shuffle } from '../lib/stats';
import { updateList, useStore } from '../lib/store';
import type { CardList, Entry, ScryfallCard } from '../lib/types';

/** Fresh Scryfall objects for every printing in the deck (cached), needed for rules checks. */
export function useDeckCards(entries: Entry[]) {
  const [cards, setCards] = useState<Map<string, ScryfallCard> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ids = useMemo(() => [...new Set(entries.map((e) => e.sid))].sort().join(','), [entries]);
  useEffect(() => {
    let alive = true;
    const list = ids ? ids.split(',') : [];
    setError(null);
    getCollection(list.map((id) => ({ id })))
      .then((res) => {
        if (!alive) return;
        const m = new Map<string, ScryfallCard>();
        res.forEach((c, i) => c && m.set(list[i], c));
        setCards(m);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [ids]);
  return { cards, error };
}

function IssueRow({ issue }: { issue: Issue }) {
  const Icon = issue.level === 'error' ? IErr : issue.level === 'warning' ? IAlert : IInfo;
  return (
    <div className={`issue ${issue.level}`}>
      <Icon />
      <span>
        <span className="sr-only">{issue.level}: </span>
        {issue.message}
      </span>
    </div>
  );
}

export type CheckPart = 'bracket' | 'gamechangers';

/** `part`: opened from the bracket or the Game Changers at the top of the deck page, so scroll there once it has loaded. */
export function DeckCheck({ list, entries, part, onPartShown }: { list: CardList; entries: Entry[]; part: CheckPart | null; onPartShown: () => void }) {
  const bracketData = useStore((s) => s.bracketData);
  const dataLoading = useStore((s) => s.dataLoading);
  const deckEntries = useMemo(() => entries.filter((e) => e.board !== 'maybe'), [entries]);
  const { cards, error } = useDeckCards(deckEntries);
  const ignored = list.ignored ?? [];
  const isCommander = (list.format ?? 'commander') === 'commander';

  const deckCards: DeckCard[] | null = useMemo(() => {
    if (!cards) return null;
    return deckEntries.filter((e) => cards.has(e.sid)).map((e) => ({ card: cards.get(e.sid)!, qty: e.qty, board: e.board }));
  }, [cards, deckEntries]);

  const legality = useMemo(() => {
    if (!deckCards) return null;
    return isCommander ? checkCommanderDeck(deckCards) : checkConstructed(deckCards, list.format ?? 'none');
  }, [deckCards, isCommander, list.format]);

  const bracket = useMemo(() => {
    if (!deckCards || !isCommander) return null;
    return estimateBracket(
      deckCards.filter((d) => d.board === 'main' || d.board === 'commander').map((d) => ({ card: d.card, qty: d.qty })),
      bracketData,
      { ignored, target: list.targetBracket ?? null },
    );
  }, [deckCards, isCommander, bracketData, ignored, list.targetBracket]);

  const partRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!part || !partRef.current) return;
    partRef.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
    onPartShown();
  }, [part, !bracket]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleIgnore = async (key: string) => {
    const next = ignored.includes(key) ? ignored.filter((k) => k !== key) : [...ignored, key];
    try {
      await updateList(list.id, { ignored: next });
    } catch (e) {
      errorToast(e);
    }
  };
  const setTarget = async (b: number) => {
    try {
      await updateList(list.id, { targetBracket: list.targetBracket === b ? null : b });
    } catch (e) {
      errorToast(e);
    }
  };

  if (error) return <p className="err">Couldn’t load card data: {error}</p>;
  if (!legality) return <Loading />;
  if (list.format === 'none') {
    return <div className="panel muted">This deck is set to “Casual / Other”. Edit the deck (⋯ → Edit) and pick a format to check legality.</div>;
  }
  const errors = legality.issues.filter((i) => i.level === 'error');
  const commanderNames: string[] = 'commanders' in legality ? (legality as CommanderCheckResult).commanders : [];
  const missingData = deckEntries.length - (deckCards?.length ?? 0);

  return (
    <div className="stack">
      <div className="panel">
        <div className="status-head">
          <div className={`status-icon ${legality.legal ? 'good' : 'bad'}`}>{legality.legal ? <ICheck /> : <IErr />}</div>
          <div className="grow">
            <div className="bold" style={{ fontSize: 17 }}>{legality.legal ? `Legal ${isCommander ? 'Commander' : (list.format ?? '')} deck` : `${errors.length} problem${errors.length === 1 ? '' : 's'} found`}</div>
            <div className="small muted">
              {legality.deckSize} cards{commanderNames.length ? ` · ${commanderNames.join(' + ')}` : ''}
            </div>
          </div>
        </div>
        <div style={{ marginTop: 8 }}>
          {legality.issues.map((i, k) => (
            <IssueRow key={k} issue={i} />
          ))}
          {missingData > 0 ? <IssueRow issue={{ level: 'warning', code: 'data', message: `${missingData} card(s) couldn’t be loaded from Scryfall and weren’t checked.` }} /> : null}
        </div>
        <div className="tiny dim" style={{ marginTop: 8 }}>
          {isCommander ? 'Rules: Comprehensive Rules 903 (Nov 6, 2026) — 100 cards, singleton, color identity, commander eligibility incl. Vehicles/Spacecraft, partner variants, Rulebreaker, companions; banned list via Scryfall (incl. Dec 14, 2026 changes).' : 'Format legality from Scryfall; 60-card minimum, 15-card sideboard, 4-copy limit.'}
        </div>
      </div>

      {bracket ? (
        <div className="panel check-part" ref={part === 'bracket' ? partRef : null}>
          <div className="row" style={{ gap: 14 }}>
            <div className="bracket-num" aria-label={`Bracket ${bracket.bracket}`}>{bracket.bracket}</div>
            <div className="grow">
              <div className="small muted">Estimated Commander bracket</div>
              <div className="bold" style={{ fontSize: 20 }}>{bracket.name}</div>
              <div className="small muted">{BRACKETS[bracket.bracket].turns} · {BRACKETS[bracket.bracket].summary}</div>
            </div>
          </div>
          <div className="bracket-scale" role="group" aria-label="Brackets — tap to set your target">
            {[1, 2, 3, 4, 5].map((b) => (
              <button key={b} className={`${b === bracket.bracket ? 'est' : ''} ${list.targetBracket === b ? 'target' : ''}`} onClick={() => setTarget(b)} aria-pressed={list.targetBracket === b}>
                <b>{b}</b>
                {BRACKETS[b].name}
              </button>
            ))}
          </div>
          <div className="tiny dim" style={{ marginTop: 6 }}>Outlined = estimate · tap a bracket to set your target.</div>
          {bracket.target ? (
            <div className={`issue ${bracket.target.ok ? 'info' : 'error'}`} style={{ marginTop: 6 }}>
              {bracket.target.ok ? <ICheck style={{ color: '#3fd65a' }} /> : <IErr />}
              <span>{bracket.target.ok ? `Fits your target: Bracket ${bracket.target.bracket} (${BRACKETS[bracket.target.bracket].name}).` : `Doesn’t fit your target Bracket ${bracket.target.bracket}: ${bracket.target.violations.join(' ')}`}</span>
            </div>
          ) : null}
          {bracket.reasons.length ? (
            <div style={{ marginTop: 8 }}>
              <div className="small bold" style={{ marginBottom: 2 }}>Why</div>
              {bracket.reasons.map((r, i) => (
                <div className="issue warning" key={i}>
                  <IAlert />
                  <span>{r.text}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="issue info" style={{ marginTop: 6 }}>
              <IInfo />
              <span>No Game Changers, two-card combos, mass land denial or chained extra turns. Bracket 1 (Exhibition) has the same card restrictions — pick it as your target if this is a theme-first, ultra-casual deck.</span>
            </div>
          )}
          {bracket.dataMissing ? <div className="small err" style={{ marginTop: 8 }}>{dataLoading ? 'Loading combo / land-denial data…' : 'Combo and land-denial data unavailable offline — only Game Changers were checked.'}</div> : null}
        </div>
      ) : null}

      {bracket ? (
        <>
          <div className="panel check-part" ref={part === 'gamechangers' ? partRef : null}>
            <h3>Game Changers ({bracket.gameChangers.length})</h3>
            {bracket.gameChangers.length === 0 ? <div className="small muted">None.</div> : null}
            {bracket.gameChangers.map((g) => (
              <div className="flag-row" key={g.name}>
                <span className="grow">{g.name}</span>
                <span className={`badge ${g.category === 'fastmana' ? 'banned' : 'gc'}`}>{GC_CATEGORY_LABEL[g.category] ?? 'Game Changer'}</span>
              </div>
            ))}
            <div className="tiny dim" style={{ marginTop: 6 }}>Official list (59 cards, Dec 14, 2026). Clash allows 3 (no Permanent Fast Mana); High-Power allows 6 (max 3 Permanent Fast Mana).</div>
          </div>
          <FlagPanel title="Two-card combos" empty="No known two-card combos." note="From Commander Spellbook. Brackets 1–3 allow none. Toggle off a combo you don’t consider live (e.g. it needs extra pieces)." rows={bracket.combos.map((c) => ({ key: c.id, title: c.cards.join(' + '), detail: `${c.results}${c.prerequisites ? ` · Needs: ${c.prerequisites}` : ''}`, ignored: c.ignored }))} onToggle={toggleIgnore} />
          <FlagPanel title="Mass land denial" empty="None." note="Not allowed in Brackets 1–4." rows={bracket.mld.map((m) => ({ key: m.name.toLowerCase(), title: m.name, ignored: m.ignored }))} onToggle={toggleIgnore} />
          <FlagPanel title="Extra turns" empty="None." note="Brackets 1–3: don’t plan to take more than one extra turn (≈ at most one extra-turn card)." rows={bracket.extraTurns.map((m) => ({ key: m.name.toLowerCase(), title: m.name, ignored: m.ignored }))} onToggle={toggleIgnore} />
          <div className="panel">
            <h3>Tutors ({bracket.tutors.length})</h3>
            <div className="small muted">{bracket.tutors.length ? bracket.tutors.join(', ') : 'None.'}</div>
            <div className="tiny dim" style={{ marginTop: 6 }}>Tutors aren’t restricted in any bracket (since Oct 2025); Game Changer tutors count toward the Game Changer limit.</div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function FlagPanel(props: { title: string; empty: string; note: string; rows: { key: string; title: string; detail?: string; ignored: boolean }[]; onToggle: (k: string) => void }) {
  return (
    <div className="panel">
      <h3>
        {props.title} ({props.rows.filter((r) => !r.ignored).length})
      </h3>
      {props.rows.length === 0 ? <div className="small muted">{props.empty}</div> : null}
      {props.rows.map((r) => (
        <div className={`flag-row ${r.ignored ? 'ignored' : ''}`} key={r.key}>
          <div className="grow">
            <div className="small bold">{r.title}</div>
            {r.detail ? <div className="tiny muted">{r.detail}</div> : null}
          </div>
          <Toggle checked={!r.ignored} onChange={() => props.onToggle(r.key)} label={`Count ${r.title}`} />
        </div>
      ))}
      <div className="tiny dim" style={{ marginTop: 6 }}>{props.note}</div>
    </div>
  );
}

const MANA_VAR: Record<string, string> = { W: '#d28e05', U: '#338ced', R: '#eb6263', B: '#9887ef', G: '#0aac23', C: '#8a8a8a' };

export function DeckStatsPanel({ entries }: { entries: Entry[] }) {
  const pricing = usePricing();
  const s = useMemo(() => deckStats(entries), [entries]);
  const priciest = useMemo(
    () =>
      entries
        .filter((e) => e.board !== 'maybe' && !e.proxy)
        .map((e) => ({ e, v: (pricing.value(e.c, e.finish) ?? 0) * e.qty }))
        .sort((a, b) => b.v - a.v)
        .slice(0, 8),
    [entries, pricing],
  );
  return (
    <div className="stack">
      <div className="kpis">
        <div className="kpi"><div className="k">Cards</div><div className="v">{s.cards}</div></div>
        <div className="kpi"><div className="k">Lands</div><div className="v">{s.lands}</div></div>
        <div className="kpi"><div className="k">Avg. mana value</div><div className="v">{s.avgMv.toFixed(2)}</div></div>
      </div>
      <div className="panel">
        <h3>Mana curve <span className="small muted">(non-land cards)</span></h3>
        <ColumnChart title="Mana value" unit="cards" data={s.curve.map((c) => ({ label: c.mv, value: c.count }))} />
      </div>
      <div className="panel">
        <h3>Mana symbols in costs</h3>
        <SegmentedBar
          ariaLabel="Mana symbols by color"
          parts={COLOR_KEYS.map((k) => ({ key: k, label: COLOR_NAMES[k], value: s.pips[k], color: MANA_VAR[k], icon: <SymbolImg sym={k} /> }))}
        />
      </div>
      <div className="panel">
        <h3>Card types</h3>
        <RankedBars rows={s.types.map((t) => ({ label: t.type, value: t.count }))} />
        <TableView headers={['Type', 'Cards']} rows={s.types.map((t) => [t.type, t.count])} />
      </div>
      <div className="panel">
        <h3>Most valuable cards · {pricing.label()}</h3>
        <RankedBars rows={priciest.map(({ e, v }) => ({ label: e.name, value: v, display: pricing.fmt(v, { compact: true }) }))} />
      </div>
    </div>
  );
}

export function SampleHand({ entries }: { entries: Entry[] }) {
  const library = useMemo(() => entries.filter((e) => e.board === 'main').flatMap((e) => Array.from({ length: e.qty }, () => e)), [entries]);
  const [order, setOrder] = useState<Entry[]>([]);
  const [drawn, setDrawn] = useState(7);
  const [mulligans, setMulligans] = useState(0);
  const newHand = (mull = false) => {
    setOrder(shuffle(library));
    setDrawn(7);
    setMulligans((m) => (mull ? m + 1 : 0));
  };
  useEffect(() => newHand(), [library.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (library.length < 7) return <div className="panel muted">Add at least 7 cards to the main deck to draw a sample hand.</div>;
  const hand = order.slice(0, drawn);
  const lands = hand.filter(isLandEntry).length;
  return (
    <div className="stack">
      <div className="row-between">
        <div className="small muted">
          {drawn === 7 ? 'Opening hand' : `Hand + ${drawn - 7} draw${drawn - 7 > 1 ? 's' : ''}`} · {lands} land{lands === 1 ? '' : 's'}
          {mulligans ? ` · mulligan ${mulligans} (put ${mulligans} on the bottom)` : ''} · {library.length - drawn} left
        </div>
      </div>
      <div className="hand">
        {hand.map((e, i) => (
          <button key={i} style={{ background: 'none', border: 0, padding: 0 }} onClick={() => navigate(`card/${e.sid}`)} aria-label={e.name}>
            <img className="card-img" src={e.c.img ?? ''} alt={e.name} />
          </button>
        ))}
      </div>
      <div className="row">
        <button className="btn grow" onClick={() => newHand()}>New hand</button>
        <button className="btn grow" onClick={() => newHand(true)}>Mulligan</button>
        <button className="btn primary grow" disabled={drawn >= library.length} onClick={() => setDrawn((d) => d + 1)}>Draw</button>
      </div>
    </div>
  );
}
