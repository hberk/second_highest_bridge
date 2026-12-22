// Suit play's solver must match bridge/suit_combos.py exactly: chances (floats
// included), the layouts made, every first card, the difficulty, the line
// against sample layouts, and even the number of positions searched.
// Fixtures: tests/fixtures/export_ts_fixtures.py (suit_combos.json).
import { describe, expect, it } from 'vitest';
import cases from './__fixtures__/suit_combos.json';
import { layouts, parseHolding, solve, winner, type Play } from './suitCombos';
import { BELT, type Ruleset } from './rulesets';

interface Case {
  north: string; south: string; target: number; value: number; exact: boolean;
  first: [string, number] | null; per_layout: boolean[]; first_cards: [string, number, number][];
  difficulty: number; lines: Record<string, (Play | string)[][]>; nodes: number; ruleset?: Ruleset;
}

describe('suit combinations', () => {
  for (const c of cases as unknown as Case[]) {
    it(`${c.north} opposite ${c.south}, make ${c.target}${c.ruleset ? ` (${c.ruleset})` : ''}`, () => {
      const sol = solve(c.north, c.south, c.target, c.ruleset);
      expect(sol.value).toBe(c.value);
      expect(sol.exact).toBe(c.exact);
      expect(sol.first).toEqual(c.first);
      expect(sol.perLayout).toEqual(c.per_layout);
      expect(sol.firstCards()).toEqual(c.first_cards);
      expect(sol.difficulty()).toBe(c.difficulty);
      for (const [i, tricks] of Object.entries(c.lines)) {
        expect(sol.line(Number(i)).map((t) => [...t.plays, t.winner])).toEqual(tricks);
      }
      expect(sol.search.nodes).toBe(c.nodes);
    }, 60_000);
  }

  it('chances add up and the trick rule is second-highest', () => {
    let sum = 0;
    for (const [, , p] of layouts(parseHolding('A9432'), parseHolding('K5'))) sum += p;
    expect(Math.abs(sum - 1)).toBeLessThan(1e-12);
    expect(winner([['N', 12], ['E', 3], ['S', 11], ['W', 0]])).toBe('S');
    expect(winner([['N', 0], ['E', null], ['S', null], ['W', 10]])).toBe('N');
    expect(winner([['N', 5], ['E', null], ['S', null], ['W', null]])).toBe('N');
  });

  it("Belt's trick rule is the highest card", () => {
    expect(winner([['N', 12], ['E', 3], ['S', 11], ['W', 0]], true)).toBe('N');
    expect(winner([['N', 0], ['E', null], ['S', null], ['W', 10]], true)).toBe('W');
    expect((cases as unknown as Case[]).filter((c) => c.ruleset === BELT).length).toBeGreaterThan(0);
  });
});
