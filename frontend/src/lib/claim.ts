// Checking a claim. Declarer claims some of the tricks still to play; the
// claim stands only if declarer's side takes at least that many however the
// defenders' unseen cards lie, playing a line that never peeks at them.
//
// That is a game against an adversary who holds every card declarer can't see
// and decides who has which as play goes on. A declarer line that wins against
// every layout is exactly a line that wins against such an adversary, as long
// as each card the adversary plays leaves some layout that fits everything
// shown so far: the hand sizes, and the suits a defender has shown out of.
// So the search needs only what declarer can see, and runs anywhere.
import { SUITS, RANKS, type Card, type Seat, type Side, type Strain } from './engine/card';
import type { Play } from './engine/auction';

const SEATS: readonly Seat[] = ['North', 'East', 'South', 'West'];

export interface ClaimPosition {
  /** The two hands of the claiming side as they are now: declarer's and dummy's. */
  hands: Partial<Record<Seat, Card[]>>;
  /** Declarer's side. */
  side: Side;
  trump: Strain;
  /** Every card played on the board, in order, the trick in progress last. */
  plays: Play[];
  /** Who led to the trick in progress (or leads next, when it is empty). */
  leader: Seat;
  /** Belt's rule, the highest card wins; otherwise the second highest. */
  highest?: boolean;
}

export type ClaimVerdict = 'holds' | 'fails' | 'too-long';

/** Positions searched before giving up: a few seconds on a phone. With 7
 *  tricks left a check takes well under a second; with 9 or more it usually
 *  runs out (robot-played library boards, 2026-12-07). */
export const CLAIM_NODE_LIMIT = 3_000_000;

/** The most tricks left a claim may cover: earlier claims are refused
 *  without a search, since one usually runs out of budget and costs seconds
 *  of the table's CPU (the PR #83 review). */
export const CLAIM_MAX_LEFT = 8;

class TooLong extends Error {}

/** Can declarer's side take at least `tricks` of the tricks left, however the
 *  defenders' cards lie? The trick in progress counts as one of them. */
export function checkClaim(pos: ClaimPosition, tricks: number, nodeLimit = CLAIM_NODE_LIMIT): ClaimVerdict {
  if (13 - Math.floor(pos.plays.length / 4) > CLAIM_MAX_LEFT) return 'too-long';
  // First a few layouts with every card seen: if declarer can't make the
  // claim even knowing where the cards are, it fails, and that is quick to
  // find. Those searches share the budget with the real one.
  let budget = nodeLimit;
  let seed = 1;
  for (let k = 0; k < SAMPLED_LAYOUTS; k++) {
    const s = new Search(pos, Math.min(budget, nodeLimit / (4 * SAMPLED_LAYOUTS)));
    s.fixLayout(() => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296));
    try {
      if (!s.canTake(tricks)) return 'fails';
    } catch (e) {
      if (!(e instanceof TooLong)) throw e;
    }
    budget -= s.nodes;
  }
  try {
    return new Search(pos, budget).canTake(tricks) ? 'holds' : 'fails';
  } catch (e) {
    if (e instanceof TooLong) return 'too-long';
    throw e;
  }
}

/** Layouts tried with all cards seen before the real search. Deterministic. */
const SAMPLED_LAYOUTS = 8;

const rankOf = (c: Card) => RANKS.indexOf(c.rank);
const suitOf = (c: Card) => SUITS.indexOf(c.suit);
const bits = (m: number) => { let n = 0; while (m) { m &= m - 1; n++; } return n; };

class Search {
  /** Per seat, per suit, a 13-bit mask of the cards held: our two seats only. */
  private hand: number[][] = SEATS.map(() => [0, 0, 0, 0]);
  /** The cards nobody on our side can see, per suit. */
  private pool = [0, 0, 0, 0];
  /** Cards left in each defender's hand, and the suits each has shown out of (4 bits). */
  private count = [0, 0, 0, 0];
  private voids = [0, 0, 0, 0];
  private ours: boolean[];
  private trump: number;
  private trick: [number, number, number][] = []; // seat, suit, rank
  private leader: number;
  nodes = 0;
  /** Every card placed (fixLayout): plain double dummy. */
  private seen = false;
  private memo = new Map<string, [number, number]>(); // lower, upper bound on our tricks

