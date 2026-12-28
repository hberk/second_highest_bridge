// Tricks 1-2 of the History replayer's double dummy analysis, solved in the
// background (requirement A3). They take seconds a board, more on a phone, so
// they start when the board ends, while the next one is played, one board at
// a time and one decision at a time, and are kept on this device: a board is
// never solved twice, and one left half done is picked up when the app opens
// again. Tricks 3-13 take about a second, so DdAnalysis solves those itself
// when the board is shown and nothing of them is kept.
import { cardKey } from '../engine/card';
import type { HistoryRecord } from '../saves';
import { browserStorage } from '../saves';
import { dealKey } from './table.svelte';
import type { PlayedBoard } from './solver';
import workerUrl from './worker.ts?worker&url';
import { hasWebAssembly } from '../support';

/** Decisions with more cards than this in hand are solved here: tricks 1-2. */
export const EARLY_CARDS = 11;
const EARLY_DECISIONS = 4 * (13 - EARLY_CARDS);

const STORE_KEY = 'shb-dd-early-v1';
/** Boards kept, a few hundred bytes each. */
const STORE_MAX = 300;

/** Decision index -> card key -> N/S tricks for the rest, as on DdAnalysis. */
export type Values = Record<number, Record<string, number>>;

/** One string per played board: its game, deal, strain and every card played.
 *  The alerts and the result don't change a value, so they're left out. */
export function earlyKey(r: HistoryRecord): string {
  return [r.ruleset ?? '', dealKey(r.initial_hands), r.contract?.strain ?? '', r.tricks_log[0]?.leader ?? '',
    r.tricks_log.flatMap((t) => t.plays.map(([, c]) => cardKey(c))).join(' ')].join('|');
}

/** The decisions this module solves on a board, latest first. */
export function earlyDecisions(r: HistoryRecord): number[] {
  const n = Math.min(EARLY_DECISIONS, r.tricks_log.reduce((k, t) => k + t.plays.length, 0));
  return Array.from({ length: n }, (_, k) => n - 1 - k);
}

/** The worker's side of worker.ts, so the tests can stand in for it. */
export interface SolverWorker {
  onmessage: ((e: { data: WorkerMessage }) => void) | null;
  onerror: ((e: { message: string; preventDefault(): void }) => void) | null;
  postMessage(msg: { board?: PlayedBoard; order: number[] }): void;
  terminate(): void;
}
type WorkerMessage = { ready?: boolean; i?: number; values?: [string, number][]; done?: boolean; error?: string };

function defaultWorker(): SolverWorker | null {
  if (typeof Worker === 'undefined' || !hasWebAssembly()) return null;
  return new Worker(workerUrl, { type: 'module' }) as unknown as SolverWorker;
}

export class EarlySolver {
  /** Board key -> the decisions solved so far. */
  values = $state<Record<string, Values>>({});
  /** The boards waiting, the one being solved first. */
  queue = $state.raw<{ key: string; record: HistoryRecord }[]>([]);
  /** Boards the solver refused, or that failed: not tried again this visit. */
  failed = $state<Record<string, true>>({});

  private worker: SolverWorker | null = null;
  /** The board loaded in the worker, and the decision it is solving. */
  private loaded: string | null = null;
  private asked: number | null = null;
  private listeners = new Map<string, Set<(i: number, v: Record<string, number>) => void>>();

  constructor(private storage: Storage | null = browserStorage(),
    private makeWorker: () => SolverWorker | null = defaultWorker) {
    this.values = this.load();
  }

  private load(): Record<string, Values> {
    try {
      const v = JSON.parse(this.storage?.getItem(STORE_KEY) ?? '{}');
      if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
      const out: Record<string, Values> = {};
      for (const [k, b] of Object.entries(v)) {
        if (!b || typeof b !== 'object' || Array.isArray(b)) continue;
        const vals: Values = {};
        for (const [i, row] of Object.entries(b as Record<string, unknown>)) {
          const n = Number(i);
          if (!Number.isInteger(n) || n < 0 || n >= EARLY_DECISIONS || !row || typeof row !== 'object') continue;
          const cells = Object.entries(row as Record<string, unknown>);
          if (cells.length && cells.every(([, t]) => Number.isInteger(t) && (t as number) >= 0 && (t as number) <= 13)) {
            vals[n] = row as Record<string, number>;
          }
        }
        out[k] = vals;
      }
      return out;
    } catch {
      return {};
    }
  }

  private save(): void {
    try {
      const all = $state.snapshot(this.values) as Record<string, Values>;
      const keys = Object.keys(all);
      for (const k of keys.slice(0, Math.max(0, keys.length - STORE_MAX))) delete all[k];
      this.storage?.setItem(STORE_KEY, JSON.stringify(all));
    } catch {
      // Storage full or blocked: the values are still shown, just not kept.
    }
  }

