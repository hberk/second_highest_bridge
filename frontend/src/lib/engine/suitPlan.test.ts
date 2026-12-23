// The suit solver (ai.ts planTrick, planSuit, trumpLosers) gives exactly the
// values of the list versions it replaced, which ai.py's `_plan_trick`,
// `_plan_suit`, `_trump_losers` and `_after_lead` still are. The references
// below are those versions, kept as they were.
import { describe, expect, it } from 'vitest';
import { planSuit, planTrick, trumpLosers, type PlanCard, type PlanHands } from './ai';

const RUFF = -1;
type Hands = readonly (readonly number[])[];

function distinct(cards: readonly number[], others: readonly number[]): number[] {
  const keep: number[] = [];
  let previous: number | null = null;
  for (const card of [...cards].sort((a, b) => a - b)) {
    if (previous === null || others.some((v) => previous! < v && v < card)) keep.push(card);
    previous = card;
  }
  return keep;
}

function refOptions(seat: number, hands: Hands, ruffs: readonly boolean[]): PlanCard[] {
  const cards = hands[seat];
  if (cards.length) return distinct(cards, hands.flatMap((h, k) => (k === seat ? [] : h)));
  return ruffs[seat] ? [null, RUFF] : [null];
}

function refTrick(hands: Hands, ruffs: readonly boolean[], plays: [number, PlanCard][],
  order: number[], memo: Map<string, number>): number {
  if (plays.length === 4) {
    const ruffers = plays.filter(([, c]) => c === RUFF).map(([seat]) => seat);
    let winner: number;
    if (ruffers.length) winner = ruffers[0];
    else {
      const ranked = plays.filter(([, c]) => c !== null)
        .map(([seat, c]) => [c as number, seat] as const)
        .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
      winner = ranked.length === 1 ? ranked[0][1] : ranked[ranked.length - 2][1];
    }
    const put = new Map(plays);
    const left = [0, 1, 2, 3].map((k) => hands[k].filter((v) => v !== put.get(k)));
    if (winner === 0 || winner === 2) return 1 + refSuit(left, ruffs, winner, memo);
    return refSuit(left, ruffs, null, memo);
  }
  const seat = order[plays.length];
  const values = refOptions(seat, hands, ruffs)
    .map((c) => refTrick(hands, ruffs, [...plays, [seat, c]], order, memo));
  return seat === 0 || seat === 2 ? Math.max(...values) : Math.min(...values);
}

