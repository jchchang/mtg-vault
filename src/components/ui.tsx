import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { back, usePaneVisible } from '../lib/router';
import { getSymbols } from '../lib/scryfall';
import { IBack, IX } from './icons';

// ---------------- header ----------------

export function Header(props: { title: ReactNode; sub?: ReactNode; backTo?: string | false; right?: ReactNode; left?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = () => ref.current?.classList.toggle('scrolled', window.scrollY > 4);
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <div className="header" ref={ref}>
      <div className="left">
        {props.left ??
          (props.backTo !== false && props.backTo !== undefined ? (
            <button className="icon-btn accent" aria-label="Back" onClick={() => back(props.backTo as string)}>
              <IBack />
            </button>
          ) : null)}
      </div>
      <h1>
        <span className="ellipsis" style={{ display: 'block' }}>{props.title}</span>
        {props.sub ? <span className="sub ellipsis">{props.sub}</span> : null}
      </h1>
      <div className="right">{props.right}</div>
    </div>
  );
}

// ---------------- sheet ----------------

// Open sheets, bottom → top. Sheets can stack (version picker → add sheet) and may close in any order,
// so the page scroll lock is released only when the last one closes, Escape closes only the top one,
// and each stacked sheet sits (with its dimming backdrop) above the ones below it.
const openSheets: number[] = [];
let sheetSeq = 0;

