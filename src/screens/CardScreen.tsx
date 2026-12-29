import { useEffect, useMemo, useState } from 'react';
import { IExternal, IFlip, IPlus } from '../components/icons';
import { Empty, errorToast, Header, Loading, ManaCost, RulesText, Sheet, Stepper, toast, Toggle } from '../components/ui';
import { GC_CATEGORY_LABEL } from '../lib/bracket';
import { commanderEligibility } from '../lib/commander';
import { useLocalStorage } from '../lib/hooks';
import { LANG_LABELS, parsePrice } from '../lib/normalize';
import { formatUSD, priceFor } from '../lib/prices';
import { navigate, useRoute } from '../lib/router';
import { cardImage, finishesOf, getCard, getNamed, getPrints, getRulings, getSets, hasBackFace, type Ruling, type SetInfo, snapFromCard } from '../lib/scryfall';
import { addCard, createList, useStore } from '../lib/store';
import { type Board, CONDITIONS, type Condition, type Finish, type ScryfallCard } from '../lib/types';
import type { RecentCard } from './SearchScreen';


const FINISH_LABEL: Record<Finish, string> = { nonfoil: 'Normal', foil: 'Foil', etched: 'Etched' };

export function PriceGrid({ card }: { card: ScryfallCard }) {
  const db = useStore((s) => s.priceDb);
  const finishes = finishesOf(card);
  const snap = snapFromCard(card);
  const prices = finishes.map((f) => priceFor(snap, f, db));
  return (
    <div className="price-grid" style={{ ['--cols' as string]: finishes.length }}>
      <span />
      {finishes.map((f) => (
        <span key={f} className={`h ${f}`}>
          {FINISH_LABEL[f]}
        </span>
      ))}
      {(['low', 'mid', 'market'] as const).map((row) => (
        <Row key={row} row={row} values={prices.map((p) => p[row])} />
      ))}
    </div>
  );
}

