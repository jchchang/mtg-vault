export type Finish = 'nonfoil' | 'foil' | 'etched';
export type Board = 'main' | 'commander' | 'side' | 'maybe';
/** Mirrors ManaBox "Binder Type": binders count toward the collection, lists don't, decks are decks. */
export type ListType = 'binder' | 'list' | 'deck';
/** ManaBox condition values (exported/imported verbatim). */
export type Condition = 'mint' | 'near_mint' | 'excellent' | 'good' | 'light_played' | 'played' | 'poor';

export const CONDITIONS: { value: Condition; label: string; short: string }[] = [
  { value: 'mint', label: 'Mint', short: 'M' },
  { value: 'near_mint', label: 'Near Mint', short: 'NM' },
  { value: 'excellent', label: 'Excellent', short: 'EX' },
  { value: 'good', label: 'Good', short: 'GD' },
  { value: 'light_played', label: 'Light Played', short: 'LP' },
  { value: 'played', label: 'Played', short: 'PL' },
  { value: 'poor', label: 'Poor', short: 'PO' },
];

export const BOARDS: { value: Board; label: string }[] = [
  { value: 'commander', label: 'Commander' },
  { value: 'main', label: 'Main' },
  { value: 'side', label: 'Sideboard' },
  { value: 'maybe', label: 'Maybe' },
];

export const FORMATS: { value: string; label: string }[] = [
  { value: 'commander', label: 'Commander' },
  { value: 'standard', label: 'Standard' },
  { value: 'pioneer', label: 'Pioneer' },
  { value: 'modern', label: 'Modern' },
  { value: 'legacy', label: 'Legacy' },
  { value: 'vintage', label: 'Vintage' },
  { value: 'pauper', label: 'Pauper' },
  { value: 'brawl', label: 'Brawl' },
  { value: 'standardbrawl', label: 'Standard Brawl' },
  { value: 'oathbreaker', label: 'Oathbreaker' },
  { value: 'none', label: 'Casual / Other' },
];

/** Light snapshot of a Scryfall card stored with each entry (display, sorting, pricing, offline). */
export interface CardSnap {
  type: string;
  mana: string;
  cmc: number;
  colors: string[];
  ci: string[];
  rarity: string;
  tcg?: number | null;
  tcgE?: number | null;
  usd?: number | null;
  usdF?: number | null;
  usdE?: number | null;
  eur?: number | null;
  eurF?: number | null;
  img?: string | null;
  art?: string | null;
  dfc?: boolean;
  gc?: boolean;
  gcc?: string | null;
  legal?: string | null;
  layout?: string;
  pt?: string | null;
  /** special finish tag ("surgefoil"; null = plain); missing on cards saved before December 30, 2026 (see treatments.ts) */
  ft?: string | null;
}

export interface Entry {
  id: string;
  /** owning list id */
  l: string;
  sid: string;
  oid: string;
  name: string;
  set: string;
  setName: string;
  cn: string;
  lang: string;
  finish: Finish;
  qty: number;
  board: Board;
  cond: Condition;
  price?: number | null;
  cur?: string | null;
  proxy?: boolean;
  altered?: boolean;
  misprint?: boolean;
  signed?: boolean;
  addedAt: number;
  updatedAt: number;
  c: CardSnap;
}

export interface CardList {
  id: string;
  name: string;
  type: ListType;
  format?: string | null;
  targetBracket?: number | null;
  color?: string | null;
  coverSid?: string | null;
  coverArt?: string | null;
  description?: string;
  createdAt: number;
  updatedAt: number;
  /** bracket-check items (card names or combo ids) the user marked as "not counting" */
  ignored?: string[];
}

export interface ScryfallFace {
  name: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  colors?: string[];
  power?: string;
  toughness?: string;
  loyalty?: string;
  defense?: string;
  flavor_text?: string;
  image_uris?: Record<string, string>;
  color_indicator?: string[];
}

export interface ScryfallCard {
  id: string;
  oracle_id?: string;
  name: string;
  lang: string;
  layout: string;
  set: string;
  set_name: string;
  set_type?: string;
  collector_number: string;
  released_at?: string;
  rarity: string;
  mana_cost?: string;
  cmc?: number;
  type_line?: string;
  oracle_text?: string;
  power?: string;
  toughness?: string;
  loyalty?: string;
  colors?: string[];
  color_identity: string[];
  keywords?: string[];
  legalities: Record<string, string>;
  game_changer?: boolean;
  game_changer_category?: string | null;
  finishes?: string[];
  prices?: Record<string, string | null>;
  tcgplayer_id?: number;
  tcgplayer_etched_id?: number;
  cardmarket_id?: number;
  image_uris?: Record<string, string>;
  card_faces?: ScryfallFace[];
  rulings_uri?: string;
  prints_search_uri?: string;
  scryfall_uri?: string;
  purchase_uris?: Record<string, string>;
  edhrec_rank?: number;
  artist?: string;
  flavor_text?: string;
  promo?: boolean;
  full_art?: boolean;
  frame_effects?: string[];
  border_color?: string;
  digital?: boolean;
  produced_mana?: string[];
  all_parts?: { id: string; component: string; name: string; type_line: string }[];
  promo_types?: string[];
  variation?: boolean;
}
