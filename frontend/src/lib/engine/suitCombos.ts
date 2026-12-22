// Port of bridge/suit_combos.py: the best line for one suit under either
// game's rules (second highest, or Belt's highest card). Held to the Python by suitCombos.test.ts against
// fixtures from tests/fixtures/export_ts_fixtures.py, exact equality, floats
// included. Ranks are 0 (the 2) to 12 (the ace); hands are rank bitmasks.
// Layout sets reach 128 layouts, so they are BigInts.

import { checkRuleset, highestWins, type Ruleset } from './rulesets';

export type DSeat = 'N' | 'S';
export type PSeat = 'N' | 'E' | 'S' | 'W';
export type Play = [PSeat, number | null];

export const RANK_TEXT = '23456789TJQKA';
export const ORDER: Record<DSeat, readonly PSeat[]> = { N: ['N', 'E', 'S', 'W'], S: ['S', 'W', 'N', 'E'] };
const ALL = (1 << 13) - 1;
export const WIDTH = 256;

export function parseHolding(text: string): number {
  let out = 0;
  for (const ch of text.toUpperCase().replace(/10/g, 'T')) {
    if (ch === '-') continue;
    out |= 1 << RANK_TEXT.indexOf(ch);
  }
  return out;
}

export function ranks(mask: number, highFirst = false): number[] {
  const out: number[] = [];
  for (let r = 0; r < 13; r++) if (mask >> r & 1) out.push(r);
  return highFirst ? out.reverse() : out;
}

/** A rank as the app shows it: '10' for the ten. */
export const rankName = (r: number): string => (r === 8 ? '10' : RANK_TEXT[r]);
export const holdingText = (mask: number): string => ranks(mask, true).map(rankName).join('') || '-';

/** Who takes a trick of one suit; `highest`: the highest card wins (Belt), else the second highest. */
export function winner(plays: readonly Play[], highest = false): PSeat {
  const suit = plays.filter(([, r]) => r !== null).map(([s, r]) => [r as number, s] as const);
  suit.sort((a, b) => b[0] - a[0]);
  return suit[highest ? 0 : Math.min(1, suit.length - 1)][1];
}

function popcount(x: number): number {
  let c = 0;
  while (x) { c += x & 1; x >>>= 1; }
  return c;
}

function popcountBig(x: bigint): number {
  let c = 0;
  while (x) { if (x & 1n) c++; x >>= 1n; }
  return c;
}

function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}

export type Layout = [east: number, west: number, chance: number];

export function layouts(north: number, south: number): Layout[] {
  const out = ALL & ~north & ~south;
  const cards = ranks(out);
  const m = cards.length;
  const res: Layout[] = [];
  for (let sub = 0; sub < 1 << m; sub++) {
    let east = 0;
    cards.forEach((r, j) => { if (sub >> j & 1) east |= 1 << r; });
    const k = popcount(east);
    res.push([east, out & ~east, comb(26 - m, 13 - k) / comb(26, 13)]);
  }
  return res;
}

/** A front: layout set -> how it was built. Map keeps insertion order, as Python's dict. */
export type Front = Map<bigint, any>;
export type LeadProv = [DSeat, number, bigint] | null;
export type FollowProv = [number | null, bigint];
export type DefendProv = [number | null, bigint][];

export class Search {
  readonly out: number;
  readonly splits: Layout[];
  private memo = new Map<string, Front>();
  private weights = new Map<bigint, number>();
  exact = true;
  readonly ruleset: Ruleset;
  readonly highest: boolean;

  constructor(readonly north: number, readonly south: number, readonly target: number, splits?: Layout[],
    ruleset?: Ruleset | null) {
    this.ruleset = checkRuleset(ruleset);
    this.highest = highestWins(this.ruleset);
    this.out = ALL & ~north & ~south;
    this.splits = splits ?? layouts(north, south);
  }

  weight(vec: bigint): number {
    let w = this.weights.get(vec);
    if (w === undefined) {
      w = 0;
      let v = vec, i = 0;
      while (v) {
        if (v & 1n) w += this.splits[i][2];
        v >>= 1n;
        i++;
      }
      this.weights.set(vec, w);
    }
    return w;
  }

