// Buy it or belt it at the solo table: the board is dealt under the picked
// rules, every contract ends doubled, your forced double reads as nothing, the
// table says why Pass is greyed, and the board keeps its rules in History and
// across a reload.
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { Game, LIVE_KEY } from './game.svelte';
import { prng } from './meanings';
import { legalPlays } from './engine/auction';
import { FORCED_ALERT, forcedDoubles, setSampledCards } from './engine/belt';
import { BELT } from './engine/rulesets';
import TableView from './views/TableView.svelte';
import DesktopTableView from './views/DesktopTableView.svelte';
import HistoryView from './views/HistoryView.svelte';
import HomeView from './views/HomeView.svelte';
import { settings } from './settings.svelte';

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, v); }
}

/** South bids 1NT/2♣ now and then, passes when it may and belts when it must;
 *  plays its first legal card. Returns how often the felt said Pass was out. */
function playBoard(game: Game): number {
  let notes = 0;
  for (let guard = 0; guard < 500; guard++) {
    const html = render(TableView, { props: { game } }).body;
    render(DesktopTableView, { props: { game } });
    const auction = game.auction;
    if (game.phase === 'bidding') {
      if (auction.passedOut) return notes;
      expect(html).toContain('belt-chip');
      const legal = auction.legalCalls();
      if (auction.mustBelt()) {
        expect(legal).not.toContain('Pass');
        expect(html).toContain('double it or bid.');
        notes += 1;
        game.humanBids('X');
      } else {
        expect(html).not.toContain('double it or bid.');
        const bid = legal.find((c) => c === '1NT' || c === '2C');
        game.humanBids(guard % 4 === 0 && bid ? bid : 'Pass');
      }
    } else if (game.phase === 'auction_done') {
      game.startPlay();
    } else if (game.phase === 'playing') {
      const who = game.whoseTurn()!;
      const led = game.trick.length ? game.trick[0][1].suit : null;
      game.humanPlays(who, legalPlays(game.hands[who], led)[0]);
    } else if (game.phase === 'trick_done') {
      game.nextTrick();
    } else {
      return notes;
    }
  }
  throw new Error('board never finished');
}

describe('Buy it or belt it at the solo table', () => {
  setSampledCards(0);   // habits only: no solver in this test

  it('deals the picked game, ends every contract doubled and keeps the rules in History', () => {
    const game = new Game(null, prng(7), 'South', BELT);
    let notes = 0;
    for (let b = 0; b < 12; b++) {
      expect(game.ruleset).toBe(BELT);
      notes += playBoard(game);
      const rec = game.history[game.history.length - 1];
      expect(rec.ruleset).toBe(BELT);
      if (rec.contract) {
        expect(rec.contract.doubled).not.toBe('None');
        // A trick goes to the highest card of the winning suit.
        for (const t of rec.tricks_log) {
          const suit = t.plays.some(([, c]) => c.suit === rec.contract!.trump) ? rec.contract!.trump : t.plays[0][1].suit;
          const order = 'AKQJT98765432';
          const best = t.plays.filter(([, c]) => c.suit === suit)
            .sort((x, y) => order.indexOf(x[1].rank.replace('10', 'T')) - order.indexOf(y[1].rank.replace('10', 'T')))[0];
          expect(t.winner).toBe(best[0]);
        }
      }
      render(HistoryView, { props: { records: game.history } });
      game.newBoard();
    }
    expect(notes).toBeGreaterThan(0);
  });

  it('reads your forced double as showing nothing', () => {
    for (let seed = 0; seed < 40; seed++) {
      const game = new Game(null, prng(seed), 'South', BELT);
      while (game.phase === 'bidding' && !game.auction.passedOut) {
        if (game.auction.mustBelt()) {
          const i = game.calls.length;
          game.humanBids('X');
          expect(forcedDoubles(game.auction).has(i)).toBe(true);
          expect((game as unknown as { robotAlerts(): Record<number, string> }).robotAlerts()[i]).toBe(FORCED_ALERT);
          return;
        }
        game.humanBids('Pass');
      }
    }
    throw new Error('no forced seat for South in 40 deals');
  });

  it('keeps the rules of the board in play across a reload', () => {
    const storage = new MemoryStorage();
    const game = new Game(storage, prng(3), 'South', BELT);
    const n = game.boardNum;
    expect(JSON.parse(storage.getItem(LIVE_KEY)!).ruleset).toBe(BELT);
    const again = new Game(storage, prng(3));
    expect(again.boardNum).toBe(n);
    expect(again.ruleset).toBe(BELT);
    expect(again.calls).toEqual(game.calls);
  });

  it('a second highest board saves no ruleset, as before', () => {
    const storage = new MemoryStorage();
    const game = new Game(storage, prng(3));
    expect(game.ruleset).toBe('second_highest');
    expect(JSON.parse(storage.getItem(LIVE_KEY)!).ruleset).toBeUndefined();
  });

  it('Home shows both games, the picked one checked', () => {
    const game = new Game(null, prng(1));
    const noop = () => {};
    const props = { game, onplay: noop, ontraining: noop, onchallenge: noop, onhowto: noop,
      onhistory: noop, onsettings: noop, onfriends: noop };
    settings.game = BELT;
    let html = render(HomeView, { props }).body;
    expect(html).toContain('Bridge, with the rules changed');
    expect(html).toMatch(/aria-checked="true"[^>]*>\s*<span class="game-name[^"]*">Buy it or belt it/);
    settings.game = 'second_highest';
    html = render(HomeView, { props }).body;
    expect(html).toMatch(/aria-checked="true"[^>]*>\s*<span class="game-name[^"]*">Second highest/);
  });
});
