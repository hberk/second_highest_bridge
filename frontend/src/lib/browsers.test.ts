// U12 (docs/REQUIREMENTS.md): the game on a browser that is missing something
// it uses. Here: storage that throws on every touch, as Safari's does with
// cookies blocked. The page once came up blank there, because one default
// read `typeof localStorage`, which throws too.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserStorage } from './saves';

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
