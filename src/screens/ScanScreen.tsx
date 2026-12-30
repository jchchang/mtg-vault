import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CameraSettingsPanel } from '../components/CameraSettings';
import { ICamera, IEye, IImage, IPlus, IScan, ISliders, IX } from '../components/icons';
import { FinishBadge } from '../components/FinishBadge';
import { OwnedBadge, useOwned } from '../components/Owned';
import { Empty, errorToast, Header, Sheet, Spinner, Toggle, toast } from '../components/ui';
import { camera, isAppleMobile, saveCameraSettings, useCamera, useCameraSettings, watchPicture } from '../lib/camera';
import type { NameIndex } from '../lib/fuzzy';
import { loadNameIndex, useLocalStorage, usePricing } from '../lib/hooks';
import { loadOcr, onOcrStatus, readInfo, readPhoto, readTitle, snapshot, stopOcrSoon, thumbnail } from '../lib/ocr';
import { placesSummary } from '../lib/owned';
import { getNav, navigate, setBeforeShow, tabRootState, usePaneState, useTabRootState } from '../lib/router';
import {
  CAMERA_HOLD_MS,
  type CameraInputs,
  cameraRuns,
  cameraWanted,
  guardStep,
  guideRect,
  type InfoRead,
  meanAbsDiff,
  type NameMatch,
  NEW_GUARD,
  nextCameraHold,
  type Rect,
  stdDev,
  viewToSource,
} from '../lib/scan';
import { addScanned, clearScanned, removeScanned, resolvePrinting, type ScanHow, type ScannedCard, scannedFinish, scannedTotals, useScanned } from '../lib/scanned';
import { getCard, getCollection, imageFromId } from '../lib/scryfall';
import { buildEntry, useStore, writeEntries } from '../lib/store';
import type { ScryfallCard } from '../lib/types';
import { AddToListSheet } from './CardScreen';

type OcrState = 'idle' | 'loading' | 'ready' | 'error';

/** a picture that moved more than this between two checks is not read yet (mean difference, 0..255) */
const MOTION = 14;
/** an even surface (no card in the frame) */
const EMPTY = 11;
/** pause between automatic reads */
const TICK_MS = 300;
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
  partial: ' · check printing',
  name: ' · printing not read',
};

interface Hit {
  key: string;
  name: string;
  oid: string;
  label: string;
  at: number;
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
  const [ocr, setOcr] = useState<OcrState>('idle');
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [hit, setHit] = useState<Hit | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [addCard, setAddCard] = useState<ScryfallCard | null>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [index, setIndex] = useState<NameIndex | null>(null);
  const signedIn = useStore((s) => !!s.user);

  const boxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const restartedAt = useRef(0);
  const guardRef = useRef(NEW_GUARD);
  const busyRef = useRef(false);
  const prevThumb = useRef<Uint8Array | null>(null);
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

  // what addRead needs to know when a read finishes (it may finish after the screen changed)
  const openRef = useRef(openCard);
  const sheetRef = useRef(sheetOpen);
  useEffect(() => {
    openRef.current = openCard;
    sheetRef.current = sheetOpen;
  });

