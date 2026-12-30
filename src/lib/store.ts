/**
 * App state + cloud sync. Signed-in users' lists and entries live in Firestore:
 *   users/{uid}                 profile + settings
 *   users/{uid}/lists/{listId}  binders, lists, decks
 *   users/{uid}/entries/{id}    one row per (list, printing, finish, board, condition, language, proxy)
 *   users/{uid}/meta/history    daily collection value snapshots
 * Everything streams through onSnapshot (with the offline cache), so other devices update live.
 */
import { createUserWithEmailAndPassword, onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, updateProfile } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  onSnapshot,
  setDoc,
  type Unsubscribe,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useSyncExternalStore } from 'react';
import type { BracketData } from './bracket';
import { type DataMeta, loadBracketData, loadMeta, loadPriceDB, loadStoreDB, loadThumbDB, loadTreatmentDB } from './data';
import { auth, db } from './firebase';
import type { PriceDB } from './prices';
import { CURRENCIES, type Currency, PRICE_SOURCE_ORDER, type PriceSource } from './pricing';
import type { StoreDB } from './stores';
import { defaultFinish, snapFromCard } from './scryfall';
import type { ThumbDB } from './thumbs';
import type { TreatmentDB } from './treatments';
import type { Board, CardList, Condition, Entry, Finish, ListType, ScryfallCard } from './types';

export interface Settings {
  defaultCondition: Condition;
  defaultLang: string;
  totalsBy: 'market' | 'low';
  /** reference price shown big everywhere (totals, card rows, sort by price) */
  mainPrice: PriceSource;
  /** smaller price shown under it */
  secondPrice: PriceSource | 'none';
  /** display currency (converted with the daily exchange rates in meta.json) */
  currency: Currency;
}

export interface AppUser {
  uid: string;
  email: string | null;
  name: string | null;
}

export interface AppState {
  authReady: boolean;
  user: AppUser | null;
  lists: CardList[];
  entries: Entry[];
  listsReady: boolean;
  entriesReady: boolean;
  pendingWrites: boolean;
  fromCache: boolean;
  priceDb: PriceDB | null;
  /** Card Kingdom + Cardmarket prices; loaded only when a setting or screen needs them */
  storeDb: StoreDB | null;
  /** special finishes, for cards saved before they carried theirs */
  treatments: TreatmentDB | null;
  /** pictures for the type-ahead lists; loaded when a search box is first used */
  thumbs: ThumbDB | null;
  bracketData: BracketData | null;
  meta: DataMeta | null;
  dataLoading: boolean;
  history: Record<string, { m: number; l: number; c: number }>;
  settings: Settings;
  /** settings writes the server has not confirmed yet (Firestore keeps them on this device until it does) */
  settingsSaving: number;
  syncError: string | null;
}

const DEFAULT_SETTINGS: Settings = {
  defaultCondition: 'near_mint',
  defaultLang: 'en',
  totalsBy: 'market',
  mainPrice: 'tcg_market',
  secondPrice: 'tcg_low',
  currency: 'USD',
};

// Settings are synced in the user doc; this device keeps a copy so signed-out use and the first paint match them.
const LOCAL_SETTINGS = 'mtgvault:settings';
function localSettings(): Partial<Settings> {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_SETTINGS) || '{}') as Partial<Settings>;
  } catch {
    return {};
  }
}
function withDefaults(s: Partial<Settings> | undefined): Settings {
  const v = { ...DEFAULT_SETTINGS, ...(s ?? {}) };
  if (!PRICE_SOURCE_ORDER.includes(v.mainPrice)) v.mainPrice = DEFAULT_SETTINGS.mainPrice;
  if (v.secondPrice !== 'none' && !PRICE_SOURCE_ORDER.includes(v.secondPrice)) v.secondPrice = DEFAULT_SETTINGS.secondPrice;
  if (!(v.currency in CURRENCIES)) v.currency = DEFAULT_SETTINGS.currency;
  return v;
}
function rememberSettings(s: Settings) {
  try {
    localStorage.setItem(LOCAL_SETTINGS, JSON.stringify(s));
  } catch {
    // private mode / storage full: settings still apply for this session
  }
}

