import { useEffect, useMemo, useRef, useState } from 'react';
import { deckToText, listToText, parseDecklist } from '../lib/decklist';
import { type ImportItem, itemsFromLines, itemsFromRows, type ResolveResult, resolveItems } from '../lib/importer';
import { parseCollectionCsv, toManaBoxCollectionCsv, toManaBoxListCsv } from '../lib/manabox';
import { navigate } from '../lib/router';
import { buildEntry, createList, store, updateList, useStore, writeEntries } from '../lib/store';
import { finishLabel } from '../lib/treatments';
import { type CardList, type Entry, FORMATS, type ListType } from '../lib/types';
import { ICopy, IDownload, IShare, IUpload } from './icons';
import { errorToast, Sheet, Spinner, toast, Toggle } from './ui';

// ---------------- new / edit list ----------------

export function ListEditSheet(props: { open: boolean; onClose: () => void; type?: ListType; list?: CardList; onCreated?: (id: string) => void }) {
  const editing = !!props.list;
  const [name, setName] = useState('');
  const [type, setType] = useState<ListType>('deck');
  const [format, setFormat] = useState('commander');
  const [target, setTarget] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!props.open) return;
    setName(props.list?.name ?? '');
    setType(props.list?.type ?? props.type ?? 'deck');
    setFormat(props.list?.format ?? 'commander');
    setTarget(props.list?.targetBracket ?? null);
  }, [props.open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setBusy(true);
    try {
      if (editing) {
        await updateList(props.list!.id, { name: name.trim() || props.list!.name, format: type === 'deck' ? format : null, targetBracket: type === 'deck' && format === 'commander' ? target : null });
        toast('Saved');
      } else {
        const id = await createList({ name: name.trim() || (type === 'deck' ? 'New Deck' : type === 'binder' ? 'New Binder' : 'New List'), type, format: type === 'deck' ? format : null, targetBracket: target });
        toast('Created');
        props.onCreated?.(id);
      }
      props.onClose();
    } catch (e) {
      errorToast(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={props.open}
      onClose={props.onClose}
      title={editing ? 'Edit' : 'New'}
      footer={
        <button className="btn primary block" disabled={busy} onClick={save}>
          {editing ? 'Save' : 'Create'}
        </button>
      }
    >
      <div className="stack">
        {!editing ? (
          <div className="pills">
            {(['deck', 'binder', 'list'] as ListType[]).map((t) => (
              <button key={t} className={`pill ${type === t ? 'active' : ''}`} onClick={() => setType(t)}>
                {t === 'deck' ? 'Deck' : t === 'binder' ? 'Binder' : 'List'}
              </button>
            ))}
          </div>
        ) : null}
        <p className="small muted" style={{ margin: 0 }}>
          {type === 'binder' ? 'Binders hold cards you own — they make up your collection value.' : type === 'list' ? 'Lists (wishlists, trade lists…) don’t count toward your collection.' : 'Decks can be checked for legality and Commander bracket.'}
        </p>
        <label className="field">
          <span>Name</span>
          <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder={type === 'deck' ? 'e.g. Atraxa Superfriends' : 'e.g. Trade Binder'} />
        </label>
        {type === 'deck' ? (
          <label className="field">
            <span>Format</span>
            <select className="input" value={format} onChange={(e) => setFormat(e.target.value)}>
              {FORMATS.map((f) => (
                <option key={f.value} value={f.value}>{f.label}</option>
              ))}
            </select>
          </label>
        ) : null}
        {type === 'deck' && format === 'commander' ? (
          <label className="field">
            <span>Target bracket (optional)</span>
            <select className="input" value={target ?? ''} onChange={(e) => setTarget(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Not set</option>
              <option value="1">1 · Exhibition</option>
              <option value="2">2 · Battlecruiser</option>
              <option value="3">3 · Clash</option>
              <option value="4">4 · High-Power</option>
              <option value="5">5 · Unlimited</option>
            </select>
          </label>
        ) : null}
      </div>
    </Sheet>
  );
}

// ---------------- import ----------------

function looksLikeCsv(text: string): boolean {
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0].toLowerCase();
  return /(^|[,;\t"])\s*(name|card name|scryfall id|quantity|count)\s*("?)([,;\t]|$)/.test(first) && /[,;\t]/.test(first);
}

export function ImportSheet(props: { open: boolean; onClose: () => void; list?: CardList; defaultType?: ListType }) {
  const settings = useStore((s) => s.settings);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<ListType>(props.defaultType ?? 'deck');
  const [useBinders, setUseBinders] = useState(true);
  const [phase, setPhase] = useState<'input' | 'resolving' | 'review' | 'saving'>('input');
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [res, setRes] = useState<ResolveResult | null>(null);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (props.open) {
      setText('');
      setFileName('');
      setNewName('');
      setPhase('input');
      setRes(null);
      setParseErrors([]);
      setNewType(props.defaultType ?? 'deck');
    }
  }, [props.open]); // eslint-disable-line react-hooks/exhaustive-deps

  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    if (looksLikeCsv(text)) {
      const r = parseCollectionCsv(text);
      return { kind: 'csv' as const, items: itemsFromRows(r.rows), errors: r.errors.map((e) => `Line ${e.line}: ${e.reason}`), hasBinders: r.hasBinders, isManaBox: r.isManaBox, name: undefined as string | undefined };
    }
    const d = parseDecklist(text);
    return { kind: 'text' as const, items: itemsFromLines(d.lines, { cond: settings.defaultCondition, lang: settings.defaultLang }), errors: d.errors.map((e) => `Line ${e.line}: ${e.reason} — “${e.raw.trim()}”`), hasBinders: false, isManaBox: false, name: d.name };
  }, [text, settings.defaultCondition, settings.defaultLang]);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setFileName(f.name);
    setText(await f.text());
    if (!newName) setNewName(f.name.replace(/\.(csv|txt|dek|dec)$/i, '').replace(/[_-]+/g, ' ').trim());
  };

  const check = async () => {
    if (!parsed || !parsed.items.length) return;
    setParseErrors(parsed.errors);
    setPhase('resolving');
    try {
      const r = await resolveItems(parsed.items, (d, t) => setProgress([d, t]));
      setRes(r);
      setPhase('review');
    } catch (e) {
      errorToast(e);
      setPhase('input');
    }
  };

  const doImport = async () => {
    if (!res || !parsed) return;
    setPhase('saving');
    try {
      const listIdFor = new Map<string, string>();
      const resolveListId = async (it: ImportItem): Promise<string> => {
        if (props.list) return props.list.id;
        if (parsed.hasBinders && useBinders && it.binderName) {
          const type: ListType = it.binderType ?? 'binder';
          const key = `${type}::${it.binderName}`;
          if (!listIdFor.has(key)) {
            const existing = store.get().lists.find((l) => l.name === it.binderName && l.type === type);
            listIdFor.set(key, existing ? existing.id : await createList({ name: it.binderName, type, format: type === 'deck' ? 'commander' : null }));
          }
          return listIdFor.get(key)!;
        }
        if (!listIdFor.has('__new')) {
          const name = newName.trim() || parsed.name || fileName.replace(/\.[^.]+$/, '') || (newType === 'deck' ? 'Imported Deck' : 'Imported Cards');
          listIdFor.set('__new', await createList({ name, type: newType, format: newType === 'deck' ? 'commander' : null }));
        }
        return listIdFor.get('__new')!;
      };
      const entries: Entry[] = [];
      for (const it of res.ok) {
        const l = await resolveListId(it);
        const isDeck = (props.list?.type ?? (parsed.hasBinders && useBinders ? it.binderType : newType)) === 'deck';
        entries.push(
          buildEntry(l, it.card, {
            qty: it.qty,
            finish: it.finish,
            board: isDeck ? it.board : 'main',
            cond: it.cond,
            lang: it.lang,
            price: it.price,
            cur: it.cur,
            proxy: it.proxy,
            altered: it.altered,
            misprint: it.misprint,
            signed: it.signed,
            addedAt: it.addedAt,
          }),
        );
      }
      await writeEntries(entries);
      const total = entries.reduce((s, e) => s + e.qty, 0);
      toast(`Imported ${total} card${total === 1 ? '' : 's'}`);
      props.onClose();
      const ids = [...new Set(entries.map((e) => e.l))];
      if (!props.list && ids.length === 1) navigate(`list/${ids[0]}`);
    } catch (e) {
      errorToast(e);
      setPhase('review');
    }
  };

  const okCards = res?.ok.reduce((s, r) => s + r.qty, 0) ?? 0;
  const binderCount = parsed?.hasBinders ? new Set(parsed.items.map((i) => `${i.binderType}:${i.binderName}`)).size : 0;

  return (
    <Sheet
      open={props.open}
      onClose={props.onClose}
      title={props.list ? `Import into ${props.list.name}` : 'Import'}
      footer={
        phase === 'input' ? (
          <button className="btn primary block" disabled={!parsed?.items.length} onClick={check}>
            {parsed?.items.length ? `Check ${parsed.items.length} line${parsed.items.length === 1 ? '' : 's'}` : 'Paste a list or choose a file'}
          </button>
        ) : phase === 'review' ? (
          <div className="row">
            <button className="btn" onClick={() => setPhase('input')}>Back</button>
            <button className="btn primary grow" disabled={!res?.ok.length} onClick={doImport}>
              Import {okCards} card{okCards === 1 ? '' : 's'}
            </button>
          </div>
        ) : null
      }
    >
      {phase === 'input' ? (
        <div className="stack">
          <p className="small muted" style={{ margin: 0 }}>
            Supports <b>ManaBox</b> CSV exports (binder, list or whole collection), ManaBox / Arena / MTGO / Moxfield deck text, and most collection CSVs.
          </p>
          <input ref={fileRef} type="file" accept=".csv,.txt,.dek,.dec,text/csv,text/plain" style={{ display: 'none' }} onChange={(e) => onFile(e.target.files?.[0])} />
          <button className="btn block" onClick={() => fileRef.current?.click()}>
            <IUpload /> {fileName ? `Loaded: ${fileName}` : 'Choose file (CSV or TXT)'}
          </button>
          <textarea className="input" placeholder={'Paste here, e.g.\n\nCommander\n1 Atraxa, Praetors\' Voice (2X2) 190\n\nDeck\n1 Sol Ring (CMM) 410\n36 Forest'} value={text} onChange={(e) => setText(e.target.value)} aria-label="Paste list" />
          {parsed ? (
            <div className="small muted">
              Detected: <b>{parsed.kind === 'csv' ? (parsed.isManaBox ? 'ManaBox CSV' : 'CSV') : 'deck text'}</b> · {parsed.items.length} line(s)
              {parsed.hasBinders ? ` · ${binderCount} binder/list(s)` : ''}
              {parsed.errors.length ? ` · ${parsed.errors.length} unreadable` : ''}
            </div>
          ) : null}
          {!props.list ? (
            parsed?.hasBinders ? (
              <div className="row-between">
                <span className="small">Recreate binders &amp; lists from the file</span>
                <Toggle checked={useBinders} onChange={setUseBinders} label="Recreate binders" />
              </div>
            ) : null
          ) : null}
          {!props.list && !(parsed?.hasBinders && useBinders) ? (
            <>
              <div className="pills">
                {(['deck', 'binder', 'list'] as ListType[]).map((t) => (
                  <button key={t} className={`pill ${newType === t ? 'active' : ''}`} onClick={() => setNewType(t)}>
                    New {t}
                  </button>
                ))}
              </div>
              <input className="input" placeholder={parsed?.name || 'Name'} value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Name for the new list" />
            </>
          ) : null}
        </div>
      ) : null}
      {phase === 'resolving' || phase === 'saving' ? (
        <div className="stack center" style={{ padding: '30px 0' }}>
          <div><Spinner lg /></div>
          <div className="muted">{phase === 'saving' ? 'Saving to your account…' : `Matching cards on Scryfall… ${progress[1] ? `${progress[0]}/${progress[1]}` : ''}`}</div>
        </div>
      ) : null}
      {phase === 'review' && res ? (
        <div className="stack">
          <div className="panel">
            <div className="ok-text bold">✓ {res.ok.length} line(s) matched · {okCards} cards</div>
            {res.failed.length ? <div className="err bold" style={{ marginTop: 4 }}>✗ {res.failed.length} line(s) not found</div> : null}
            {res.ok.some((r) => r.finishAdjusted) ? <div className="small muted" style={{ marginTop: 4 }}>Some finishes didn’t exist for that printing and were set to the closest available one.</div> : null}
          </div>
          {res.failed.length || parseErrors.length ? (
            <div className="panel">
              <h3>Skipped</h3>
              {[...parseErrors, ...res.failed.map((f) => `Line ${f.line}: ${f.label} — ${f.reason}`)].slice(0, 50).map((t, i) => (
                <div key={i} className="small" style={{ padding: '4px 0', borderBottom: '1px solid var(--line)' }}>{t}</div>
              ))}
            </div>
          ) : null}
          <div className="panel">
            <h3>Preview</h3>
            {res.ok.slice(0, 40).map((r, i) => (
              <div key={i} className="row small" style={{ padding: '3px 0' }}>
                <span className="bold" style={{ width: 30 }}>{r.qty}×</span>
                <span className="grow ellipsis">{r.card.name}</span>
                <span className="dim">{r.card.set.toUpperCase()} #{r.card.collector_number}{r.finish !== 'nonfoil' ? ` · ${finishLabel(r.card, r.finish)}` : ''}</span>
              </div>
            ))}
            {res.ok.length > 40 ? <div className="small dim">…and {res.ok.length - 40} more</div> : null}
          </div>
        </div>
      ) : null}
    </Sheet>
  );
}

