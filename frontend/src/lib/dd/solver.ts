// The double dummy solver (research/solver-rs, compiled to WebAssembly by
// `npm run wasm`) for one played board. Runs anywhere WebAssembly does: the
// History replayer's worker, and Node in dd.test.ts.
import { highestWins } from '../engine/rulesets';
import { RANKS, SUITS, type Card, type Seat, type Strain } from '../engine/card';

const SEATS: readonly Seat[] = ['North', 'East', 'South', 'West'];

/** Table slots per board, 32 bytes each and allocated when a board loads:
 *  about 70 MB of WebAssembly memory, which a phone can spare. A full table
 *  loses entries, which costs time, never a value. */
export const TABLE_LIMIT = 2_097_152;

/** Some cards as two words, low 32 bits then high 20. */
function cardWords(cards: Card[]): [number, number] {
  let lo = 0, hi = 0;
  for (const c of cards) {
    const i = index(c);
    if (i < 32) lo |= 1 << i; else hi |= 1 << (i - 32);
  }
  return [lo >>> 0, hi >>> 0];
}

const handWords = (hands: Record<Seat, Card[]>): number[] => SEATS.flatMap((seat) => cardWords(hands[seat]));

interface Exports {
  memory: WebAssembly.Memory;
  input(words: number): number;
  output(): number;
  load(): number;
  analyse(i: number): number;
  value(leader: number, guess: number): number;
  best_cards(): number;
  table_entries(): number;
  unload(): void;
}

export interface PlayedBoard {
  hands: Record<Seat, Card[]>;
  leader: Seat;
  strain: Strain;
  /** Every card played, in order. A claimed board stops early. */
  plays: Card[];
  /** bridge/rulesets: under BELT the highest card wins. Absent: second highest. */
  ruleset?: string | null;
}

/** Set in the trump word for BELT's rule (wasm/src/lib.rs HIGHEST_FLAG). */
const HIGHEST_FLAG = 0x100;

const index = (c: Card): number => 13 * SUITS.indexOf(c.suit) + RANKS.indexOf(c.rank);
const fromIndex = (i: number): string => `${RANKS[i % 13]}${SUITS[Math.floor(i / 13)]}`;

export class DdSolver {
  private x: Exports;

  constructor(instance: WebAssembly.Instance) {
    this.x = instance.exports as unknown as Exports;
  }

  static async fromBytes(bytes: BufferSource): Promise<DdSolver> {
    return new DdSolver(await WebAssembly.instantiate(await WebAssembly.compile(bytes), {}));
  }

  /** Load a board. Throws, naming the problem, on one the solver can't read. */
  load(board: PlayedBoard, limit = TABLE_LIMIT): void {
    const trump = board.strain === 'NT' ? 4 : SUITS.indexOf(board.strain);
    const words = [SEATS.indexOf(board.leader), trump | (highestWins(board.ruleset) ? HIGHEST_FLAG : 0),
      limit, board.plays.length];
    words.push(...handWords(board.hands));
    words.push(...board.plays.map(index));
    const ptr = this.x.input(words.length);
    new Uint32Array(this.x.memory.buffer, ptr, words.length).set(words);
    const status = this.x.load();
    if (status === -1) throw new Error('double dummy: malformed board');
    if (status === -2) throw new Error('double dummy: the hands overlap or differ in size');
    if (status <= -100) throw new Error(`double dummy: play ${status * -1 - 100 + 1} is not legal`);
  }

  /** Each legal card before play `i` (0-based), keyed like "10H", with N/S's
   *  tricks for the rest of the hand after it, both sides perfect. */
  analyse(i: number): Map<string, number> {
    const n = this.x.analyse(i);
    if (n < 0) throw new Error(`double dummy: no play ${i} on the loaded board`);
    const out = new Uint32Array(this.x.memory.buffer, this.x.output(), 2 * n);
    const values = new Map<string, number>();
    for (let k = 0; k < n; k++) values.set(fromIndex(out[2 * k]), out[2 * k + 1]);
    return values;
  }

  /** The robots' sampled search: the cards of `legal` that tie for the most
   *  tricks for the side to act, summed over `layouts` (each seat's cards
   *  before this trick), keyed like "10H". What adding up `analyse` over the
   *  layouts gives, without solving the cards that fall behind. The loaded
   *  board is left alone; the table is kept for the next decision. */
  bestCards(layouts: Record<Seat, Card[]>[], trick: Card[], leader: Seat, strain: Strain, legal: Card[],
    ruleset: string | null = null, limit = TABLE_LIMIT): Set<string> {
    const trump = strain === 'NT' ? 4 : SUITS.indexOf(strain);
    const words = [SEATS.indexOf(leader), trump | (highestWins(ruleset) ? HIGHEST_FLAG : 0),
      limit, trick.length, layouts.length, ...cardWords(legal), ...trick.map(index)];
    for (const hands of layouts) words.push(...handWords(hands));
    const ptr = this.x.input(words.length);
    new Uint32Array(this.x.memory.buffer, ptr, words.length).set(words);
    const n = this.x.best_cards();
    if (n < 1) throw new Error(`double dummy: the layouts can't be read (${n})`);
    return new Set([...new Uint32Array(this.x.memory.buffer, this.x.output(), n)].map(fromIndex));
  }

  /** N/S's tricks for the whole loaded deal, `leader` on lead to the first
   *  trick (the loaded leader and plays don't matter). `guess` only orders
   *  the search; the previous declarer's answer makes a good one. */
  value(leader: Seat, guess = 7): number {
    const v = this.x.value(SEATS.indexOf(leader), guess);
    if (v < 0) throw new Error('double dummy: no board loaded');
    return v;
  }

  tableEntries(): number {
    return this.x.table_entries();
  }

  unload(): void {
    this.x.unload();
  }
}
