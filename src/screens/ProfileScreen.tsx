import { useMemo, useState } from 'react';
import { CameraSettingsPanel } from '../components/CameraSettings';
import { ICloud, IDownload, IUser } from '../components/icons';
import { ExportSheet } from '../components/ListSheets';
import { errorToast, toast } from '../components/ui';
import { LANG_LABELS } from '../lib/normalize';
import { navigate } from '../lib/router';
import { CURRENCIES, type Currency, PRICE_SOURCE_ORDER, PRICE_SOURCES, type PriceSource } from '../lib/pricing';
import { deleteAllData, logOut, saveSettings, useStore } from '../lib/store';
import { CONDITIONS, type Condition } from '../lib/types';

/** Reference price settings, like ManaBox. Works signed out too (kept on this device); synced when signed in. */
function PriceSettings() {
  const settings = useStore((s) => s.settings);
  const meta = useStore((s) => s.meta);
  const signedIn = useStore((s) => !!s.user);
  const saving = useStore((s) => s.settingsSaving > 0);
  const [touched, setTouched] = useState(false);
  const [failed, setFailed] = useState(false);
  const fx = meta?.fx;
  const save = (patch: Parameters<typeof saveSettings>[0]) => {
    setTouched(true);
    setFailed(false);
    saveSettings(patch).catch((e: unknown) => {
      setFailed(true);
      errorToast(e);
    });
  };
  return (
    <>
      <div className="section-title"><span>Prices</span></div>
      <div className="panel stack" data-testid="price-settings">
        <div className="field">
          <span>Main price (totals, card rows, sorting)</span>
          <div className="chips" style={{ flexWrap: 'wrap' }}>
            {PRICE_SOURCE_ORDER.map((s) => (
              <button key={s} className={`chip ${settings.mainPrice === s ? 'active' : ''}`} aria-pressed={settings.mainPrice === s} onClick={() => save({ mainPrice: s })}>
                {PRICE_SOURCES[s].label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>Second price (shown smaller)</span>
          <div className="chips" style={{ flexWrap: 'wrap' }}>
            {([...PRICE_SOURCE_ORDER, 'none'] as (PriceSource | 'none')[]).map((s) => (
              <button key={s} className={`chip ${settings.secondPrice === s ? 'active' : ''}`} aria-pressed={settings.secondPrice === s} onClick={() => save({ secondPrice: s })}>
                {s === 'none' ? 'None' : PRICE_SOURCES[s].label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>Currency</span>
          <div className="chips">
            {(Object.keys(CURRENCIES) as Currency[]).map((c) => (
              <button key={c} className={`chip ${settings.currency === c ? 'active' : ''}`} aria-pressed={settings.currency === c} onClick={() => save({ currency: c })}>
                {CURRENCIES[c]}
              </button>
            ))}
          </div>
          {fx?.rates?.TWD ? (
            <span className="tiny dim" style={{ marginTop: 4 }}>
              1 US$ = NT${fx.rates.TWD.toFixed(2)}
              {fx.rates.EUR ? ` = €${fx.rates.EUR.toFixed(3)}` : ''} · {fx.date} ·{' '}
              {fx.source === 'ExchangeRate-API' ? (
                <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Rates By Exchange Rate API</a>
              ) : (
                <a href={fx.sourceUrl ?? '#'} target="_blank" rel="noreferrer">{fx.source}</a>
              )}
            </span>
          ) : null}
        </div>
        {touched ? (
          <div
            className="tiny"
            role="status"
            data-testid="settings-sync"
            style={{ color: !signedIn ? 'var(--text-3)' : failed ? 'var(--critical)' : saving ? 'var(--warning)' : 'var(--good)' }}
          >
            {!signedIn
              ? 'Saved on this device. Sign in to use these settings on your other devices.'
              : failed
                ? 'Couldn’t save to your account — this device keeps the setting.'
                : saving
                  ? 'Saving to your account… keep the app open for a moment.'
                  : '✓ Saved to your account — your other devices update automatically.'}
          </div>
        ) : null}
        <p className="tiny dim" style={{ margin: 0 }}>
          Every card also has links that open it on TCGplayer, Card Kingdom, Cardmarket, MTGGoldfish, Dragon Shield and Scryfall for more details.
          MTGGoldfish and Dragon Shield don't allow copying their prices, so see them on their own sites.
        </p>
      </div>
    </>
  );
}

export default function ProfileScreen() {
  const user = useStore((s) => s.user);
  const settings = useStore((s) => s.settings);
  const meta = useStore((s) => s.meta);
  const db = useStore((s) => s.priceDb);
  const bracket = useStore((s) => s.bracketData);
  const lists = useStore((s) => s.lists);
  const entries = useStore((s) => s.entries);
  const pending = useStore((s) => s.pendingWrites || s.settingsSaving > 0);
  const fromCache = useStore((s) => s.fromCache);
  const syncError = useStore((s) => s.syncError);
  const [exporting, setExporting] = useState(false);
  const collectionEntries = useMemo(() => {
    const ids = new Set(lists.filter((l) => l.type !== 'deck').map((l) => l.id));
    return entries.filter((e) => ids.has(e.l));
  }, [lists, entries]);

  return (
    <div className="screen">
      <div className="large-title" style={{ marginTop: 'calc(var(--safe-top) + 6px)' }}>Profile</div>
      {user ? (
        <div className="panel">
          <div className="row" style={{ gap: 12 }}>
            <div className="status-icon good"><IUser /></div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="bold ellipsis">{user.name || 'Signed in'}</div>
              <div className="small muted ellipsis" data-testid="profile-email">{user.email}</div>
            </div>
          </div>
          <div className="row small" style={{ marginTop: 10, gap: 8 }}>
            <ICloud style={{ width: 18, height: 18, color: syncError ? 'var(--critical)' : pending ? 'var(--warning)' : 'var(--good)' }} />
            <span className="muted">
              {syncError ? `Sync error: ${syncError}` : pending ? 'Saving changes… (they’re stored on this device and sync when online)' : fromCache ? 'Offline — showing your saved copy' : 'All changes synced to the cloud'}
            </span>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn grow" onClick={() => setExporting(true)}><IDownload /> Export collection (ManaBox CSV)</button>
          </div>
          <button className="btn block" style={{ marginTop: 8 }} onClick={() => logOut().then(() => toast('Signed out'))}>Sign out</button>
        </div>
      ) : (
        <div className="panel">
          <p className="muted" style={{ marginTop: 0 }}>Sign in with email to keep your decks and collection in the cloud and use them on any device.</p>
          <button className="btn primary block" onClick={() => navigate('login')}>Sign in or create account</button>
        </div>
      )}

      {user ? (
        <>
          <div className="section-title"><span>Defaults for new cards</span></div>
          <div className="panel stack">
            <label className="field">
              <span>Condition</span>
              <select className="input" value={settings.defaultCondition} onChange={(e) => saveSettings({ defaultCondition: e.target.value as Condition }).catch(errorToast)}>
                {CONDITIONS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Language</span>
              <select className="input" value={settings.defaultLang} onChange={(e) => saveSettings({ defaultLang: e.target.value }).catch(errorToast)}>
                {Object.entries(LANG_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          </div>
        </>
      ) : null}

      <PriceSettings />

      <div className="section-title"><span>Camera (Scan)</span></div>
      <div className="panel">
        <CameraSettingsPanel />
      </div>

      <div className="section-title"><span>Data</span></div>
      <div className="panel">
        <div className="kv"><span>TCGplayer prices</span><span>{db?.asOf ? new Date(db.asOf).toLocaleString() : meta?.prices.updated ? new Date(meta.prices.updated).toLocaleString() : 'loading…'}</span></div>
        <div className="kv"><span>Priced products</span><span>{meta ? (meta.prices.count.normal + meta.prices.count.foil).toLocaleString() : '—'}</span></div>
        <div className="kv"><span>Card Kingdom · Cardmarket</span><span>{meta?.stores ? `${meta.stores.ck.count.toLocaleString()} · ${meta.stores.cm.count.toLocaleString()}` : '—'}</span></div>
        <div className="kv"><span>Bracket data</span><span>{bracket ? new Date(bracket.updated).toLocaleDateString() : '—'}</span></div>
        <div className="kv"><span>Game Changers · combos</span><span>{bracket ? `${bracket.gameChangers.length} · ${bracket.combos.length.toLocaleString()}` : '—'}</span></div>
        <div className="kv"><span>Your lists · entries</span><span>{lists.length} · {entries.length}</span></div>
      </div>

      <div className="section-title"><span>About</span></div>
      <div className="panel small muted stack" style={{ gap: 8 }}>
        <div>Card data and images: <a href="https://scryfall.com" target="_blank" rel="noreferrer">Scryfall</a>. Prices, refreshed daily: TCGplayer (via <a href="https://tcgcsv.com" target="_blank" rel="noreferrer">TCGCSV</a>), <a href="https://www.cardkingdom.com" target="_blank" rel="noreferrer">Card Kingdom</a> (public price list) and Cardmarket (via Scryfall). Combos: <a href="https://commanderspellbook.com" target="_blank" rel="noreferrer">Commander Spellbook</a>.</div>
        <div>Commander rules per the Comprehensive Rules (Nov 6, 2026) and the Commander Brackets update of Dec 14, 2026.</div>
        <div data-testid="app-version">
          Version {__APP_VERSION__}
          {__APP_DATE__ ? ` · ${new Date(__APP_DATE__).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}` : ''}
        </div>
        <div>MTG Vault is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.</div>
      </div>

      {user ? (
        <button
          className="btn danger block"
          style={{ marginTop: 18 }}
          onClick={async () => {
            if (!window.confirm('Delete ALL your decks, binders, lists, value history and settings from the cloud? This cannot be undone.')) return;
            try {
              await deleteAllData();
              toast('All data deleted');
            } catch (e) {
              errorToast(e);
            }
          }}
        >
          Delete all my data
        </button>
      ) : null}
      <ExportSheet open={exporting} onClose={() => setExporting(false)} entries={collectionEntries} collection />
    </div>
  );
}
