// U12 (docs/REQUIREMENTS.md): the game on a browser that is missing something
// it uses. Storage that throws on every touch, as Safari's does with cookies
// blocked: the page once came up blank there, because one default read
// `typeof localStorage`, which throws too. And no WebAssembly, as in iPhone
// Lockdown Mode: the robots play on, Home and History say what is lost.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import { browserStorage } from './saves';
import { NO_WASM_REPLAY, NO_WASM_TABLE, hasWebAssembly, storageWorks } from './support';
import { Game } from './game.svelte';
import { prng } from './meanings';
import { legalPlays } from './engine/auction';
import { installWasmSampledSolver } from './dd/sampled';
import { DdAnalysis } from './dd/analysis.svelte';
import HomeView from './views/HomeView.svelte';
import HistoryView from './views/HistoryView.svelte';

const refuse = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };

function blockStorage(): void {
  const win = {};
  Object.defineProperty(win, 'localStorage', { get: refuse });
  vi.stubGlobal('window', win);
  Object.defineProperty(globalThis, 'localStorage', { get: refuse, configurable: true });
}

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('storage that throws', () => {
  it('is no storage, not an error', () => {
    blockStorage();
    expect(browserStorage()).toBeNull();
  });

  it('starts everything the page starts', async () => {
    blockStorage();
    const { settings } = await import('./settings.svelte');
    const { Game } = await import('./game.svelte');
    const { Trainer } = await import('./trainer.svelte');
    const { SuitTrainer } = await import('./suitTrainer.svelte');
    const { EarlySolver } = await import('./dd/early.svelte');
    const { BELT } = await import('./engine/rulesets');
    expect(() => settings.save()).not.toThrow();
    const game = new Game();
    expect(game.boardNum).toBe(1);
    new Trainer();
    new SuitTrainer();
    new SuitTrainer(undefined, undefined, BELT);
    new EarlySolver();
  });
});

describe('storage that refuses writes', () => {
  it('is storage that does not work', () => {
    const full = { setItem: () => { throw new DOMException('full', 'QuotaExceededError'); }, removeItem: () => {} } as unknown as Storage;
    expect(storageWorks(full)).toBe(false);
    expect(storageWorks(null)).toBe(false);
    const kept = new Map<string, string>();
    const fine = { setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) } as unknown as Storage;
    expect(storageWorks(fine)).toBe(true);
    expect(kept.size).toBe(0);
  });
});

/** A board to the end: South passes and plays its first legal card. */
function playBoard(game: Game): void {
  for (let step = 0; step < 500 && game.phase !== 'done'; step++) {
    if (game.phase === 'bidding') {
      if (game.auction.passedOut) return;
      game.humanBids('Pass');
    } else if (game.phase === 'auction_done') game.startPlay();
    else if (game.phase === 'playing') {
      const who = game.whoseTurn()!;
      game.humanPlays(who, legalPlays(game.hands[who], game.trick.length ? game.trick[0][1].suit : null)[0]);
    } else if (game.phase === 'trick_done') game.nextTrick();
  }
}

const noop = () => {};
const home = (props: Record<string, unknown>) => render(HomeView, { props: {
  game: new Game(null, prng(1)), onplay: noop, ontraining: noop, onchallenge: noop, onhowto: noop,
  onhistory: noop, onsettings: noop, onfriends: noop, ...props } }).body;

describe('no WebAssembly', () => {
  it('is seen', () => {
    expect(hasWebAssembly()).toBe(true);
    vi.stubGlobal('WebAssembly', undefined);
    expect(hasWebAssembly()).toBe(false);
  });

  it('fetches no solver and waits for none', async () => {
    vi.stubGlobal('WebAssembly', undefined);
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    await installWasmSampledSolver('solver.wasm');
    expect(fetched).not.toHaveBeenCalled();
  });

  it('says so on Home, once each', () => {
    expect(home({})).not.toContain('WebAssembly');
    expect(home({ noWasm: true })).toContain('WebAssembly is off in this browser');
    expect(home({ noStorage: true })).toContain('won’t let the game save');
  });

  it('plays boards, and History says why it cannot solve them', () => {
    vi.stubGlobal('WebAssembly', undefined);
    const game = new Game(null, prng(4));
    for (let i = 0; i < 6 && !game.history.some((r) => !r.passed_out); i++) {
      if (i) game.newBoard();
      playBoard(game);
    }
    const board = game.history.find((r) => !r.passed_out)!;
    expect(board.tricks_log.length).toBe(13);
    const page = render(HistoryView, { props: { records: [board], analysis: true } }).body;
    expect(page).toContain(NO_WASM_TABLE);
    expect(page).not.toContain('Show tricks and par');
    const dd = new DdAnalysis(board);
    dd.start();
    expect(dd.error).toBe('');
    expect(NO_WASM_REPLAY).toContain('WebAssembly');
  });
});
