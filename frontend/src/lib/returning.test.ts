import { describe, expect, it } from 'vitest';
import { returning } from './returning';

const storage = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } } as Storage;
};

describe('returning', () => {
  it('is new on the first day and returning from the next', () => {
    const s = storage();
    expect(returning(() => s, new Date('2026-12-28T10:00:00Z'))).toBe(false);
    expect(returning(() => s, new Date('2026-12-28T23:00:00Z'))).toBe(false);
    expect(returning(() => s, new Date('2026-12-29T01:00:00Z'))).toBe(true);
  });

  it('counts as new with no storage', () => {
    expect(returning(() => { throw new Error('blocked'); })).toBe(false);
  });
});