let state: AppState = {
  authReady: false,
  user: null,
  lists: [],
  entries: [],
  listsReady: false,
  entriesReady: false,
  pendingWrites: false,
  fromCache: false,
  priceDb: null,
  storeDb: null,
  treatments: null,
  thumbs: null,
  bracketData: null,
  meta: null,
  dataLoading: true,
  history: {},
  settings: withDefaults(localSettings()),
  settingsSaving: 0,
  syncError: null,
};
const listeners = new Set<() => void>();

function set(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const store = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useStore<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(state), () => selector(state));
}

// ---------------- static datasets ----------------

let dataStarted = false;
export function startDataLoad() {
  if (dataStarted) return;
  dataStarted = true;
  void (async () => {
    const meta = await loadMeta();
    set({ meta });
    const [priceDb, bracketData, treatments] = await Promise.all([loadPriceDB(meta), loadBracketData(meta), loadTreatmentDB(meta).catch(() => null)]);
    set({ priceDb, bracketData, treatments, dataLoading: false });
  })();
}

let storeLoad: Promise<void> | null = null;
/** Loads Card Kingdom + Cardmarket prices (≈0.6 MB, cached on the device) the first time something needs them. */
export function ensureStoreDb() {
  if (state.storeDb || storeLoad) return;
  storeLoad = (async () => {
    const storeDb = await loadStoreDB(state.meta ?? (await loadMeta()));
    if (storeDb) set({ storeDb });
  })()
    .catch(() => undefined)
    .finally(() => {
      if (!state.storeDb) storeLoad = null; // allow a retry later (e.g. back online)
    });
}

let thumbLoad: Promise<void> | null = null;
/** Loads the picture table for the type-ahead lists (≈0.7 MB, cached on the device) when a search box is first used. */
export function ensureThumbs() {
  thumbLoad ??= loadThumbDB((thumbs) => set({ thumbs })).catch(() => {
    thumbLoad = null; // try again at the next use (e.g. back online)
  });
}

// ---------------- auth + sync ----------------

let unsubs: Unsubscribe[] = [];
let settingsGen = 0; // bumps on sign-in/out so a write from the previous account can't change the counter
function detach() {
  unsubs.forEach((u) => u());
  unsubs = [];
}

const userDoc = () => doc(db, 'users', requireUid());
const listsCol = () => collection(db, 'users', requireUid(), 'lists');
const entriesCol = () => collection(db, 'users', requireUid(), 'entries');

function requireUid(): string {
  const u = state.user;
  if (!u) throw new Error('Please sign in first.');
  return u.uid;
}

let authStarted = false;
export function startAuth() {
  if (authStarted) return;
  authStarted = true;
  onAuthStateChanged(auth, (u) => {
    detach();
    settingsGen++;
    wiped = false;
    if (!u) {
      set({ authReady: true, user: null, lists: [], entries: [], listsReady: false, entriesReady: false, history: {}, settings: withDefaults(localSettings()), settingsSaving: 0 });
      return;
    }
    set({ authReady: true, user: { uid: u.uid, email: u.email, name: u.displayName }, syncError: null });
    const onErr = (e: Error) => set({ syncError: e.message });
    unsubs.push(
      onSnapshot(
        listsCol(),
        { includeMetadataChanges: true },
        (snap) => set({ lists: snap.docs.map((d) => ({ ...(d.data() as Omit<CardList, 'id'>), id: d.id })), listsReady: true }),
        onErr,
      ),
      onSnapshot(
        entriesCol(),
        { includeMetadataChanges: true },
        (snap) =>
          set({
            entries: snap.docs.map((d) => ({ ...(d.data() as Omit<Entry, 'id'>), id: d.id })),
            entriesReady: true,
            pendingWrites: snap.metadata.hasPendingWrites,
            fromCache: snap.metadata.fromCache,
          }),
        onErr,
      ),
      onSnapshot(doc(db, 'users', u.uid, 'meta', 'history'), (snap) => set({ history: (snap.data()?.days as AppState['history']) ?? {} }), onErr),
      onSnapshot(
        userDoc(),
        (snap) => {
          // a brand-new or just-wiped account has no settings yet: keep what this device already uses
          const settings = withDefaults(snap.data()?.settings ?? state.settings);
          rememberSettings(settings);
          set({ settings });
        },
        onErr,
      ),
    );
  });
}