function refSuit(hands: Hands, ruffs: readonly boolean[], leader: number | null,
  memo: Map<string, number>): number {
  if (!hands[0].length && !hands[2].length) return 0;
  if (leader !== null && !hands[leader].length) leader = 2 - leader;
  const order = new Map(hands.flat().sort((a, b) => a - b).map((v, i) => [v, i]));
  const key = `${hands.map((h) => h.map((v) => order.get(v)).join(',')).join('|')}|${ruffs.map(Number).join('')}|${leader}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const leaders = leader !== null ? [leader] : [0, 2].filter((k) => hands[k].length);
  let best = 0;
  for (const lead0 of leaders) {
    const seats = [0, 1, 2, 3].map((k) => (lead0 + k) % 4);
    for (const c of refOptions(lead0, hands, ruffs)) {
      best = Math.max(best, refTrick(hands, ruffs, [[lead0, c]], seats, memo));
    }
  }
  memo.set(key, best);
  return best;
}

type Trumps = readonly number[];

/** A seat's distinct cards in the suit, or a discard when it has none. */
function suitOptions(cards: Trumps, others: Trumps): (number | null)[] {
  return cards.length ? distinct(cards, others) : [null];
}

/** Trump tricks the defence wins before running out, trumps led throughout. */
function refLosers(ours: [Trumps, Trumps], theirs: [Trumps, Trumps], leader: number,
  memo: Map<string, number>): number {
  if (!theirs[0].length && !theirs[1].length) return 0;
  if (!ours[0].length && !ours[1].length) return theirs[0].length + theirs[1].length;
  const all = [...ours[0], ...ours[1], ...theirs[0], ...theirs[1]].sort((a, b) => a - b);
  const order = new Map(all.map((v, i) => [v, i]));
  const ranks = (cards: Trumps) => cards.map((v) => order.get(v)).join(',');
  const key = `${ranks(ours[0])}|${ranks(ours[1])}|${ranks(theirs[0])}|${ranks(theirs[1])}|${leader}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const [leadHand, partner] = leader === 0 ? [ours[0], ours[1]] : [ours[1], ours[0]];
  const [left, right] = leader === 0 ? [theirs[0], theirs[1]] : [theirs[1], theirs[0]];
  if (!leadHand.length) {
    const result = refLosers(ours, theirs, 1 - leader, memo);
    memo.set(key, result);
    return result;
  }
  const drop = (cards: Trumps, c: number | null): Trumps => (c === null ? cards : cards.filter((x) => x !== c));

  let best: number | null = null;
  for (const a of distinct(leadHand, [...partner, ...left, ...right])) {
    let worst: number | null = null;
    for (const b of suitOptions(left, [...leadHand, ...partner, ...right])) {
      let oursBest: number | null = null;
      for (const c of suitOptions(partner, [...leadHand, ...left, ...right])) {
        let defenceBest: number | null = null;
        for (const d of suitOptions(right, [...leadHand, ...partner, ...left])) {
          const winner = trickWinner([a, b, c, d]);
          const newLead = drop(leadHand, a);
          const newPartner = drop(partner, c);
          const newLeft = drop(left, b);
          const newRight = drop(right, d);
          const newOurs: [Trumps, Trumps] = leader === 0 ? [newLead, newPartner] : [newPartner, newLead];
          const newTheirs: [Trumps, Trumps] = leader === 0 ? [newLeft, newRight] : [newRight, newLeft];
          let v: number;
          if (winner === 0 || winner === 2) {
            v = refLosers(newOurs, newTheirs, winner === 0 ? leader : 1 - leader, memo);
          } else if (newOurs[0].length || newOurs[1].length) {
            v = 1 + Math.min(...[0, 1].filter((h) => newOurs[h].length)
              .map((h) => refLosers(newOurs, newTheirs, h, memo)));
          } else {
            v = 1 + newTheirs[0].length + newTheirs[1].length;
          }
          if (defenceBest === null || v > defenceBest) defenceBest = v;
        }
        if (oursBest === null || defenceBest! < oursBest) oursBest = defenceBest;
      }
      if (worst === null || oursBest! > worst) worst = oursBest;
    }
    if (best === null || worst! < best) best = worst;
  }
  memo.set(key, best!);
  return best!;
}

/** Who wins a trick of trumps, by position in play order; null means a discard. */
function trickWinner(played: (number | null)[]): number {
  const trumps = played.map((v, who) => [v, who] as const).filter(([v]) => v !== null)
    .sort((x, y) => x[0]! - y[0]! || x[1] - y[1]);
  return trumps.length === 1 ? trumps[0][1] : trumps[trumps.length - 2][1];
}

/** Trump losers once `led` is on the table (see ai.py `_after_lead`). */
function refAfterLead(led: number, rest: Trumps, partner: Trumps, left: Trumps, right: Trumps,
  memo: Map<string, number>): number {
  const leadHand = [...rest, led];
  let worst: number | null = null;
  for (const b of suitOptions(left, [...leadHand, ...partner, ...right])) {
    let oursBest: number | null = null;
    for (const c of suitOptions(partner, [...leadHand, ...left, ...right])) {
      let defenceBest: number | null = null;
      for (const d of suitOptions(right, [...leadHand, ...partner, ...left])) {
        const winner = trickWinner([led, b, c, d]);
        const newOurs: [Trumps, Trumps] = [rest, partner.filter((x) => x !== c)];
        const newTheirs: [Trumps, Trumps] = [left.filter((x) => x !== b), right.filter((x) => x !== d)];
        let v: number;
        if (winner === 0 || winner === 2) {
          v = refLosers(newOurs, newTheirs, winner === 0 ? 0 : 1, memo);
        } else if (newOurs[0].length || newOurs[1].length) {
          v = 1 + Math.min(...[0, 1].filter((h) => newOurs[h].length)
            .map((h) => refLosers(newOurs, newTheirs, h, memo)));
        } else {
          v = 1 + newTheirs[0].length + newTheirs[1].length;
        }
        if (defenceBest === null || v > defenceBest) defenceBest = v;
      }
      if (oursBest === null || defenceBest! < oursBest) oursBest = defenceBest;
    }
    if (worst === null || oursBest! > worst) worst = oursBest;
  }
  return worst!;
}

