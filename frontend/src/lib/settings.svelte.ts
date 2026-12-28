// Display preferences, remembered per browser. Storage can be unavailable
// (private windows, blocked site data), so every access is guarded and the
// defaults stand in.

export type DeckName = 'four' | 'classic';

// Ink per suit, per deck. Every value clears
// WCAG AA against the surface it is drawn on.
export const DECKS: Record<DeckName, Record<'face' | 'dim' | 'lt', Record<string, string>>> = {
  classic: {
    face: { S: '#101820', H: '#c8102e', D: '#c8102e', C: '#101820' },
    dim: { S: '#101820', H: '#8c0a20', D: '#8c0a20', C: '#101820' },
    lt: { S: '#dbe3ea', H: '#ff8d9c', D: '#ff8d9c', C: '#dbe3ea' },
  },
  four: {
    face: { S: '#101820', H: '#c8102e', D: '#c2410c', C: '#0b6e35' },
    dim: { S: '#101820', H: '#8c0a20', D: '#7a2606', C: '#084d25' },
    lt: { S: '#dbe3ea', H: '#ff8d9c', D: '#ffb073', C: '#6fd69b' },
  },
};

export const DECK_LABELS: Record<DeckName, string> = {
  four: 'Four-colour deck',
  classic: 'Classic two-colour deck',
};

export const DECK_HELP: Record<DeckName, string> = {
  four: 'Spades black, hearts red, diamonds orange, clubs green.',
  classic: 'Spades and clubs black, hearts and diamonds red.',
};

const KEY = 'shb-settings';

/** The game picked on Home (engine/rulesets.ts ids). */
export type GameName = 'second_highest' | 'belt' | 'second_highest_belt';

interface Stored {
  deck: DeckName;
  trumpFirst: boolean;
  showStrength: boolean;
  autoPlay: boolean;
  fastPlay: boolean;
  alwaysNext: boolean;
  shareResults: boolean;
  shareNoticeSeen: boolean;
  wasmNoticeSeen: boolean;
  game: GameName;
}

function load(): Partial<Stored> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    // Anything but an object (null, a number) is a damaged save: defaults.
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

class Settings {
  deck = $state<DeckName>('four');
  trumpFirst = $state(false);
  showStrength = $state(true);
  /** Play a card for you when it's the only legal one. */
  autoPlay = $state(false);
  /** Move on to the next trick by itself after a short pause. */
  fastPlay = $state(false);
  /** Show "Next trick" after every trick, also one you won and lead to:
   *  everyone at the table sees the trick is over. */
  alwaysNext = $state(true);
  /** Send each finished board, anonymously, to help improve the robots
   *  (share.ts, docs/SHARED_BOARDS.md). On unless turned off. */
  shareResults = $state(true);
  /** The home screen's one-line notice about sharing has been closed. */
  shareNoticeSeen = $state(false);
  /** Home's notice that WebAssembly is off has been closed (U12). */
  wasmNoticeSeen = $state(false);
  /** The game picked on Home: Play deals its next board under these rules. */
  game = $state<GameName>('second_highest');

  constructor() {
    const s = load();
    if (s.deck === 'four' || s.deck === 'classic') this.deck = s.deck;
    if (typeof s.trumpFirst === 'boolean') this.trumpFirst = s.trumpFirst;
    if (typeof s.showStrength === 'boolean') this.showStrength = s.showStrength;
    if (typeof s.autoPlay === 'boolean') this.autoPlay = s.autoPlay;
    if (typeof s.fastPlay === 'boolean') this.fastPlay = s.fastPlay;
    if (typeof s.alwaysNext === 'boolean') this.alwaysNext = s.alwaysNext;
    if (typeof s.shareResults === 'boolean') this.shareResults = s.shareResults;
    if (typeof s.shareNoticeSeen === 'boolean') this.shareNoticeSeen = s.shareNoticeSeen;
    if (typeof s.wasmNoticeSeen === 'boolean') this.wasmNoticeSeen = s.wasmNoticeSeen;
    if (s.game === 'second_highest' || s.game === 'belt' || s.game === 'second_highest_belt') this.game = s.game;
  }

  save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        deck: this.deck, trumpFirst: this.trumpFirst,
        showStrength: this.showStrength,
        autoPlay: this.autoPlay, fastPlay: this.fastPlay,
        alwaysNext: this.alwaysNext,
        shareResults: this.shareResults, shareNoticeSeen: this.shareNoticeSeen,
        wasmNoticeSeen: this.wasmNoticeSeen,
        game: this.game,
      }));
    } catch {
      // Not remembered; the page still works.
    }
  }

  /** Re-point the --suit-* custom properties at the chosen deck. */
  applyDeck(): void {
    const d = DECKS[this.deck];
    const style = document.documentElement.style;
    for (const s of ['S', 'H', 'D', 'C']) {
      const k = s.toLowerCase();
      style.setProperty(`--suit-${k}`, d.face[s]);
      style.setProperty(`--suit-${k}-dim`, d.dim[s]);
      style.setProperty(`--suit-${k}-lt`, d.lt[s]);
    }
  }
}

export const settings = new Settings();