// ---------------- export ----------------

type ExportFormat = 'manabox-csv' | 'deck-text' | 'plain-text' | 'missing';

export function ExportSheet(props: { open: boolean; onClose: () => void; list?: CardList; entries: Entry[]; collection?: boolean; missing?: Entry[] }) {
  const lists = useStore((s) => s.lists);
  const isDeck = props.list?.type === 'deck';
  const [format, setFormat] = useState<ExportFormat>(isDeck ? 'deck-text' : 'manabox-csv');
  const [setInfo, setSetInfo] = useState(true);
  const [foil, setFoil] = useState(false);
  const [maybe, setMaybe] = useState(false);
  useEffect(() => {
    if (props.open) setFormat(isDeck ? 'deck-text' : 'manabox-csv');
  }, [props.open, isDeck]);

  const content = useMemo(() => {
    if (!props.open) return '';
    if (format === 'manabox-csv') return props.collection ? toManaBoxCollectionCsv(props.entries, lists) : toManaBoxListCsv(props.entries);
    if (format === 'deck-text') return deckToText(props.entries, { includeSetInfo: setInfo, includeFoil: foil, includeMaybe: maybe });
    if (format === 'missing') return listToText(props.missing ?? [], { includeSetInfo: setInfo });
    return listToText(props.entries.filter((e) => maybe || e.board !== 'maybe'), { includeSetInfo: setInfo, includeFoil: foil });
  }, [props.open, format, props.entries, props.collection, props.missing, lists, setInfo, foil, maybe]);

  const baseName = (props.collection ? 'ManaBox_Collection' : (props.list?.name ?? 'cards')).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'export';
  const ext = format === 'manabox-csv' ? 'csv' : 'txt';
  const fileName = `${baseName}${format === 'missing' ? '_missing' : ''}.${ext}`;
  const mime = ext === 'csv' ? 'text/csv' : 'text/plain';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      toast('Copied to clipboard');
    } catch {
      toast('Copy failed — select the text and copy manually', { kind: 'error' });
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  const share = async () => {
    const file = new File([content], fileName, { type: mime });
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: fileName });
      else if (navigator.share) await navigator.share({ title: fileName, text: content });
      else download();
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') download();
    }
  };

  return (
    <Sheet open={props.open} onClose={props.onClose} title="Export">
      <div className="stack">
        <div className="chips" style={{ flexWrap: 'wrap' }}>
          {isDeck ? <button className={`chip ${format === 'deck-text' ? 'active' : ''}`} onClick={() => setFormat('deck-text')}>ManaBox / Arena deck text</button> : null}
          <button className={`chip ${format === 'manabox-csv' ? 'active' : ''}`} onClick={() => setFormat('manabox-csv')}>ManaBox CSV</button>
          <button className={`chip ${format === 'plain-text' ? 'active' : ''}`} onClick={() => setFormat('plain-text')}>Plain text list</button>
          {isDeck && props.missing ? <button className={`chip ${format === 'missing' ? 'active' : ''}`} onClick={() => setFormat('missing')}>Missing cards ({props.missing.reduce((s, e) => s + e.qty, 0)})</button> : null}
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          {format === 'manabox-csv'
            ? props.collection
              ? 'ManaBox whole-collection CSV (with Binder Name/Type). In ManaBox: Collection → ⋯ → Import → CSV.'
              : 'ManaBox CSV with Scryfall IDs, finish, condition, language and purchase price. In ManaBox: ⋯ → Import → CSV.'
            : format === 'deck-text'
              ? 'MTG Arena format, which ManaBox’s deck import reads. In ManaBox: Decks → + → Import → paste.'
              : 'One card per line — works in ManaBox, Moxfield, Archidekt and most sites.'}
        </p>
        {format !== 'manabox-csv' ? (
          <div className="stack" style={{ gap: 6 }}>
            <div className="row-between"><span className="small">Include set code &amp; number</span><Toggle checked={setInfo} onChange={setSetInfo} label="Include set info" /></div>
            {format !== 'missing' ? <div className="row-between"><span className="small">Mark foils (*F* / *E*)</span><Toggle checked={foil} onChange={setFoil} label="Mark foils" /></div> : null}
            {isDeck && format !== 'missing' ? <div className="row-between"><span className="small">Include maybeboard</span><Toggle checked={maybe} onChange={setMaybe} label="Include maybeboard" /></div> : null}
          </div>
        ) : null}
        <textarea className="input" readOnly value={content} style={{ minHeight: 200 }} aria-label="Export preview" />
        <div className="row">
          <button className="btn grow" onClick={copy}><ICopy /> Copy</button>
          <button className="btn grow" onClick={download}><IDownload /> Download</button>
          <button className="btn primary grow" onClick={share}><IShare /> Share</button>
        </div>
      </div>
    </Sheet>
  );
}