/** ...with the next two cards down as well: `_after_lead_seen`'s value of one layout. */
function refAfterThree(led: number, b: number | null, c: number | null, rest: Trumps, partner: Trumps, left: Trumps,
  right: Trumps, memo: Map<string, number>): number {
  let worst: number | null = null;
  for (const d of suitOptions(right, [led, ...rest, ...partner, ...left])) {
    const winner = trickWinner([led, b, c, d]);
    const newOurs: [Trumps, Trumps] = [rest, partner.filter((x) => x !== c)];
    const newTheirs: [Trumps, Trumps] = [left.filter((x) => x !== b), right.filter((x) => x !== d)];
    let v: number;
    if (winner === 0 || winner === 2) {
      v = refLosers(newOurs, newTheirs, winner === 0 ? 0 : 1, memo);
    } else if (newOurs[0].length || newOurs[1].length) {
      v = 1 + Math.min(...[0, 1].filter((h) => newOurs[h].length)
        .map((h) => refLosers(newOurs, newTheirs, h, memo)));
    } else {
      v = 1 + newTheirs[0].length + newTheirs[1].length;
    }
    if (worst === null || v > worst) worst = v;
  }
  return worst!;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/** A random suit position: `n` cards dealt to four hands, random ruffers. */
function position(r: () => number, n: number): [number[][], boolean[]] {
  const values = [...Array(13).keys()].sort(() => r() - 0.5).slice(0, n).sort((a, b) => a - b);
  const hands: number[][] = [[], [], [], []];
  for (const v of values) hands[Math.floor(r() * 4)].push(v);
  return [hands, [0, 1, 2, 3].map(() => r() < 0.3)];
}

describe('the suit solver', () => {
  it('planSuit: the reference value on 3,000 random positions, each leader', () => {
    const r = rng(20261223);
    const ref = new Map<string, number>();
    for (let t = 0; t < 3000; t++) {
      const [hands, ruffs] = position(r, 1 + Math.floor(r() * 11));
      for (const leader of [null, 0, 2] as const) {
        expect(planSuit(hands as unknown as PlanHands, ruffs, leader))
          .toBe(refSuit(hands, ruffs, leader, ref));
      }
    }
  });

  it('planTrick: the reference value for each card, a trick under way', () => {
    const r = rng(7);
    const ref = new Map<string, number>();
    for (let t = 0; t < 3000; t++) {
      const [hands, ruffs] = position(r, 2 + Math.floor(r() * 10));
      const lead = Math.floor(r() * 4);
      if (!hands[lead].length) continue;
      const order = [0, 1, 2, 3].map((k) => (lead + k) % 4);
      // Some of the trick already down, each card still in its hand (as the callers pass it).
      const plays: [number, PlanCard][] = [];
      const down = Math.floor(r() * 3);
      for (let k = 0; k < down; k++) {
        const seat = order[k];
        const options = refOptions(seat, hands, ruffs).filter((c) => c !== RUFF);
        plays.push([seat, options[Math.floor(r() * options.length)]]);
      }
      const seat = order[plays.length];
      for (const c of refOptions(seat, hands, ruffs)) {
        const line: [number, PlanCard][] = [...plays, [seat, c]];
        expect(planTrick(hands as unknown as PlanHands, ruffs, line))
          .toBe(refTrick(hands, ruffs, line, order, ref));
      }
    }
  });

  it('trumpLosers: the reference value, on lead and with one or three cards down', () => {
    const r = rng(1223);
    const ref = new Map<string, number>();
    let asked = 0;
    for (let t = 0; t < 3000; t++) {
      const [hands] = position(r, 1 + Math.floor(r() * 10));
      const [mine, left, partner, right] = hands;
      expect(trumpLosers(hands as unknown as PlanHands)).toBe(refLosers([mine, partner], [left, right], 0, ref));
      const any = (cards: number[]) => (cards.length ? cards[Math.floor(r() * cards.length)] : null);
      for (const led of mine) {
        const rest = mine.filter((v) => v !== led);
        expect(trumpLosers(hands as unknown as PlanHands, [led]))
          .toBe(refAfterLead(led, rest, partner, left, right, ref));
        const [b, c] = [any(left), any(partner)];
        expect(trumpLosers(hands as unknown as PlanHands, [led, b, c]))
          .toBe(refAfterThree(led, b, c, rest, partner, left, right, ref));
        asked++;
      }
    }
    expect(asked).toBeGreaterThan(2000);
  });
});
