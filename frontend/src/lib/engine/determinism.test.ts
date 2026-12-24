// The web app's robots decide from the deal and the play, never from chance or
// the clock (REQUIREMENTS K2, E13): the robot table, the bench's same-cards
// hash and the fixtures depend on it. Their sampling goes through the seeded
// `prng` in meanings.ts. Dealing (card.ts) is chance by design and not a robot.
// The Python twin is tests/test_determinism.py.
import { describe, expect, it } from 'vitest';

const SOURCES = {
  ...import.meta.glob(['./ai.ts', './gib.ts', './belt.ts', './beltBidding.ts'], { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../meanings.ts', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;
const ROBOT_FILES = ['./ai.ts', './gib.ts', './belt.ts', './beltBidding.ts', '../meanings.ts'];
const BANNED = /Math\.random|Date\.now|new Date\(|performance\.now|crypto\./;

describe('the robots use no chance or clock', () => {
  for (const file of ROBOT_FILES) {
    it(file, () => {
      expect(SOURCES[file], file).toBeTypeOf('string');
      const lines = SOURCES[file].split('\n');
      const hits = lines
        .map((text: string, i: number) => ({ line: i + 1, code: text.split('//')[0] }))
        .filter(({ code }) => BANNED.test(code))
        .map(({ line, code }) => `${file}:${line}: ${code.trim()}`);
      expect(hits).toEqual([]);
    });
  }

  it('the scan would catch one', () => {
    expect(BANNED.test('const x = Math.random();')).toBe(true);
  });
});
