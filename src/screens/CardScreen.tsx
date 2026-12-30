import { useEffect, useId, useMemo, useState } from 'react';
import { IChevron, IExternal, IFlip, IPlus } from '../components/icons';
import { OwnedPanel } from '../components/Owned';
import { pickScanned, ScanNote } from '../components/ScanNote';
import { StorePrices } from '../components/StorePrices';
import { VersionList } from '../components/VersionList';
import { Empty, errorToast, Header, Loading, ManaCost, RulesText, Sheet, Stepper, toast, Toggle } from '../components/ui';
import { bracketImpact, GC_CATEGORY_LABEL, impactText } from '../lib/bracket';
import { commanderEligibility } from '../lib/commander';
import { useLocalStorage, usePricing } from '../lib/hooks';
import { LANG_LABELS, parsePrice } from '../lib/normalize';
import { PRICE_SOURCES } from '../lib/pricing';
import { navigate, usePaneState, useRoute } from '../lib/router';
import { cardImage, defaultFinish, finishesOf, getCard, getNamed, getPrints, getRulings, hasBackFace, type Ruling, snapFromCard } from '../lib/scryfall';
import { addCard, createList, useStore } from '../lib/store';
import { finishLabel, PLAIN } from '../lib/treatments';
import { type Board, CONDITIONS, type Condition, type Finish, type ScryfallCard } from '../lib/types';
import type { RecentCard } from './SearchScreen';


const LEGAL_FORMATS: [string, string][] = [
  ['standard', 'Standard'],
  ['commander', 'Commander'],
  ['pioneer', 'Pioneer'],
  ['brawl', 'Brawl'],
  ['modern', 'Modern'],
  ['standardbrawl', 'Std. Brawl'],
  ['legacy', 'Legacy'],
  ['oathbreaker', 'Oathbreaker'],
  ['vintage', 'Vintage'],
  ['paupercommander', 'Pauper Cmdr.'],
  ['pauper', 'Pauper'],
  ['predh', 'PreDH'],
  ['historic', 'Historic'],
  ['timeless', 'Timeless'],
  ['premodern', 'Premodern'],
  ['oldschool', 'Old School'],
];

function LegalBadge({ v }: { v?: string }) {
  const map: Record<string, [string, string]> = {
    legal: ['legal', 'Legal'],
    banned: ['banned', 'Banned'],
    restricted: ['restricted', 'Restricted'],
    not_legal: ['notlegal', 'Not legal'],
  };
  const [cls, label] = map[v ?? 'not_legal'] ?? map.not_legal;
  return <span className={`badge ${cls}`}>{label}</span>;
}

