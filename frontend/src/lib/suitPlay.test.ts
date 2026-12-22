// Suit play, played out: the defenders' replies, the grade of each card, and
// the summary the result card shows.
import { describe, expect, it } from 'vitest';
import puzzles from '../../../data/suit_puzzles.json';
import beltPuzzles from '../../../data/belt_suit_puzzles.json';
import { BELT } from './engine/rulesets';
import { SuitPlay, drawLayout, type SuitPuzzle } from './suitPlay';
import { SuitTrainer } from './suitTrainer.svelte';
import { parseHolding } from './engine/suitCombos';

const A9432: SuitPuzzle = { id: 0, north: 'A9432', south: 'K5', target: 4, chance: 0.68, difficulty: 1.03, level: 'medium' };

/** Play the first card that keeps the best chance, whenever it's ours. */
function playBest(p: SuitPlay) {
  while (p.turn) {
    const [seat, card] = p.assess()!.bestCards[0];
    p.play(seat, card);
  }
}

function layoutOf(p: SuitPlay, west: string): number {
  return p.sol.splits.findIndex(([, w]) => w === parseHolding(west));
}

describe('suit play', () => {
  it('grades a small first lead and lets the defenders punish it', () => {
    const probe = new SuitPlay(A9432, 0);
    const p = new SuitPlay(A9432, layoutOf(probe, 'QJT87'));
    expect(p.turn).toBe('lead');
    p.play('N', 0); // the 2
    expect(p.trick.map(([s, r]) => [s, r])).toEqual([['N', 0], ['E', 4]]); // East's 6
    expect(p.steps[0].lead).toBe(true);
    expect(p.steps[0].chance).toBeCloseTo(0.499, 3);
    expect(p.steps[0].best).toBeCloseTo(0.68, 3);
    expect(p.steps[0].bestCards).toEqual([['N', 12], ['N', 7], ['S', 11], ['S', 3]]);
    expect(p.turn).toBe('S');
    playBest(p);
    expect(p.done).toBe(true);
    expect(p.made).toBe(false);
    expect(p.yourChance).toBeCloseTo(0.499, 3);
  });

  it('the best line makes the target on a 4-2 split', () => {
    const probe = new SuitPlay(A9432, 0);
    const p = new SuitPlay(A9432, layoutOf(probe, 'QJT8'));
    playBest(p);
    expect(p.made).toBe(true);
    expect(p.steps.every((s) => s.chance === s.best)).toBe(true);
    expect(p.splits().find((r) => r.west === 3)!.made).toBeLessThan(0.05);
  });

  it('draws layouts by their chance', () => {
    const p = new SuitPlay(A9432, 0);
    expect(drawLayout(p.sol, () => 0)).toBe(0);
    expect(drawLayout(p.sol, () => 0.999999)).toBe(p.sol.splits.length - 1);
  });

  it('the puzzle list is ranked easy to hard', () => {
    const list = puzzles as SuitPuzzle[];
    expect(list.length).toBeGreaterThan(20);
    for (let i = 1; i < list.length; i++) expect(list[i].difficulty).toBeGreaterThanOrEqual(list[i - 1].difficulty);
  });
});

describe('the puzzle list', () => {
  it('every tenth puzzle solves in the browser to the chance and difficulty stored', () => {
    const list = puzzles as SuitPuzzle[];
    for (let i = 0; i < list.length; i += 10) {
      const p = new SuitPlay(list[i], 0);
      expect(Math.round(p.sol.value * 10000) / 10000).toBe(list[i].chance);
      expect(Math.round(p.sol.difficulty() * 1000) / 1000).toBe(list[i].difficulty);
      expect(p.sol.exact).toBe(true);
    }
  }, 300_000);

  it('has fifty puzzles at each level', () => {
    const list = puzzles as SuitPuzzle[];
    for (const level of ['easy', 'medium', 'hard']) expect(list.filter((p) => p.level === level).length).toBe(50);
  });
});

