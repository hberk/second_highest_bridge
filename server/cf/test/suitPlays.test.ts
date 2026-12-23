// Shared Suit play puzzles (src/suitPlays.ts): the play is replayed and the
// tricks counted here, anything else is refused, and a batch goes through the
// Worker into D1's suit_plays table.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';
import { rowFor } from '../src/boards';
import { replaySuit, type SuitRow } from '../src/suitPlays';
import { suitShare, type SharedBoard } from '../../../frontend/src/lib/shareRecord';
import { SuitPlay, type SuitPuzzle } from '../../../frontend/src/lib/suitPlay';
import { parseHolding } from '../../../frontend/src/lib/engine/suitCombos';
import puzzles from '../../../data/suit_puzzles.json';
import beltPuzzles from '../../../data/belt_suit_puzzles.json';
import { BELT } from '../../../frontend/src/lib/engine/rulesets';

const DAY = '2026-12-06';
const PUZZLE = (puzzles as SuitPuzzle[])[0];

/** The first puzzle played out with the first card that keeps the best chance. */
function played(layout = 5): { play: SuitPlay; board: SharedBoard } {
  const play = new SuitPlay(PUZZLE, layout);
  while (play.turn) {
    const [seat, card] = play.assess()!.bestCards[0];
    play.play(seat, card);
  }
  return { play, board: suitShare(PUZZLE.id, play.west, play.tricks, play.kept) };
}

describe('a shared puzzle becomes one anonymous row', () => {
  it('replays the play and counts the tricks itself', () => {
    const { play, board } = played();
    const row = rowFor(board, DAY) as SuitRow;
    expect(row).toMatchObject({ day: DAY, puzzle_id: PUZZLE.id, level: PUZZLE.level, target: PUZZLE.target,
      tricks: play.won, made: play.made ? 1 : 0, kept: 1, best: PUZZLE.chance });
    expect(row.plays).toBe(board.suit!.plays);
    expect(Object.keys(row).filter((k) => /ip|addr|user|agent|name/i.test(k))).toEqual([]);
  });

  it('refuses a puzzle, a layout or a card that cannot be', () => {
    const { board } = played();
    const with_ = (s: Partial<NonNullable<SharedBoard['suit']>>) => rowFor({ ...board, suit: { ...board.suit!, ...s } }, DAY);
    expect(with_({ puzzle: 99_999 })).toBe('puzzle');
    expect(with_({ west: PUZZLE.north[0] })).toBe('west');          // a card North holds
    expect(with_({ west: 'xyz' })).toBe('west');
    expect(with_({ kept: 1.5 })).toBe('kept');
    expect(with_({ plays: board.suit!.plays.split(' / ').slice(1).join(' / ') })).toBe('plays');
    expect(with_({ plays: board.suit!.plays.replace(/^N/, 'E') })).toBe('plays');
    expect(rowFor({ ...board, suit: undefined }, DAY)).toBe('suit');
  });

  it('replays the second-highest rule: two cards, the lower wins', () => {
    // A2 opposite K: West Q, East the rest. N A, E 3, S K, W Q: K wins (second of A K Q 3).
    const n = parseHolding('A2'), s = parseHolding('K'), w = parseHolding('Q');
    expect(replaySuit(n, s, w, 'NA E3 SK WQ / N2 E4 S- W-')).toBe(2);   // then N 2, E 4: the 2 wins
    expect(replaySuit(n, s, w, 'NA E3 SK WQ')).toBeNull();          // North still holds the 2
  });

  it("replays Belt's puzzles with the highest card winning, from Belt's own list", () => {
    const n = parseHolding('A2'), s = parseHolding('K'), w = parseHolding('Q');
    expect(replaySuit(n, s, w, 'NA E3 SK WQ / N2 E4 S- W-', BELT)).toBe(1);   // the ace wins, then the 4
    const puzzle = (beltPuzzles as SuitPuzzle[])[0];
    const play = new SuitPlay(puzzle, 3, BELT);
    while (play.turn) {
      const [seat, card] = play.assess()!.bestCards[0];
      play.play(seat, card);
    }
    const board = suitShare(puzzle.id, play.west, play.tricks, play.kept, BELT);
    expect(board.ruleset).toBe(BELT);
    const row = rowFor(board, DAY) as SuitRow;
    expect(row).toMatchObject({ puzzle_id: puzzle.id, level: puzzle.level, target: puzzle.target, tricks: play.won,
      made: play.made ? 1 : 0, best: puzzle.chance, ruleset: BELT });
    // the same cards sent as a second-highest puzzle are checked against that list and rule
    const plain = rowFor({ ...board, ruleset: undefined }, DAY) as SuitRow | string;
    if (typeof plain !== 'string') expect(plain.ruleset).toBe('second_highest');
    expect(played().board.ruleset).toBeUndefined();
    expect((rowFor(played().board, DAY) as SuitRow).ruleset).toBe('second_highest');
  });
});

describe('the Worker stores a shared puzzle in D1', () => {
  const ORIGIN = 'https://bridge.example';
  let w: Unstable_DevWorker;
  let url: string;
  const dir = mkdtempSync(join(tmpdir(), 'bridge-suit-'));
  const here = new URL('..', import.meta.url).pathname;

  beforeAll(async () => {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>site</title>');
    copyFileSync(join(here, '_headers'), join(dir, '_headers'));
    w = await unstable_dev(join(here, 'src/worker.ts'), {
      config: join(here, 'wrangler.jsonc'), assets: dir,
      vars: { ALLOWED_ORIGINS: ORIGIN, BRIDGE_DEV: '1' },
      ip: '127.0.0.1', port: 0, inspect: false, logLevel: 'error', persist: false,
      experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
    });
    url = `http://127.0.0.1:${w.port}`;
  });
  afterAll(async () => {
    await w?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('stores the puzzle in suit_plays, and nothing in boards', async () => {
    const { play, board } = played();
    const res = await fetch(`${url}/boards`, { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify({ boards: [board] }) });
    expect(await res.json()).toEqual({ stored: 1, refused: [] });
    const rows = await (await fetch(`${url}/dev/suit`)).json() as SuitRow[];
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ puzzle_id: PUZZLE.id, tricks: play.won, kept: 1 });
    expect(await (await fetch(`${url}/dev/boards`)).json()).toEqual([]);
  });
});
