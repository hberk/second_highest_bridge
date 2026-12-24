// A robot that throws never leaves a player stuck (REQUIREMENTS E11): the
// board stops with a message, the error is kept on the device, and the next
// board deals. The robots are made to throw by mocking the two calls the
// game makes to them.
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

const broken = { bid: false, play: false, table: false };
vi.mock('./engine/belt', async (original) => {
  const real = await original<typeof import('./engine/belt')>();
  return {
    ...real,
    robotBidExplained: (...args: Parameters<typeof real.robotBidExplained>) => {
      if (broken.bid) throw new Error('bid bug');
      return real.robotBidExplained(...args);
    },
    robotPlay: (...args: Parameters<typeof real.robotPlay>) => {
      if (broken.play) throw new Error('play bug');
      return real.robotPlay(...args);
    },
  };
});

vi.mock('./engine/challenge', async (original) => {
  const real = await original<typeof import('./engine/challenge')>();
  return {
    ...real,
    robotTable: (...args: Parameters<typeof real.robotTable>) => {
      if (broken.table) throw new Error('table bug');
      return real.robotTable(...args);
    },
  };
});

import { Game, ROBOT_ERRORS_KEY } from './game.svelte';
import { prng } from './meanings';
import { legalPlays } from './engine/auction';
import TableView from './views/TableView.svelte';
import DesktopTableView from './views/DesktopTableView.svelte';

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  } as Storage;
}

const views = (game: Game) => [
  render(TableView, { props: { game } }).body,
  render(DesktopTableView, { props: { game } }).body,
];

/** Pass until the auction ends, then play South's first legal cards until the
 *  board is over or a robot fails. */
function drive(game: Game): void {
  for (let guard = 0; guard < 200 && !game.robotError; guard++) {
    if (game.phase === 'bidding') {
      if (game.auction.passedOut) return;
      const legal = game.auction.legalCalls();
      game.humanBids(legal.includes('1NT') ? '1NT' : 'Pass');
    } else if (game.phase === 'auction_done') game.startPlay();
    else if (game.phase === 'playing') {
      const who = game.whoseTurn()!;
      const led = game.trick.length ? game.trick[0][1].suit : null;
      game.humanPlays(who, legalPlays(game.hands[who], led)[0]);
    } else if (game.phase === 'trick_done') game.nextTrick();
    else return;
  }
}

describe('a robot that throws', () => {
  for (const kind of ['bid', 'play'] as const) {
    it(`during the ${kind === 'bid' ? 'auction' : 'card play'} stops the board with a message`, () => {
      const storage = memory();
      const game = new Game(storage, prng(3));
      broken[kind] = true;
      try {
        if (kind === 'bid') game.newBoard();
        drive(game);
        // A board that passes out never reaches play: deal until one does.
        for (let n = 0; !game.robotError && n < 20; n++) {
          game.newBoard();
          drive(game);
        }
      } finally {
        broken[kind] = false;
      }
      expect(game.robotError).toContain(`${kind} bug`);
      for (const html of views(game)) {
        expect(html).toContain('A robot hit a bug');
        expect(html).toContain('Deal the next board');
      }
      const kept = JSON.parse(storage.getItem(ROBOT_ERRORS_KEY)!);
      expect(kept.at(-1).error).toContain(`${kind} bug`);
      expect(kept.at(-1).hands).toBeTruthy();
      expect(kept.at(-1).seat).toBeTruthy();

      game.newBoard();
      expect(game.robotError).toBeNull();
    });
  }

  it("while grading a Challenge board against the robots' table says so too", () => {
    const game = new Game(memory(), prng(3));
    broken.table = true;
    try {
      expect(game.dealChallenge()).toBe(true);
      drive(game);
    } finally {
      broken.table = false;
    }
    expect(game.robotError).toContain('table bug');
    expect(game.challengeLog).toHaveLength(0);
    for (const html of views(game)) expect(html).toContain('A robot hit a bug');
  });
});
