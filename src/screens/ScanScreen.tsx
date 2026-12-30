import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CameraSettingsPanel } from '../components/CameraSettings';
import { ICamera, IEye, IImage, IPlus, IScan, ISliders, IX } from '../components/icons';
import { FinishBadge } from '../components/FinishBadge';
import { OwnedBadge, useOwned } from '../components/Owned';
import { Empty, errorToast, Header, Sheet, Spinner, Toggle, toast } from '../components/ui';
import { camera, isAppleMobile, saveCameraSettings, useCamera, useCameraSettings, watchPicture } from '../lib/camera';
import { loadNameIndex, useLocalStorage, usePricing } from '../lib/hooks';
import { readTitle, stopOcrSoon } from '../lib/ocr';
import { placesSummary } from '../lib/owned';
import { getNav, navigate, setBeforeShow, tabRootState, usePaneState, useTabRootState } from '../lib/router';
import { CAMERA_HOLD_MS, type CameraInputs, cameraRuns, cameraWanted, guideRect, nextCameraHold, type Rect } from '../lib/scan';
import { addScanned, clearScanned, lookUp, removeScanned, type ScanHow, type ScannedCard, scannedFinish, scannedTotals, scanQuery, useScanned } from '../lib/scanned';
import { getCard, getCollection, getPrinting, imageFromId } from '../lib/scryfall';
import { buildEntry, useStore, writeEntries } from '../lib/store';
import type { ScryfallCard } from '../lib/types';
import { openPhoto, readPhoto } from '../lib/vision/photo';
import { frameArea, grab, loadScanner, onView, refreshScanner, stopScannerSoon } from '../lib/vision/scanner';
import { Session } from '../lib/vision/session';
import type { Found, Step } from '../lib/vision/tracker';
import { AddToListSheet } from './CardScreen';

type EyesState = 'idle' | 'loading' | 'ready' | 'error';

/** pause between two pictures (ms), by what the last one showed: short while there is something to find out */
const PAUSE: Record<Step['state'], number> = { none: 80, seen: 20, reading: 0, same: 200 };
/** the shutter button looks for a card this long */
const SHUTTER_MS = 2500;
/** other versions are offered if they are at least this likely */
const MAYBE = 0.02;
/** a camera that is on without showing a picture for this long is started anew, at most once a minute */
const DARK_MS = 3000;
const RESTART_MS = 60_000;

