import { useEffect, useMemo, useState } from 'react';
import { SegmentedBar, Sparkline } from '../components/charts';
import { IBox, IChevron, IDownload, IPlus, IUpload } from '../components/icons';
import { ExportSheet, ImportSheet, ListEditSheet } from '../components/ListSheets';
import { Empty, Loading } from '../components/ui';
import { listColor, useEntriesByList, usePricing } from '../lib/hooks';
import { formatPaid } from '../lib/prices';
import { isStale, PRICE_SOURCES, priceAsOf, type PricedTotals, type Pricing, totalsFor } from '../lib/pricing';
import { navigate, usePaneState, usePaneVisible } from '../lib/router';
import { recordHistory, useStore } from '../lib/store';
import type { CardList, Entry } from '../lib/types';
import { SignedOut } from './SignedOut';

export default function CollectionScreen() {
  const user = useStore((s) => s.user);
  const lists = useStore((s) => s.lists);
  const listsReady = useStore((s) => s.listsReady);
  const entriesReady = useStore((s) => s.entriesReady);
  const db = useStore((s) => s.priceDb);
  const pricing = usePricing();
  const history = useStore((s) => s.history);
  const byList = useEntriesByList();
  const [tab, setTab] = usePaneState<'binders' | 'lists'>('tab', 'binders');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const binders = useMemo(() => lists.filter((l) => l.type === 'binder').sort((a, b) => a.createdAt - b.createdAt), [lists]);
  const others = useMemo(() => lists.filter((l) => l.type === 'list').sort((a, b) => a.createdAt - b.createdAt), [lists]);
  const totalsBy = useMemo(() => new Map(lists.map((l) => [l.id, totalsFor(byList.get(l.id) ?? [], pricing)])), [lists, byList, pricing]);
  const collectionEntries = useMemo(() => binders.flatMap((b) => byList.get(b.id) ?? []), [binders, byList]);
  const total = useMemo(() => totalsFor(collectionEntries, pricing), [collectionEntries, pricing]);
  const exportEntries = useMemo(() => [...binders, ...others].flatMap((b) => byList.get(b.id) ?? []), [binders, others, byList]);

  // only while Collection is on screen: hidden screens stay loaded but shouldn't write on their own
  const visible = usePaneVisible();
  useEffect(() => {
    if (visible && db && entriesReady && user) void recordHistory(total.market, total.low, total.cards).catch(() => undefined);
  }, [visible, db, entriesReady, user, total.market, total.low, total.cards]);

  // value history is recorded as TCGplayer Market (US$): show the chart and weekly change only for that main price
  const showHistory = pricing.main === 'tcg_market';
  const days = Object.keys(history).sort();
  const series = showHistory ? days.slice(-30).map((d) => history[d].m) : [];
  const weekAgo = days.filter((d) => d <= new Date(Date.now() - 7 * 86400e3).toISOString().slice(0, 10)).pop();
  const delta = showHistory && weekAgo ? pricing.convert(total.market - history[weekAgo].m, 'USD') : null;

  if (!user) return <SignedOut title="Collection" icon={<IBox />} text="Track every card you own across binders, valued daily with TCGplayer, Card Kingdom or Cardmarket prices." />;
  if (!listsReady || !entriesReady) return <div className="screen"><div className="large-title" style={{ marginTop: 'calc(var(--safe-top) + 6px)' }}>Collection</div><Loading /></div>;

  const parts = binders
    .map((b) => ({ b, v: totalsBy.get(b.id)?.main ?? 0 }))
    .sort((a, b) => b.v - a.v);
  const top = parts.slice(0, 5);
  const rest = parts.slice(5).reduce((s, p) => s + p.v, 0);
  const segs = [
    ...top.map(({ b, v }) => ({ key: b.id, label: b.name, value: v, color: listColor(b) })),
    ...(rest > 0 ? [{ key: 'other', label: 'Other', value: rest, color: '#6f6f6f' }] : []),
  ];
  const shown = tab === 'binders' ? binders : others;

  return (
    <div className="screen">
      <div className="row-between" style={{ marginTop: 'calc(var(--safe-top) + 6px)' }}>
        <div className="large-title" style={{ margin: '6px 0' }}>Collection</div>
        <div className="row" style={{ gap: 0 }}>
          <button className="icon-btn" aria-label="Import CSV" onClick={() => setImporting(true)}><IUpload /></button>
          <button className="icon-btn" aria-label="Export collection" onClick={() => setExporting(true)}><IDownload /></button>
          <button className="icon-btn accent" aria-label="New binder or list" onClick={() => setCreating(true)}><IPlus /></button>
        </div>
      </div>

      <div className="panel">
        <div className="small muted">Collection value · {pricing.label()}</div>
        <div className="row-between" style={{ alignItems: 'flex-end' }}>
          <div className="hero-value" data-testid="collection-value">{pricing.fmtOf(total.main)}</div>
          {showHistory ? <Sparkline values={series} label="Collection value, last 30 days" /> : null}
        </div>
        <div className="row small muted" style={{ marginTop: 6, gap: 14, flexWrap: 'wrap' }}>
          {pricing.second ? (
            <span>
              {PRICE_SOURCES[pricing.second].label} <b style={{ color: 'var(--text-1)' }}>{pricing.fmtOf(total.second, pricing.second)}</b>
            </span>
          ) : null}
          <span><b style={{ color: 'var(--text-1)' }}>{total.cards.toLocaleString()}</b> cards</span>
          {delta != null && Math.abs(delta) >= 0.01 ? (
            <span className={delta >= 0 ? 'delta-up' : 'delta-down'}>{delta >= 0 ? '▲' : '▼'} {pricing.fmt(Math.abs(delta))} vs last week</span>
          ) : null}
          {formatPaid(total.paid) ? <span>Paid {formatPaid(total.paid)}</span> : null}
        </div>
        <PricesAsOf source={pricing.main} />
        {total.mainMissing && !pricing.pending() ? (
          <div className="tiny dim" style={{ marginTop: 6 }} data-testid="collection-missing">
            {total.mainMissing} card{total.mainMissing === 1 ? '' : 's'} with no {pricing.label()} price (counted as 0)
          </div>
        ) : null}
        {segs.length > 1 ? (
          <div style={{ marginTop: 14 }}>
            <SegmentedBar ariaLabel="Value by binder" parts={segs} format={(v) => pricing.fmtOf(v, pricing.main, { compact: true })} />
          </div>
        ) : null}
      </div>

      <div className="tabs" style={{ marginTop: 12 }}>
        <button className={tab === 'binders' ? 'active' : ''} onClick={() => setTab('binders')}>Binders ({binders.length})</button>
        <button className={tab === 'lists' ? 'active' : ''} onClick={() => setTab('lists')}>Lists ({others.length})</button>
      </div>

      {tab === 'binders' && binders.length > 0 ? (
        <button className="binder-row" onClick={() => navigate('list/all')} style={{ background: 'var(--surface-2)' }}>
          <span className="stripe" style={{ background: 'var(--accent)' }} />
          <IBox style={{ width: 22, height: 22, color: 'var(--accent)' }} />
          <div className="grow">
            <div className="nm">All collection</div>
            <div className="small muted">{total.cards} cards in {binders.length} binder{binders.length === 1 ? '' : 's'}</div>
          </div>
          <div className="price bold">{pricing.fmtOf(total.main)}</div>
          <IChevron className="chev" />
        </button>
      ) : null}

      {shown.map((l) => (
        <BinderRow key={l.id} list={l} entries={byList.get(l.id) ?? []} totals={totalsBy.get(l.id)!} pricing={pricing} />
      ))}
      {shown.length === 0 ? (
        <Empty icon={<IBox />} title={tab === 'binders' ? 'No binders yet' : 'No lists yet'}>
          <p>{tab === 'binders' ? 'Binders hold the cards you own.' : 'Lists are for wishlists, trades and want lists — they don’t count toward collection value.'}</p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="btn primary" onClick={() => setCreating(true)}><IPlus /> New {tab === 'binders' ? 'binder' : 'list'}</button>
            <button className="btn" onClick={() => setImporting(true)}><IUpload /> Import CSV</button>
          </div>
        </Empty>
      ) : null}

      <ListEditSheet open={creating} onClose={() => setCreating(false)} type={tab === 'binders' ? 'binder' : 'list'} onCreated={(id) => navigate(`list/${id}`)} />
      <ImportSheet open={importing} onClose={() => setImporting(false)} defaultType="binder" />
      <ExportSheet open={exporting} onClose={() => setExporting(false)} entries={exportEntries} collection />
    </div>
  );
}