  prune(front: Front): Front {
    if (front.size <= 1) return front;
    const keyed = [...front.keys()].map((v) => ({ v, c: popcountBig(v), w: this.weight(v) }));
    keyed.sort((a, b) => (b.c - a.c) || (b.w - a.w) || (a.v < b.v ? -1 : a.v > b.v ? 1 : 0));
    let kept: { v: bigint; w: number }[] = [];
    for (const k of keyed) {
      if (!kept.some((x) => (k.v & ~x.v) === 0n)) kept.push(k);
    }
    if (kept.length > WIDTH) {
      kept.sort((a, b) => (b.w - a.w) || (a.v < b.v ? -1 : a.v > b.v ? 1 : 0));
      kept = kept.slice(0, WIDTH);
      this.exact = false;
    }
    const res: Front = new Map();
    for (const { v } of kept) res.set(v, front.get(v));
    return res;
  }

  best(front: Front): bigint {
    let best: bigint | null = null, bw = -1;
    for (const v of front.keys()) {
      const w = this.weight(v);
      if (best === null || w > bw || (w === bw && v < best)) { best = v; bw = w; }
    }
    return best as bigint;
  }

  reps(hand: number, unplayed: number): number[] {
    const out: number[] = [];
    let prev: number | null = null;
    for (const r of ranks(hand)) {
      if (prev !== null) {
        const between = unplayed & ((1 << r) - 1) & ~((1 << (prev + 1)) - 1);
        if ((between & ~hand) === 0) { prev = r; continue; }
      }
      out.push(r);
      prev = r;
    }
    return out;
  }

  held(i: number, seat: PSeat, pe: number, pw: number): number {
    const [e, w] = this.splits[i];
    return seat === 'E' ? e & ~pe : w & ~pw;
  }

  static take(seat: PSeat, r: number | null, n: number, s: number): [number, number] {
    if (r === null) return [n, s];
    return seat === 'N' ? [n & ~(1 << r), s] : [n, s & ~(1 << r)];
  }

  lead(n: number, s: number, pe: number, pw: number, won: number, live: bigint): Front {
    const need = this.target - won;
    if (need <= 0) return new Map([[live, null]]);
    if (live === 0n || need > Math.max(popcount(n), popcount(s))) return new Map([[0n, null]]);
    const key = `L${n},${s},${pe},${pw},${won},${live}`;
    const hit = this.memo.get(key);
    if (hit) return hit;
    let front: Front = new Map();
    const unplayed = n | s | (this.out & ~pe & ~pw);
    for (const [seat, hand] of [['N', n], ['S', s]] as [DSeat, number][]) {
      for (const r of this.reps(hand, unplayed)) {
        const [n2, s2] = Search.take(seat, r, n, s);
        const child = this.play(ORDER[seat], 1, [[seat, r]], n2, s2, pe, pw, won, live);
        for (const v of child.keys()) if (!front.has(v)) front.set(v, [seat, r, v]);
        // every layout made: no other card can do better
        if (child.has(live)) return this.keep(key, new Map([[live, front.get(live)]]));
      }
    }
    front = this.prune(front);
    this.memo.set(key, front);
    return front;
  }

  private keep(key: string, front: Front): Front {
    this.memo.set(key, front);
    return front;
  }

  /** Positions searched so far. */
  get nodes(): number {
    return this.memo.size;
  }

  leadChoices(n: number, s: number, pe: number, pw: number, won: number, live: bigint): [DSeat, number, Front][] {
    const unplayed = n | s | (this.out & ~pe & ~pw);
    const out: [DSeat, number, Front][] = [];
    for (const [seat, hand] of [['N', n], ['S', s]] as [DSeat, number][]) {
      for (const r of this.reps(hand, unplayed)) {
        const [n2, s2] = Search.take(seat, r, n, s);
        out.push([seat, r, this.play(ORDER[seat], 1, [[seat, r]], n2, s2, pe, pw, won, live)]);
      }
    }
    return out;
  }

  followChoices(order: readonly PSeat[], pos: number, plays: readonly Play[], n: number, s: number,
    pe: number, pw: number, won: number, live: bigint): [number, Front][] {
    const seat = order[pos];
    const hand = seat === 'N' ? n : s;
    let unplayed = n | s | (this.out & ~pe & ~pw);
    for (const [, c] of plays) if (c !== null) unplayed |= 1 << c;
    return this.reps(hand, unplayed).map((r) => {
      const [n2, s2] = Search.take(seat, r, n, s);
      return [r, this.play(order, pos + 1, [...plays, [seat, r]], n2, s2, pe, pw, won, live)];
    });
  }