export async function signUp(email: string, password: string, name?: string) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (name?.trim()) await updateProfile(cred.user, { displayName: name.trim() });
  await setDoc(doc(db, 'users', cred.user.uid), { createdAt: Date.now(), settings: state.settings }, { merge: true });
  // Starter structure similar to ManaBox: one binder and one wishlist.
  const now = Date.now();
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'users', cred.user.uid, 'lists')), { name: 'My Binder', type: 'binder', color: '0', createdAt: now, updatedAt: now });
  batch.set(doc(collection(db, 'users', cred.user.uid, 'lists')), { name: 'Wishlist', type: 'list', color: '1', createdAt: now + 1, updatedAt: now + 1 });
  await batch.commit();
}

export const signIn = (email: string, password: string) => signInWithEmailAndPassword(auth, email.trim(), password);
export const resetPassword = (email: string) => sendPasswordResetEmail(auth, email.trim());
export const logOut = () => signOut(auth);

/**
 * Applies immediately on this device; synced to the account (all devices) when signed in.
 * Resolves when the server has the change: Firestore keeps an unconfirmed write on this device and resends it
 * when the app is next open and online, so other devices only see it after that (shown as "Saving…" in Profile).
 */
export async function saveSettings(patch: Partial<Settings>) {
  const settings = withDefaults({ ...state.settings, ...patch });
  set({ settings });
  rememberSettings(settings);
  if (!state.user) return;
  const gen = settingsGen;
  set({ settingsSaving: state.settingsSaving + 1 });
  try {
    await setDoc(userDoc(), { settings }, { merge: true });
  } finally {
    if (gen === settingsGen) set({ settingsSaving: Math.max(0, state.settingsSaving - 1) });
  }
}

// ---------------- lists ----------------

export async function createList(input: { name: string; type: ListType; format?: string | null; targetBracket?: number | null }): Promise<string> {
  const ref = doc(listsCol());
  const now = Date.now();
  const sameType = state.lists.filter((l) => l.type === input.type).length;
  await setDoc(ref, {
    name: input.name.trim() || 'Untitled',
    type: input.type,
    format: input.type === 'deck' ? (input.format ?? 'commander') : null,
    targetBracket: input.targetBracket ?? null,
    color: String(sameType % 8),
    createdAt: now,
    updatedAt: now,
  });
  return ref.id;
}

export async function updateList(id: string, patch: Partial<Omit<CardList, 'id'>>) {
  await updateDoc(doc(listsCol(), id), { ...patch, updatedAt: Date.now() });
}

async function commitInChunks(ops: ((b: ReturnType<typeof writeBatch>) => void)[], size = 400) {
  for (let i = 0; i < ops.length; i += size) {
    const b = writeBatch(db);
    ops.slice(i, i + size).forEach((op) => op(b));
    await b.commit();
  }
}

export async function deleteList(id: string) {
  const ops = state.entries.filter((e) => e.l === id).map((e) => (b: ReturnType<typeof writeBatch>) => b.delete(doc(entriesCol(), e.id)));
  ops.push((b) => b.delete(doc(listsCol(), id)));
  await commitInChunks(ops);
}

export async function duplicateList(id: string): Promise<string> {
  const src = state.lists.find((l) => l.id === id);
  if (!src) throw new Error('List not found');
  const newId = await createList({ name: `${src.name} (copy)`, type: src.type, format: src.format, targetBracket: src.targetBracket });
  const now = Date.now();
  const ops = state.entries
    .filter((e) => e.l === id)
    .map((e) => {
      const ne = { ...e, l: newId, updatedAt: now };
      const nid = entryId(ne);
      return (b: ReturnType<typeof writeBatch>) => b.set(doc(entriesCol(), nid), stripId(ne));
    });
  await commitInChunks(ops);
  return newId;
}

