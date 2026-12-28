// Suit play's state: which puzzle you are on at each level, the play in
// progress, and your results, kept in the browser (shb-suit-v1). Buy it or
// belt it has its own puzzles (the highest card wins) and its own save
// (shb-suit-belt-v1), so the two games' progress never mixes.
import puzzles from '../../../data/suit_puzzles.json';
import beltPuzzles from '../../../data/belt_suit_puzzles.json';
import { SuitPlay, drawLayout, type SuitPuzzle } from './suitPlay';
import type { DSeat } from './engine/suitCombos';
import { BELT, BELTED, SECOND_HIGHEST, type Ruleset } from './engine/rulesets';
import { browserStorage } from './saves';

export type Level = SuitPuzzle['level'];
export const LEVELS: Level[] = ['easy', 'medium', 'hard'];
export const ALL_PUZZLES = puzzles as SuitPuzzle[];
export const BELT_PUZZLES = beltPuzzles as SuitPuzzle[];
// Second highest, belted plays second highest's puzzles, from its trainer: the
// key is only there to keep the map whole.
const KEYS: Record<Ruleset, string> = { [SECOND_HIGHEST]: 'shb-suit-v1', [BELT]: 'shb-suit-belt-v1',
  [BELTED]: 'shb-suit-v1' };

interface Saved {
  level: Level;
  /** The next puzzle at each level, counted from 0. */
  at: Record<Level, number>;
  /** Your line's chance over the best, per puzzle id, latest try. */
  results: Record<string, number>;
  /** Every puzzle played out, oldest first, to look at again. */
  tries?: SuitTry[];
}

/** A puzzle played out: the layout the defenders held and your cards, which
 *  replay the play exactly (the defenders' cards follow from them). */
export interface SuitTry {
  id: number;
  layout: number;
  plays: [DSeat, number][];
  kept: number;
}

/** At most this many tries are kept, the oldest dropped first. */
export const MAX_TRIES = 500;

const isTry = (v: unknown): v is SuitTry => {
  const t = v as SuitTry;
  return typeof t === 'object' && t !== null && Number.isInteger(t.id) && Number.isInteger(t.layout)
    && Number.isFinite(t.kept) && Array.isArray(t.plays)
    && t.plays.every((x) => Array.isArray(x) && (x[0] === 'N' || x[0] === 'S') && Number.isInteger(x[1]));
};

export class SuitTrainer {
  level = $state<Level>('easy');
  at = $state<Record<Level, number>>({ easy: 0, medium: 0, hard: 0 });
  results = $state<Record<string, number>>({});
  tries = $state.raw<SuitTry[]>([]);
  /** A try from the history, replayed for a look. */
  viewing = $state.raw<SuitPlay | null>(null);
  /** Your cards in the play now, to save with its try. */
  private plays: [DSeat, number][] = [];
  play = $state.raw<SuitPlay | null>(null);
  /** Bumped after every card, since SuitPlay changes in place. */
  version = $state(0);
  loading = $state(false);
  /** Called once a puzzle is played out (App.svelte shares it on the live site). */
  onFinish: ((play: SuitPlay) => void) | null = null;

  /** This game's puzzles. */
  readonly puzzles: SuitPuzzle[];
  private readonly key: string;

  constructor(private storage: Storage | null = browserStorage(),
    private random: () => number = Math.random, readonly ruleset: Ruleset = SECOND_HIGHEST) {
    this.puzzles = ruleset === BELT ? BELT_PUZZLES : ALL_PUZZLES;
    this.key = KEYS[ruleset];
    try {
      const raw = this.storage?.getItem(this.key);
      if (raw) {
        const s = JSON.parse(raw) as Saved;
        if (LEVELS.includes(s.level)) this.level = s.level;
        this.at = { ...this.at, ...s.at };
        this.results = s.results ?? {};
        this.tries = Array.isArray(s.tries) ? s.tries.filter(isTry) : [];
      }
    } catch { /* a damaged save starts afresh */ }
  }

  puzzlesAt(level: Level): SuitPuzzle[] {
    return this.puzzles.filter((p) => p.level === level);
  }

  get puzzle(): SuitPuzzle {
    const list = this.puzzlesAt(this.level);
    return list[this.at[this.level] % list.length];
  }

  /** The puzzle's number within its level, from 1. */
  get number(): number {
    return (this.at[this.level] % this.puzzlesAt(this.level).length) + 1;
  }

  private save() {
    try {
      this.storage?.setItem(this.key, JSON.stringify({ level: this.level, at: this.at, results: this.results, tries: this.tries }));
    } catch { /* storage full or off: play on */ }
  }

  /** Deal the current puzzle afresh. `now` solves at once (tests); the app
   *  lets the screen say it is working first. */
  start(now = false) {
    this.loading = true;
    this.play = null;
    this.plays = [];
    const go = () => {
      this.play = new SuitPlay(this.puzzle, (sol) => drawLayout(sol, this.random), this.ruleset);
      this.loading = false;
      this.version++;
    };
    if (now) go(); else setTimeout(go, 30);
  }

  setLevel(level: Level, now = false) {
    this.level = level;
    this.save();
    this.start(now);
  }

  playCard(seat: DSeat, card: number) {
    const p = this.play;
    if (!p) return;
    p.play(seat, card);
    this.plays.push([seat, card]);
    if (p.done) {
      this.results = { ...this.results, [p.puzzle.id]: p.kept };
      this.tries = [...this.tries, { id: p.puzzle.id, layout: p.layout, plays: this.plays, kept: p.kept }].slice(-MAX_TRIES);
      this.save();
      this.onFinish?.(p);
    }
    this.version++;
  }

  next(now = false) {
    this.at = { ...this.at, [this.level]: this.at[this.level] + 1 };
    this.save();
    this.start(now);
  }

  /** The puzzle a try was on, and its number within its level (from 1). */
  puzzleOf(t: SuitTry): { puzzle: SuitPuzzle; number: number } | null {
    const puzzle = this.puzzles.find((p) => p.id === t.id);
    return puzzle ? { puzzle, number: this.puzzlesAt(puzzle.level).indexOf(puzzle) + 1 } : null;
  }

  /** Replay try `index` for a look (null closes it). False if it no longer replays. */
  open(index: number | null): boolean {
    const t = index === null ? undefined : this.tries[index];
    const found = t && this.puzzleOf(t);
    if (!t || !found) { this.viewing = null; return false; }
    try {
      const p = new SuitPlay(found.puzzle, t.layout, this.ruleset);
      for (const [seat, card] of t.plays) p.play(seat, card);
      this.viewing = p.done ? p : null;
    } catch {
      this.viewing = null;
    }
    return this.viewing !== null;
  }

  /** Puzzles tried at a level, and how many you played the best line on. */
  record(level: Level): { tried: number; best: number } {
    let tried = 0, best = 0;
    for (const p of this.puzzlesAt(level)) {
      const r = this.results[p.id];
      if (r === undefined) continue;
      tried++;
      if (r >= 1 - 1e-9) best++;
    }
    return { tried, best };
  }
}