describe('the trainer', () => {
  it('plays a puzzle through, keeps the result and moves on', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage;
    const t = new SuitTrainer(storage, () => 0.5);
    t.start(true);
    const p = t.play!;
    while (p.turn) {
      const [seat, card] = p.assess()!.bestCards[0];
      t.playCard(seat, card);
    }
    expect(t.results[t.puzzle.id]).toBe(1);
    expect(t.record('easy')).toEqual({ tried: 1, best: 1 });
    t.next(true);
    expect(t.number).toBe(2);
    const again = new SuitTrainer(storage, () => 0.5);
    expect(again.number).toBe(2);
    expect(again.results).toEqual(t.results);
    again.setLevel('hard', true);
    expect(again.puzzle.level).toBe('hard');
  });

  it('keeps every try and replays it exactly', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage;
    let seed = 0.13;
    const t = new SuitTrainer(storage, () => (seed = (seed * 9301 + 0.49297) % 1));
    const played = [];
    for (let n = 0; n < 3; n++) {
      t.start(true);
      const p = t.play!;
      // The last card each time: not always the best line.
      while (p.turn) {
        const can = p.playable();
        const seat = can.N.length ? 'N' : 'S';
        t.playCard(seat, (seat === 'N' ? can.N : can.S).at(-1)!);
      }
      played.push({ id: p.puzzle.id, tricks: p.tricks, kept: p.kept, steps: p.steps });
      t.next(true);
    }
    const again = new SuitTrainer(storage, () => 0.5);
    expect(again.tries.map((x) => x.id)).toEqual(played.map((x) => x.id));
    played.forEach((was, i) => {
      expect(again.open(i)).toBe(true);
      const v = again.viewing!;
      expect(v.tricks).toEqual(was.tricks);
      expect(v.kept).toBe(was.kept);
      expect(v.steps).toEqual(was.steps);
    });
    expect(again.open(null)).toBe(false);
    expect(again.viewing).toBeNull();
    // A damaged try is dropped, the rest kept.
    const saved = JSON.parse(store.get('shb-suit-v1')!);
    saved.tries.push({ id: 'x' });
    store.set('shb-suit-v1', JSON.stringify(saved));
    expect(new SuitTrainer(storage).tries).toHaveLength(3);
  });
});

describe("Buy it or belt it's Suit play", () => {
  const AQ: SuitPuzzle = { id: 0, north: 'AQ', south: '32', target: 2, chance: 0.5, difficulty: 0, level: 'easy' };

  it('plays with the highest card winning: the finesse works when the king is onside', () => {
    const probe = new SuitPlay(AQ, 0, BELT);
    const onside = new SuitPlay(AQ, layoutOf(probe, 'K'), BELT);
    playBest(onside);
    expect(onside.made).toBe(true);
    expect(onside.tricks[0].winner).toBe('N');   // the queen wins: under second highest it couldn't
    expect(onside.sol.value).toBeCloseTo(0.5, 12);
    const off = new SuitPlay(AQ, probe.sol.splits.findIndex(([e]) => e === parseHolding('K')), BELT);
    playBest(off);
    expect(off.made).toBe(false);
  });

  it('every tenth Belt puzzle solves in the browser to the chance and difficulty stored', () => {
    const list = beltPuzzles as SuitPuzzle[];
    expect(list.filter((p) => p.level === 'easy').length).toBe(50);
    for (let i = 1; i < list.length; i++) expect(list[i].difficulty).toBeGreaterThanOrEqual(list[i - 1].difficulty);
    for (let i = 0; i < list.length; i += 10) {
      const p = new SuitPlay(list[i], 0, BELT);
      expect(Math.round(p.sol.value * 10000) / 10000).toBe(list[i].chance);
      expect(Math.round(p.sol.difficulty() * 1000) / 1000).toBe(list[i].difficulty);
      expect(p.sol.exact).toBe(true);
    }
  }, 300_000);

  it('has its own puzzles and its own save', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage;
    const t = new SuitTrainer(storage, () => 0.5, BELT);
    expect(t.puzzles).toBe(beltPuzzles);
    t.start(true);
    const p = t.play!;
    expect(p.sol.search.highest).toBe(true);
    while (p.turn) {
      const [seat, card] = p.assess()!.bestCards[0];
      t.playCard(seat, card);
    }
    t.next(true);
    expect(store.has('shb-suit-belt-v1')).toBe(true);
    expect(store.has('shb-suit-v1')).toBe(false);
    expect(new SuitTrainer(storage).number).toBe(1);
    const again = new SuitTrainer(storage, () => 0.5, BELT);
    expect(again.number).toBe(2);
    expect(again.open(0)).toBe(true);
    expect(again.viewing!.tricks).toEqual(p.tricks);
  });
});