  /** Every early decision of the board is in. */
  done(r: HistoryRecord): boolean {
    const v = this.values[earlyKey(r)];
    return !!v && earlyDecisions(r).every((i) => v[i]);
  }

  /** The board is waiting or being solved. */
  solving(r: HistoryRecord): boolean {
    const k = earlyKey(r);
    return this.queue.some((q) => q.key === k);
  }

  /** A board just finished: solve it next, behind any board History shows. */
  add(r: HistoryRecord): void {
    this.enqueue(r, false);
  }

  /** History shows this board: solve it first. A decision of another board
   *  is stopped (it's asked again later), since one can take a while. */
  prioritise(r: HistoryRecord): void {
    if (this.asked !== null && this.loaded !== earlyKey(r) && !this.done(r) && !this.failed[earlyKey(r)]) this.stopWorker();
    this.enqueue(r, true);
  }

  /** On opening the app: carry on with the boards left half done. Boards
   *  played before there was any background solving wait to be shown. */
  resume(history: HistoryRecord[]): void {
    for (const r of [...history].reverse()) if (this.values[earlyKey(r)] && !this.done(r)) this.enqueue(r, false);
  }

  /** `fn` gets each decision of the board as it's solved. Returns the undo. */
  listen(r: HistoryRecord, fn: (i: number, v: Record<string, number>) => void): () => void {
    const k = earlyKey(r);
    let set = this.listeners.get(k);
    if (!set) this.listeners.set(k, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }

  private enqueue(r: HistoryRecord, front: boolean): void {
    if (!r.contract || r.passed_out || !r.tricks_log.length) return;
    const key = earlyKey(r);
    if (this.failed[key] || this.done(r)) return;
    // Marked as started, so a reload picks it up again.
    if (!this.values[key]) {
      this.values[key] = {};
      this.save();
    }
    const rest = this.queue.filter((q) => q.key !== key);
    const item = { key, record: $state.snapshot(r) as HistoryRecord };
    if (front) this.queue = [item, ...rest];
    else {
      // Behind the board in hand (it keeps going), ahead of older ones.
      const head = rest.length && rest[0].key === this.loaded ? [rest[0]] : [];
      this.queue = [...head, item, ...rest.slice(head.length)];
    }
    this.next();
  }

  /** Ask for the next decision, unless one is being solved. */
  private next(): void {
    if (this.asked !== null) return;
    while (this.queue.length) {
      const { key, record } = this.queue[0];
      const vals = this.values[key] ?? {};
      const i = earlyDecisions(record).find((d) => !vals[d]);
      if (i === undefined) {
        this.queue = this.queue.slice(1);
        continue;
      }
      if (!this.worker) {
        this.worker = this.makeWorker();
        if (!this.worker) return;
        this.loaded = null;
        const w = this.worker;
        w.onmessage = (e) => this.receive(w, e.data);
        w.onerror = (e) => {
          e.preventDefault();
          if (this.worker === w) this.drop(false);
        };
      }
      const c = record.contract!;
      const board: PlayedBoard | undefined = this.loaded === key ? undefined : {
        hands: record.initial_hands,
        leader: record.tricks_log[0]?.leader ?? c.leader,
        strain: c.strain,
        plays: record.tricks_log.flatMap((t) => t.plays.map(([, card]) => card)),
        ruleset: record.ruleset ?? null,
      };
      this.loaded = key;
      this.asked = i;
      this.worker.postMessage({ board, order: [i] });
      return;
    }
    // Nothing left: free the solver's memory.
    this.stopWorker();
  }

  private receive(w: SolverWorker, msg: WorkerMessage): void {
    if (w !== this.worker) return;
    if (msg.error) {
      // A board the solver refuses is dropped; a solver that didn't load
      // leaves the queue for the next board to try again.
      this.drop(!msg.error.startsWith("couldn't load"));
    } else if (msg.values && msg.i !== undefined) {
      const key = this.loaded!;
      const v = Object.fromEntries(msg.values);
      this.values[key] = { ...this.values[key], [msg.i]: v };
      this.save();
      for (const fn of this.listeners.get(key) ?? []) fn(msg.i, v);
    } else if (msg.done) {
      this.asked = null;
      this.next();
    }
  }

  /** The worker failed: stop, and with `refused` give up on its board. */
  private drop(refused: boolean): void {
    const key = this.loaded;
    this.stopWorker();
    if (refused && key) {
      this.failed[key] = true;
      this.queue = this.queue.filter((q) => q.key !== key);
      this.next();
    } else {
      this.queue = [];
    }
  }

  private stopWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    this.loaded = null;
    this.asked = null;
  }
}

/** The one background solver of the page. */
export const early = new EarlySolver();
