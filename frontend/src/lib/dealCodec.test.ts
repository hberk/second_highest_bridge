// Every solved deal library packs and rebuilds exactly (dealCodec.ts, E2):
// read here as raw text, past the build's packing.
import { describe, expect, it } from 'vitest';
import { decodeDeals, encodeDeals, type PlainDeal } from './dealCodec';
import library from '$root/data/solved_deals.json';

const raw = import.meta.glob('../../../data/*_deals.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const files = Object.keys(raw).map((path) => path.split('/').pop()!);
const read = (file: string) => JSON.parse(raw[`../../../data/${file}`]);

describe('the packed deal libraries', () => {
  it('cover all six libraries', () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
  });
  for (const file of files) {
    it(file, () => {
      const plain = read(file).deals as PlainDeal[];
      const packed = encodeDeals(plain);
      expect(decodeDeals(packed)).toEqual(plain);
      expect(packed.owners.length).toBe(52 * plain.length);
    });
  }
  it('the app imports the packed form and gets the plain deals', () => {
    const plain = read('solved_deals.json');
    expect(library).toEqual(plain);
  });
  it('refuses a library that would not rebuild', () => {
    const plain = read('solved_deals.json').deals as PlainDeal[];
    const bad = structuredClone(plain.slice(0, 1));
    bad[0].hands.North = bad[0].hands.North.split(' ').reverse().join(' ');
    expect(() => encodeDeals(bad)).toThrow();
  });
});