  play(order: readonly PSeat[], pos: number, plays: readonly Play[], n: number, s: number,
    pe: number, pw: number, won: number, live: bigint): Front {
    if (pos === 4) {
      const w = winner(plays, this.highest);
      return this.lead(n, s, pe, pw, won + (w === 'N' || w === 'S' ? 1 : 0), live);
    }
    if (live === 0n) return new Map([[0n, null]]);
    const key = `P${pos},${plays.map(([a, b]) => a + (b ?? '-')).join('.')},${n},${s},${pe},${pw},${won},${live}`;
    const hit = this.memo.get(key);
    if (hit) return hit;
    const seat = order[pos];
    let front: Front = new Map();
    if (seat === 'N' || seat === 'S') {
      const hand = seat === 'N' ? n : s;
      if (!hand) {
        for (const v of this.play(order, pos + 1, [...plays, [seat, null]], n, s, pe, pw, won, live).keys()) {
          front.set(v, [null, v]);
        }
      } else {
        let unplayed = n | s | (this.out & ~pe & ~pw);
        for (const [, c] of plays) if (c !== null) unplayed |= 1 << c;
        for (const r of this.reps(hand, unplayed)) {
          const [n2, s2] = Search.take(seat, r, n, s);
          const child = this.play(order, pos + 1, [...plays, [seat, r]], n2, s2, pe, pw, won, live);
          for (const v of child.keys()) if (!front.has(v)) front.set(v, [r, v]);
          if (child.has(live)) return this.keep(key, new Map([[live, front.get(live)]]));
        }
        front = this.prune(front);
      }
    } else {
      front = this.defend(order, pos, plays, seat, n, s, pe, pw, won, live);
    }
    this.memo.set(key, front);
    return front;
  }

  /** card or null (a discard) -> the live layouts where seat can play it. */
  options(seat: PSeat, pe: number, pw: number, live: bigint): Map<number | null, bigint> {
    const opts = new Map<number | null, bigint>();
    let v = live, i = 0;
    while (v) {
      if (v & 1n) {
        const rem = this.held(i, seat, pe, pw);
        const bit = 1n << BigInt(i);
        if (rem === 0) opts.set(null, (opts.get(null) ?? 0n) | bit);
        else for (const r of ranks(rem)) opts.set(r, (opts.get(r) ?? 0n) | bit);
      }
      v >>= 1n;
      i++;
    }
    return opts;
  }

  private defend(order: readonly PSeat[], pos: number, plays: readonly Play[], seat: PSeat,
    n: number, s: number, pe: number, pw: number, won: number, live: bigint): Front {
    let cur: Front = new Map([[live, []]]);
    const opts = [...this.options(seat, pe, pw, live).entries()]
      .sort((a, b) => (a[0] ?? -1) - (b[0] ?? -1));
    for (const [card, mask] of opts) {
      const bit = card === null ? 0 : 1 << card;
      const [pe2, pw2] = seat === 'E' ? [pe | bit, pw] : [pe, pw | bit];
      const child = this.play(order, pos + 1, [...plays, [seat, card]], n, s, pe2, pw2, won, mask);
      const nxt: Front = new Map();
      for (const [vec, prov] of cur) {
        for (const v of child.keys()) {
          const k = vec & ~(mask & ~v);
          if (!nxt.has(k)) nxt.set(k, [...prov, [card, v]]);
        }
      }
      cur = this.prune(nxt);
    }
    return cur;
  }
}

export type Trick = { plays: Play[]; winner: PSeat };

/** One choice: the chance each card gives up, as a share of the best, averaged over the cards. */
function trapCost(best: number, opts: number[]): number {
  if (best <= 0) return 0;
  let lost = 0;
  for (const o of opts) if (o < best - 1e-12) lost += (best - o) / best;
  return lost / opts.length;
}

export class Solution {
  readonly search: Search;
  readonly splits: Layout[];
  readonly live: bigint;
  readonly front: Front;
  readonly vector: bigint;
  readonly value: number;
  readonly first: [DSeat, number] | null;
  readonly exact: boolean;
  readonly perLayout: boolean[];

  constructor(readonly north: number, readonly south: number, readonly target: number, ruleset?: Ruleset | null) {
    this.search = new Search(north, south, target, undefined, ruleset);
    this.splits = this.search.splits;
    this.live = (1n << BigInt(this.splits.length)) - 1n;
    this.front = this.search.lead(north, south, 0, 0, 0, this.live);
    this.vector = this.search.best(this.front);
    this.value = this.search.weight(this.vector);
    const prov = this.front.get(this.vector) as LeadProv;
    this.first = prov === null ? null : [prov[0], prov[1]];
    let exact = this.search.exact;
    if (!exact) {
      const dd = perfect(north, south, this.search.ruleset);
      let p = 0;
      this.splits.forEach(([, , c], i) => { if (dd[i] >= target) p += c; });
      exact = this.value >= p - 1e-12;
    }
    this.exact = exact;
    this.perLayout = this.splits.map((_, i) => Boolean(this.vector >> BigInt(i) & 1n));
  }

