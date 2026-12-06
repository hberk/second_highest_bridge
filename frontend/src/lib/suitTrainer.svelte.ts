// Suit play's state: which puzzle you are on at each level, the play in
// progress, and your results, kept in the browser (shb-suit-v1).
import puzzles from '../../../data/suit_puzzles.json';
import { SuitPlay, drawLayout, type SuitPuzzle } from './suitPlay';
import type { DSeat } from './engine/suitCombos';

export type Level = SuitPuzzle['level'];
export const LEVELS: Level[] = ['easy', 'medium', 'hard'];
export const ALL_PUZZLES = puzzles as SuitPuzzle[];
const KEY = 'shb-suit-v1';

interface Saved {
  level: Level;
  /** The next puzzle at each level, counted from 0. */
  at: Record<Level, number>;
  /** Your line's chance over the best, per puzzle id, latest try. */
  results: Record<string, number>;
}

export class SuitTrainer {
  level = $state<Level>('easy');
  at = $state<Record<Level, number>>({ easy: 0, medium: 0, hard: 0 });
  results = $state<Record<string, number>>({});
  play = $state.raw<SuitPlay | null>(null);
  /** Bumped after every card, since SuitPlay changes in place. */
  version = $state(0);
  loading = $state(false);
  /** Called once a puzzle is played out (App.svelte shares it on the live site). */
  onFinish: ((play: SuitPlay) => void) | null = null;

  constructor(private storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage,
    private random: () => number = Math.random) {
    try {
      const raw = this.storage?.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw) as Saved;
        if (LEVELS.includes(s.level)) this.level = s.level;
        this.at = { ...this.at, ...s.at };
        this.results = s.results ?? {};
      }
    } catch { /* a damaged save starts afresh */ }
  }

  puzzlesAt(level: Level): SuitPuzzle[] {
    return ALL_PUZZLES.filter((p) => p.level === level);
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
      this.storage?.setItem(KEY, JSON.stringify({ level: this.level, at: this.at, results: this.results }));
    } catch { /* storage full or off: play on */ }
  }

  /** Deal the current puzzle afresh. `now` solves at once (tests); the app
   *  lets the screen say it is working first. */
  start(now = false) {
    this.loading = true;
    this.play = null;
    const go = () => {
      this.play = new SuitPlay(this.puzzle, (sol) => drawLayout(sol, this.random));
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
    if (p.done) {
      this.results = { ...this.results, [p.puzzle.id]: p.kept };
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