  constructor(pos: ClaimPosition, private nodeLimit: number) {
    this.ours = SEATS.map((s) => (s === 'North' || s === 'South') === (pos.side === 'N/S'));
    this.trump = pos.trump === 'NT' ? -1 : SUITS.indexOf(pos.trump);
    this.pick = pos.highest ? 0 : 1;
    const seen = [0, 0, 0, 0];
    for (const [i, seat] of SEATS.entries()) {
      if (!this.ours[i]) continue;
      for (const c of pos.hands[seat] ?? []) {
        this.hand[i][suitOf(c)] |= 1 << rankOf(c);
        seen[suitOf(c)] |= 1 << rankOf(c);
      }
    }
    const done = pos.plays.length - (pos.plays.length % 4);
    pos.plays.forEach(([, c]) => { seen[suitOf(c)] |= 1 << rankOf(c); });
    this.pool = seen.map((m) => ~m & 0x1fff);
    // Hand sizes, and the voids the play so far has shown.
    const left = 13 - done / 4;
    for (let i = 0; i < 4; i++) this.count[i] = left;
    for (let t = 0; t < done; t += 4) {
      const led = pos.plays[t][1].suit;
      for (const [seat, c] of pos.plays.slice(t, t + 4)) {
        if (c.suit !== led) this.voids[SEATS.indexOf(seat)] |= 1 << SUITS.indexOf(led);
      }
    }
    this.leader = SEATS.indexOf(pos.leader);
    for (const [seat, c] of pos.plays.slice(done)) {
      const i = SEATS.indexOf(seat);
      this.count[i]--;
      if (c.suit !== pos.plays[done][1].suit) this.voids[i] |= 1 << suitOf(pos.plays[done][1]);
      this.trick.push([i, suitOf(c), rankOf(c)]);
    }
    if (!this.feasible()) throw new Error('claim: the play so far fits no layout');
  }

  /** Deal the unseen cards out at random, fitting the counts and voids. */
  fixLayout(random: () => number): void {
    const [a, b] = [0, 1, 2, 3].filter((i) => !this.ours[i]);
    const flexible: [number, number][] = [];
    let roomA = this.count[a];
    for (let s = 0; s < 4; s++) {
      for (let r = 0; r < 13; r++) {
        if (!((this.pool[s] >> r) & 1)) continue;
        if ((this.voids[b] >> s) & 1) { this.hand[a][s] |= 1 << r; roomA--; }
        else if ((this.voids[a] >> s) & 1) this.hand[b][s] |= 1 << r;
        else flexible.push([s, r]);
      }
    }
    for (let i = flexible.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [flexible[i], flexible[j]] = [flexible[j], flexible[i]];
    }
    flexible.forEach(([s, r], i) => { this.hand[i < roomA ? a : b][s] |= 1 << r; });
    this.seen = true;
  }

  canTake(need: number): boolean {
    const turn = (this.leader + this.trick.length) % 4;
    return this.go(turn, need);
  }

  private remaining(): number {
    // Tricks still to finish, the one in progress included.
    const seat = this.ours.indexOf(true);
    const held = this.hand[seat].reduce((n, m) => n + bits(m), 0);
    return held + (this.trick.some(([s]) => s === seat) ? 1 : 0);
  }

  /** Some layout of the pool fits every defender's count and voids. */
  private feasible(): boolean {
    const [a, b] = [0, 1, 2, 3].filter((i) => !this.ours[i]);
    let toA = 0, toB = 0;
    for (let s = 0; s < 4; s++) {
      const n = bits(this.pool[s]);
      if (!n) continue;
      const va = (this.voids[a] >> s) & 1, vb = (this.voids[b] >> s) & 1;
      if (va && vb) return false;
      if (va) toB += n; else if (vb) toA += n;
    }
    return toA <= this.count[a] && toB <= this.count[b];
  }

  private go(turn: number, need: number): boolean {
    if (need <= 0) return true;
    const left = this.remaining();
    if (need > left) return false;
    if (++this.nodes > this.nodeLimit) throw new TooLong();

    let key = '';
    if (this.trick.length === 0) {
      key = `${turn}|${this.hand.map((h) => h.join(',')).join(';')}|${this.pool}|${this.voids}|${this.count}`;
      const hit = this.memo.get(key);
      if (hit) {
        if (hit[0] >= need) return true;
        if (hit[1] < need) return false;
      }
    }
    const result = this.ours[turn] ? this.ourTurn(turn, need) : this.theirTurn(turn, need);
    if (key) {
      const b = this.memo.get(key) ?? [0, left];
      if (result) b[0] = Math.max(b[0], need); else b[1] = Math.min(b[1], need - 1);
      this.memo.set(key, b);
    }
    return result;
  }

  /** Cards live in this trick's suit order: everything unplayed, plus the
   *  cards on the table now. */
  private live(s: number): number {
    let m = this.pool[s];
    for (let i = 0; i < 4; i++) if (this.ours[i]) m |= this.hand[i][s];
    for (const [, ts, r] of this.trick) if (ts === s) m |= 1 << r;
    return m;
  }