// ---------------- entries ----------------

const F: Record<Finish, string> = { nonfoil: 'n', foil: 'f', etched: 'e' };
const B: Record<Board, string> = { main: 'm', commander: 'c', side: 's', maybe: 'y' };
const CD: Record<Condition, string> = { mint: 'M', near_mint: 'N', excellent: 'X', good: 'G', light_played: 'L', played: 'P', poor: 'R' };

export function entryId(e: Pick<Entry, 'l' | 'sid' | 'finish' | 'board' | 'cond' | 'lang' | 'proxy'>): string {
  return `${e.l}_${e.sid}_${F[e.finish]}${B[e.board]}${CD[e.cond] ?? 'N'}_${e.lang || 'en'}${e.proxy ? '_p' : ''}`;
}

function stripId(e: Entry): Omit<Entry, 'id'> {
  const { id: _id, ...rest } = e;
  // Firestore rejects undefined values
  return JSON.parse(JSON.stringify(rest));
}

export interface AddOptions {
  qty?: number;
  /** when not given: see defaultFinish */
  finish?: Finish;
  board?: Board;
  cond?: Condition;
  lang?: string;
  price?: number | null;
  cur?: string | null;
  proxy?: boolean;
  altered?: boolean;
  misprint?: boolean;
  signed?: boolean;
  addedAt?: number;
}

export function buildEntry(listId: string, card: ScryfallCard, o: AddOptions = {}): Entry {
  const now = Date.now();
  const e: Entry = {
    id: '',
    l: listId,
    sid: card.id,
    oid: card.oracle_id ?? card.id,
    name: card.name,
    set: card.set,
    setName: card.set_name,
    cn: card.collector_number,
    lang: o.lang ?? state.settings.defaultLang ?? 'en',
    finish: o.finish ?? defaultFinish(card),
    qty: o.qty ?? 1,
    board: o.board ?? 'main',
    cond: o.cond ?? state.settings.defaultCondition ?? 'near_mint',
    price: o.price ?? null,
    cur: o.price != null ? (o.cur ?? 'USD') : (o.cur ?? null),
    proxy: !!o.proxy,
    altered: !!o.altered,
    misprint: !!o.misprint,
    signed: !!o.signed,
    addedAt: o.addedAt ?? now,
    updatedAt: now,
    c: snapFromCard(card),
  };
  e.id = entryId(e);
  return e;
}

export async function addCard(listId: string, card: ScryfallCard, o: AddOptions = {}): Promise<Entry> {
  const e = buildEntry(listId, card, o);
  const existing = state.entries.find((x) => x.id === e.id);
  const ref = doc(entriesCol(), e.id);
  if (existing) await updateDoc(ref, { qty: increment(e.qty), updatedAt: Date.now(), c: e.c });
  else await setDoc(ref, { ...stripId(e), qty: increment(e.qty) }, { merge: true });
  void touchList(listId);
  return e;
}

async function touchList(listId: string) {
  try {
    await updateDoc(doc(listsCol(), listId), { updatedAt: Date.now() });
  } catch {
    /* list may have been deleted */
  }
}

export async function setQty(e: Entry, qty: number) {
  const ref = doc(entriesCol(), e.id);
  if (qty <= 0) await deleteDoc(ref);
  else await updateDoc(ref, { qty, updatedAt: Date.now() });
}

