// Every solved deal library packs and rebuilds exactly (dealCodec.ts, E2):
// read here as plain JSON from disk, past the build's packing.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeDeals, encodeDeals, type PlainDeal } from './dealCodec';
import library from '$root/data/solved_deals.json';

const dataDir = new URL('../../../data/', import.meta.url);
const files = readdirSync(dataDir).filter((f) => f.endsWith('_deals.json'));

describe('the packed deal libraries', () => {
  it('cover all six libraries', () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
  });
  for (const file of files) {
    it(file, () => {
      const plain = JSON.parse(readFileSync(new URL(file, dataDir), 'utf8')).deals as PlainDeal[];
      const packed = encodeDeals(plain);
      expect(decodeDeals(packed)).toEqual(plain);
      expect(packed.owners.length).toBe(52 * plain.length);
    });
  }
  it('the app imports the packed form and gets the plain deals', () => {
    const plain = JSON.parse(readFileSync(new URL('solved_deals.json', dataDir), 'utf8'));
    expect(library).toEqual(plain);
  });
  it('refuses a library that would not rebuild', () => {
    const plain = JSON.parse(readFileSync(new URL('solved_deals.json', dataDir), 'utf8')).deals as PlainDeal[];
    const bad = structuredClone(plain.slice(0, 1));
    bad[0].hands.North = bad[0].hands.North.split(' ').reverse().join(' ');
    expect(() => encodeDeals(bad)).toThrow();
  });
});