  /** One rank from each run of interchangeable candidates, high runs first.
   *  Two cards are interchangeable when they will always sit in the same
   *  hand and no live card lies between them: then swapping them changes
   *  nothing. Our cards qualify within one hand; two unseen cards only when
   *  the other defender has shown out of the suit, or they could end up in
   *  different hands, and whose is higher can decide a trick. */
  private representatives(cands: number, s: number): number[] {
    const live = this.live(s);
    const out: number[] = [];
    let inRun = false;
    for (let r = 12; r >= 0; r--) {
      const bit = 1 << r;
      if (cands & bit) {
        if (!inRun) out.push(r);
        inRun = true;
      } else if (live & bit) {
        inRun = false;
      }
    }
    return out;
  }

  /** Whether two unseen cards of suit `s`, next to each other in rank, are
   *  interchangeable for this defender now. They are unless the other one
   *  could land in this same trick from partner's hand and decide it: after
   *  this trick only one of them is left, so no later trick holds both. So
   *  they are when partner has played to this trick already, or has shown
   *  out of the suit, or the suit can't win this trick (not led, not trump). */
  private unseenSafe(seat: number, s: number, led: number): boolean {
    const partner = (seat + 2) % 4;
    if ((this.voids[partner] >> s) & 1) return true;
    if (this.trick.some(([p]) => p === partner)) return true;
    return led >= 0 && s !== led && s !== this.trump;
  }

  /** Every rank in the mask, high first. */
  private static ranks(cands: number): number[] {
    const out: number[] = [];
    for (let r = 12; r >= 0; r--) if (cands & (1 << r)) out.push(r);
    return out;
  }

  private ourTurn(seat: number, need: number): boolean {
    const led = this.trick.length ? this.trick[0][1] : -1;
    const suits = led >= 0 && this.hand[seat][led] ? [led] : [0, 1, 2, 3];
    for (const s of suits) {
      for (const r of this.representatives(this.hand[seat][s], s)) {
        this.hand[seat][s] &= ~(1 << r);
        const ok = this.after(seat, s, r, need);
        this.hand[seat][s] |= 1 << r;
        if (ok) return true;
      }
    }
    return false;
  }

  private theirTurn(seat: number, need: number): boolean {
    if (this.seen) {
      const led = this.trick.length ? this.trick[0][1] : -1;
      const suits = led >= 0 && this.hand[seat][led] ? [led] : [0, 1, 2, 3];
      for (const s of suits) {
        for (const r of this.representatives(this.hand[seat][s], s)) {
          this.hand[seat][s] &= ~(1 << r);
          this.pool[s] &= ~(1 << r);
          const ok = this.after(seat, s, r, need);
          this.pool[s] |= 1 << r;
          this.hand[seat][s] |= 1 << r;
          if (!ok) return false;
        }
      }
      return true;
    }
    if (this.count[seat] === 0) throw new Error('claim: a defender has no cards');
    const led = this.trick.length ? this.trick[0][1] : -1;
    for (let s = 0; s < 4; s++) {
      if ((this.voids[seat] >> s) & 1) continue;
      // Following, or (off the led suit) showing out of it.
      const showsOut = led >= 0 && s !== led;
      for (const r of this.unseenSafe(seat, s, led) ? this.representatives(this.pool[s], s) : Search.ranks(this.pool[s])) {
        const savedVoids = this.voids[seat];
        this.pool[s] &= ~(1 << r);
        this.count[seat]--;
        if (showsOut) this.voids[seat] |= 1 << led;
        let ok = true;
        if (this.feasible()) ok = this.after(seat, s, r, need);
        this.voids[seat] = savedVoids;
        this.count[seat]++;
        this.pool[s] |= 1 << r;
        if (!ok) return false;
      }
    }
    return true;
  }

  /** Put a card on the trick, play on, take it back. */
  private after(seat: number, s: number, r: number, need: number): boolean {
    this.trick.push([seat, s, r]);
    let ok: boolean;
    if (this.trick.length < 4) {
      ok = this.go((seat + 1) % 4, need);
    } else {
      const trick = this.trick;
      const winner = this.winner(trick);
      const savedLeader = this.leader;
      this.trick = [];
      this.leader = winner;
      ok = this.go(winner, this.ours[winner] ? need - 1 : need);
      this.leader = savedLeader;
      this.trick = trick;
    }
    this.trick.pop();
    return ok;
  }

  /** 1: the second-highest card of the winning suit wins; 0: the highest (Belt). */
  private pick: number;

  /** bridge/trick.py's rule: the second-highest (or, in Belt, highest) card of the winning suit. */
  private winner(trick: [number, number, number][]): number {
    const led = trick[0][1];
    const suit = this.trump >= 0 && trick.some(([, s]) => s === this.trump) ? this.trump : led;
    const inSuit = trick.filter(([, s]) => s === suit).sort((x, y) => y[2] - x[2]);
    return inSuit[Math.min(this.pick, inSuit.length - 1)][0];
  }
}
