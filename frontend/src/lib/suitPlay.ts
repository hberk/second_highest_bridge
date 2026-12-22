// Suit play: one puzzle played out card by card. You play North and South;
// the defenders hold one layout, drawn by its chance, and play their best
// against the best line from wherever you are. Every card you choose is
// graded by the solver (engine/suitCombos.ts): the chance of making the
// target after it, against the best chance at that point.
import {
  ORDER, Search, Solution, rankName, ranks, winner,
  type DSeat, type DefendProv, type Front, type PSeat, type Play, type Trick,
} from './engine/suitCombos';
import type { Ruleset } from './engine/rulesets';

export interface SuitPuzzle {
  id: number; north: string; south: string; target: number;
  chance: number; difficulty: number; level: 'easy' | 'medium' | 'hard';
}

export interface Step {
  seat: DSeat;
  card: number;
  lead: boolean;
  /** Chance of the target after your card, and the best there was: both given what you had seen. */
  chance: number;
  best: number;
  /** The cards that kept the best chance, from either hand on a lead. */
  bestCards: [DSeat, number][];
}

/** Draw a layout by its chance: random() in [0, 1). */
export function drawLayout(sol: Solution, random: () => number): number {
  let x = random(), i = 0;
  for (; i < sol.splits.length - 1; i++) {
    x -= sol.splits[i][2];
    if (x < 0) break;
  }
  return i;
}

export class SuitPlay {
  readonly sol: Solution;
  readonly layout: number;
  north: number;
  south: number;
  private pe = 0;
  private pw = 0;
  private live: bigint;
  won = 0;
  /** The trick in progress, leader first. */
  trick: Play[] = [];
  tricks: Trick[] = [];
  steps: Step[] = [];

  /** `ruleset`: Belt's puzzles are played and graded with the highest card winning. */
  constructor(readonly puzzle: SuitPuzzle, layout: number | ((sol: Solution) => number), ruleset?: Ruleset | null) {
    this.sol = new Solution(parseMask(puzzle.north), parseMask(puzzle.south), puzzle.target, ruleset);
    this.layout = typeof layout === 'number' ? layout : layout(this.sol);
    this.north = this.sol.north;
    this.south = this.sol.south;
    this.live = this.sol.live;
    this.defend();
  }

  get east(): number { return this.sol.splits[this.layout][0]; }
  get west(): number { return this.sol.splits[this.layout][1]; }
  get done(): boolean { return this.trick.length === 0 && !this.north && !this.south; }
  get made(): boolean { return this.won >= this.puzzle.target; }

  private get order(): readonly PSeat[] | null {
    return this.trick.length ? ORDER[this.trick[0][0] as DSeat] : null;
  }

  /** Whose card it is: 'lead' (either hand), a declarer hand, or null when the play is over. */
  get turn(): 'lead' | DSeat | null {
    if (this.done) return null;
    const o = this.order;
    return o ? (o[this.trick.length] as DSeat) : 'lead';
  }

  /** The cards you may play now, by hand. */
  playable(): { N: number[]; S: number[] } {
    const t = this.turn;
    if (t === null) return { N: [], S: [] };
    if (t === 'lead') return { N: ranks(this.north), S: ranks(this.south) };
    return { N: t === 'N' ? ranks(this.north) : [], S: t === 'S' ? ranks(this.south) : [] };
  }

  /** The position now: the best chance, the chance after each card, the cards that keep the best. */
  assess(): { best: number; live: number; chanceOf: (seat: DSeat, card: number) => number; bestCards: [DSeat, number][]; choices: number } | null {
    if (!this.turn) return null;
    const s = this.sol.search;
    const value = (f: Front) => s.weight(s.best(f));
    let front: Front;
    let choices: [DSeat, number, Front][];
    if (!this.trick.length) {
      front = s.lead(this.north, this.south, this.pe, this.pw, this.won, this.live);
      choices = s.leadChoices(this.north, this.south, this.pe, this.pw, this.won, this.live);
    } else {
      const order = this.order!;
      const seat = this.turn as DSeat;
      front = s.play(order, this.trick.length, this.trick, this.north, this.south, this.pe, this.pw, this.won, this.live);
      choices = s.followChoices(order, this.trick.length, this.trick, this.north, this.south, this.pe, this.pw, this.won, this.live)
        .map(([r, f]) => [seat, r, f]);
    }
    const best = value(front);
    const repsOf = (h: DSeat) => choices.filter(([x]) => x === h).map(([, r]) => r);
    const chanceOf = (seat: DSeat, card: number) => {
      const rep = repOf(card, repsOf(seat));
      return value(choices.find(([x, r]) => x === seat && r === rep)![2]);
    };
    const bestCards: [DSeat, number][] = [];
    for (const h of ['N', 'S'] as DSeat[]) {
      const run = runsOf(h === 'N' ? this.north : this.south, repsOf(h));
      for (const [x, r, f] of choices) {
        if (x === h && value(f) >= best - 1e-12) for (const c of run.get(r)!) bestCards.push([h, c]);
      }
    }
    bestCards.sort((a, b) => (a[0] === b[0] ? b[1] - a[1] : a[0] === 'N' ? -1 : 1));
    return { best, live: s.weight(this.live), chanceOf, bestCards, choices: choices.length };
  }

