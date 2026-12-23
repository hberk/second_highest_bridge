// The suit plan on bit masks with alpha-beta (ai.ts planTrick, planSuit) gives
// exactly the values of the list version it replaced, which ai.py's
// `_plan_trick` and `_plan_suit` still are. The reference below is that
// version, kept as it was.
import { describe, expect, it } from 'vitest';
import { planSuit, planTrick, type PlanCard, type PlanHands } from './ai';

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

describe('suit plan on bit masks', () => {
  it('planSuit: the reference value on 3,000 random positions, each leader', () => {
    const r = rng(20261223);
    const fast = new Map<number, number>();
    const ref = new Map<string, number>();
    for (let t = 0; t < 3000; t++) {
      const [hands, ruffs] = position(r, 1 + Math.floor(r() * 11));
      for (const leader of [null, 0, 2]) {
        expect(planSuit(hands as unknown as PlanHands, ruffs, leader, fast))
          .toBe(refSuit(hands, ruffs, leader, ref));
      }
    }
  });

  it('planTrick: the reference value for each card, a trick under way', () => {
    const r = rng(7);
    const fast = new Map<number, number>();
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
        expect(planTrick(hands as unknown as PlanHands, ruffs, line, order, fast))
          .toBe(refTrick(hands, ruffs, line, order, ref));
      }
    }
  });
});
