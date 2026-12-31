import { useEffect, useMemo, useState } from 'react';
import { IChart, IChevron, ICopy, IDownload, IEdit, IEye, IHand, IList, IMore, IPlus, ISearch, IShield, ITrash, IUpload } from '../components/icons';
import { FinishBadge } from '../components/FinishBadge';
import { ExportSheet, ImportSheet, ListEditSheet } from '../components/ListSheets';
import { NameThumb } from '../components/NameThumb';
import { OwnedBadge, OwnedPanel, useOwned } from '../components/Owned';
import { PricesPanel, StorePrices } from '../components/StorePrices';
import { VersionList } from '../components/VersionList';
import { ColorPips, Empty, errorToast, Header, Loading, Sheet, Stepper, toast, Toggle } from '../components/ui';
import { badgesFor, type BracketData, bracketForEntries, bracketImpact, type BracketResult, deckCardBadges, gameChangerRoom, impactText } from '../lib/bracket';
import { commanderEligibility } from '../lib/commander';
import { searchNames } from '../lib/fuzzy';
import { listColor, useDebounced, useEntriesByList, useListTotals, useNameIndex, useOwnedIndex, usePricing } from '../lib/hooks';
import { LANG_LABELS, parsePrice } from '../lib/normalize';
import { formatPaid } from '../lib/prices';
import { PRICE_SOURCES, type PriceSource, type Pricing } from '../lib/pricing';
import { infoForName } from '../lib/owned';
import { navigate, usePaneState, useRoute } from '../lib/router';
import { cardImage, defaultFinish, finishesOf, getCard, getNamed, getPrints, RateLimitError, snapFromCard } from '../lib/scryfall';
import { primaryType } from '../lib/stats';
import { addCard, copyEntries, deleteEntries, deleteList, duplicateList, ensureThumbs, setQty, updateEntry, useStore } from '../lib/store';
import { finishLabel, PLAIN, savedFinishLabel } from '../lib/treatments';
import { BOARDS, type Board, type CardList, CONDITIONS, type Condition, type Entry, FORMATS, type ScryfallCard } from '../lib/types';
import { AddToListSheet } from './CardScreen';
import { type CheckPart, DeckCheck, DeckStatsPanel, SampleHand } from './DeckPanels';
import { Highlight } from './SearchScreen';

type GroupBy = 'type' | 'color' | 'mv' | 'rarity' | 'set' | 'none';
type SortBy = 'name' | 'price' | 'mv' | 'added';