  /** Every first card, high first, with the best chance after leading it. */
  firstCards(): [DSeat, number, number][] {
    const s = this.search;
    const out: [DSeat, number, number][] = [];
    for (const [seat, hand] of [['N', this.north], ['S', this.south]] as [DSeat, number][]) {
      for (const r of ranks(hand, true)) {
        const [n2, s2] = Search.take(seat, r, this.north, this.south);
        out.push([seat, r, s.weight(s.best(s.play(ORDER[seat], 1, [[seat, r]], n2, s2, 0, 0, 0, this.live)))]);
      }
    }
    return out;
  }

  line(i: number): Trick[] {
    return this.walk(i);
  }

  difficulty(): number {
    let total = 0;
    this.splits.forEach(([, , p], i) => {
      const shares: number[] = [];
      this.walk(i, (best, opts) => {
        if (opts.length > 1) shares.push(trapCost(best, opts));
      });
      let sum = 0;
      for (const x of shares) sum += x;
      total += p * sum;
    });
    return total;
  }

  private walk(i: number, visit?: (best: number, opts: number[]) => void): Trick[] {
    const s = this.search;
    let n = this.north, sh = this.south, pe = 0, pw = 0, won = 0;
    let live = this.live, vec = this.vector;
    const out: Trick[] = [];
    const bit = 1n << BigInt(i);
    while (n || sh) {
      const front = s.lead(n, sh, pe, pw, won, live);
      const prov = front.get(vec) as LeadProv | undefined;
      if (prov === undefined || prov === null) break;
      if (visit) visit(s.weight(s.best(front)), s.leadChoices(n, sh, pe, pw, won, live).map(([, , f]) => s.weight(s.best(f))));
      const [seat, r0, v0] = prov;
      vec = v0;
      const order = ORDER[seat];
      const plays: Play[] = [[seat, r0]];
      [n, sh] = Search.take(seat, r0, n, sh);
      for (const pos of [1, 2, 3]) {
        const who = order[pos];
        const f = s.play(order, pos, plays, n, sh, pe, pw, won, live);
        const p = f.get(vec);
        let r: number | null;
        if (who === 'N' || who === 'S') {
          if (visit && (who === 'N' ? n : sh)) {
            visit(s.weight(s.best(f)), s.followChoices(order, pos, plays, n, sh, pe, pw, won, live).map(([, c]) => s.weight(s.best(c))));
          }
          [r, vec] = p as FollowProv;
          [n, sh] = Search.take(who, r, n, sh);
        } else {
          const held = s.held(i, who, pe, pw);
          const mine = (p as DefendProv).filter(([c]) => (c === null && held === 0) || (c !== null && (held >> c & 1)));
          const beat = mine.filter(([, v]) => !(v & bit));
          [r, vec] = (beat.length ? beat : mine)[0];
          live = s.options(who, pe, pw, live).get(r) as bigint;
          const b = r === null ? 0 : 1 << r;
          if (who === 'E') pe |= b; else pw |= b;
        }
        plays.push([who, r]);
      }
      const w = winner(plays, s.highest);
      if (w === 'N' || w === 'S') won++;
      out.push({ plays, winner: w });
    }
    return out;
  }
}

export function solve(north: string | number, south: string | number, target: number, ruleset?: Ruleset | null): Solution {
  const n = typeof north === 'string' ? parseHolding(north) : north;
  const s = typeof south === 'string' ? parseHolding(south) : south;
  return new Solution(n, s, target, ruleset);
}

/** Tricks declarer takes on each layout seeing every card (best defence). */
export function perfect(north: string | number, south: string | number, ruleset?: Ruleset | null): number[] {
  const n = typeof north === 'string' ? parseHolding(north) : north;
  const s = typeof south === 'string' ? parseHolding(south) : south;
  const splits = layouts(n, s);
  return splits.map((_, i) => {
    let t = 0;
    for (;;) {
      const f = new Search(n, s, t + 1, splits, ruleset).lead(n, s, 0, 0, 0, 1n << BigInt(i));
      if (f.size === 1 && f.has(0n)) break;
      t++;
    }
    return t;
  });
}
