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
import { BELT, BELTED, GAME_NAMES, RULESETS, SECOND_HIGHEST } from './engine/rulesets';
import GamePicker from './components/GamePicker.svelte';
import TableView from './views/TableView.svelte';
import DesktopTableView from './views/DesktopTableView.svelte';
import HistoryView from './views/HistoryView.svelte';
import HomeView from './views/HomeView.svelte';
import { settings } from './settings.svelte';
import { Trainer } from './trainer.svelte';
import { LinError, fromLin, fromLinFile, toLin, toLinFile } from './lin';
import { playedShare } from './shareRecord';
import { ddTricks, handsFor, dealIds } from './engine/challenge';
import { STRAIN_SYMBOLS, type Seat } from './engine/card';
import DeskHeader from './components/DeskHeader.svelte';
import Scorecard from './components/Scorecard.svelte';
import { trainingDealIds, trainingHands } from './trainingDeals';
import ChallengeView from './views/ChallengeView.svelte';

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
    const desk = render(DesktopTableView, { props: { game } }).body;
    if (game.phase === 'playing') {
      const best = game.ruleset === BELT ? 'Highest' : '2nd-highest';
      expect(desk).toContain(`>${best} in the winning suit wins`);
    }
    const auction = game.auction;
    if (game.phase === 'bidding') {
      if (auction.passedOut) return notes;
      expect(html.includes('belt-chip')).toBe(game.ruleset === BELT);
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

  it('every game can be played with friends, and the table pickers offer all three', () => {
    const game = new Game(null, prng(1));
    const noop = () => {};
    const props = { game, onplay: noop, ontraining: noop, onchallenge: noop, onhowto: noop,
      onhistory: noop, onsettings: noop, onfriends: noop };
    for (const g of RULESETS) {
      settings.game = g;
      expect(render(HomeView, { props }).body, g).toContain('Play with friends');
    }
    settings.game = 'second_highest';
    const html = render(GamePicker, { props: { chosen: BELTED, onpick: noop } }).body;
    for (const g of RULESETS) expect(html).toContain(GAME_NAMES[g]);
    expect(html).toMatch(/aria-checked="true"[^>]*>\s*<span class="game-name[^"]*">Second highest, belted/);
  });

  it('deals Belt Challenge from its own library and logs it apart', () => {
    const game = new Game(null, prng(11), 'South', BELT);
    settings.game = BELT;
    expect(game.dealChallenge()).toBe(true);
    const id = game.challengeId!;
    expect(game.ruleset).toBe(BELT);
    const lib = handsFor(id, BELT);
    for (const p of ['North', 'East', 'South', 'West'] as const) {
      expect(game.hands[p].map((c) => c.rank + c.suit).sort()).toEqual(lib[p].map((c) => c.rank + c.suit).sort());
    }
    playBoard(game);
    const entry = game.challengeLog[game.challengeLog.length - 1];
    expect(entry.ruleset).toBe(BELT);
    expect(entry.deal_id).toBe(id);
    expect(game.challenge!.robot_record.ruleset).toBe(BELT);
    expect(game.challenge!.robot_contract === null || game.challenge!.robot_contract.doubled !== 'None').toBe(true);
    const html = render(ChallengeView, { props: { game, ondealt: () => {} } }).body;
    expect(html).toContain(`${dealIds(BELT).length - 1} of ${dealIds(BELT).length} unplayed`);
    // Par on the result card: Belt's contract, redoubled or doubled, by the
    // partner who takes par's tricks on Belt's own table.
    const par = game.challenge!.you.par;
    const seats: Seat[] = par.side === 'N/S' ? ['North', 'South'] : ['East', 'West'];
    const makers = seats.filter((s) => ddTricks(id, par.strain!, par.side!, s, BELT) === par.tricks);
    expect(par.doubled).toMatch(/^XX?$/);
    expect(render(Scorecard, { props: { result: game.challenge! } }).body).toContain(
      `${par.level}${STRAIN_SYMBOLS[par.strain!]}${par.doubled} ${makers.length === 1 ? makers[0][0] : par.side}`);
    settings.game = 'second_highest';
    const other = render(ChallengeView, { props: { game, ondealt: () => {} } }).body;
    expect(other).toContain(`${dealIds().length} of ${dealIds().length} unplayed`);
  });

  it('the desktop header states the rule of the board in play, else of the game picked', () => {
    const header = (screen: 'table' | 'home' | 'howto', ruleset: typeof BELT | typeof SECOND_HIGHEST) =>
      render(DeskHeader, { props: { screen, game: new Game(null, prng(3), 'South', ruleset), onnav: () => {} } }).body;
    expect(header('table', BELT)).toContain('>Highest card takes the trick');
    expect(header('table', SECOND_HIGHEST)).toContain('>Second-highest card takes the trick');
    settings.game = BELT;
    expect(header('home', SECOND_HIGHEST)).toContain('>Highest card takes the trick');
    expect(header('howto', BELT)).toContain('>Second-highest card takes the trick');
    settings.game = 'second_highest';
    expect(header('home', BELT)).toContain('>Second-highest card takes the trick');
  });

  it('trains Belt bidding on its own deals, scored against Belt par', () => {
    const storage = new MemoryStorage();
    const t = new Trainer(storage, prng(5), BELT);
    expect(trainingDealIds(BELT)).toContain(t.dealId);
    expect(t.hands.South).toEqual(trainingHands(t.dealId, BELT).South);
    for (let guard = 0; guard < 100 && !t.recap; guard++) {
      t.humanBids(t.auction.mustBelt() ? 'X' : 'Pass');
    }
    const r = t.recap!;
    expect(r.contract === null || r.contract.doubled !== 'None').toBe(true);
    expect(r.par.strain === null || r.par.doubled !== 'None').toBe(true);
    expect(storage.getItem('shb-training-belt-v1')).not.toBeNull();
    expect(storage.getItem('shb-training-v1')).toBeNull();

    // The history reopens the board under Belt: same auction, score and par.
    const again = new Trainer(storage, prng(5), BELT);
    again.open(0);
    const v = again.viewing!;
    expect(v.calls).toEqual(t.log[0].calls);
    expect(v.recap.contract).toEqual(r.contract);
    expect([v.recap.score, v.recap.par.score, v.recap.robotScore]).toEqual([r.score, r.par.score, r.robotScore]);
    expect(v.recap.checks).toEqual(r.checks);
    expect(again.contractOf(again.log[0])).toEqual(r.contract);
  });

  it('shares a Belt board labelled, and its LIN replays under Belt rules', () => {
    const game = new Game(null, prng(9), 'South', BELT);
    playBoard(game);
    const rec = game.history[game.history.length - 1];
    const shared = playedShare(rec, null);
    expect(shared.ruleset).toBe(BELT);
    expect(playedShare({ ...rec, ruleset: undefined }, null).ruleset).toBeUndefined();
    const back = fromLin(toLin(rec));
    expect(back.ruleset).toBe(BELT);
    expect(back.tricks_taken).toEqual(rec.tricks_taken);
    expect(back.contract).toEqual(rec.contract);
    // A LIN from before the label still reads when the game is known.
    const bare = toLin({ ...rec, ruleset: undefined });
    expect(fromLin(bare, BELT).tricks_taken).toEqual(rec.tricks_taken);
    expect(() => fromLin(toLin(rec), SECOND_HIGHEST)).toThrow(LinError);
  });

  it('reads back a file of boards from both games', () => {
    const belt = new Game(null, prng(9), 'South', BELT);
    const second = new Game(null, prng(9), 'South');
    playBoard(belt);
    playBoard(second);
    const boards = [second.history[0], belt.history[0], second.history[0]];
    const back = fromLinFile(toLinFile(boards));
    expect(back.map((r) => r.ruleset)).toEqual([undefined, BELT, undefined]);
    expect(back.map((r) => r.tricks_taken)).toEqual(boards.map((r) => r.tricks_taken));
  });
});

describe("the robots read a person's Belt call in Belt's system (PR 95 review)", () => {
  it("1NT P 2♦ is Belt's 5+ ♦ to play, not GIB's transfer", async () => {
    const { robotReadings } = await import('./alerts');
    const calls: [import('./engine/card').Seat, string][] = [['North', '1NT'], ['East', 'Pass'], ['South', '2D']];
    const isHuman = (i: number) => calls[i][0] === 'South';
    const readings = new Map<string, string | null>();
    const belt = robotReadings('North', 'None', calls, { 0: '15-17 BP', 1: '' }, isHuman, readings, BELT);
    expect(belt[2]).toMatch(/5\+ ♦, to play/);
    // The same auction at a second highest table reads GIB's transfer, from
    // the same memo: the game is in its key.
    const sh = robotReadings('North', 'None', calls, { 0: '15-17 BP', 1: '' }, isHuman, readings, SECOND_HIGHEST);
    expect(sh[2]).toMatch(/Transfer/);
  });
});