export default function CardScreen() {
  const route = useRoute();
  const [card, setCard] = useState<ScryfallCard | null>(null);
  const [prints, setPrints] = useState<ScryfallCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = usePaneState<'versions' | 'details'>('tab', 'versions');
  /** Prices & links: closed on every newly opened card page; kept as left while on that page (also after a reload) */
  const [pricesOpen, setPricesOpen] = usePaneState('pricesOpen', false);
  const pricesId = useId();
  const pricing = usePricing();
  const [face, setFace] = useState(0);
  const [addFor, setAddFor] = useState<ScryfallCard | null>(null);
  const [rulings, setRulings] = useState<Ruling[] | null>(null);
  const [, setRecent] = useLocalStorage<RecentCard[]>('recent-cards', []);

  const byName = route.params[0] === 'name';
  const key = byName ? route.params[1] : route.params[0];
  /** opened by the Scan tab without being certain of the version, and the row of its list that picking one changes */
  const scanHow = route.query.get('scan');
  const scanRow = route.query.get('row');
  const showVersion = (p: ScryfallCard) => {
    if (scanRow) pickScanned(scanRow, p);
    navigate(`card/${p.id}`, { replace: true });
  };

  useEffect(() => {
    let alive = true;
    setError(null);
    setFace(0);
    (async () => {
      try {
        const c = byName ? await getNamed(key) : await getCard(key);
        if (!alive) return;
        if (byName) {
          navigate(`card/${c.id}`, { replace: true });
          return;
        }
        setCard(c);
        const entry: RecentCard = { id: c.id, name: c.name, img: cardImage(c, 'normal') };
        const prev: RecentCard[] = JSON.parse(localStorage.getItem('recent-cards') || '[]');
        setRecent([entry, ...prev.filter((r) => r.name !== c.name)].slice(0, 24));
        if (!prints || prints[0]?.oracle_id !== c.oracle_id) {
          setPrints(null);
          const ps = await getPrints(c);
          if (alive) setPrints(ps.length ? ps : [c]);
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [key, byName]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab === 'details' && card && !rulings) getRulings(card).then(setRulings).catch(() => setRulings([]));
  }, [tab, card, rulings]);
  useEffect(() => setRulings(null), [card?.oracle_id]);

  if (error) {
    return (
      <div className="screen">
        <Header title="Card" backTo="search" />
        <Empty title="Couldn’t load this card">{error}</Empty>
      </div>
    );
  }
  if (!card) {
    return (
      <div className="screen">
        <Header title="" backTo="search" />
        <Loading />
      </div>
    );
  }

  const faces = card.card_faces && !card.oracle_text ? card.card_faces : [card];
  const img = cardImage(card, 'large', face) ?? cardImage(card, 'normal', face);
  const art = cardImage(card, 'art_crop', face);
  const elig = commanderEligibility(card);
  /** the finish the closed Prices & links row prices, named unless it is Normal */
  const mainFinish = defaultFinish(card);
  const mainFinishName = finishLabel(card, mainFinish);

  return (
    <div className="screen">
      <Header
        title={card.name}
        backTo="search"
        right={
          <button className="icon-btn accent" aria-label="Add to a list" onClick={() => setAddFor(card)}>
            <IPlus />
          </button>
        }
      />
      <div className="hero-art" style={{ marginTop: -8 }}>{art ? <img src={art} alt="" /> : null}</div>
      <div className="card-head">
        <button style={{ background: 'none', border: 0, padding: 0, position: 'relative' }} onClick={() => hasBackFace(card) && setFace((f) => 1 - f)} aria-label={hasBackFace(card) ? 'Flip card' : card.name}>
          <img className="card-img" src={img ?? ''} alt={card.name} />
          {hasBackFace(card) ? (
            <span className="badge" style={{ position: 'absolute', right: 6, bottom: 6 }}>
              <IFlip style={{ width: 12, height: 12 }} /> Flip
            </span>
          ) : null}
        </button>
        <div className="grow" style={{ paddingBottom: 4 }}>
          <h2 className="card-title">{card.name}</h2>
          <div style={{ marginTop: 6 }}>
            <ManaCost cost={card.mana_cost ?? card.card_faces?.map((f) => f.mana_cost).filter(Boolean).join(' // ')} lg />
          </div>
          <div className="type-line">{card.type_line}</div>
          <div className="row" style={{ marginTop: 8, flexWrap: 'wrap', gap: 6 }}>
            <span className="badge">{card.set.toUpperCase()} · #{card.collector_number}</span>
            <span className="badge" style={{ textTransform: 'capitalize' }}>{card.rarity}</span>
            {card.game_changer ? <span className="badge gc">Game Changer{card.game_changer_category ? ` · ${GC_CATEGORY_LABEL[card.game_changer_category] ?? ''}` : ''}</span> : null}
          </div>
        </div>
      </div>

      {scanHow === 'name' || scanHow === 'partial' ? <ScanNote how={scanHow} rowKey={scanRow} card={card} prints={prints} onPick={showVersion} /> : null}

      <OwnedPanel oracleId={card.oracle_id ?? card.id} sid={card.id} />

      <div className="oracle">
        {faces.map((f, i) => (
          <div className="face" key={i}>
            {faces.length > 1 ? (
              <div className="row-between bold" style={{ marginBottom: 4 }}>
                <span>{f.name}</span>
                <ManaCost cost={f.mana_cost} />
              </div>
            ) : null}
            {faces.length > 1 ? <div className="muted small" style={{ marginBottom: 4 }}>{f.type_line}</div> : null}
            <RulesText text={f.oracle_text ?? ''} />
            {f.power != null ? <div className="bold" style={{ textAlign: 'right', marginTop: 6 }}>{f.power}/{f.toughness}</div> : null}
            {f.loyalty != null ? <div className="bold" style={{ textAlign: 'right', marginTop: 6 }}>Loyalty {f.loyalty}</div> : null}
            {f.flavor_text ? <div className="flavor">{f.flavor_text}</div> : null}
          </div>
        ))}
      </div>

      <div className={`panel prices-panel${pricesOpen ? ' open' : ''}`} style={{ marginTop: 12 }}>
        <h3 className="prices-h">
          <button type="button" className="prices-head" aria-expanded={pricesOpen} aria-controls={pricesId} onClick={() => setPricesOpen((o) => !o)}>
            <span className="prices-title">
              <span>Prices &amp; links</span>
              {/* a long set name is cut off, the number never is */}
              <span className="tiny muted prices-set">
                <span className="ellipsis">{card.set_name}</span>
                <span>&nbsp;· #{card.collector_number}</span>
              </span>
            </span>
            <span className="prices-main" data-testid="prices-main">
              <span className="prices-val tnum">{pricing.fmtOf(pricing.value(snapFromCard(card), mainFinish))}</span>
              <span className="tiny muted">{pricing.label()}</span>
              {mainFinishName !== PLAIN.nonfoil ? <span className="tiny prices-finish">{mainFinishName}</span> : null}
            </span>
            <IChevron className="chev" />
          </button>
        </h3>
        {/* the store list (and its Card Kingdom table download) only when opened */}
        <div id={pricesId} className="prices-body" hidden={!pricesOpen}>
          {pricesOpen ? <StorePrices card={card} /> : null}
        </div>
      </div>

      <div className="pills" style={{ marginTop: 16 }}>
        <button className={`pill ${tab === 'versions' ? 'active' : ''}`} onClick={() => setTab('versions')}>
          Versions{prints ? ` (${prints.length})` : ''}
        </button>
        <button className={`pill ${tab === 'details' ? 'active' : ''}`} onClick={() => setTab('details')}>
          Rulings &amp; legality
        </button>
      </div>

      {tab === 'versions' ? (
        <VersionList prints={prints} selectedId={card.id} onAdd={setAddFor} onSelect={showVersion} />
      ) : (
        <div style={{ marginTop: 12 }}>
          <div className="panel">
            <h3>Legality</h3>
            <div className="legal-grid">
              {LEGAL_FORMATS.map(([k, label]) => (
                <div className="item" key={k}>
                  <LegalBadge v={card.legalities?.[k]} />
                  <span className="ellipsis">{label}</span>
                </div>
              ))}
            </div>
            <div className="small muted" style={{ marginTop: 10 }}>
              {elig.ok ? '✓ Can be your Commander.' : `Can’t be a Commander: it ${elig.reason}.`}
            </div>
          </div>
          <div className="panel">
            <h3>Rulings</h3>
            {!rulings ? <Loading /> : rulings.length === 0 ? <div className="muted small">No rulings.</div> : null}
            {rulings?.map((r, i) => (
              <div className="ruling" key={i}>
                <RulesText text={r.comment} />
                <div className="tiny dim" style={{ marginTop: 4 }}>{r.published_at}</div>
              </div>
            ))}
          </div>
          <div className="panel">
            <h3>Info</h3>
            <div className="kv"><span>Artist</span><span>{card.artist ?? '—'}</span></div>
            <div className="kv"><span>Released</span><span>{card.released_at ?? '—'}</span></div>
            {card.edhrec_rank ? <div className="kv"><span>EDHREC rank</span><span>#{card.edhrec_rank.toLocaleString()}</span></div> : null}
            <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
              {card.purchase_uris?.tcgplayer ? (
                <a className="btn sm" href={card.purchase_uris.tcgplayer} target="_blank" rel="noreferrer noopener">
                  TCGplayer <IExternal />
                </a>
              ) : null}
              {card.purchase_uris?.cardkingdom ? (
                <a className="btn sm" href={card.purchase_uris.cardkingdom} target="_blank" rel="noreferrer noopener">
                  Card Kingdom <IExternal />
                </a>
              ) : null}
              {card.scryfall_uri ? (
                <a className="btn sm" href={card.scryfall_uri} target="_blank" rel="noreferrer noopener">
                  Scryfall <IExternal />
                </a>
              ) : null}
            </div>
          </div>
        </div>
      )}

      <AddToListSheet card={addFor} onClose={() => setAddFor(null)} />
    </div>
  );
}

export function AddToListSheet({
  card,
  onClose,
  defaultListId,
  defaultQty,
  defaultFinish: startFinish,
  onAdded,
}: {
  card: ScryfallCard | null;
  onClose: () => void;
  /** quantity to start with (e.g. copies scanned) */
  defaultQty?: number;
  /** finish to start with (e.g. the one the scanner saw) */
  defaultFinish?: Finish;
  /** list to preselect (e.g. the binder/deck the user is adding from) */
  defaultListId?: string;
  /** called after a successful add, before onClose (onClose alone also means "cancelled") */
  onAdded?: () => void;
}) {
  const user = useStore((s) => s.user);
  const lists = useStore((s) => s.lists);
  const entries = useStore((s) => s.entries);
  const settings = useStore((s) => s.settings);
  const bracketData = useStore((s) => s.bracketData);
  const pricing = usePricing();
  const [lastList, setLastList] = useLocalStorage<string>('last-list', '');
  const [listId, setListId] = useState('');
  const [qty, setQty] = useState(1);
  const [finish, setFinish] = useState<Finish>('nonfoil');
  const [board, setBoard] = useState<Board>('main');
  const [cond, setCond] = useState<Condition>(settings.defaultCondition);
  const [lang, setLang] = useState(settings.defaultLang);
  const [price, setPrice] = useState('');
  const [proxy, setProxy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');

  const sorted = useMemo(() => {
    const rank = (id: string) => (id === defaultListId ? 0 : id === lastList ? 1 : 2);
    return [...lists].sort((a, b) => rank(a.id) - rank(b.id) || b.updatedAt - a.updatedAt);
  }, [lists, lastList, defaultListId]);
  const target = lists.find((l) => l.id === listId);

  useEffect(() => {
    if (!card) return;
    setQty(defaultQty && defaultQty > 0 ? defaultQty : 1);
    setFinish(startFinish ?? defaultFinish(card));
    setCond(settings.defaultCondition);
    setLang(settings.defaultLang);
    setPrice('');
    setProxy(false);
    setListId((cur) => (defaultListId && lists.some((l) => l.id === defaultListId) ? defaultListId : lists.some((l) => l.id === cur) ? cur : (sorted[0]?.id ?? '')));
  }, [card]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!card || !target || target.type !== 'deck') {
      setBoard('main');
      return;
    }
    const hasCommander = entries.some((e) => e.l === target.id && e.board === 'commander');
    setBoard(target.format === 'commander' && !hasCommander && commanderEligibility(card).ok ? 'commander' : 'main');
  }, [card, target?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!card) return null;
  const snap = snapFromCard(card);
  // Commander decks: what this card does to the bracket (Game Changers, fast mana, combos, MLD, extra turns)
  const impact =
    target?.type === 'deck' && (target.format ?? 'commander') === 'commander' && (board === 'main' || board === 'commander')
      ? impactText(bracketImpact(entries.filter((e) => e.l === target.id), card.name, bracketData, { ignored: target.ignored, target: target.targetBracket }))
      : '';

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await addCard(target.id, card, { qty, finish, board, cond, lang, price: parsePrice(price), cur: price ? 'USD' : null, proxy });
      setLastList(target.id);
      // no "View" link when the user is already looking at that list
      toast(`Added ${qty}× ${card.name} to ${target.name}${impact ? ` — ${impact}` : ''}`, {
        ...(target.id === defaultListId ? {} : { action: { label: 'View', run: () => navigate(`list/${target.id}`) } }),
        ...(impact ? { duration: 6000 } : {}),
      });
      onAdded?.();
      onClose();
    } catch (e) {
      errorToast(e);
    } finally {
      setBusy(false);
    }
  };

  const quickCreate = async (type: 'binder' | 'deck' | 'list') => {
    const name = newName.trim() || (type === 'deck' ? 'New Deck' : type === 'binder' ? 'My Binder' : 'Wishlist');
    try {
      const id = await createList({ name, type, format: type === 'deck' ? 'commander' : null });
      setListId(id);
      setNewName('');
    } catch (e) {
      errorToast(e);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Add card"
      footer={
        user ? (
          <button className="btn primary block" disabled={!target || busy} onClick={submit}>
            {busy ? 'Adding…' : target ? `Add ${qty} to ${target.name}` : 'Choose a list'}
          </button>
        ) : null
      }
    >
      <div className="row" style={{ gap: 12, marginBottom: 12 }}>
        <img className="thumb lg" src={cardImage(card, 'small') ?? ''} alt="" />
        <div className="grow">
          <div className="bold ellipsis">{card.name}</div>
          <div className="small muted ellipsis">
            {card.set_name} · #{card.collector_number}
          </div>
          <div className="small">
            {pricing.label()} {pricing.fmtOf(pricing.value(snap, finish))}
            {pricing.second ? ` · ${PRICE_SOURCES[pricing.second].short} ${pricing.fmtOf(pricing.value(snap, finish, pricing.second), pricing.second)}` : ''}
          </div>
        </div>
      </div>
      <OwnedPanel oracleId={card.oracle_id ?? card.id} sid={card.id} target={target} linkable={false} />
      {!user ? (
        <div className="stack">
          <p className="muted">Sign in to save cards to your decks and collection — your lists sync to every device.</p>
          <button className="btn primary block" onClick={() => { onClose(); navigate('login'); }}>
            Sign in or create account
          </button>
        </div>
      ) : (
        <div className="stack">
          <div className="field">
            <span>Add to</span>
            <div className="chips" style={{ flexWrap: 'wrap' }}>
              {sorted.map((l) => (
                <button key={l.id} className={`chip ${listId === l.id ? 'active' : ''}`} onClick={() => setListId(l.id)}>
                  {l.type === 'deck' ? '🂠 ' : l.type === 'list' ? '☆ ' : '▣ '}
                  {l.name}
                </button>
              ))}
            </div>
            <div className="row" style={{ marginTop: 4 }}>
              <input className="input" placeholder="New list name" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New list name" />
              <button className="btn sm" onClick={() => quickCreate('deck')}>+ Deck</button>
              <button className="btn sm" onClick={() => quickCreate('binder')}>+ Binder</button>
            </div>
          </div>
          {impact ? <div className="impact" role="note">⚠ {impact}</div> : null}
          {target?.type === 'deck' ? (
            <div className="field">
              <span>Board</span>
              <div className="chips">
                {(['commander', 'main', 'side', 'maybe'] as Board[]).map((b) => (
                  <button key={b} className={`chip ${board === b ? 'active' : ''}`} onClick={() => setBoard(b)}>
                    {b === 'main' ? 'Main' : b === 'side' ? 'Sideboard' : b === 'maybe' ? 'Maybe' : 'Commander'}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="row-between">
            <span className="field"><span>Quantity</span></span>
            <Stepper value={qty} onChange={setQty} min={1} />
          </div>
          <div className="field">
            <span>Finish</span>
            <div className="chips">
              {finishesOf(card).map((f) => (
                <button key={f} className={`chip ${finish === f ? 'active' : ''}`} onClick={() => setFinish(f)}>
                  {finishLabel(card, f)} · {pricing.fmtOf(pricing.value(snap, f))}
                </button>
              ))}
            </div>
          </div>
          <details className="more">
            <summary>Condition, language, purchase price…</summary>
            <div className="stack" style={{ marginTop: 10 }}>
              <label className="field">
                <span>Condition</span>
                <select className="input" value={cond} onChange={(e) => setCond(e.target.value as Condition)}>
                  {CONDITIONS.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Language</span>
                <select className="input" value={lang} onChange={(e) => setLang(e.target.value)}>
                  {Object.entries(LANG_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Purchase price (each, USD)</span>
                <input className="input" inputMode="decimal" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} />
              </label>
              <div className="row-between">
                <span>Proxy (excluded from value)</span>
                <Toggle checked={proxy} onChange={setProxy} label="Proxy" />
              </div>
            </div>
          </details>
        </div>
      )}
    </Sheet>
  );
}
