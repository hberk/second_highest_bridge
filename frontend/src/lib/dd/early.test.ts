// The background solver of tricks 1-2 (A3): what it asks the worker, in what
// order, what it keeps on the device, and how History's analysis joins it.
// The worker is a stand-in answering at once: the solver itself is checked
// against Python in dd.test.ts.
import { describe, expect, it } from 'vitest';
import { flushSync } from 'svelte';
import { fromLinFile } from '../lin';
import type { PlayedBoard } from './solver';
import { DdAnalysis } from './analysis.svelte';
import { EarlySolver, earlyDecisions, earlyKey, type SolverWorker } from './early.svelte';

const B0 = fromLinFile(`pn|South,West,North,East|st||md|3S85HKJ6DKQ2CT9872,ST9742H95DJ54CQ53,SAKQJ63HAQ3DA7CKJ,SHT8742DT9863CA64|rh||ah|Board 1|sv|o|mb|2C!|an|22+ HCP. Strong, forcing. Artificial.|mb|p!|an|No action.|mb|2N!|an|8+ HCP, balanced. Positive.|mb|p!|an|No action.|mb|3S!|an|Natural, !S.|mb|p!|an|No action.|mb|3N!|an|To play.|mb|p!|an|No action.|mb|4S!|an|To play, !S.|mb|p!|an|No action.|mb|p!|an|Game reached.|mb|d!|an|Penalty: 4+ !S.|mb|p!|an|Game reached.|mb|p!|an|Partner's penalty double stands.|mb|p!|an|Game reached.|pg||pc|D9|pc|DQ|pc|D4|pc|DA|pg||pc|S8|pc|S9|pc|S3|pc|H2|pg||pc|S5|pc|S7|pc|S6|pc|D3|pg||pc|HQ|pc|H7|pc|HJ|pc|H5|pg||pc|C9|pc|CQ|pc|CJ|pc|CA|pg||pc|S2|pc|SJ|pc|H4|pc|C7|pg||pc|S4|pc|SQ|pc|C4|pc|H6|pg||pc|DJ|pc|D7|pc|D8|pc|DK|pg||pc|ST|pc|SK|pc|D6|pc|D2|pg||pc|C3|pc|CK|pc|C6|pc|C8|pg||pc|C2|pc|C5|pc|H3|pc|H8|pg||pc|CT|pc|D5|pc|SA|pc|HT|pg||pc|HA|pc|DT|pc|HK|pc|H9|pg||`)[0];
const B3 = fromLinFile(`pn|South,West,North,East|st||md|2SQJ74HK9765D974CA,SAK93HQ32DQCQJT85,S85HA4DKJ532CK932,ST62HJT8DAT86C764|rh||ah|Board 4|sv|b|mb|1C!|an|3+ !C, 11-21 HCP.|mb|1D!|an|5+ !D, 8-17 HCP. Overcall.|mb|p!|an|Nothing to show.|mb|2C!|an|Cuebid: 3+ !D, 10+ HCP. Artificial.|mb|p!|an|Partner has passed; not enough to bid again alone.|mb|2D!|an|Minimum, !D.|mb|p!|an|Nothing to show.|mb|p!|an|No game.|mb|p!|an|Partner has passed; not enough to bid again alone.|pg||pc|C6|pc|CA|pc|CT|pc|CK|pg||pc|C2|pc|C4|pc|D7|pc|CJ|pg||pc|SJ|pc|SK|pc|S5|pc|S2|pg||pc|S7|pc|SA|pc|S8|pc|ST|pg||pc|HT|pc|HK|pc|H2|pc|HA|pg||pc|S4|pc|S9|pc|H4|pc|S6|pg||pc|C7|pc|D9|pc|C5|pc|C3|pg||pc|H5|pc|HQ|pc|DK|pc|HJ|pg||pc|C9|pc|H8|pc|D4|pc|C8|pg||pc|SQ|pc|S3|pc|D2|pc|DA|pg||pc|DJ|pc|D6|pc|H6|pc|DQ|pg||pc|D3|pc|D8|pc|H7|pc|H3|pg||pc|D5|pc|DT|pc|H9|pc|CQ|pg||`)[0];

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

/** Answers each decision with one card worth the decision's index; a board
 *  in spades is refused. `hold` keeps answers back until `flush`. */
