// The deal's double dummy table for History: the solver's whole-deal value
// against a stored training table, and stored challenge tables giving the
// challenge's own par.
import { describe, expect, it, vi } from 'vitest';
import training from '$root/data/training_deals.json';
import { PLAYERS } from '../engine/auction';
import { STRAINS, parseHand, type Card, type Seat } from '../engine/card';
import { dealIds, handsFor, par } from '../engine/challenge';
import { DdSolver } from './solver';
import { DdTable, parOf } from './table.svelte';
import wasmData from './solver.wasm?inline';
import { UPDATED, goneAfterDeploy } from './updated';

const LHO: Record<Seat, Seat> = { North: 'East', East: 'South', South: 'West', West: 'North' };

describe("History's tricks and par", () => {
  it("solves a whole deal's table as stored", async () => {
    const solver = await DdSolver.fromBytes(await (await fetch(wasmData)).arrayBuffer());
    const d = training.deals[0];
    const hands = Object.fromEntries(PLAYERS.map((p) => [p, parseHand(d.hands[p])])) as Record<Seat, Card[]>;
    for (const strain of STRAINS) {
      solver.load({ hands, leader: 'North', strain, plays: [] });
      for (const decl of PLAYERS) {
        const ns = solver.value(LHO[decl]);
        expect(decl === 'North' || decl === 'South' ? ns : 13 - ns)
          .toBe((d.tricks as Record<string, number>)[`${strain}:${decl}`]);
      }
    }
  }, 300_000);

  it('knows every challenge deal, with the challenge par', () => {
    for (const id of dealIds().slice(0, 40)) {
      const t = new DdTable(handsFor(id));
      expect(t.done).toBe(true);
      expect(parOf(t.tricks, 'E/W')).toEqual(par(id, 'N/S', 'E/W'));
    }
  });

  it('leaves any other deal to solve', () => {
    const d = training.deals[1];
    const hands = Object.fromEntries(PLAYERS.map((p) => [p, parseHand(d.hands[p])])) as Record<Seat, Card[]>;
    expect(new DdTable(hands).done).toBe(false);
  });
});

describe('a page left open across a deploy (E9)', () => {
  /** A worker whose script never loads, as one named by an older build does. */
  class DeadWorker {
    onmessage: unknown = null;
    onerror: ((e: { message: string; preventDefault(): void }) => void) | null = null;
    constructor() { setTimeout(() => this.onerror?.({ message: '', preventDefault() {} }), 0); }
    postMessage() {}
    terminate() {}
  }
  const unknownDeal = () => {
    const d = training.deals[2];
    return Object.fromEntries(PLAYERS.map((p) => [p, parseHand(d.hands[p])])) as Record<Seat, Card[]>;
  };

  for (const [status, said] of [[404, UPDATED], [200, 'the solver stopped.']] as const) {
    it(`says ${status === 404 ? 'to reload when the solver\'s file has gone' : 'the solver stopped otherwise'}`, async () => {
      vi.stubGlobal('Worker', DeadWorker);
      const heads: string[] = [];
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        heads.push(String(init.method));
        return new Response(null, { status });
      });
      try {
        const t = new DdTable(unknownDeal());
        t.start();
        await new Promise((r) => setTimeout(r, 10));
        expect(heads).toEqual(['HEAD']);
        expect(t.error).toBe(said);
        expect(t.running).toBe(false);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  }

  it('offline is not a deploy', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('offline'); });
    try {
      expect(await goneAfterDeploy('x.js')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
