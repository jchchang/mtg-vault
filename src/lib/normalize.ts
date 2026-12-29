import type { Condition, Finish } from './types';

const squash = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9+]/g, '');

const CONDITION_ALIASES: Record<string, Condition> = {
  mint: 'mint',
  m: 'mint',
  mt: 'mint',
  nearmint: 'near_mint',
  nm: 'near_mint',
  nmm: 'near_mint',
  nearmintmint: 'near_mint',
  excellent: 'excellent',
  ex: 'excellent',
  'ex+': 'excellent',
  good: 'good',
  gd: 'good',
  vg: 'good',
  verygood: 'good',
  lightplayed: 'light_played',
  lightlyplayed: 'light_played',
  lp: 'light_played',
  sp: 'light_played',
  slightlyplayed: 'light_played',
  played: 'played',
  pl: 'played',
  moderatelyplayed: 'played',
  mp: 'played',
  heavilyplayed: 'played',
  hp: 'played',
  poor: 'poor',
  po: 'poor',
  damaged: 'poor',
  dmg: 'poor',
  dm: 'poor',
};

/** Normalises any common condition spelling (ManaBox, TCGplayer, Cardmarket, …) to ManaBox values. */
export function normalizeCondition(input: string | undefined | null): Condition {
  if (!input) return 'near_mint';
  return CONDITION_ALIASES[squash(input)] ?? 'near_mint';
}

const LANG_ALIASES: Record<string, string> = {
  en: 'en', eng: 'en', english: 'en',
  es: 'es', spa: 'es', spanish: 'es', espanol: 'es', sp: 'es',
  fr: 'fr', fra: 'fr', fre: 'fr', french: 'fr', francais: 'fr',
  de: 'de', deu: 'de', ger: 'de', german: 'de', deutsch: 'de',
  it: 'it', ita: 'it', italian: 'it', italiano: 'it',
  pt: 'pt', por: 'pt', portuguese: 'pt', portugues: 'pt', ptbr: 'pt',
  ja: 'ja', jp: 'ja', jpn: 'ja', japanese: 'ja',
  ko: 'ko', kr: 'ko', kor: 'ko', korean: 'ko',
  ru: 'ru', rus: 'ru', russian: 'ru',
  zhs: 'zhs', zhcn: 'zhs', zhhans: 'zhs', cs: 'zhs', chinesesimplified: 'zhs', simplifiedchinese: 'zhs', schinese: 'zhs', zh: 'zhs',
  zht: 'zht', zhtw: 'zht', zhhant: 'zht', ct: 'zht', chinesetraditional: 'zht', traditionalchinese: 'zht', tchinese: 'zht',
  he: 'he', hebrew: 'he',
  la: 'la', latin: 'la',
  grc: 'grc', ancientgreek: 'grc',
  ar: 'ar', arabic: 'ar',
  sa: 'sa', sanskrit: 'sa',
  ph: 'ph', phyrexian: 'ph',
};

/** Normalises a language code/name to a Scryfall language code. */
export function normalizeLang(input: string | undefined | null): string {
  if (!input) return 'en';
  return LANG_ALIASES[squash(input)] ?? 'en';
}

/** Scryfall language code → ManaBox CSV language value. */
export function toManaBoxLang(lang: string): string {
  if (lang === 'zhs') return 'zh_CN';
  if (lang === 'zht') return 'zh_TW';
  return lang || 'en';
}

export const LANG_LABELS: Record<string, string> = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese',
  ja: 'Japanese', ko: 'Korean', ru: 'Russian', zhs: 'Chinese (S)', zht: 'Chinese (T)',
  he: 'Hebrew', la: 'Latin', grc: 'Ancient Greek', ar: 'Arabic', sa: 'Sanskrit', ph: 'Phyrexian',
};

/** Normalises ManaBox/other finish values ("normal", "foil", "etched", "true", "Yes", "Foil Etched"…). */
export function normalizeFinish(input: string | undefined | null): Finish {
  if (!input) return 'nonfoil';
  const s = input.toLowerCase().trim();
  if (s.includes('etched')) return 'etched';
  if (s === 'true' || s === 'yes' || s === 'y' || s === '1' || s === 'f') return 'foil';
  if (/\bnon[- ]?foil\b/.test(s) || s === 'normal' || s === 'false' || s === 'no' || s === 'n' || s === '0') return 'nonfoil';
  if (s.includes('foil')) return 'foil';
  return 'nonfoil';
}

export function toManaBoxFinish(f: Finish): string {
  return f === 'nonfoil' ? 'normal' : f;
}

export function parseBool(input: string | undefined | null): boolean {
  if (!input) return false;
  return /^(true|yes|y|1|x)$/i.test(input.trim());
}

export function parsePrice(input: string | undefined | null): number | null {
  if (input === undefined || input === null) return null;
  const cleaned = String(input).replace(/[^0-9.,-]/g, '');
  if (!cleaned) return null;
  // "1.234,56" (EU) vs "1,234.56" (US) vs "12,5"
  let s = cleaned;
  if (s.includes(',') && s.includes('.')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    s = /,\d{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/** Lower-cased, accent-free, punctuation-light key used to compare card names. */
export function nameKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