class FakeWorker implements SolverWorker {
  onmessage: SolverWorker['onmessage'] = null;
  onerror: SolverWorker['onerror'] = null;
  asked: [string | null, number][] = [];
  terminated = false;
  board: PlayedBoard | null = null;
  held: (() => void)[] = [];
  constructor(private hold = false) {}
  postMessage(msg: { board?: PlayedBoard; order: number[] }): void {
    if (msg.board) this.board = msg.board;
    const board = this.board!;
    for (const i of msg.order) this.asked.push([board.strain, i]);
    const answer = () => {
      if (this.terminated) return;
      if (board.strain === 'S' && board.leader === 'East' && board.plays.length === 52 && refuseSpades) {
        this.onmessage?.({ data: { error: 'double dummy: play 3 is not legal' } });
        return;
      }
      for (const i of msg.order) this.onmessage?.({ data: { i, values: [['AS', i % 14]] } });
      this.onmessage?.({ data: { done: true } });
    };
    if (this.hold) this.held.push(answer); else answer();
  }
  flush(): void {
    const h = this.held;
    this.held = [];
    for (const f of h) f();
  }
  terminate(): void { this.terminated = true; }
}
let refuseSpades = false;

function setup(storage = new MemoryStorage(), hold = false) {
  const workers: FakeWorker[] = [];
  const e = new EarlySolver(storage as unknown as Storage, () => {
    const w = new FakeWorker(hold);
    workers.push(w);
    return w;
  });
  return { e, workers, storage };
}

describe('background solving of tricks 1-2', () => {
  it('solves the first two tricks, latest card first, keeps them and frees the worker', () => {
    const { e, workers, storage } = setup();
    expect(earlyDecisions(B0)).toEqual([7, 6, 5, 4, 3, 2, 1, 0]);
    e.add(B0);
    expect(workers).toHaveLength(1);
    expect(workers[0].asked.map(([, i]) => i)).toEqual([7, 6, 5, 4, 3, 2, 1, 0]);
    expect(e.done(B0)).toBe(true);
    expect(e.solving(B0)).toBe(false);
    expect(workers[0].terminated).toBe(true);
    const kept = JSON.parse(storage.getItem('shb-dd-early-v1')!);
    expect(kept[earlyKey(B0)][7]).toEqual({ AS: 7 });
  });

  it('never solves a board twice, after a reload too', () => {
    const { e, storage } = setup();
    e.add(B0);
    const again = setup(storage);
    expect(again.e.done(B0)).toBe(true);
    again.e.add(B0);
    again.e.prioritise(B0);
    again.e.resume([B0]);
    expect(again.workers).toHaveLength(0);
  });

  it('picks up a board left half done when the app opens again', () => {
    const { e, workers, storage } = setup(new MemoryStorage(), true);
    e.add(B0);
    workers[0].flush(); // decision 7 only
    expect(e.values[earlyKey(B0)]).toEqual({ 7: { AS: 7 } });
    const again = setup(storage);
    again.e.resume([B3, B0]);
    expect(again.workers[0].asked.map(([, i]) => i)).toEqual([6, 5, 4, 3, 2, 1, 0]);
    expect(again.e.done(B0)).toBe(true);
    // A board never started waits until it's shown.
    expect(again.e.values[earlyKey(B3)]).toBeUndefined();
  });

  it('puts the board History shows first, stopping another board\'s decision', () => {
    const { e, workers } = setup(new MemoryStorage(), true);
    e.add(B0);
    e.prioritise(B3);
    expect(workers[0].terminated).toBe(true);
    expect(workers[1].board?.strain).toBe(B3.contract!.strain);
    for (let k = 0; k < 8; k++) workers[1].flush();
    expect(e.done(B3)).toBe(true);
    // Then B0 again, from its first decision.
    for (let k = 0; k < 8; k++) workers[1].flush();
    expect(e.done(B0)).toBe(true);
  });

  it('gives up on a board the solver refuses and goes on to the next', () => {
    refuseSpades = true;
    try {
      const { e } = setup();
      e.add(B0);
      expect(e.failed[earlyKey(B0)]).toBe(true);
      e.add(B3);
      expect(e.done(B3)).toBe(true);
      e.prioritise(B0);
      expect(e.solving(B0)).toBe(false);
    } finally {
      refuseSpades = false;
    }
  });

  it("feeds History's analysis, which keeps tricks 3-13 to itself", () => {
    const { e, workers } = setup(new MemoryStorage(), true);
    e.add(B0);
    workers[0].flush();
    // No Worker in Node: the analysis's own range can't start, the early one can.
    const a = new DdAnalysis(B0, { early: e });
    a.start();
    expect(a.values[7]).toEqual({ AS: 7 });
    expect(a.earlyRunning).toBe(true);
    workers[0].flush();
    flushSync();
    expect(a.values[6]).toEqual({ AS: 6 });
    a.stop();
    workers[0].flush();
    expect(a.values[5]).toBeUndefined();
    expect(e.values[earlyKey(B0)][5]).toEqual({ AS: 5 });
  });
});