  // ---- every card name, for matching what the camera reads ----
  useEffect(() => {
    if (!camOn || index) return;
    let alive = true;
    loadNameIndex()
      .then((i) => alive && setIndex(i))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [camOn, index]);

  // ---- OCR engine: started with the camera, freed a minute after the camera stops ----
  useEffect(() => {
    if (!camOn) {
      stopOcrSoon();
      setOcr('idle');
      return;
    }
    let alive = true;
    const off = onOcrStatus((s) => {
      if (s.status.includes('loading') || s.status.includes('initializ')) setProgress(s.progress);
    });
    setOcr((o) => (o === 'ready' ? o : 'loading'));
    loadOcr()
      .then(() => alive && setOcr('ready'))
      .catch(() => alive && setOcr('error'));
    return () => {
      alive = false;
      off();
    };
  }, [camOn]); // eslint-disable-line react-hooks/exhaustive-deps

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
    // (guardRef is kept: the card last read may still be in front when the camera comes back, and must not count again)
    prevThumb.current = null;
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

  /** Looks up the printing, puts the card on the Scanned list and (Open card on) opens its page, as from Search. */
  const addRead = useCallback(async (name: NameMatch, info: InfoRead) => {
    const { card, how } = await resolvePrinting(name.name, info, name.text);
    const row = addScanned(card, how);
    navigator.vibrate?.(35);
    setHit({ key: row.key, name: card.name, oid: row.oid, label: `${card.set.toUpperCase()} #${card.collector_number}${how === 'printing' ? '' : how === 'partial' ? ' (check the printing)' : ' (printing not read)'}`, at: Date.now() });
    // only while the camera view is still in front with nothing open on it: a read that finishes after the user went
    // to another tab must not push a card page there
    if (openRef.current && !sheetRef.current && tabRootState(getNav(), 'scan') === 'showing') {
      navigate(`card/${card.id}${how === 'printing' ? '' : `?scan=${how}`}`);
    }
    return row;
  }, []);

  /** One read of the camera picture. `manual` = the shutter button: always reads, adds even the same card again. */
  const scanOnce = useCallback(
    async (manual: boolean) => {
      const v = videoRef.current;
      if (!v || !v.videoWidth || !index || busyRef.current) return;
      const viewSize = { w: v.clientWidth, h: v.clientHeight };
      const src = { w: v.videoWidth, h: v.videoHeight };
      const card = viewToSource(guideRect(viewSize), viewSize, src);
      if (!manual) {
        const t = thumbnail(v, src, card);
        const moved = prevThumb.current ? meanAbsDiff(prevThumb.current, t) : 0;
        prevThumb.current = t;
        if (moved > MOTION) return setStatus('Hold still…');
        if (stdDev(t) < EMPTY) {
          guardRef.current = guardStep(guardRef.current, null).guard;
          return setStatus('Hold a card inside the frame, name at the top');
        }
      }
      busyRef.current = true;
      try {
        const shot = snapshot(v, src, card);
        const { name } = await readTitle(shot.canvas, shot.size, shot.card, index, { thorough: manual });
        const step = guardStep(guardRef.current, name);
        guardRef.current = manual && name ? { last: name.name, pending: null, misses: 0 } : step.guard;
        if (!name) {
          if (manual) toast('No card name found. Hold one card flat inside the frame, name at the top, in good light.', { kind: 'error', duration: 5000 });
          return setStatus(manual ? '' : 'Reading…');
        }
        if (!manual && !step.add) return setStatus(name.name === guardRef.current.last ? `✓ ${name.name} — show the next card` : `${name.name}? Hold still…`);
        setStatus(`Reading the set of ${name.name}…`);
        const { info } = await readInfo(shot.canvas, shot.size, shot.card);
        await addRead(name, info);
        setStatus(`✓ ${name.name} — show the next card`);
      } catch (e) {
        errorToast(e);
      } finally {
        busyRef.current = false;
      }
    },
    [index, addRead],
  );

  // ---- automatic reading loop: only while the camera view itself is in front ----
  useEffect(() => {
    if (cam !== 'on' || ocr !== 'ready' || !auto || !index || !visible || sheetOpen) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!alive) return;
      await scanOnce(false);
      if (alive) timer = setTimeout(tick, guardRef.current.pending ? 0 : TICK_MS);
    };
    timer = setTimeout(tick, TICK_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [cam, ocr, auto, index, visible, sheetOpen, scanOnce]);

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    try {
      const r = await readPhoto(file, await loadNameIndex());
      if (!r.name) {
        toast("Couldn't find a card name in that photo. Use a sharp photo of one card, upright and filling most of the picture.", { kind: 'error', duration: 6000 });
        return;
      }
      await addRead(r.name, r.info);
    } catch (e) {
      errorToast(e);
    } finally {
      setPhotoBusy(false);
      if (fileRef.current) fileRef.current.value = '';
      if (!camOn) stopOcrSoon();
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
  const hitInfo = hit ? owned.byOracle.get(hit.oid) : undefined;
  // (while the camera is being turned back on, show the camera view, not the Start screen)
  const live = cam === 'on' || cam === 'starting' || (camOn && cam === 'off');

  let statusText = status;
  if (cam === 'starting' || cam === 'off') statusText = 'Starting the camera…';
  else if (cam === 'on' && ocr === 'loading') statusText = `Preparing the scanner… ${Math.round(progress * 100)}%`;
  else if (cam === 'on' && ocr === 'error') statusText = 'The scanner could not start. Check the connection and try again.';
  else if (cam === 'on' && !auto && !status) statusText = 'Tap the round button to read the card';
  else if (cam === 'on' && !status) statusText = 'Hold a card inside the frame, name at the top';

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
      <div className={`scan-cam${live ? '' : ' off'}`} ref={boxRef} data-camera={cam} data-ocr={ocr}>
        <video ref={videoRef} playsInline muted autoPlay aria-label="Camera" />
        {guide && live ? (
          <div className="scan-guide" style={{ left: guide.x, top: guide.y, width: guide.w, height: guide.h }} aria-hidden>
            <div className="scan-guide-title" />
            <div className="scan-guide-info" />
          </div>
        ) : null}
        {live ? (
          <div className="scan-status" role="status" data-testid="scan-status">
            {cam === 'starting' || ocr === 'loading' ? <Spinner /> : null} {statusText}
          </div>
        ) : null}
        {hit ? (
          <div className="scan-hit" data-testid="scan-hit">
            <b>✓ {hit.name}</b> · {hit.label}
            {signedIn ? (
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
                Hold a card in the frame: the scanner reads its name and, on cards from 2014 on, the set and collector number.
                Everything runs on this device; the first start downloads the reader (about 5 MB).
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
          <button className="shutter" aria-label="Scan now" disabled={cam !== 'on' || ocr !== 'ready'} onClick={() => void scanOnce(true)}>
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
              <button className="scan-main" onClick={() => navigate(`card/${it.sid}`)}>
                <img className="thumb" src={imageFromId(it.sid, 'small')} alt="" loading="lazy" />
                <span className="scan-text">
                  <span className="bold ellipsis">
                    {it.name}
                    {it.qty > 1 ? <span className="muted"> ×{it.qty}</span> : null}
                  </span>
                  <span className="small muted ellipsis">
                    {it.set.toUpperCase()} #{it.cn} <FinishBadge finish={scannedFinish(it)} c={it.c} />
                    {howText[it.how]}
                  </span>
                  {signedIn ? (
                    <span>{owned.byOracle.get(it.oid) ? <OwnedBadge info={owned.byOracle.get(it.oid)} /> : <span className="badge new">New</span>}</span>
                  ) : null}
                </span>
              </button>
              <div className="scan-side">
                <span className="price">{pricing.fmtOf(pricing.value(it.c, scannedFinish(it)))}</span>
                <span className="row-icons">
                  <button className="mini-btn" aria-label={`View ${it.name}`} onClick={() => navigate(`card/${it.sid}`)}>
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

      <AddToListSheet card={addCard} defaultQty={addItem?.qty} onClose={() => setAddKey(null)} />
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
      const entries = items.flatMap((it, k) => (cards[k] ? [buildEntry(target.id, cards[k]!, { qty: it.qty })] : []));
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
            {totals.cards} {totals.cards === 1 ? 'card' : 'cards'} ({totals.rows} different) in Normal, or the only finish a card
            comes in (such as Surge Foil), your default condition and language. To change one card first, use its + instead.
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