  /** You play a card from North or South. */
  play(seat: DSeat, card: number): void {
    const a = this.assess()!;
    if (a.choices > 1 && a.best > 0) {
      this.steps.push({ seat, card, lead: !this.trick.length, chance: a.chanceOf(seat, card) / a.live,
        best: a.best / a.live, bestCards: a.bestCards });
    }
    this.trick.push([seat, card]);
    [this.north, this.south] = Search.take(seat, card, this.north, this.south);
    this.defend();
  }

  /** The defenders and a void declarer hand play until it is your card. */
  private defend(): void {
    const s = this.sol.search;
    for (;;) {
      if (this.trick.length === 4) {
        const w = winner(this.trick, this.sol.search.highest);
        if (w === 'N' || w === 'S') this.won++;
        this.tricks.push({ plays: this.trick, winner: w });
        this.trick = [];
      }
      if (!this.trick.length) return;
      const order = this.order!;
      const who = order[this.trick.length];
      if (who === 'N' || who === 'S') {
        if ((who === 'N' ? this.north : this.south) !== 0) return;
        this.trick.push([who, null]);
        continue;
      }
      const front = s.play(order, this.trick.length, this.trick, this.north, this.south, this.pe, this.pw, this.won, this.live);
      const prov = front.get(s.best(front)) as DefendProv;
      const held = s.held(this.layout, who, this.pe, this.pw);
      const bit = 1n << BigInt(this.layout);
      const mine = prov.filter(([c]) => (c === null && held === 0) || (c !== null && (held >> c & 1)));
      const beat = mine.filter(([, v]) => !(v & bit));
      const [r] = (beat.length ? beat : mine)[0];
      this.live = s.options(who, this.pe, this.pw, this.live).get(r) as bigint;
      const b = r === null ? 0 : 1 << r;
      if (who === 'E') this.pe |= b; else this.pw |= b;
      this.trick.push([who, r]);
    }
  }

  /** Your line's chance: the best chance, scaled by what each card kept of it. */
  get yourChance(): number {
    let c = this.sol.value;
    for (const st of this.steps) c *= st.best > 0 ? st.chance / st.best : 1;
    return c;
  }

  /** The share of the best line's chance your cards kept: 1 is the best line. */
  get kept(): number {
    return this.sol.value > 0 ? this.yourChance / this.sol.value : 1;
  }

  /** The best line against this layout, the defenders playing their best. */
  bestLine(): Trick[] {
    return this.sol.line(this.layout);
  }

  /** The best line by split, West's length first: [west, east, chance, chance made]. */
  splits(): { west: number; east: number; chance: number; made: number }[] {
    const by = new Map<string, { west: number; east: number; chance: number; made: number }>();
    this.sol.splits.forEach(([e, w, p], i) => {
      const a = popcount(w), b = popcount(e);
      const key = `${Math.max(a, b)}-${Math.min(a, b)}`;
      const row = by.get(key) ?? { west: Math.max(a, b), east: Math.min(a, b), chance: 0, made: 0 };
      row.chance += p;
      if (this.sol.perLayout[i]) row.made += p;
      by.set(key, row);
    });
    return [...by.values()].sort((x, y) => y.chance - x.chance);
  }
}

function parseMask(text: string): number {
  let out = 0;
  for (const ch of text) out |= 1 << '23456789TJQKA'.indexOf(ch);
  return out;
}

function popcount(x: number): number {
  let c = 0;
  while (x) { c += x & 1; x >>>= 1; }
  return c;
}

/** The solver's card for a run of equals: the highest representative at or below `card`. */
function repOf(card: number, reps: number[]): number {
  let rep = reps[0];
  for (const r of reps) if (r <= card) rep = r;
  return rep;
}

/** Each representative card with the cards of its run, in hand. */
function runsOf(hand: number, reps: number[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const r of ranks(hand)) {
    const rep = repOf(r, reps);
    out.set(rep, [...(out.get(rep) ?? []), r]);
  }
  return out;
}

export const cardName = (r: number): string => rankName(r);
