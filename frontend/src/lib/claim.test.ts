// The claim check against a slow, independent one: keep the explicit list of
// layouts that fit what declarer has seen, and make declarer pick one card for
// all of them. Random endings of real (random) play, checked both ways.
import { describe, expect, it } from 'vitest';
import { deal, sameCard, type Card, type Seat, type Side, type Strain } from './engine/card';
import { PARTNERSHIP, clockwiseFrom, legalPlays, resolveTrick, type Play } from './engine/auction';
import { CLAIM_MAX_LEFT, checkClaim, type ClaimPosition } from './claim';

const SEATS: Seat[] = ['North', 'East', 'South', 'West'];

function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Ending {
  hands: Record<Seat, Card[]>;
  plays: Play[];
  leader: Seat;
  trump: Strain;
}

/** Deal, then play random legal cards until `left` cards each remain, plus
 *  `extra` cards of the next trick. */
function ending(seed: number, left: number, extra: number): Ending {
  const random = rng(seed);
  const hands = deal(random);
  const trump = (['C', 'D', 'H', 'S', 'NT'] as Strain[])[Math.floor(random() * 5)];
  const tr = trump === 'NT' ? null : trump;
  let leader = SEATS[Math.floor(random() * 4)];
  const plays: Play[] = [];
  for (let t = 0; t < 13 - left; t++) {
    const trick: Play[] = [];
    for (const p of clockwiseFrom(leader)) {
      const legal = legalPlays(hands[p], trick.length ? trick[0][1].suit : null);
      const c = legal[Math.floor(random() * legal.length)];
      hands[p].splice(hands[p].findIndex((h) => sameCard(h, c)), 1);
      trick.push([p, c]);
    }
    plays.push(...trick);
    leader = resolveTrick(trick, tr);
  }
  const trick: Play[] = [];
  for (const p of clockwiseFrom(leader).slice(0, extra)) {
    const legal = legalPlays(hands[p], trick.length ? trick[0][1].suit : null);
    const c = legal[Math.floor(random() * legal.length)];
    hands[p].splice(hands[p].findIndex((h) => sameCard(h, c)), 1);
    trick.push([p, c]);
  }
  plays.push(...trick);
  return { hands, plays, leader, trump };
}

type Layout = Partial<Record<Seat, Card[]>>;
const defenders = (side: Side): [Seat, Seat] => (side === 'N/S' ? ['East', 'West'] : ['North', 'South']);

/** Every split of the unseen cards that fits the counts and shown voids. */
function layouts(e: Ending, side: Side): Layout[] {
  const [A, B] = defenders(side);
  const unseen = [...e.hands[A], ...e.hands[B]];
  const voids: Partial<Record<Seat, Set<string>>> = { [A]: new Set(), [B]: new Set() };
  for (let t = 0; t < e.plays.length; t += 4) {
    const led = e.plays[t][1].suit;
    for (const [p, c] of e.plays.slice(t, t + 4)) {
      if (PARTNERSHIP[p] !== side && c.suit !== led) voids[p]!.add(led);
    }
  }
  const nA = e.hands[A].length;
  const out: Layout[] = [];
  const pick = (i: number, a: Card[], b: Card[]) => {
    if (i === unseen.length) {
      if (a.length === nA) out.push({ [A]: a, [B]: b });
      return;
    }
    const c = unseen[i];
    if (a.length < nA && !voids[A]!.has(c.suit)) pick(i + 1, [...a, c], b);
    if (!voids[B]!.has(c.suit)) pick(i + 1, a, [...b, c]);
  };
  pick(0, [], []);
  return out;
}

/** Layouts at the start of the trick in progress, then that trick's defender
 *  cards played out of each (only the layouts where they were legal). */
