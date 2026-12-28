// Saves from earlier releases still load (REQUIREMENTS E9). Each file in
// frozen-saves/ is every localStorage item one release left after playing
// with its own code (scripts/freeze-save.test.ts says how one is made): solo
// boards in each of its games, a challenge board, a LIN import, a table
// board, Bidding training, changed settings and a board left half played.
// Today's app must read all of it, drop nothing, and grade every board the
// way it was graded. Then: what a save version change must come with, and
// that a page left open across a deploy never writes over a newer save.
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import OutdatedBar from './components/OutdatedBar.svelte';
import appSource from '../App.svelte?raw';
import { Game, LIVE_KEY, LIVE_VERSION } from './game.svelte';
import { Trainer, TRAINING_KEY, BELT_TRAINING_KEY, BELTED_TRAINING_KEY, TRAINING_VERSION } from './trainer.svelte';
import { prng } from './meanings';
import { legalPlays } from './engine/auction';
import { fromLin, toLin } from './lin';
import { BELT, BELTED, SECOND_HIGHEST, type Ruleset } from './engine/rulesets';
import {
  BACKUP_KEY, MIGRATIONS, SAVE_KEY, SAVE_VERSION, loadGames, migrate, newerSave, type HistoryRecord, type SavedGames,
} from './saves';

interface Frozen { app: string; commit: string; storage: Record<string, string> }
const FROZEN = Object.entries(import.meta.glob<Frozen>('./frozen-saves/*.json', { eager: true, import: 'default' }))
  .map(([file, f]) => ({ file: file.replace('./frozen-saves/', ''), ...f }));