function Row({ row, values }: { row: 'low' | 'mid' | 'market'; values: (number | null)[] }) {
  return (
    <>
      <span className={`l ${row}`}>{row.toUpperCase()}</span>
      {values.map((v, i) => (
        <span key={i} className="v">
          {formatUSD(v)}
        </span>
      ))}
    </>
  );
}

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
  const [sets, setSets] = useState<Map<string, SetInfo> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'versions' | 'details'>('versions');
  const [face, setFace] = useState(0);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<'new' | 'low' | 'high'>('new');
  const [addFor, setAddFor] = useState<ScryfallCard | null>(null);
  const [rulings, setRulings] = useState<Ruling[] | null>(null);
  const [, setRecent] = useLocalStorage<RecentCard[]>('recent-cards', []);
  const db = useStore((s) => s.priceDb);
  const entries = useStore((s) => s.entries);
  const lists = useStore((s) => s.lists);

  const byName = route.params[0] === 'name';
  const key = byName ? route.params[1] : route.params[0];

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
    getSets().then(setSets).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (tab === 'details' && card && !rulings) getRulings(card).then(setRulings).catch(() => setRulings([]));
  }, [tab, card, rulings]);
  useEffect(() => setRulings(null), [card?.oracle_id]);

  const owned = useMemo(() => {
    if (!card) return [];
    const byList = new Map<string, number>();
    for (const e of entries) if (e.oid === card.oracle_id) byList.set(e.l, (byList.get(e.l) ?? 0) + e.qty);
    return [...byList.entries()].map(([l, n]) => ({ list: lists.find((x) => x.id === l), n })).filter((x) => x.list);
  }, [entries, lists, card]);

  const shownPrints = useMemo(() => {
    if (!prints) return [];
    const f = filter.trim().toLowerCase();
    let ps = f ? prints.filter((p) => p.set_name.toLowerCase().includes(f) || p.set.toLowerCase() === f) : prints;
    if (sort !== 'new') {
      const val = (p: ScryfallCard) => {
        const snap = snapFromCard(p);
        const vals = finishesOf(p).map((fi) => priceFor(snap, fi, db).market ?? Number.POSITIVE_INFINITY);
        return Math.min(...vals);
      };
      ps = [...ps].sort((a, b) => (sort === 'low' ? val(a) - val(b) : (Number.isFinite(val(b)) ? val(b) : -1) - (Number.isFinite(val(a)) ? val(a) : -1)));
    }
    return ps;
  }, [prints, filter, sort, db]);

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

  // group consecutive prints by set (only when sorted by date)
  const groups: { set: string; name: string; items: ScryfallCard[] }[] = [];
  for (const p of shownPrints) {
    const g = groups[groups.length - 1];
    if (sort === 'new' && g && g.set === p.set) g.items.push(p);
    else groups.push({ set: p.set, name: p.set_name, items: [p] });
  }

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

      {owned.length ? (
        <div className="panel" style={{ marginTop: 12 }}>
          <div className="small muted" style={{ marginBottom: 6 }}>In your lists</div>
          <div className="chips" style={{ flexWrap: 'wrap' }}>
            {owned.map(({ list, n }) => (
              <button key={list!.id} className="chip" onClick={() => navigate(`list/${list!.id}`)}>
                {n}× {list!.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="pills" style={{ marginTop: 16 }}>
        <button className={`pill ${tab === 'versions' ? 'active' : ''}`} onClick={() => setTab('versions')}>
          Versions{prints ? ` (${prints.length})` : ''}
        </button>
        <button className={`pill ${tab === 'details' ? 'active' : ''}`} onClick={() => setTab('details')}>
          Rulings &amp; legality
        </button>
      </div>

      {tab === 'versions' ? (
        <>
          <div className="row" style={{ marginTop: 12 }}>
            <input className="input" placeholder="Filter sets" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter versions by set" />
          </div>
          <div className="chips" style={{ marginTop: 8 }}>
            <span className="small muted" style={{ alignSelf: 'center' }}>TCGplayer prices · sort:</span>
            {(
              [
                ['new', 'Newest'],
                ['low', 'Cheapest'],
                ['high', 'Priciest'],
              ] as const
            ).map(([v, l]) => (
              <button key={v} className={`chip ${sort === v ? 'active' : ''}`} onClick={() => setSort(v)}>
                {l}
              </button>
            ))}
          </div>
          {!prints ? <Loading /> : null}
          {groups.map((g, gi) => (
            <div key={`${g.set}-${gi}`}>
              <div className="set-header">
                {sets?.get(g.set)?.icon ? <img src={sets.get(g.set)!.icon} alt="" /> : null}
                <span className="ellipsis">{g.name}</span>
                <span className="code">({g.set.toUpperCase()})</span>
              </div>
              {g.items.map((p) => (
                <div key={p.id} className={`print ${p.id === card.id ? 'selected' : ''}`}>
                  <button className="thumb-wrap" onClick={() => navigate(`card/${p.id}`, { replace: true })} aria-label={`Show ${p.set_name} #${p.collector_number}`}>
                    <img className="thumb lg" src={cardImage(p, 'small') ?? ''} alt="" loading="lazy" />
                    <span className="cn">#{p.collector_number}</span>
                  </button>
                  <PriceGrid card={p} />
                  <button className="icon-btn accent" aria-label={`Add ${p.set_name} printing`} onClick={() => setAddFor(p)}>
                    <IPlus />
                  </button>
                </div>
              ))}
            </div>
          ))}
          {prints && !shownPrints.length ? <Empty title="No versions match that filter" /> : null}
          <p className="tiny dim" style={{ marginTop: 10 }}>
            LOW / MID / MARKET are TCGplayer prices (updated daily{db?.asOf ? `, as of ${new Date(db.asOf).toLocaleDateString()}` : ''}).
          </p>
        </>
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

export function AddToListSheet({ card, onClose }: { card: ScryfallCard | null; onClose: () => void }) {
  const user = useStore((s) => s.user);
  const lists = useStore((s) => s.lists);
  const entries = useStore((s) => s.entries);
  const settings = useStore((s) => s.settings);
  const priceDb = useStore((s) => s.priceDb);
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

  const sorted = useMemo(
    () => [...lists].sort((a, b) => (a.id === lastList ? -1 : b.id === lastList ? 1 : b.updatedAt - a.updatedAt)),
    [lists, lastList],
  );
  const target = lists.find((l) => l.id === listId);

  useEffect(() => {
    if (!card) return;
    setQty(1);
    const fs = finishesOf(card);
    setFinish(fs.includes('nonfoil') ? 'nonfoil' : fs[0]);
    setCond(settings.defaultCondition);
    setLang(settings.defaultLang);
    setPrice('');
    setProxy(false);
    setListId((cur) => (lists.some((l) => l.id === cur) ? cur : (sorted[0]?.id ?? '')));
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

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await addCard(target.id, card, { qty, finish, board, cond, lang, price: parsePrice(price), cur: price ? 'USD' : null, proxy });
      setLastList(target.id);
      toast(`Added ${qty}× ${card.name} to ${target.name}`, { action: { label: 'View', run: () => navigate(`list/${target.id}`) } });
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
            Market {formatUSD(priceFor(snap, finish, priceDb).market)} · Low {formatUSD(priceFor(snap, finish, priceDb).low)}
          </div>
        </div>
      </div>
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
                  {FINISH_LABEL[f]} · {formatUSD(priceFor(snap, f, priceDb).market)}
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