function BinderRow({ list, entries, totals, pricing }: { list: CardList; entries: Entry[]; totals: PricedTotals; pricing: Pricing }) {
  const art = useMemo(() => {
    let best: Entry | null = null;
    for (const e of entries) if (e.c.art && (!best || (e.c.usd ?? 0) > (best.c.usd ?? 0))) best = e;
    return best?.c.art ?? null;
  }, [entries]);
  return (
    <button className="binder-row" onClick={() => navigate(`list/${list.id}`)}>
      {art ? <span className="bg" style={{ backgroundImage: `url(${art})` }} /> : null}
      <span className="stripe" style={{ background: listColor(list) }} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="nm ellipsis">{list.name}</div>
        <div className="small muted">
          {totals.cards} cards{pricing.second ? ` · ${PRICE_SOURCES[pricing.second].short} ${pricing.fmtOf(totals.second, pricing.second, { compact: true })}` : ''}
        </div>
      </div>
      <div className="price bold">{pricing.fmtOf(totals.main, pricing.main, { compact: true })}</div>
      <IChevron className="chev" />
    </button>
  );
}

/** When the main price was last published; amber when the daily refresh has not run for over 2 days. */
function PricesAsOf({ source }: { source: Pricing['main'] }) {
  const meta = useStore((s) => s.meta);
  const asOf = priceAsOf(meta, source);
  if (!asOf) return null;
  const stale = isStale(asOf);
  const when = new Date(asOf).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <div className={`tiny ${stale ? 'stale' : 'dim'}`} style={{ marginTop: 6 }} data-testid="prices-asof">
      {stale ? `⚠ Prices as of ${when} — not refreshed for over 2 days` : `Prices as of ${when}`}
    </div>
  );
}