const COLOR_GROUP = (e: Entry) => (e.c.colors.length === 0 ? (/\bLand\b/.test(e.c.type) ? 'Land' : 'Colorless') : e.c.colors.length > 1 ? 'Multicolor' : ({ W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' } as Record<string, string>)[e.c.colors[0]] ?? 'Other');
const TYPE_ORDER = ['Commander', 'Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land', 'Other', 'Sideboard', 'Maybeboard'];
const RARITY_ORDER = ['mythic', 'rare', 'uncommon', 'common', 'special', 'bonus'];

function groupKey(e: Entry, g: GroupBy, isDeck: boolean): string {
  if (isDeck && e.board === 'commander') return 'Commander';
  if (isDeck && e.board === 'side') return 'Sideboard';
  if (isDeck && e.board === 'maybe') return 'Maybeboard';
  switch (g) {
    case 'type': return primaryType(e.c.type);
    case 'color': return COLOR_GROUP(e);
    case 'mv': return /\bLand\b/.test(e.c.type.split(' // ')[0]) ? 'Lands' : `Mana value ${Math.min(7, Math.floor(e.c.cmc))}${e.c.cmc >= 7 ? '+' : ''}`;
    case 'rarity': return e.c.rarity.charAt(0).toUpperCase() + e.c.rarity.slice(1);
    case 'set': return e.setName || e.set.toUpperCase();
    default: return isDeck ? 'Main' : 'Cards';
  }
}

function groupOrder(a: string, b: string, g: GroupBy): number {
  const ia = TYPE_ORDER.indexOf(a);
  const ib = TYPE_ORDER.indexOf(b);
  if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  if (g === 'rarity') return RARITY_ORDER.indexOf(a.toLowerCase()) - RARITY_ORDER.indexOf(b.toLowerCase());
  return a.localeCompare(b, undefined, { numeric: true });
}

export default function ListScreen() {
  const route = useRoute();
  const id = route.params[0];
  const lists = useStore((s) => s.lists);
  const listsReady = useStore((s) => s.listsReady);
  const entriesReady = useStore((s) => s.entriesReady);
  const byList = useEntriesByList();
  const pricing = usePricing();
  const bracketData = useStore((s) => s.bracketData);
  const owned = useOwnedIndex();
  const isAll = id === 'all';
  const list: CardList | undefined = isAll ? { id: 'all', name: 'All collection', type: 'binder', createdAt: 0, updatedAt: 0 } : lists.find((l) => l.id === id);
  const binderIds = useMemo(() => new Set(lists.filter((l) => l.type === 'binder').map((l) => l.id)), [lists]);
  const entries = useMemo(() => (isAll ? [...byList.entries()].filter(([l]) => binderIds.has(l)).flatMap(([, es]) => es) : (byList.get(id) ?? [])), [isAll, byList, id, binderIds]);
  const isDeck = list?.type === 'deck';
  // kept per screen (and on the device): coming back to this deck shows the same section, filters, sort and open card
  const [tab, setTab] = usePaneState<'cards' | 'stats' | 'check' | 'hand'>('tab', () => (route.query.get('tab') as 'cards') || 'cards');
  const [groupPref, setGroupBy] = usePaneState<GroupBy | null>('groupBy', null);
  const groupBy: GroupBy = groupPref ?? (isDeck ? 'type' : 'none');
  const [sortBy, setSortBy] = usePaneState<SortBy>('sortBy', 'name');
  const [filter, setFilter] = usePaneState('filter', '');
  const [missingOnly, setMissingOnly] = usePaneState('missingOnly', false);
  const [showOptions, setShowOptions] = usePaneState('showOptions', false);
  const [selectedId, setSelectedId] = usePaneState<string | null>('selected', null);
  /** Prices & links of the open card: closed each time a card is opened, then kept as left (also after a reload) */
  const [pricesOpen, setPricesOpen] = usePaneState('pricesOpen', false);
  const openEntry = (e: Entry) => {
    setPricesOpen(false);
    setSelectedId(e.id);
  };
  /** the part of Check to go to, when it was opened from the top of the deck page */
  const [checkPart, setCheckPart] = useState<CheckPart | null>(null);
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const deckBoards = useMemo(() => ['main', 'commander'], []);
  const totals = useListTotals(entries, isDeck ? deckBoards : undefined);
  const missing = useMemo(() => {
    if (!isDeck) return [] as Entry[];
    const need = new Map<string, number>();
    const out: Entry[] = [];
    for (const e of entries) {
      if (e.board === 'maybe' || e.board === 'side') continue;
      if (/\bBasic\b/.test(e.c.type) && /\bLand\b/.test(e.c.type)) continue; // everyone has basics
      const have = (owned.get(e.oid) ?? 0) - (need.get(e.oid) ?? 0);
      need.set(e.oid, (need.get(e.oid) ?? 0) + e.qty);
      if (have < e.qty) out.push({ ...e, qty: e.qty - Math.max(0, have) });
    }
    return out;
  }, [entries, owned, isDeck]);
  const missingIds = useMemo(() => new Set(missing.map((m) => m.id)), [missing]);
  // live Commander bracket (updates as cards are added) + per-card badges for what pushes it up
  const isCommanderDeck = isDeck && (list?.format ?? 'commander') === 'commander';
  const bracket = useMemo(
    () => (isCommanderDeck && list ? bracketForEntries(entries, bracketData, { ignored: list.ignored, target: list.targetBracket }) : null),
    [isCommanderDeck, entries, bracketData, list?.ignored, list?.targetBracket], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const badges = useMemo(() => (bracket ? deckCardBadges(bracket) : null), [bracket]);

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    let es = entries;
    if (f) es = es.filter((e) => e.name.toLowerCase().includes(f) || e.c.type.toLowerCase().includes(f) || e.set === f);
    if (missingOnly) es = es.filter((e) => missingIds.has(e.id));
    const val = (e: Entry) => (pricing.value(e.c, e.finish) ?? 0) * (e.proxy ? 0 : 1);
    const sorted = [...es].sort((a, b) => {
      if (sortBy === 'price') return val(b) - val(a);
      if (sortBy === 'mv') return a.c.cmc - b.c.cmc || a.name.localeCompare(b.name);
      if (sortBy === 'added') return b.addedAt - a.addedAt;
      return a.name.localeCompare(b.name);
    });
    const m = new Map<string, Entry[]>();
    for (const e of sorted) {
      const k = groupKey(e, groupBy, isDeck);
      const arr = m.get(k);
      if (arr) arr.push(e);
      else m.set(k, [e]);
    }
    return [...m.entries()].sort(([a], [b]) => groupOrder(a, b, groupBy));
  }, [entries, filter, missingOnly, missingIds, sortBy, groupBy, isDeck, pricing]);

  if (!listsReady || !entriesReady) {
    return (
      <div className="screen">
        <Header title="" backTo="collection" />
        <Loading />
      </div>
    );
  }
  if (!list) {
    return (
      <div className="screen">
        <Header title="Not found" backTo="collection" />
        <Empty title="This list doesn’t exist">It may have been deleted on another device.</Empty>
      </div>
    );
  }

  const commanders = entries.filter((e) => e.board === 'commander');
  const ci = [...new Set((commanders.length ? commanders : entries).flatMap((e) => e.c.ci))];
  const formatLabel = FORMATS.find((f) => f.value === list.format)?.label;
  const cover = commanders[0]?.c.art ?? entries.find((e) => e.c.art)?.c.art;

  const confirmDelete = async () => {
    if (!window.confirm(`Delete “${list.name}” and its ${totals.cards} cards? This can’t be undone.`)) return;
    try {
      navigate(isDeck ? 'decks' : 'collection', { replace: true });
      await deleteList(list.id);
      toast('Deleted');
    } catch (e) {
      errorToast(e);
    }
  };

  return (
    <div className="screen">
      <Header
        title={list.name}
        sub={`${isDeck ? `${formatLabel ?? 'Deck'} · ` : list.type === 'list' ? 'List · ' : ''}${totals.cards} cards`}
        backTo={isDeck ? 'decks' : 'collection'}
        right={
          !isAll ? (
            <button className="icon-btn" aria-label="More actions" onClick={() => setMenu(true)}>
              <IMore />
            </button>
          ) : (
            <button className="icon-btn" aria-label="Export" onClick={() => setExporting(true)}>
              <IDownload />
            </button>
          )
        }
      />

      <div className="panel" style={{ position: 'relative', overflow: 'hidden' }}>
        {cover ? <div style={{ position: 'absolute', inset: 0, backgroundImage: `url(${cover})`, backgroundSize: 'cover', backgroundPosition: 'center 30%', opacity: 0.22 }} /> : null}
        <div style={{ position: 'relative' }}>
          {bracket ? (
            <DeckFacts
              bracket={bracket}
              ready={!!bracketData}
              onOpen={(part) => {
                setTab('check');
                setCheckPart(part);
              }}
            />
          ) : null}
          <div className="row-between">
            <div>
              <div className="small muted">Value ({pricing.label()})</div>
              <div style={{ fontSize: 30, fontWeight: 750, letterSpacing: -0.5 }} data-testid="list-value">{pricing.fmtOf(totals.main)}</div>
            </div>
            {isDeck ? (
              <ColorPips colors={ci} size={20} />
            ) : !isAll ? (
              <span style={{ width: 14, height: 14, borderRadius: 4, background: listColor(list) }} />
            ) : null}
          </div>
          <div className="row small muted" style={{ marginTop: 4, flexWrap: 'wrap', gap: 12 }}>
            {pricing.second ? (
              <span>
                {PRICE_SOURCES[pricing.second].label} <b style={{ color: 'var(--text-1)' }}>{pricing.fmtOf(totals.second, pricing.second)}</b>
                {totals.secondFallbacks ? '*' : ''}
              </span>
            ) : null}
            <span>{totals.unique} unique</span>
            {formatPaid(totals.paid) ? <span>Paid {formatPaid(totals.paid)}</span> : null}
            {totals.proxies ? <span>{totals.proxies} proxies</span> : null}
            {isDeck && missing.length ? <span className="badge missing">{missing.reduce((s, e) => s + e.qty, 0)} missing</span> : null}
          </div>
          {isDeck ? <div className="tiny dim" style={{ marginTop: 2 }}>Deck value counts commander + main deck.</div> : null}
        </div>
      </div>

      {isDeck ? (
        <div className="tabs" style={{ marginTop: 10 }}>
          {(
            [
              ['cards', 'Cards', IList],
              ['stats', 'Stats', IChart],
              ['check', 'Check', IShield],
              ['hand', 'Hand', IHand],
            ] as const
          ).map(([k, label, Icon]) => (
            <button
              key={k}
              className={tab === k ? 'active' : ''}
              onClick={() => {
                setTab(k);
                setCheckPart(null);
              }}
            >
              <Icon /> {label}
            </button>
          ))}
        </div>
      ) : (
        <div style={{ height: 12 }} />
      )}

      {tab === 'cards' || !isDeck ? (
        <>
          {!isAll ? <QuickAdd list={list} /> : null}
          <div className="row" style={{ marginBottom: 6 }}>
            <div className="search-box grow">
              <ISearch className="lead" />
              <input className="input" placeholder={`Filter ${totals.unique} cards`} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter cards" />
            </div>
            <button className={`btn sm ${showOptions ? 'primary' : ''}`} onClick={() => setShowOptions((v) => !v)} aria-expanded={showOptions}>
              View
            </button>
          </div>
          {showOptions ? (
            <div className="panel" style={{ padding: 10, marginBottom: 6 }}>
              <div className="small muted" style={{ marginBottom: 4 }}>Group by</div>
              <div className="chips">
                {(['type', 'color', 'mv', 'rarity', 'set', 'none'] as GroupBy[]).map((g) => (
                  <button key={g} className={`chip ${groupBy === g ? 'active' : ''}`} onClick={() => setGroupBy(g)}>
                    {{ type: 'Type', color: 'Color', mv: 'Mana value', rarity: 'Rarity', set: 'Set', none: 'None' }[g]}
                  </button>
                ))}
              </div>
              <div className="small muted" style={{ margin: '8px 0 4px' }}>Sort by</div>
              <div className="chips">
                {(['name', 'price', 'mv', 'added'] as SortBy[]).map((s) => (
                  <button key={s} className={`chip ${sortBy === s ? 'active' : ''}`} onClick={() => setSortBy(s)}>
                    {{ name: 'Name', price: 'Price', mv: 'Mana value', added: 'Recently added' }[s]}
                  </button>
                ))}
              </div>
              {isDeck ? (
                <div className="row-between" style={{ marginTop: 8 }}>
                  <span className="small">Only cards missing from my binders</span>
                  <Toggle checked={missingOnly} onChange={setMissingOnly} label="Missing only" />
                </div>
              ) : null}
            </div>
          ) : null}

          {entries.length === 0 ? (
            <Empty title={isDeck ? 'Empty deck' : 'No cards yet'}>
              <p>Use the box above to add cards by name, search for a card and tap +, or import a list.</p>
              {!isAll ? (
                <button className="btn primary" onClick={() => setImporting(true)}>
                  <IUpload /> Import list
                </button>
              ) : null}
            </Empty>
          ) : null}

          {groups.map(([g, es]) => (
            <div key={g}>
              <div className="group-head">
                <span>{g}</span>
                <span className="n">{es.reduce((s, e) => s + e.qty, 0)} · {pricing.fmtOf(es.reduce((s, e) => s + (e.proxy ? 0 : (pricing.value(e.c, e.finish) ?? 0) * e.qty), 0))}</span>
              </div>
              <div className="list">
                {es.map((e) => (
                  <EntryRow
                    key={e.id}
                    e={e}
                    missing={missingIds.has(e.id)}
                    showList={isAll}
                    pricing={pricing}
                    badges={badges ? badgesFor(badges, e.name) : null}
                    onEdit={() => openEntry(e)}
                  />
                ))}
              </div>
            </div>
          ))}
          {pricing.second && totals.secondFallbacks && !pricing.pending(pricing.second) ? (
            <p className="tiny dim">
              * {totals.secondFallbacks} card(s) have no {PRICE_SOURCES[pricing.second].label} price
              {pricing.second.startsWith('tcg') ? '; another TCGplayer price is used in that total' : ' (counted as 0)'}.
            </p>
          ) : null}
          {totals.mainMissing && !pricing.pending() ? <p className="tiny dim">{totals.mainMissing} card(s) have no {pricing.label()} price (counted as 0).</p> : null}
        </>
      ) : null}

      {isDeck && tab === 'stats' ? <DeckStatsPanel entries={entries} /> : null}
      {isDeck && tab === 'check' ? <DeckCheck list={list} entries={entries} part={checkPart} onPartShown={() => setCheckPart(null)} /> : null}
      {isDeck && tab === 'hand' ? <SampleHand entries={entries} /> : null}

      <Sheet open={menu} onClose={() => setMenu(false)} title={list.name}>
        <div className="list">
          <button className="list-row" onClick={() => { setMenu(false); setEditing(true); }}><IEdit className="chev" /> <span className="grow">Edit name{isDeck ? ', format & target bracket' : ''}</span></button>
          <button className="list-row" onClick={() => { setMenu(false); setImporting(true); }}><IUpload className="chev" /> <span className="grow">Import cards into this {list.type}</span></button>
          <button className="list-row" onClick={() => { setMenu(false); setExporting(true); }}><IDownload className="chev" /> <span className="grow">Export (ManaBox CSV / text)</span></button>
          <button className="list-row" onClick={async () => { setMenu(false); try { const nid = await duplicateList(list.id); toast('Duplicated'); navigate(`list/${nid}`); } catch (e) { errorToast(e); } }}><ICopy className="chev" /> <span className="grow">Duplicate</span></button>
          <button className="list-row" style={{ color: '#ff8a8a' }} onClick={() => { setMenu(false); void confirmDelete(); }}><ITrash className="chev" /> <span className="grow">Delete {list.type}</span></button>
        </div>
      </Sheet>
      <ListEditSheet open={editing} onClose={() => setEditing(false)} list={list} />
      <ImportSheet open={importing} onClose={() => setImporting(false)} list={list} />
      <ExportSheet open={exporting} onClose={() => setExporting(false)} list={isAll ? undefined : list} entries={entries} missing={isDeck ? missing : undefined} />
      <EntrySheet
        entry={selectedId ? (entries.find((x) => x.id === selectedId) ?? null) : null}
        pricesOpen={pricesOpen}
        onTogglePrices={() => setPricesOpen((o) => !o)}
        onClose={() => setSelectedId(null)}
      />
    </div>
  );
}

/**
 * What matters most about a Commander deck, at the very top of its page: the bracket and the number of Game Changers,
 * live while cards are added. Tapping one goes to its details under Check.
 */
function DeckFacts({
  bracket,
  ready,
  onOpen,
}: {
  bracket: BracketResult;
  /** the bracket data has loaded */
  ready: boolean;
  onOpen: (part: CheckPart) => void;
}) {
  const { target } = bracket;
  const count = bracket.gameChangers.length;
  const room = gameChangerRoom(bracket);
  return (
    <div className="deck-facts">
      <button className={target && !target.ok ? 'over' : ''} onClick={() => onOpen('bracket')} data-testid="deck-bracket">
        <span className="k">Bracket{target ? ` · target ${target.bracket}` : ''}</span>
        <span className="v">
          <span className="n">{ready ? bracket.bracket : '…'}</span>
          {ready ? <span>{bracket.name}</span> : null}
        </span>
      </button>
      <button className={room.over ? 'over' : ''} onClick={() => onOpen('gamechangers')} data-testid="deck-gamechangers">
        <span className="k">Game Changers</span>
        <span className="v">
          <span className="n gc">{ready ? count : '…'}</span>
          {ready ? <span className="room">{room.text}</span> : null}
        </span>
      </button>
    </div>
  );
}

/** Price tags: compact for rows ("L $1.20", "M $1.45", "CK $1.99"), long for the card sheet ("LOW", "MKT"). */
const SHORT_TAG: Record<PriceSource, string> = { tcg_low: 'L', tcg_market: 'M', tcg_mid: 'Mid', ck: 'CK', cm: 'CM' };
const LONG_TAG: Record<PriceSource, string> = { tcg_low: 'LOW', tcg_market: 'MKT', tcg_mid: 'MID', ck: 'CK', cm: 'CM' };

const BADGE_CLASS: Record<string, string> = { 'Fast mana': 'fm', GC: 'gc', MLD: 'mld', 'Extra turn': 'xturn', Combo: 'combo' };

/** One card of a binder, list or deck, the same in all of them: tap it (or ✏️) to edit, 👁 opens its card page. */
function EntryRow({
  e,
  missing,
  showList,
  pricing,
  badges,
  onEdit,
}: {
  e: Entry;
  missing: boolean;
  showList: boolean;
  pricing: Pricing;
  /** bracket badges in Commander decks (null elsewhere: plain Game Changer flag) */
  badges: string[] | null;
  onEdit: () => void;
}) {
  const lists = useStore((s) => s.lists);
  const main = pricing.value(e.c, e.finish);
  const second = pricing.second ? pricing.value(e.c, e.finish, pricing.second) : null;
  const cond = CONDITIONS.find((c) => c.value === e.cond)?.short;
  return (
    <div className="entry-row">
      <button className="entry-main" onClick={onEdit}>
        <span className="qty">{e.qty}×</span>
        <img className="thumb" src={e.c.img ? e.c.img.replace('/normal/', '/small/') : ''} alt="" loading="lazy" />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="nm">{e.name}</div>
          <div className="meta">
            <span>{e.set.toUpperCase()} #{e.cn}</span>
            <FinishBadge finish={e.finish} c={e.c} />
            {cond && cond !== 'NM' ? <span>{cond}</span> : null}
            {e.lang !== 'en' ? <span>{e.lang.toUpperCase()}</span> : null}
            {e.proxy ? <span className="badge proxy">Proxy</span> : null}
            {badges
              ? badges.map((b) => (
                  <span key={b} className={`badge ${BADGE_CLASS[b] ?? 'gc'}`}>
                    {b}
                  </span>
                ))
              : e.c.gc
                ? <span className="badge gc">GC</span>
                : null}
            {missing ? <span className="badge missing">Missing</span> : null}
            {showList ? <span className="dim">{lists.find((l) => l.id === e.l)?.name}</span> : null}
          </div>
        </div>
        <div className="price small">
          <div>{pricing.fmtOf(main != null ? main * e.qty : null)}</div>
          <div className="tiny" style={{ color: 'var(--low)', fontWeight: 600 }}>
            {pricing.second && second != null ? `${SHORT_TAG[pricing.second]} ${pricing.fmt(second * e.qty)}` : ''}
          </div>
        </div>
      </button>
      <div className="row-icons">
        <button className="mini-btn" aria-label={`View ${e.name}`} onClick={() => navigate(`card/${e.sid}`)}>
          <IEye />
        </button>
        <button className="mini-btn" aria-label={`Edit ${e.name}`} onClick={onEdit}>
          <IEdit />
        </button>
      </div>
    </div>
  );
}

function QuickAdd({ list }: { list: CardList }) {
  const [q, setQ] = usePaneState('quickAdd.q', '');
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = usePaneState<string | null>('quickAdd.pick', null); // name whose versions are being chosen
  const index = useNameIndex();
  const owned = useOwned();
  const entries = useStore((s) => s.entries);
  const bracketData = useStore((s) => s.bracketData);
  const dq = useDebounced(q, 100);
  const suggestions = index && dq.trim() ? searchNames(index, dq, 10) : [];
  // one tap: the default printing (fast path for deck building)
  const add = async (name: string) => {
    setBusy(true);
    try {
      const card = await getNamed(name);
      const isDeck = list.type === 'deck';
      const hasCommander = entries.some((e) => e.l === list.id && e.board === 'commander');
      const board: Board = isDeck && list.format === 'commander' && !hasCommander && commanderEligibility(card).ok ? 'commander' : 'main';
      const impact = isCommanderList(list) ? deckImpact(entries, list, card.name, bracketData) : '';
      await addCard(list.id, card, { board });
      toast(`Added ${card.name}${board === 'commander' ? ' as commander' : ''}${impact ? ` — ${impact}` : ''}`, impact ? { duration: 6000 } : {});
      setQ('');
    } catch (e) {
      errorToast(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="quick-add">
      <div className="search-box">
        <IPlus className="lead" />
        <input
          className="input"
          placeholder={busy ? 'Adding…' : 'Add card by name'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={ensureThumbs}
          onKeyDown={(e) => {
            // return opens the versions of the best match (the + on a suggestion is the one-tap add)
            if (e.key === 'Enter' && suggestions[0]) setPick(suggestions[0]);
          }}
          aria-label="Add card by name"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={busy}
        />
      </div>
      {suggestions.length && q ? (
        <div className="dropdown-float">
          <div className="dropdown" role="listbox" aria-label="Matching cards">
            {suggestions.map((s) => (
              <div key={s} className="suggestion-row">
                {/* tap the name → choose the exact version with prices */}
                <button className="suggestion" role="option" aria-selected={false} onClick={() => setPick(s)}>
                  <NameThumb name={s} />
                  <span className="grow sugg-name">
                    <Highlight text={s} query={q} />
                  </span>
                  <OwnedBadge info={infoForName(owned, s)} />
                  <span className="tiny muted" style={{ flex: 'none' }}>Versions</span>
                  <IChevron style={{ width: 14, height: 14, color: 'var(--text-3)', flex: 'none' }} />
                </button>
                <button className="quick-btn" aria-label={`Quick add ${s}`} disabled={busy} onClick={() => add(s)}>
                  <IPlus style={{ width: 18, height: 18 }} />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <VersionPickerSheet
        name={pick}
        list={list}
        onClose={() => setPick(null)}
        onAdded={() => {
          setPick(null);
          setQ('');
        }}
      />
    </div>
  );
}

const isCommanderList = (l: CardList) => l.type === 'deck' && (l.format ?? 'commander') === 'commander';
/** What adding `name` does to this Commander deck's bracket, as one line ('' when nothing). */
function deckImpact(entries: Entry[], list: CardList, name: string, data: BracketData | null): string {
  return impactText(bracketImpact(entries.filter((e) => e.l === list.id), name, data, { ignored: list.ignored, target: list.targetBracket }));
}

/**
 * "Choose version" sheet for Add card by name: every printing with TCGplayer LOW / MID / MARKET (same list as the
 * card page); + opens the add sheet aimed at the current list. Cancelling the add sheet returns here.
 */
function VersionPickerSheet({ name, list, onClose, onAdded }: { name: string | null; list: CardList; onClose: () => void; onAdded: () => void }) {
  const entries = useStore((s) => s.entries);
  const bracketData = useStore((s) => s.bracketData);
  const [card, setCard] = useState<ScryfallCard | null>(null);
  const [prints, setPrints] = useState<ScryfallCard[] | null>(null);
  const [addFor, setAddFor] = useState<ScryfallCard | null>(null);

  useEffect(() => {
    if (!name) return;
    let alive = true;
    setCard(null);
    setPrints(null);
    setAddFor(null);
    (async () => {
      try {
        const c = await getNamed(name);
        if (!alive) return;
        setCard(c);
        const ps = await getPrints(c);
        if (alive) setPrints(ps.length ? ps : [c]);
      } catch (e) {
        if (!alive) return;
        errorToast(e);
        onClose();
      }
    })();
    return () => {
      alive = false;
    };
  }, [name]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!name) return null;
  // warn before adding a card that changes a Commander deck's bracket
  const impact = card && isCommanderList(list) ? deckImpact(entries, list, card.name, bracketData) : '';
  return (
    <>
      <Sheet open onClose={onClose} title={card?.name ?? name}>
        <div className="small muted">
          Choose the version to add to <b style={{ color: 'var(--text-1)' }}>{list.name}</b>
          {prints ? ` · ${prints.length} version${prints.length === 1 ? '' : 's'}` : ''}
        </div>
        <OwnedPanel oracleId={card ? (card.oracle_id ?? card.id) : undefined} target={list} linkable={false} />
        {impact ? (
          <div className="impact" role="note" data-testid="bracket-impact">
            ⚠ {impact}
          </div>
        ) : null}
        <VersionList prints={prints} onAdd={setAddFor} />
      </Sheet>
      <AddToListSheet card={addFor} defaultListId={list.id} onClose={() => setAddFor(null)} onAdded={onAdded} />
    </>
  );
}

function EntrySheet({ entry, pricesOpen, onTogglePrices, onClose }: { entry: Entry | null; pricesOpen: boolean; onTogglePrices: () => void; onClose: () => void }) {
  const lists = useStore((s) => s.lists);
  const treatments = useStore((s) => s.treatments);
  const pricing = usePricing();
  const [card, setCard] = useState<ScryfallCard | null>(null);
  /** why the card's links couldn't be loaded */
  const [failed, setFailed] = useState('');
  const [prints, setPrints] = useState<ScryfallCard[] | null>(null);
  const [showVersions, setShowVersions] = useState(false);
  const [price, setPrice] = useState('');
  const [moveTo, setMoveTo] = useState('');

  useEffect(() => {
    if (!entry) return;
    let alive = true; // a slow answer must not put this card's links and versions on the next card opened
    setCard(null);
    setFailed('');
    setPrints(null);
    setShowVersions(false);
    setPrice(entry.price != null ? String(entry.price) : '');
    setMoveTo('');
    getCard(entry.sid)
      .then((c) => alive && setCard(c))
      .catch((e) => alive && setFailed(e instanceof RateLimitError ? e.message : 'Couldn’t load this card’s links. Check the connection, then open the card again.'));
    return () => {
      alive = false;
    };
  }, [entry?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!showVersions || !card || prints) return;
    let alive = true;
    getPrints(card)
      .then((ps) => alive && setPrints(ps))
      .catch(() => alive && setPrints([]));
    return () => {
      alive = false;
    };
  }, [showVersions, card, prints]);

  if (!entry) return null;
  const list = lists.find((l) => l.id === entry.l);
  const isDeck = list?.type === 'deck';
  const run = async (fn: () => Promise<unknown>, msg?: string) => {
    try {
      await fn();
      if (msg) toast(msg);
    } catch (e) {
      errorToast(e);
    }
  };
  const finishes = card ? finishesOf(card) : [entry.finish];

  return (
    <Sheet open onClose={onClose} title={entry.name}>
      <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
        <button style={{ background: 'none', border: 0, padding: 0 }} onClick={() => { onClose(); navigate(`card/${entry.sid}`); }} aria-label="Open card page">
          <img className="card-img" style={{ width: 110 }} src={entry.c.img ?? ''} alt={entry.name} />
        </button>
        <div className="grow stack" style={{ gap: 8 }}>
          <div className="small muted">{entry.setName} · #{entry.cn}</div>
          <div className="small">
            {pricing.second ? (
              <>
                <span style={{ color: 'var(--low)', fontWeight: 700 }}>{LONG_TAG[pricing.second]}</span> {pricing.fmtOf(pricing.value(entry.c, entry.finish, pricing.second), pricing.second)} ·{' '}
              </>
            ) : null}
            <span style={{ color: 'var(--market)', fontWeight: 700 }}>{LONG_TAG[pricing.main]}</span> {pricing.fmtOf(pricing.value(entry.c, entry.finish))}
          </div>
          <Stepper value={entry.qty} min={0} onChange={(v) => run(() => setQty(entry, v), v === 0 ? 'Removed' : undefined).then(() => v === 0 && onClose())} />
          <button className="btn sm" onClick={() => setShowVersions((v) => !v)}>{showVersions ? 'Hide versions' : 'Change version'}</button>
        </div>
      </div>

      {showVersions ? (
        <div className="panel" style={{ marginTop: 12, maxHeight: 320, overflowY: 'auto', padding: 8 }}>
          {!prints ? <Loading /> : null}
          {prints?.map((pr) => {
            const snap = snapFromCard(pr);
            const fin = finishesOf(pr).includes(entry.finish) ? entry.finish : defaultFinish(pr);
            const finName = finishLabel(pr, fin);
            const main = pricing.value(snap, fin);
            const second = pricing.second ? pricing.value(snap, fin, pricing.second) : null;
            return (
              <button key={pr.id} className="list-row" style={{ minHeight: 48, borderRadius: 8, boxShadow: pr.id === entry.sid ? 'inset 0 0 0 1.5px var(--accent)' : undefined }} onClick={() => run(() => updateEntry(entry, { finish: fin }, pr), 'Version changed').then(onClose)}>
                <img className="thumb" src={cardImage(pr, 'small') ?? ''} alt="" loading="lazy" />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="small bold ellipsis">{pr.set_name}</div>
                  <div className="tiny muted">{pr.set.toUpperCase()} #{pr.collector_number} · {pr.released_at?.slice(0, 4)}{finName !== PLAIN.nonfoil ? ` · ${finName}` : ''}</div>
                </div>
                <div className="tiny tnum" style={{ textAlign: 'right' }}>
                  {pricing.second ? <div style={{ color: 'var(--low)' }}>{SHORT_TAG[pricing.second]} {pricing.fmtOf(second, pricing.second)}</div> : null}
                  <div style={{ color: 'var(--market)' }}>{SHORT_TAG[pricing.main]} {pricing.fmtOf(main)}</div>
                </div>
              </button>
            );
          })}
        </div>
      ) : null}

      <PricesPanel open={pricesOpen} onToggle={onTogglePrices}>
        {card ? (
          <StorePrices card={card} finish={entry.finish} />
        ) : failed ? (
          <p className="small muted" style={{ margin: 0 }}>{failed}</p>
        ) : (
          <Loading />
        )}
      </PricesPanel>

      <div className="stack" style={{ marginTop: 14 }}>
        <div className="field">
          <span>Finish</span>
          <div className="chips">
            {finishes.map((f) => (
              <button key={f} className={`chip ${entry.finish === f ? 'active' : ''}`} onClick={() => f !== entry.finish && run(() => updateEntry(entry, { finish: f }), 'Updated').then(onClose)}>
                {card ? finishLabel(card, f) : savedFinishLabel(f, entry.c, treatments)}
              </button>
            ))}
          </div>
        </div>
        {isDeck ? (
          <div className="field">
            <span>Board</span>
            <div className="chips">
              {BOARDS.map((b) => (
                <button key={b.value} className={`chip ${entry.board === b.value ? 'active' : ''}`} onClick={() => b.value !== entry.board && run(() => updateEntry(entry, { board: b.value }), `Moved to ${b.label}`).then(onClose)}>
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="row">
          <label className="field grow">
            <span>Condition</span>
            <select className="input" value={entry.cond} onChange={(e) => run(() => updateEntry(entry, { cond: e.target.value as Condition }), 'Updated').then(onClose)}>
              {CONDITIONS.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </label>
          <label className="field grow">
            <span>Language</span>
            <select className="input" value={entry.lang} onChange={(e) => run(() => updateEntry(entry, { lang: e.target.value }), 'Updated').then(onClose)}>
              {Object.entries(LANG_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          <span>Purchase price (each, {entry.cur || 'USD'})</span>
          <input className="input" inputMode="decimal" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} onBlur={() => { const v = parsePrice(price); if (v !== (entry.price ?? null)) void run(() => updateEntry(entry, { price: v, cur: v != null ? (entry.cur || 'USD') : null }), 'Saved'); }} />
        </label>
        <div className="row-between">
          <span>Proxy (excluded from value)</span>
          <Toggle checked={!!entry.proxy} onChange={(v) => run(() => updateEntry(entry, { proxy: v }), 'Updated').then(onClose)} label="Proxy" />
        </div>
        <div className="field">
          <span>Move or copy to another list</span>
          <div className="row">
            <select className="input grow" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Target list">
              <option value="">Choose…</option>
              {lists.filter((l) => l.id !== entry.l).map((l) => (
                <option key={l.id} value={l.id}>{l.type === 'deck' ? 'Deck' : l.type === 'binder' ? 'Binder' : 'List'}: {l.name}</option>
              ))}
            </select>
            <button className="btn sm" disabled={!moveTo} onClick={() => run(() => updateEntry(entry, { l: moveTo, board: lists.find((l) => l.id === moveTo)?.type === 'deck' ? (entry.board === 'commander' ? 'commander' : 'main') : 'main' }), 'Moved').then(onClose)}>Move</button>
            <button className="btn sm" disabled={!moveTo} onClick={() => run(() => copyEntries([entry], moveTo, lists.find((l) => l.id === moveTo)?.type === 'deck' ? 'main' : 'main'), 'Copied')}>Copy</button>
          </div>
        </div>
        <button className="btn danger block" onClick={() => run(() => deleteEntries([entry]), 'Removed').then(onClose)}>
          <ITrash /> Remove from {list?.name ?? 'list'}
        </button>
      </div>
    </Sheet>
  );
}