function useDocVisible(): boolean {
  const [v, setV] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const f = () => setV(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  return v;
}

const howText: Record<ScanHow, string> = {
  printing: '',
  partial: 'check the version',
  name: 'version not read',
};

/** the title as text, for cards whose picture isn't clear */
const readWords = async (strip: Uint8Array) => readTitle(strip, await loadNameIndex());

interface Hit {
  name: string;
  label: string;
  /** known once the card's data has arrived */
  oid?: string;
}

export default function ScanScreen() {
  // showing / covered by a card page opened here / away (another tab): see tabRootState
  const where = useTabRootState('scan');
  const visible = where === 'showing';
  const docVisible = useDocVisible();
  const items = useScanned();
  const owned = useOwned();
  const pricing = usePricing();
  const [auto, setAuto] = usePaneState('auto', true);
  /** open each card's page (as from Search) as soon as it is read */
  const [openCard, setOpenCard] = usePaneState('openCard', true);
  const [addKey, setAddKey] = usePaneState<string | null>('add', null);
  const [addAllOpen, setAddAllOpen] = usePaneState('addAll', false);
  const { state: cam, stream } = useCamera();
  const camSettings = useCameraSettings();
  const autoStart = camSettings.auto === true;
  const [settingsOpen, setSettingsOpen] = usePaneState('cameraSettings', false);
  const [eyes, setEyes] = useState<EyesState>('idle');
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  /** the shutter button was tapped: look for a card until then (performance.now), also with Auto off */
  const [shutter, setShutter] = useState(0);
  const [hit, setHit] = useState<Hit | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [addCard, setAddCard] = useState<ScryfallCard | null>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const signedIn = useStore((s) => !!s.user);

  const boxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const outlineRef = useRef<SVGPolygonElement>(null);
  const restartedAt = useRef(0);
  const sessionRef = useRef<Session | null>(null);
  const lookUps = useRef<Promise<unknown>>(Promise.resolve());
  const crashes = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);

  // ---- camera on while the Scan screen shows, and kept on (not reading) for a while under a card opened from it ----
  const [camIn, setCamIn] = useState<CameraInputs>({ wanted: autoStart, appVisible: docVisible, where });
  const [hold, setHold] = useState(false);
  if (camIn.appVisible !== docVisible || camIn.where !== where) {
    // decided while rendering, so opening a card doesn't turn the camera off for one render and on again
    const next = { wanted: cameraWanted(camIn.where, where, camIn.wanted, autoStart), appVisible: docVisible, where };
    setCamIn(next);
    setHold(nextCameraHold(camIn, next, hold));
  }
  useEffect(() => {
    if (!hold) return;
    const t = setTimeout(() => setHold(false), CAMERA_HOLD_MS);
    return () => clearTimeout(t);
  }, [hold]);
  const camOn = cameraRuns(camIn, hold);
  /** reading pauses while a sheet (Add, Add all, Camera) is open over the camera view */
  const sheetOpen = !!addKey || addAllOpen || settingsOpen;

  const startCamera = () => {
    setCamIn((c) => ({ ...c, wanted: true }));
    if (camSettings.auto === null) saveCameraSettings({ auto: true });
    void camera.start(); // here, in the tap: a paused camera can only resume in one
  };
  const stopCamera = () => {
    setCamIn((c) => ({ ...c, wanted: false })); // (the effect below turns it off: kept or given back, as set)
    setHold(false);
  };

  // what addFound needs to know when a card's data arrives (the screen may have changed meanwhile)
  const openRef = useRef(openCard);
  const sheetRef = useRef(sheetOpen);
  useEffect(() => {
    openRef.current = openCard;
    sheetRef.current = sheetOpen;
  });

  // ---- the scanner (networks and card table): started with the camera, freed a minute after the camera stops ----
  useEffect(() => {
    if (!camOn) {
      stopScannerSoon();
      stopOcrSoon();
      setEyes('idle');
      return;
    }
    if (eyes !== 'idle') return;
    setEyes('loading');
    loadScanner(setProgress)
      .then((scanner) => {
        // (the session goes on: the card last read may still be in front when the camera comes back, and must not count again)
        if (sessionRef.current) sessionRef.current.scanner = scanner;
        else sessionRef.current = new Session(scanner, readWords);
        setEyes((e) => (e === 'loading' ? 'ready' : e));
      })
      .catch(() => setEyes((e) => (e === 'loading' ? 'error' : e)));
  }, [camOn, eyes]);

  // ---- camera: on while camOn; otherwise paused, so the phone doesn't ask again, or given back (see lib/camera.ts) ----
  useEffect(() => {
    if (camOn) void camera.open();
    else if (!camSettings.keep) camera.stop();
    else if (!docVisible) void camera.background();
    else void camera.pause();
  }, [camOn, docVisible, camSettings.keep]);
  useEffect(() => () => camera.stop(), []);

  // a paused camera only resumes directly in a tap, so it does that before the tap's navigation shows the camera view
  const wantRef = useRef({ camIn, autoStart });
  useEffect(() => {
    wantRef.current = { camIn, autoStart };
  });
  useEffect(
    () =>
      setBeforeShow((next) => {
        const { camIn: from, autoStart: auto } = wantRef.current;
        const to = tabRootState(next, 'scan');
        if (to === 'showing' && cameraWanted(from.where, to, from.wanted, auto)) void camera.open();
      }),
    [],
  );

  // ---- the picture: also after the camera was paused, or kept running under a card page ----
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (!stream || cam !== 'on' || !visible) return;
    void v.play().catch(() => undefined);
    return watchPicture(v, DARK_MS, () => {
      if (Date.now() - restartedAt.current < RESTART_MS) return;
      restartedAt.current = Date.now();
      camera.restart();
    });
  }, [stream, cam, visible]);

  // ---- size of the camera box (for the card outline) ----
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setView({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const guide = useMemo<Rect | null>(() => (view.w && view.h ? guideRect(view) : null), [view]);

  // ---- hit banner fades after a few seconds ----
  useEffect(() => {
    if (!hit) return;
    const t = setTimeout(() => setHit((h) => (h === hit ? null : h)), 3500);
    return () => clearTimeout(t);
  }, [hit]);

  /** Shows what was found at once, gets the card's data, puts it on the Scanned list and (Open card on) opens its page, as from Search. */
  const addFound = useCallback((found: Found) => {
    const top = found.versions[0]?.printing;
    navigator.vibrate?.(35);
    setHit({ name: found.name, label: top && !found.printed ? `${top.set.toUpperCase()} #${top.cn}` : '…' });
    const add = async () => {
      const { card, how } = await lookUp(found);
      const maybe = found.versions.filter((v) => v.share >= MAYBE).map((v) => ({ set: v.printing.set, cn: v.printing.cn }));
      const row = addScanned(card, how, { finish: found.finish, maybe });
      setHit({ name: card.name, oid: row.oid, label: `${card.set.toUpperCase()} #${card.collector_number}${howText[how] ? ` (${howText[how]})` : ''}` });
      // a card or version the table doesn't know yet: there may be a newer table
      if (!top || found.printed) void refreshScanner().then((s) => s && sessionRef.current && (sessionRef.current.scanner = s));
      // only while the camera view is still in front with nothing open on it: data that arrives after the user went to
      // another tab must not push a card page there
      if (openRef.current && !sheetRef.current && tabRootState(getNav(), 'scan') === 'showing') navigate(`card/${card.id}${scanQuery(row)}`);
    };
    lookUps.current = lookUps.current.then(add).catch(errorToast); // one after the other, in the order they were scanned
    return lookUps.current;
  }, []);

  /** One picture: what it shows, and how long to wait before the next one. */
  const look = useCallback(async (): Promise<Step['state'] | null> => {
    const v = videoRef.current;
    const session = sessionRef.current;
    if (!v?.videoWidth || !session) return null;
    const box = { w: v.clientWidth, h: v.clientHeight };
    const src = { w: v.videoWidth, h: v.videoHeight };
    const area = frameArea(box, src);
    const step = await session.look(grab(v, area), performance.now());
    const line = outlineRef.current;
    if (line) {
      line.setAttribute('points', step.card ? onView(step.card, area, box, src).map((p) => p.toFixed(1)).join(' ') : '');
      line.dataset.state = step.state;
    }
    if (step.likely) void getPrinting(step.likely.printing.set, step.likely.printing.cn).catch(() => undefined);
    const name = step.name?.split(' // ')[0]; // as on the card
    setStatus(step.state === 'none' ? '' : step.state === 'seen' ? 'Looking closer…' : step.state === 'reading' ? `${name}…` : `✓ ${name} — show the next card`);
    if (step.add) {
      setShutter(0);
      void addFound(step.add);
    }
    return step.state;
  }, [addFound]);

  // ---- reading loop: picture after picture, only while the camera view itself is in front ----
  const reading = cam === 'on' && eyes === 'ready' && visible && !sheetOpen && (auto || shutter > 0);
  useEffect(() => {
    if (!reading) {
      outlineRef.current?.setAttribute('points', '');
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const state = await look();
        crashes.current = 0;
        if (!alive) return;
        if (shutter && performance.now() > shutter) {
          setShutter(0);
          toast('No card recognised. Hold one card flat in front of the camera, without glare.', { kind: 'error', duration: 5000 });
        }
        timer = setTimeout(tick, state ? PAUSE[state] : 100);
      } catch {
        // the scanner's worker crashed (out of memory, say): start a new one, but not again and again
        if (alive) setEyes(crashes.current++ < 3 ? 'idle' : 'error');
      }
    };
    timer = setTimeout(tick, 0);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [reading, shutter, look]);

  /** The shutter button: reads now, and adds even the card that was just added. */
  const scanNow = () => {
    sessionRef.current?.forget();
    setShutter(performance.now() + SHUTTER_MS);
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    try {
      const [scanner, photo] = await Promise.all([loadScanner(), openPhoto(file)]);
      try {
        const found = await readPhoto(scanner, photo.shot, photo.wide, readWords);
        if (!found) {
          toast("Couldn't recognise a card in that photo. Use a sharp photo of one card, without glare.", { kind: 'error', duration: 6000 });
          return;
        }
        await addFound(found);
      } finally {
        photo.close();
      }
    } catch (e) {
      errorToast(e);
    } finally {
      setPhotoBusy(false);
      if (fileRef.current) fileRef.current.value = '';
      if (!camOn) {
        stopScannerSoon();
        stopOcrSoon();
      }
    }
  };

  // ---- single add: the scanned row's card ----
  const addItem = addKey ? items.find((i) => i.key === addKey) : undefined;
  useEffect(() => {
    if (!addItem) {
      setAddCard(null);
      if (addKey) setAddKey(null);
      return;
    }
    let alive = true;
    getCard(addItem.sid)
      .then((c) => alive && setAddCard(c))
      .catch((e) => {
        errorToast(e);
        setAddKey(null);
      });
    return () => {
      alive = false;
    };
  }, [addItem?.sid]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = (it: ScannedCard) => {
    const undo = removeScanned(it.key);
    toast(`Removed ${it.name}`, { action: { label: 'Undo', run: undo } });
  };

  const totals = scannedTotals(items);
  const value = items.reduce((s, it) => s + (pricing.value(it.c, scannedFinish(it)) ?? 0) * it.qty, 0);
  const hitInfo = hit?.oid ? owned.byOracle.get(hit.oid) : undefined;
  // (while the camera is being turned back on, show the camera view, not the Start screen)
  const live = cam === 'on' || cam === 'starting' || (camOn && cam === 'off');

  let statusText = status || (auto || shutter ? 'Hold a card in front of the camera' : 'Tap the round button to read the card');
  if (cam === 'starting' || cam === 'off') statusText = 'Starting the camera…';
  else if (cam === 'on' && eyes === 'loading') statusText = `Preparing the scanner… ${Math.round(progress * 100)}%`;
  else if (cam === 'on' && eyes === 'error') statusText = 'The scanner could not start. Check the connection, then stop and start the camera.';

  return (
    <div className="screen">
      <Header
        title="Scan"
        right={
          <button className="icon-btn" aria-label="Camera settings" onClick={() => setSettingsOpen(true)}>
            <ISliders />
          </button>
        }
      />
      <div className={`scan-cam${live ? '' : ' off'}`} ref={boxRef} data-camera={cam} data-scanner={eyes}>
        <video ref={videoRef} playsInline muted autoPlay aria-label="Camera" />
        {guide && live ? (
          <>
            <div className="scan-guide" style={{ left: guide.x, top: guide.y, width: guide.w, height: guide.h }} aria-hidden />
            <svg className="scan-outline" aria-hidden>
              <polygon ref={outlineRef} data-testid="scan-outline" />
            </svg>
          </>
        ) : null}
        {live ? (
          <div className="scan-status" role="status" data-testid="scan-status">
            {cam === 'starting' || eyes === 'loading' ? <Spinner /> : null}
            <span className="ellipsis">{statusText}</span>
          </div>
        ) : null}
        {hit ? (
          <div className="scan-hit" data-testid="scan-hit">
            <b>✓ {hit.name}</b> · {hit.label}
            {signedIn && hit.oid ? (
              <div className="small" data-testid="scan-hit-owned">
                {hitInfo ? `${hitInfo.owned ? `You own ${hitInfo.owned}` : 'Not owned yet'} · in ${placesSummary(hitInfo)}` : 'Not in your collection, decks or lists yet'}
              </div>
            ) : null}
          </div>
        ) : null}
        {!live ? (
          <div className="scan-off">
            <IScan style={{ width: 44, height: 44 }} />
            {cam === 'denied' ? (
              <p>
                The camera isn't allowed. Tap Start camera to be asked again.{' '}
                {isAppleMobile ? (
                  <>
                    If iPhone doesn't ask, close the app and open it again, or allow it in <b>Settings → Apps → Safari → Camera</b>.
                  </>
                ) : (
                  "If the browser doesn't ask, allow the camera in its settings for this site."
                )}
              </p>
            ) : cam === 'paused' ? (
              <p>The camera is paused.</p>
            ) : cam === 'stopped' ? (
              <p>The camera stopped (another app may be using it). Tap Start camera to go on.</p>
            ) : cam === 'nocamera' ? (
              <p>No camera found. Read a photo instead.</p>
            ) : cam === 'unsupported' ? (
              <p>This browser can't use the camera here. Read a photo instead.</p>
            ) : (
              <p>
                Hold a card in front of the camera: the scanner knows it by its picture, and its version by the set symbol and
                the small print at the bottom left. Everything runs on this device; the first start downloads the card table
                (about 4 MB).
              </p>
            )}
            <div className="row" style={{ gap: 10, justifyContent: 'center' }}>
              {cam !== 'unsupported' && cam !== 'nocamera' ? (
                <button className="btn primary" onClick={startCamera}>
                  <ICamera /> {cam === 'paused' ? 'Resume camera' : 'Start camera'}
                </button>
              ) : null}
              <button className="btn" onClick={() => fileRef.current?.click()} disabled={photoBusy}>
                {photoBusy ? <Spinner /> : <IImage />} Photo
              </button>
            </div>
          </div>
        ) : null}
      </div>
      {live ? (
        <div className="scan-bar">
          <div className="scan-switches">
            <Toggle checked={auto} onChange={setAuto} label="Read automatically" text="Auto" />
            <Toggle checked={openCard} onChange={setOpenCard} label="Open each card after reading it" text="Open card" />
          </div>
          <button className="shutter" aria-label="Scan now" disabled={cam !== 'on' || eyes !== 'ready'} onClick={scanNow}>
            <span />
          </button>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn sm" onClick={() => fileRef.current?.click()} disabled={photoBusy} aria-label="Read a photo">
              {photoBusy ? <Spinner /> : <IImage />}
            </button>
            <button className="btn sm" onClick={stopCamera} aria-label="Stop camera">
              <IX />
            </button>
          </div>
        </div>
      ) : null}
      <input ref={fileRef} type="file" accept="image/*" hidden data-testid="scan-photo" onChange={(e) => void onPhoto(e.target.files?.[0])} />

      <div className="section-head scan-tray-head">
        <div>
          <div className="section-title">Scanned</div>
          {items.length ? (
            <div className="small muted" data-testid="scanned-total">
              {totals.cards} {totals.cards === 1 ? 'card' : 'cards'} · {pricing.fmtOf(value)}
            </div>
          ) : null}
        </div>
        {items.length ? (
          <div className="row" style={{ gap: 8 }}>
            <button
              className="btn sm ghost"
              onClick={() => {
                const undo = clearScanned();
                toast('Scanned list cleared', { action: { label: 'Undo', run: undo } });
              }}
            >
              Clear
            </button>
            <button className="btn sm primary" onClick={() => setAddAllOpen(true)}>
              Add all…
            </button>
          </div>
        ) : null}
      </div>
      {items.length ? (
        <div className="scan-list" data-testid="scanned-list">
          {items.map((it) => (
            <div className="scan-row" key={it.key} data-testid="scanned-row" data-sid={it.sid} data-set={it.set} data-cn={it.cn} data-how={it.how} data-qty={it.qty}>
              <button className="scan-main" onClick={() => navigate(`card/${it.sid}${scanQuery(it)}`)}>
                <img className="thumb" src={imageFromId(it.sid, 'small')} alt="" loading="lazy" />
                <span className="scan-text">
                  <span className="bold ellipsis">
                    {it.name}
                    {it.qty > 1 ? <span className="muted"> ×{it.qty}</span> : null}
                  </span>
                  <span className="small muted ellipsis">
                    {it.set.toUpperCase()} #{it.cn} <FinishBadge finish={scannedFinish(it)} c={it.c} />
                    {howText[it.how] ? ` · ${howText[it.how]}` : ''}
                  </span>
                  {signedIn ? (
                    <span>{owned.byOracle.get(it.oid) ? <OwnedBadge info={owned.byOracle.get(it.oid)} /> : <span className="badge new">New</span>}</span>
                  ) : null}
                </span>
              </button>
              <div className="scan-side">
                <span className="price">{pricing.fmtOf(pricing.value(it.c, scannedFinish(it)))}</span>
                <span className="row-icons">
                  <button className="mini-btn" aria-label={`View ${it.name}`} onClick={() => navigate(`card/${it.sid}${scanQuery(it)}`)}>
                    <IEye />
                  </button>
                  <button className="mini-btn" aria-label={`Add ${it.name}`} onClick={() => setAddKey(it.key)}>
                    <IPlus />
                  </button>
                  <button className="mini-btn" aria-label={`Remove ${it.name}`} onClick={() => remove(it)}>
                    <IX />
                  </button>
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty icon={<IScan />} title="Scanned cards appear here">
          Each card shows its price and whether you already have it. Add one with +, or all of them to a binder, deck or list.
        </Empty>
      )}

      <AddToListSheet card={addCard} defaultQty={addItem?.qty} defaultFinish={addItem && scannedFinish(addItem)} onClose={() => setAddKey(null)} />
      <AddAllSheet open={addAllOpen && items.length > 0} items={items} onClose={() => setAddAllOpen(false)} />
      <Sheet open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Camera">
        <CameraSettingsPanel />
      </Sheet>
    </div>
  );
}

/** Adds every scanned card (with its count) to one binder, deck or list. */
function AddAllSheet({ open, items, onClose }: { open: boolean; items: ScannedCard[]; onClose: () => void }) {
  const user = useStore((s) => s.user);
  const lists = useStore((s) => s.lists);
  const [lastList, setLastList] = useLocalStorage<string>('last-list', '');
  const [listId, setListId] = usePaneState('addAllList', '');
  const [clearAfter, setClearAfter] = usePaneState('addAllClear', true);
  const [busy, setBusy] = useState(false);
  const sorted = useMemo(() => [...lists].sort((a, b) => (a.id === lastList ? -1 : b.id === lastList ? 1 : b.updatedAt - a.updatedAt)), [lists, lastList]);
  const target = lists.find((l) => l.id === listId) ?? sorted[0];
  const totals = scannedTotals(items);

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const cards = await getCollection(items.map((i) => ({ id: i.sid })));
      const entries = items.flatMap((it, k) => (cards[k] ? [buildEntry(target.id, cards[k]!, { qty: it.qty, finish: scannedFinish(it) })] : []));
      await writeEntries(entries);
      setLastList(target.id);
      const n = entries.reduce((s, e) => s + e.qty, 0);
      if (clearAfter) clearScanned();
      toast(`Added ${n} ${n === 1 ? 'card' : 'cards'} to ${target.name}`, { action: { label: 'View', run: () => navigate(`list/${target.id}`) } });
      onClose();
    } catch (e) {
      errorToast(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Add all scanned cards"
      footer={
        user ? (
          <button className="btn primary block" disabled={!target || busy} onClick={submit}>
            {busy ? 'Adding…' : target ? `Add ${totals.cards} to ${target.name}` : 'Create a binder or deck first'}
          </button>
        ) : null
      }
    >
      {!user ? (
        <div className="stack">
          <p className="muted">Sign in to save cards to your decks and collection — your lists sync to every device.</p>
          <button
            className="btn primary block"
            onClick={() => {
              onClose();
              navigate('login');
            }}
          >
            Sign in or create account
          </button>
        </div>
      ) : (
        <div className="stack">
          <p className="small muted">
            {totals.cards} {totals.cards === 1 ? 'card' : 'cards'} ({totals.rows} different) in the finish shown on the list, your
            default condition and language. To change one card first, use its + instead.
          </p>
          <div className="field">
            <span>Add to</span>
            <div className="chips" style={{ flexWrap: 'wrap' }}>
              {sorted.map((l) => (
                <button key={l.id} className={`chip ${target?.id === l.id ? 'active' : ''}`} onClick={() => setListId(l.id)}>
                  {l.type === 'deck' ? '🂠 ' : l.type === 'list' ? '☆ ' : '▣ '}
                  {l.name}
                </button>
              ))}
            </div>
          </div>
          <div className="row-between">
            <span>Clear the Scanned list after adding</span>
            <Toggle checked={clearAfter} onChange={setClearAfter} label="Clear the Scanned list after adding" />
          </div>
        </div>
      )}
    </Sheet>
  );
}