/** Updates an entry; if identity fields change (printing, finish, board, condition, language, proxy, list) it is re-keyed and merged. */
export async function updateEntry(e: Entry, patch: Partial<Entry>, newCard?: ScryfallCard) {
  const next: Entry = { ...e, ...patch, updatedAt: Date.now() };
  if (newCard) {
    Object.assign(next, { sid: newCard.id, oid: newCard.oracle_id ?? newCard.id, name: newCard.name, set: newCard.set, setName: newCard.set_name, cn: newCard.collector_number, c: snapFromCard(newCard) });
  }
  const nid = entryId(next);
  if (nid === e.id) {
    await updateDoc(doc(entriesCol(), e.id), stripId(next) as Record<string, unknown>);
    return;
  }
  const b = writeBatch(db);
  b.delete(doc(entriesCol(), e.id));
  const target = state.entries.find((x) => x.id === nid);
  if (target) b.update(doc(entriesCol(), nid), { qty: increment(next.qty), updatedAt: Date.now() });
  else b.set(doc(entriesCol(), nid), stripId({ ...next, id: nid }));
  await b.commit();
  if (patch.l && patch.l !== e.l) void touchList(patch.l);
}

export async function deleteEntries(es: Entry[]) {
  await commitInChunks(es.map((e) => (b: ReturnType<typeof writeBatch>) => b.delete(doc(entriesCol(), e.id))));
}

export async function copyEntries(es: Entry[], toList: string, board?: Board) {
  const merged = new Map<string, Entry>();
  for (const e of es) {
    const ne = { ...e, l: toList, board: board ?? (e.board === 'commander' ? 'main' : e.board), updatedAt: Date.now() };
    ne.id = entryId(ne);
    const prev = merged.get(ne.id);
    if (prev) prev.qty += ne.qty;
    else merged.set(ne.id, ne);
  }
  await writeEntries([...merged.values()]);
}

/** Bulk upsert (imports): adds quantities to existing rows. */
export async function writeEntries(es: Entry[]) {
  const merged = new Map<string, Entry>();
  for (const e of es) {
    const id = entryId(e);
    const prev = merged.get(id);
    if (prev) prev.qty += e.qty;
    else merged.set(id, { ...e, id });
  }
  const existing = new Set(state.entries.map((e) => e.id));
  await commitInChunks(
    [...merged.values()].map((e) => (b: ReturnType<typeof writeBatch>) => {
      const ref = doc(entriesCol(), e.id);
      if (existing.has(e.id)) b.update(ref, { qty: increment(e.qty), updatedAt: Date.now() });
      else b.set(ref, { ...stripId(e), qty: increment(e.qty) }, { merge: true });
    }),
  );
  const touched = new Set(es.map((e) => e.l));
  touched.forEach((l) => void touchList(l));
}

// ---------------- value history ----------------

// after "Delete all my data" the empty collection is not recorded (that would recreate the history doc)
let wiped = false;

export async function recordHistory(market: number, low: number, cards: number) {
  if (!state.user || !state.entriesReady || state.fromCache) return;
  if (cards > 0) wiped = false;
  else if (wiped) return;
  const day = new Date().toISOString().slice(0, 10);
  const prev = state.history[day];
  const round = (v: number) => Math.round(v * 100) / 100;
  if (prev && Math.abs(prev.m - market) < 0.01 && prev.c === cards) return;
  const days = { ...state.history, [day]: { m: round(market), l: round(low), c: cards } };
  const keys = Object.keys(days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 400))) delete days[k];
  await setDoc(doc(db, 'users', requireUid(), 'meta', 'history'), { days });
}

export async function deleteAllData() {
  wiped = true;
  const ops = [
    ...state.entries.map((e) => (b: ReturnType<typeof writeBatch>) => b.delete(doc(entriesCol(), e.id))),
    ...state.lists.map((l) => (b: ReturnType<typeof writeBatch>) => b.delete(doc(listsCol(), l.id))),
  ];
  ops.push((b) => b.delete(doc(db, 'users', requireUid(), 'meta', 'history')));
  // the profile doc (createdAt + settings) too, so nothing is left under users/{uid};
  // saveSettings() uses setDoc(merge) and recreates it if settings are changed later
  ops.push((b) => b.delete(userDoc()));
  await commitInChunks(ops);
}

export async function userDocExists(): Promise<boolean> {
  return (await getDoc(userDoc())).exists();
}