function layoutsNow(e: Ending, side: Side): Layout[] {
  const done = e.plays.length - (e.plays.length % 4);
  const start = e.plays.slice(done);
  const hands = { ...e.hands };
  for (const p of SEATS) hands[p] = [...e.hands[p]];
  for (const [p, c] of start) if (PARTNERSHIP[p] !== side) hands[p].push(c);
  let ls = layouts({ ...e, hands, plays: e.plays.slice(0, done) }, side);
  for (let i = 0; i < start.length; i++) {
    const [p, c] = start[i];
    if (PARTNERSHIP[p] === side) continue;
    const led = i ? start[0][1].suit : null;
    ls = ls.filter((l) => legalPlays(l[p]!, led).some((x) => sameCard(x, c)))
      .map((l) => ({ ...l, [p]: l[p]!.filter((h) => !sameCard(h, c)) }));
  }
  return ls;
}

function slow(e: Ending, need: number, side: Side): boolean {
  const trump = e.trump === 'NT' ? null : e.trump;
  const ours = (p: Seat) => PARTNERSHIP[p] === side;
  const me: Seat = side === 'N/S' ? 'North' : 'East';
  const done = e.plays.length - (e.plays.length % 4);
  const go = (hands: Record<Seat, Card[]>, ls: Layout[], trick: Play[], leader: Seat, need: number): boolean => {
    if (need <= 0) return true;
    const left = hands[me].length + (trick.some(([p]) => p === me) ? 1 : 0);
    if (need > left) return false;
    const p = clockwiseFrom(leader)[trick.length];
    const led = trick.length ? trick[0][1].suit : null;
    const next = (c: Card, hs: Record<Seat, Card[]>, sub: Layout[]) => {
      const t = [...trick, [p, c] as Play];
      if (t.length < 4) return go(hs, sub, t, leader, need);
      const w = resolveTrick(t, trump);
      return go(hs, sub, [], w, ours(w) ? need - 1 : need);
    };
    if (ours(p)) {
      return legalPlays(hands[p], led).some((c) => next(c,
        { ...hands, [p]: hands[p].filter((h) => !sameCard(h, c)) }, ls));
    }
    const options = new Map<string, Card>();
    for (const l of ls) for (const c of legalPlays(l[p]!, led)) options.set(c.rank + c.suit, c);
    for (const c of options.values()) {
      const sub = ls.filter((l) => legalPlays(l[p]!, led).some((x) => sameCard(x, c)))
        .map((l) => ({ ...l, [p]: l[p]!.filter((h) => !sameCard(h, c)) }));
      if (!next(c, hands, sub)) return false;
    }
    return true;
  };
  return go({ ...e.hands }, layoutsNow(e, side), e.plays.slice(done), e.leader, need);
}

function position(e: Ending, side: Side): ClaimPosition {
  const ours = SEATS.filter((p) => PARTNERSHIP[p] === side);
  return { hands: Object.fromEntries(ours.map((p) => [p, e.hands[p]])), side, trump: e.trump, plays: e.plays, leader: e.leader };
}

describe('claim check', () => {
  it('agrees with the explicit-layout search on random endings', () => {
    let holds = 0, fails = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const left = 2 + (seed % 4);          // 2-4 cards each
      const extra = seed % 4;               // 0-3 cards of the trick already down
      const e = ending(seed, left, extra);
      for (let need = 1; need <= left; need++) {
        const side: Side = seed % 5 < 3 ? 'N/S' : 'E/W';
        const want = slow(e, need, side);
        const got = checkClaim(position(e, side), need);
        expect(got, `seed ${seed}, ${left} left, ${extra} down, claim ${need}`).toBe(want ? 'holds' : 'fails');
        if (want) holds++; else fails++;
      }
    }
    // Both answers must be well represented, or the test proves little.
    expect(holds).toBeGreaterThan(200);
    expect(fails).toBeGreaterThan(200);
  });

  it('gives up rather than run for ever', () => {
    const e = ending(7, CLAIM_MAX_LEFT, 0);
    expect(checkClaim(position(e, 'N/S'), CLAIM_MAX_LEFT, 1000)).toBe('too-long');
  });

  it('refuses a claim with more than eight tricks left without searching', () => {
    expect(CLAIM_MAX_LEFT).toBe(8);
    for (const left of [9, 13]) {
      const t = performance.now();
      expect(checkClaim(position(ending(7, left, 0), 'N/S'), 1, Number.MAX_SAFE_INTEGER)).toBe('too-long');
      expect(performance.now() - t).toBeLessThan(50);
    }
  });
});