export function Sheet(props: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const [depth, setDepth] = useState(0);
  // a sheet left open in another tab (or under another screen) hides with it and comes back when it is shown again
  const visible = usePaneVisible();
  const shown = props.open && visible;
  // layout effect: the stack depth (z-index) is applied before the first paint, so no flash under the lower sheet
  useLayoutEffect(() => {
    if (!shown) return;
    const id = ++sheetSeq;
    openSheets.push(id);
    setDepth(openSheets.length - 1);
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && openSheets[openSheets.length - 1] === id && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      openSheets.splice(openSheets.indexOf(id), 1);
      if (!openSheets.length) document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
    };
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown) return null;
  // portal: a sheet opened from inside another sheet (e.g. store prices from the version list) must not be
  // positioned or clipped by the outer sheet's scroll container / open animation
  return createPortal(
    <>
      <div className="sheet-backdrop" style={{ zIndex: 50 + depth * 2 }} onClick={props.onClose} />
      <div className="sheet" role="dialog" aria-modal="true" style={{ zIndex: 51 + depth * 2 }}>
        <div className="grabber" />
        <div className="sheet-head">
          <h2>{props.title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={props.onClose}>
            <IX />
          </button>
        </div>
        <div className="sheet-body">{props.children}</div>
        {props.footer ? <div style={{ padding: '10px 18px 12px', borderTop: '1px solid var(--line)' }}>{props.footer}</div> : null}
      </div>
    </>,
    document.body,
  );
}

// ---------------- toast ----------------

type ToastMsg = { id: number; text: string; kind: 'ok' | 'error'; action?: { label: string; run: () => void }; duration?: number };
let toastListener: ((t: ToastMsg) => void) | null = null;
let toastId = 0;
/** `duration` (ms) for longer messages; default 2.6 s, or 5 s when the toast has an action button. */
export function toast(text: string, opts: { kind?: 'ok' | 'error'; action?: ToastMsg['action']; duration?: number } = {}) {
  toastListener?.({ id: ++toastId, text, kind: opts.kind ?? 'ok', action: opts.action, duration: opts.duration });
}
export function errorToast(e: unknown) {
  toast(e instanceof Error ? e.message : String(e), { kind: 'error' });
}

export function ToastHost() {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    toastListener = (t) => {
      setMsg(t);
      clearTimeout(timer);
      timer = setTimeout(() => setMsg(null), t.duration ?? (t.action ? 5000 : 2600));
    };
    return () => {
      toastListener = null;
      clearTimeout(timer);
    };
  }, []);
  if (!msg) return null;
  return (
    <div className="toast-wrap" role="status" aria-live="polite">
      {/* tapping the toast dismisses it, so it never blocks the button underneath for long */}
      <div className={`toast ${msg.kind === 'error' ? 'error' : ''}`} key={msg.id} onClick={() => setMsg(null)}>
        <span>{msg.text}</span>
        {msg.action ? (
          <button
            onClick={() => {
              msg.action!.run();
              setMsg(null);
            }}
          >
            {msg.action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ---------------- small controls ----------------

export function Stepper(props: { value: number; onChange: (v: number) => void; min?: number; max?: number; label?: string }) {
  const min = props.min ?? 0;
  const max = props.max ?? 9999;
  return (
    <div className="stepper" role="group" aria-label={props.label ?? 'Quantity'}>
      <button aria-label="Decrease" disabled={props.value <= min} onClick={() => props.onChange(Math.max(min, props.value - 1))}>
        −
      </button>
      <span className="val" aria-live="polite">{props.value}</span>
      <button aria-label="Increase" disabled={props.value >= max} onClick={() => props.onChange(Math.min(max, props.value + 1))}>
        +
      </button>
    </div>
  );
}

/** An iOS-style switch. With `text`, the text sits beside it and tapping the text flips it too. */
export function Toggle(props: { checked: boolean; onChange: (v: boolean) => void; label: string; text?: ReactNode; className?: string }) {
  const parts = (
    <>
      <input type="checkbox" role="switch" aria-label={props.label} checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span />
    </>
  );
  if (props.text == null) return <label className="toggle">{parts}</label>;
  return (
    <label className={`toggle-row${props.className ? ` ${props.className}` : ''}`}>
      <span className="toggle">{parts}</span>
      <span className="toggle-text">{props.text}</span>
    </label>
  );
}

export const Spinner = (p: { lg?: boolean }) => <span className={`spinner ${p.lg ? 'lg' : ''}`} role="progressbar" aria-label="Loading" />;
export const Loading = () => (
  <div className="loading-block">
    <Spinner lg />
  </div>
);

export function Empty(props: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {props.icon}
      <h3>{props.title}</h3>
      {props.children}
    </div>
  );
}

// ---------------- mana symbols ----------------

let symCache: Map<string, string> | null = null;
const symListeners = new Set<() => void>();
void getSymbols()
  .then((m) => {
    symCache = m;
    symListeners.forEach((l) => l());
  })
  .catch(() => undefined);

function useSymbols() {
  const [, force] = useState(0);
  useEffect(() => {
    if (symCache) return;
    const l = () => force((x) => x + 1);
    symListeners.add(l);
    return () => {
      symListeners.delete(l);
    };
  }, []);
  return symCache;
}

function symbolUrl(sym: string, map: Map<string, string> | null): string {
  return map?.get(sym) ?? `https://svgs.scryfall.io/card-symbols/${sym.slice(1, -1).replace(/\//g, '').toUpperCase()}.svg`;
}

export function ManaCost(props: { cost?: string | null; lg?: boolean }) {
  const map = useSymbols();
  if (!props.cost) return null;
  const parts = props.cost.split(/(\{[^}]+\}| \/\/ )/).filter(Boolean);
  return (
    <span className={`mana ${props.lg ? 'lg' : ''}`} aria-label={props.cost}>
      {parts.map((p, i) =>
        p.startsWith('{') ? <img key={i} src={symbolUrl(p, map)} alt={p} loading="lazy" /> : <span key={i} className="txt">{p.trim() === '//' ? '//' : p}</span>,
      )}
    </span>
  );
}

/** Renders rules text with inline mana symbols. */
export function RulesText(props: { text: string }) {
  const map = useSymbols();
  const parts = props.text.split(/(\{[^}]+\})/);
  return (
    <>
      {parts.map((p, i) =>
        /^\{[^}]+\}$/.test(p) ? (
          <span className="mana" key={i}>
            <img src={symbolUrl(p, map)} alt={p} />
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

export function ColorPips(props: { colors: string[]; size?: number }) {
  const map = useSymbols();
  const order = ['W', 'U', 'B', 'R', 'G'];
  const cs = [...props.colors].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const list = cs.length ? cs : ['C'];
  return (
    <span className="mana" aria-label={`Colors: ${list.join('')}`}>
      {list.map((c) => (
        <img key={c} src={symbolUrl(`{${c}}`, map)} alt={c} style={{ width: props.size ?? 16, height: props.size ?? 16 }} />
      ))}
    </span>
  );
}

export function SymbolImg(props: { sym: string; size?: number }) {
  const map = useSymbols();
  return <img src={symbolUrl(`{${props.sym}}`, map)} alt={props.sym} style={{ width: props.size ?? 15, height: props.size ?? 15 }} />;
}