class MemoryStorage implements Storage {
  data: Map<string, string>;
  constructor(items: Record<string, string> = {}) { this.data = new Map(Object.entries(items)); }
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(k: string) { return this.data.get(k) ?? null; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  removeItem(k: string) { this.data.delete(k); }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
}

/** South passes (or doubles, where Belt's pass-out seat must) and plays its
 *  first legal card until the board is over. */
function playOut(game: Game): void {
  for (let guard = 0; guard < 500; guard++) {
    if (game.phase === 'bidding') {
      if (game.auction.passedOut) return;
      const legal = game.auction.legalCalls();
      game.humanBids(legal.includes('Pass') ? 'Pass' : 'X');
    } else if (game.phase === 'auction_done') game.startPlay();
    else if (game.phase === 'playing') {
      const who = game.whoseTurn()!;
      const led = game.trick.length ? game.trick[0][1].suit : null;
      game.humanPlays(who, legalPlays(game.hands[who], led)[0]);
    } else if (game.phase === 'trick_done') game.nextTrick();
    else return;
  }
  throw new Error('board did not finish');
}

const TRAINING: [string, Ruleset][] = [[TRAINING_KEY, SECOND_HIGHEST], [BELT_TRAINING_KEY, BELT], [BELTED_TRAINING_KEY, BELTED]];

describe('saves from every earlier release load', () => {
  it('has a frozen save from the first release to the newest format', () => {
    expect(FROZEN.map((f) => f.app)).toContain('0.1.0');
    expect(FROZEN.length).toBeGreaterThanOrEqual(6);
    // Every version a release has written, up to this one, is frozen: a new
    // SAVE_VERSION comes with a save frozen from the release before it.
    const versions = new Set(FROZEN.map((f) => (JSON.parse(f.storage[SAVE_KEY]) as SavedGames).version as number));
    for (let v = 1; v < SAVE_VERSION; v++) expect(versions.has(v), `no frozen save of version ${v}`).toBe(true);
  });

  for (const f of FROZEN) {
    describe(`${f.app} (${f.file})`, () => {
      const stored = JSON.parse(f.storage[SAVE_KEY]) as SavedGames;

      it('loads every board and challenge result, and nothing is taken for damaged', () => {
        const storage = new MemoryStorage(f.storage);
        const game = new Game(storage, prng(1));
        expect(storage.getItem(BACKUP_KEY)).toBeNull();
        expect(game.outdated).toBe(false);
        expect(game.history).toEqual(stored.history);
        expect(game.challengeLog.map((e) => [e.deal_id, e.board_num, e.ruleset, e.you, e.robot]))
          .toEqual(stored.challengeLog.map((e) => [e.deal_id, e.board_num, e.ruleset, e.you, e.robot]));
        expect(game.passedOutCount).toBe(stored.passedOut);
        expect(game.boardNum).toBeGreaterThan(stored.boardNum);
        // The table board and the LIN import are there too.
        expect(game.history.some((r) => r.table_id)).toBe(true);
        expect(game.history.some((r) => r.board_num === 77)).toBe(true);
      });

      it('every board is scored as it was, under its own game', () => {
        for (const r of stored.history) {
          // LIN is how History exports a board and how the Worker reads one:
          // replayed under the board's own rules, it scores the same.
          const again = fromLin(toLin(r), r.ruleset ?? null) as HistoryRecord;
          expect(again.initial_hands).toEqual(r.initial_hands);
          expect(again.auction_calls).toEqual(r.auction_calls);
          expect(again.contract).toEqual(r.contract);
          expect(again.tricks_taken).toEqual(r.tricks_taken);
          expect(again.result?.points ?? null).toBe(r.result?.points ?? null);
          expect(again.result?.winner ?? null).toBe(r.result?.winner ?? null);
        }
      });

      it('picks up the board left half played', () => {
        const raw = f.storage[LIVE_KEY];
        if (!raw) return;          // before boards in play were kept (v0.1.16)
        const live = JSON.parse(raw);
        const game = new Game(new MemoryStorage(f.storage), prng(1));
        expect(game.boardNum).toBe(live.boardNum);
        expect(game.phase).toBe(live.phase);
        expect(game.initialHands).toEqual(live.hands);
        expect(game.tricksLog.flatMap((t) => t.plays).length + game.trick.length)
          .toBe(live.tricks.flat().length + live.trick.length);
      });

      it('keeps every Bidding training board', () => {
        for (const [key, ruleset] of TRAINING) {
          const raw = f.storage[key];
          if (!raw) continue;
          const saved = JSON.parse(raw);
          const t = new Trainer(new MemoryStorage(f.storage), prng(1), ruleset);
          expect(t.log.length, key).toBe(saved.log.length);
          expect(t.log.map((e) => e.deal_id)).toEqual(saved.log.map((e: { deal_id: number }) => e.deal_id));
          expect(t.outdated).toBe(false);
        }
      });

      it('keeps the settings', async () => {
        vi.resetModules();
        vi.stubGlobal('localStorage', new MemoryStorage(f.storage));
        try {
          const { settings } = await import('./settings.svelte');
          expect(settings.deck).toBe('classic');
        } finally {
          vi.unstubAllGlobals();
          vi.resetModules();
        }
      });

      it('saves the next board beside them', () => {
        const storage = new MemoryStorage(f.storage);
        const game = new Game(storage, prng(2));
        playOut(game);
        const after = loadGames(storage)!;
        expect(after.version).toBe(SAVE_VERSION);
        expect(after.history.slice(0, stored.history.length)).toEqual(stored.history);
        // A passed-out board is in the history too.
        expect(after.history.length).toBe(stored.history.length + 1);
      });
    });
  }
});

describe('a save version change comes with a migration', () => {
  const v1 = (): Record<string, unknown> => ({ version: 1, boardNum: 3, history: [], challengeLog: [], passedOut: 0 });

  it('there is a migration from every older version', () => {
    for (let v = 1; v < SAVE_VERSION; v++) expect(typeof MIGRATIONS[v], `MIGRATIONS[${v}]`).toBe('function');
  });

  it('brings an older save up one step at a time', () => {
    const steps = {
      1: (s: Record<string, unknown>) => ({ ...s, version: 2, renamed: s.boardNum }),
      2: (s: Record<string, unknown>) => ({ ...s, version: 3, boardNum: undefined }),
    };
    expect(migrate(v1(), steps, 3)).toEqual({ version: 3, renamed: 3, history: [], challengeLog: [], passedOut: 0, boardNum: undefined });
    expect(migrate(v1(), steps, 2)).toMatchObject({ version: 2, renamed: 3, boardNum: 3 });
    // Already current, or not a save at all: left as it is.
    expect(migrate(v1(), steps, 1)).toEqual(v1());
    expect(migrate('junk', steps, 3)).toBe('junk');
  });

  it('a missing, failing or wrong step loads nothing, so the save is backed up', () => {
    expect(migrate(v1(), {}, 2)).toBeNull();
    expect(migrate(v1(), { 1: () => { throw new Error('bad'); } }, 2)).toBeNull();
    expect(migrate(v1(), { 1: (s) => ({ ...s, version: 3 }) }, 2)).toBeNull();
  });
});

describe('a page left open across a deploy never writes over a newer save', () => {
  /** What a later release might write: a version this page doesn't know. */
  const newer = (version: number, rest: Record<string, unknown> = {}) => JSON.stringify({ version, ...rest });

  it('the games: read nothing, back nothing up, write nothing, and say so', () => {
    const save = newer(SAVE_VERSION + 1, { boards: ['kept'] });
    const storage = new MemoryStorage({ [SAVE_KEY]: save });
    expect(newerSave(storage, SAVE_KEY, SAVE_VERSION)).toBe(true);
    expect(loadGames(storage)).toBeNull();
    const game = new Game(storage, prng(3));
    expect(game.outdated).toBe(true);
    playOut(game);
    // The board is in this tab's History, and the newer save is untouched.
    expect(game.history.length + game.passedOutCount).toBe(1);
    expect(storage.getItem(SAVE_KEY)).toBe(save);
    expect(storage.getItem(BACKUP_KEY)).toBeNull();
  });

  it('a newer save written while the page is open stops it saving', () => {
    const storage = new MemoryStorage();
    const game = new Game(storage, prng(4));
    playOut(game);
    expect(game.outdated).toBe(false);
    const save = newer(SAVE_VERSION + 1);
    storage.setItem(SAVE_KEY, save);           // another tab, after a deploy
    game.newBoard();
    playOut(game);
    expect(game.outdated).toBe(true);
    expect(storage.getItem(SAVE_KEY)).toBe(save);
  });

  it('the board in play and the training are left alone too', () => {
    const live = newer(LIVE_VERSION + 1, { boardNum: 9 });
    const training = newer(TRAINING_VERSION + 1, { log: ['kept'] });
    const storage = new MemoryStorage({ [LIVE_KEY]: live, [TRAINING_KEY]: training });
    const game = new Game(storage, prng(5));
    game.humanBids('Pass');
    expect(storage.getItem(LIVE_KEY)).toBe(live);
    expect(game.outdated).toBe(true);
    const t = new Trainer(storage, prng(5));
    t.humanBids('Pass');
    expect(storage.getItem(TRAINING_KEY)).toBe(training);
    expect(t.outdated).toBe(true);
  });

  it('the app says to reload, on every screen, for any of the saves', () => {
    const html = render(OutdatedBar).body;
    expect(html).toContain('Updated in another tab. Reload to keep saving.');
    expect(html).toContain('>Reload</button>');
    // Shown above every screen, for the games and each game's training.
    expect(appSource).toContain('{#if game.outdated || trainer.outdated || beltTrainer.outdated || beltedTrainer.outdated}<OutdatedBar />{/if}');
  });

  it('an older or damaged save is not taken for a newer one', () => {
    for (const raw of [newer(1), '{"version":"9"}', '{"version":2.5}', 'not json', '[]']) {
      expect(newerSave(new MemoryStorage({ k: raw }), 'k', 1)).toBe(false);
    }
    expect(newerSave(null, 'k', 1)).toBe(false);
  });
});
