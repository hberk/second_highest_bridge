// Drives the table's state machine the way a player would -- free boards and
// challenge boards, start to finish -- and renders every view at every step,
// so a template error or a stuck phase fails here rather than in the browser.
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { Game } from './game.svelte';
import { prng } from './meanings';
import { SAVE_KEY } from './saves';
import { legalPlays } from './engine/auction';
import { SUIT_SYMBOLS, type Seat, type Suit } from './engine/card';
import { seatAt } from './seats';
import { settings } from './settings.svelte';
import TableView from './views/TableView.svelte';
import DesktopTableView from './views/DesktopTableView.svelte';
import HistoryView from './views/HistoryView.svelte';
import ChallengeView from './views/ChallengeView.svelte';
import { boardsLimit } from '../test-limits';

let openingLeads = 0;
let sideDummies = 0;
let declarerHands = 0;

/** The table in both layouts, phone and desktop; every check below must hold
 *  for each. */
function renderAll(game: Game): string[] {
  const tables = [render(TableView, { props: { game } }).body, render(DesktopTableView, { props: { game } }).body];
  render(HistoryView, { props: { records: game.history } });
  render(ChallengeView, { props: { game, ondealt: () => {} } });
  return tables;
}

/** Each layout's markup contains `text`. */
function expectBoth(htmls: string[], text: string, why?: string): void {
  for (const [i, html] of htmls.entries()) expect(html, `${['phone', 'desktop'][i]}: ${why ?? text}`).toContain(text);
}

/** South passes unless it can open or raise cheaply, and plays its first
 *  legal card: crude, but it walks every phase. */
function playBoard(game: Game): void {
  for (let guard = 0; guard < 500; guard++) {
    const htmls = renderAll(game);
    const auction = game.auction;
    if (game.phase === 'bidding') {
      if (auction.passedOut) return;
      expectBoth(htmls, 'Your call');
      // Your calls sit at the bottom of the felt, whatever seat you're in.
      const bottom = /af-seat af-south">(?:<!--[^>]*-->|\s)*<div class="bc-stack" role="group" aria-label="(\w+)'s calls"/;
      expect(htmls[0], 'phone: no auction seat at the bottom').toMatch(bottom);
      expect(htmls[0].match(bottom)![1], 'phone: someone else at the bottom of the auction').toBe(game.mySeat);
      const legal = auction.legalCalls();
      const bid = legal.find((c) => c === '2C' || c === '2S' || c === '3H');
      game.humanBids(guard % 3 === 0 && bid ? bid : 'Pass');
    } else if (game.phase === 'auction_done') {
      expectBoth(htmls, 'Start play');
      game.startPlay();
    } else if (game.phase === 'playing') {
      const who = game.whoseTurn();
      expect(who, 'playing phase must wait on the human').not.toBeNull();
      const led = game.trick.length ? game.trick[0][1].suit : null;
      expectBoth(htmls, 'Your turn');
      if (!game.played.length && !game.trick.length) {
        // South is on opening lead, and leads blind: dummy is not down yet.
        // Dummy's hand goes above the felt only once the lead is made.
        for (const html of htmls) expect(html, 'dummy face-up before the opening lead').not.toContain('dummy-zone');
        openingLeads++;
      }
      // You sit at the bottom of the trick, in both layouts.
      expectBoth(htmls, 'tf-seat tf-south"><span class="tf-label">You', 'you at the bottom of the felt');
      // An opponent's dummy sits on its own side of the table, not on top.
      const c = game.contract!;
      const me = game.mySeat;
      if ((game.trickNum > 1 || game.trick.length > 0) && (c.dummy === seatAt(me, 'left') || c.dummy === seatAt(me, 'right'))) {
        expect(htmls[0], 'phone: dummy beside the felt').toContain('side-hand');
        expect(htmls[1], 'desktop: dummy in its seat panel').toContain('dk-side-dummy');
        // On the side its cards land on the felt: right of you is right,
        // whatever the compass says.
        const onRight = c.dummy === seatAt(me, 'right');
        expect(htmls[0].includes('class="play-row dummy-east"'),
          `phone: ${me} sees ${c.dummy}'s dummy on the ${onRight ? 'left' : 'right'}; its cards land on the ${onRight ? 'right' : 'left'}`)
          .toBe(onRight);
        // Dummy's trumps on declarer's left: the top row when declarer
        // sits on your left, the bottom row when declarer sits on your right.
        if (c.trump !== 'NT') {
          for (const [i, html] of htmls.entries()) {
            const hand = html.slice(html.indexOf('side-hand'));
            const rows = [...hand.matchAll(/class="side-sym"[^>]*>([♠♥♦♣])</g)].slice(0, 4).map((r) => r[1]);
            expect(rows[onRight ? 0 : 3], `${['phone', 'desktop'][i]}: ${c.declarer} declares ${c.trump}; dummy's trumps on declarer's left`)
              .toBe(SUIT_SYMBOLS[c.trump as Suit]);
            const red = rows.map((r) => r === '♥' || r === '♦');
            expect(red.every((r, k) => k === 0 || r !== red[k - 1]), `${['phone', 'desktop'][i]}: dummy's colours alternate, ${rows.join('')}`).toBe(true);
          }
        }
        sideDummies++;
      }
      // You declare: your hand matches dummy's, trumps at the left end.
      if ((game.trickNum > 1 || game.trick.length > 0) && c.declarer === me && c.trump !== 'NT'
        && game.hands[me].some((card) => card.suit === c.trump)) {
        for (const [i, html] of htmls.entries()) {
          const fan = html.slice(html.lastIndexOf('class="fan fan-lg'));
          const first = fan.match(/class="fcard-suit"[^>]*>([♠♥♦♣])</)![1];
          expect(first, `${['phone', 'desktop'][i]}: ${me} declares ${c.trump}; trumps on the left`).toBe(SUIT_SYMBOLS[c.trump as Suit]);
        }
        declarerHands++;
      }
      game.humanPlays(who!, legalPlays(game.hands[who!], led)[0]);
    } else if (game.phase === 'trick_done') {
      expectBoth(htmls, 'trick-won');
      game.nextTrick();
    } else {
      expectBoth(htmls, 'Hand complete', 'the result');
      return;
    }
  }
  throw new Error('board did not finish');
}

describe('table flow', () => {
  it('plays free boards to the end and records them', () => {
    const game = new Game(null, prng(1));
    let finished = 0;
    for (let i = 0; i < 40; i++) {
      playBoard(game);
      if (game.phase === 'done') {
        finished++;
        const r = game.result!;
        expect(game.tricksTaken['N/S'] + game.tricksTaken['E/W']).toBe(13);
        expect(Object.values(game.hands).every((h) => h.length === 0)).toBe(true);
        expect(r.tricks_needed).toBe(game.contract!.tricks_needed);
      }
      game.newBoard();
    }
    expect(finished).toBeGreaterThan(10);
    expect(openingLeads, 'no blind opening lead was exercised').toBeGreaterThan(0);
    expect(sideDummies, 'no East or West dummy was exercised').toBeGreaterThan(0);
    expect(declarerHands, 'no suit contract declared by you was exercised').toBeGreaterThan(0);
    expect(game.history.length).toBe(finished);
    expect(game.history.every((h) => h.tricks_log.length === 13)).toBe(true);
  }, boardsLimit(40));   // 40 boards with the sampled search: 104 s on a busy machine (2026-12-22)

  // One test a seat: the three seats together were 30 boards of robot play,
  // 52-61 s on a busy machine against the 60 s limit (2026-12-22).
  it.each(['North', 'East', 'West'] as Seat[])('seats the player anywhere (%s): you are always at the bottom, partner across', (seat) => {
    const game = new Game(null, prng(30), seat);
    let finished = 0;
    for (let i = 0; i < 10; i++) {
      playBoard(game);
      if (game.phase === 'done') {
        finished++;
        expect(game.tricksTaken['N/S'] + game.tricksTaken['E/W']).toBe(13);
        // The result is told from your side.
        const side = seat === 'North' ? 'N/S' : 'E/W';
        expectBoth(renderAll(game), `<div class="res-to">to ${side}</div>`);
      }
      game.newBoard();
    }
    expect(finished, `${seat}: no board finished`).toBeGreaterThan(2);
  }, boardsLimit(10));

  it('reprices logged challenge boards against two-sided par', () => {
    // Board 76, deal 169, N/S vulnerable, as the user played it: -450 both
    // tables, logged when par was N/S's 2♦ alone (+90), so 540 "lost".
    const old = { deal_id: 169, board_num: 76, you: -450, robot: -450, margin: 0,
      your_bidding_loss: 540, your_play_loss: 0, robot_bidding_loss: 540, robot_play_loss: 0 };
    const data = new Map([[SAVE_KEY, JSON.stringify({ version: 1, boardNum: 76, history: [], challengeLog: [old], passedOut: 0 })]]);
    const storage = {
      getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    } as unknown as Storage;
    const game = new Game(storage, prng(1));
    expect(game.challengeLog).toEqual([{ ...old, your_bidding_loss: 0, robot_bidding_loss: 0 }]);
  });

  it('grades challenge boards against the robot table', () => {
    const game = new Game(null, prng(2));
    let graded = 0;
    for (let i = 0; i < 25; i++) {
      expect(game.dealChallenge()).toBe(true);
      expect(game.challengeId).not.toBeNull();
      playBoard(game);
      if (game.phase !== 'done') continue;
      graded++;
      const ch = game.challenge!;
      // par - actual = bidding_loss + play_loss, exactly.
      for (const g of [ch.you, ch.robot]) {
        expect(g.par.score - g.actual).toBe(g.bidding_loss + g.play_loss);
      }
      expect(ch.margin).toBe(ch.you.actual - ch.robot.actual);
      const html = render(ChallengeView, { props: { game, ondealt: () => {} } }).body;
      expect(html).toContain('Review the deal');
      expectBoth(renderAll(game), 'Card play');
    }
    expect(graded).toBeGreaterThan(5);
    // Every board is logged, passed-out ones included, each deal once.
    expect(game.challengeLog.length).toBe(25);
    expect(new Set(game.challengeLog.map((r) => r.deal_id)).size).toBe(25);
    // 25 whole boards of robot play, at both tables: 61-62 s on CI twice
    // (Nov 30, Dec 1), 119 s on a busy machine (2026-12-22).
  }, boardsLimit(25, 25));

  it('grades a challenge board that passes out', () => {
    // Find a library deal the robots pass out when South passes too.
    const game = new Game(null, prng(3));
    let found = false;
    for (let id = 0; id < 400 && !found; id++) {
      game.newBoard(id);
      while (!game.auction.isComplete) game.humanBids('Pass');
      found = game.auction.passedOut;
    }
    expect(found, 'no library deal passes out').toBe(true);
    const ch = game.challenge!;
    expect(ch, 'a passed-out challenge board was not graded').not.toBeNull();
    expect(ch.you.passed_out).toBe(true);
    expect(ch.you.actual).toBe(0);
    expect(ch.margin).toBe(-ch.robot.actual);
    expect(game.challengeLog.at(-1)!.deal_id).toBe(ch.deal_id);
    expect(game.boardOver).toBe(true);
    const tables = renderAll(game);
    expectBoth(tables, 'Passed out');
    expectBoth(tables, 'Card play');
    const review = render(ChallengeView, { props: { game, ondealt: () => {} } }).body;
    expect(review, 'still claims the board is in play').not.toContain('Finish it');
    expect(review).toContain('Your board');
    expect(review).toContain("Robots' board");
  });

  it('undoes your last call and the robots\' calls after it, until play starts', () => {
    for (let seed = 1; seed < 6; seed++) {
      const game = new Game(null, prng(seed));
      expect(game.canUndo).toBe(false);
      const before = game.calls.length;
      const first = game.auction.legalCalls().find((c) => /^\d/.test(c))!;
      game.humanBids(first);
      expect(game.canUndo).toBe(!game.auction.passedOut);
      const after = [...game.calls];
      game.undoBid();
      expect(game.calls).toHaveLength(before);
      expect(game.auction.currentPlayer()).toBe(game.mySeat);
      expect(Object.keys(game.alerts).every((k) => Number(k) < before)).toBe(true);
      // The robots are deterministic: the same call brings the same replies.
      game.humanBids(first);
      expect(game.calls).toEqual(after);
      for (let g = 0; g < 60 && game.phase === 'bidding' && !game.auction.passedOut; g++) game.humanBids('Pass');
      if (game.phase === 'auction_done') {
        expect(game.canUndo).toBe(true);
        expectBoth(renderAll(game), '>Undo<');
        game.undoBid();
        expect(game.phase).toBe('bidding');
        expect(game.contract).toBeNull();
        for (let g = 0; g < 60 && (game.phase as string) === 'bidding' && !game.auction.passedOut; g++) game.humanBids('Pass');
        if (game.phase === 'auction_done') game.startPlay();
        expect(game.canUndo).toBe(false);
      }
    }
    const challengeGame = new Game(null, prng(2));
    challengeGame.dealChallenge();
    challengeGame.humanBids('Pass');
    expect(challengeGame.canUndo).toBe(false);
  });

  it.each([false, true])('moves on from a finished trick by a tap on the felt, or by leading when you won it (always Next trick: %s)', (always) => {
    const before = settings.alwaysNext;
    settings.alwaysNext = always;
    let leads = 0;
    for (let seed = 1; seed < 12 && leads < 3; seed++) {
      const game = new Game(null, prng(seed));
      for (let guard = 0; guard < 400 && !game.boardOver; guard++) {
        if (game.phase === 'bidding') game.humanBids(game.auction.legalCalls().find((c) => c === '1NT') ?? 'Pass');
        else if (game.phase === 'auction_done') game.startPlay();
        else if (game.phase === 'trick_done') {
          const htmls = renderAll(game);
          if (game.gameOver) { game.nextTrick(); continue; }
          expect(htmls[0]).toContain('tf-tap');
          const w = game.trickWinner!;
          const c = game.contract!;
          const mine = (w === game.mySeat && c.declarer !== seatAt(game.mySeat, 'top'))
            || (w === seatAt(game.mySeat, 'top') && c.declarer === game.mySeat);
          if (mine) {
            if (always) {
              // The button shows on a trick you won too; leading still works.
              expectBoth(htmls, '>Next trick');
              expect(htmls[0]).toContain('Tap for the next trick');
            } else {
              for (const html of htmls) {
                expect(html).toContain('Your lead');
                expect(html).not.toContain('>Next trick');
                expect(html).not.toContain('Tap for the next trick');
              }
            }
            const card = game.hands[w][0];
            // What the view does when a card is tapped: clear the trick, lead it.
            game.nextTrick();
            game.humanPlays(w, card);
            expect(game.trick[0]).toEqual([w, card]);
            leads++;
          } else {
            expectBoth(htmls, '>Next trick');
            expect(htmls[0]).toContain('Tap for the next trick');
            game.nextTrick();
          }
        } else {
          const who = game.whoseTurn()!;
          game.humanPlays(who, legalPlays(game.hands[who], game.trick[0]?.[1].suit ?? null)[0]);
        }
      }
    }
    settings.alwaysNext = before;
    expect(leads).toBeGreaterThan(0);
  });

  it('refuses illegal or out-of-turn actions', () => {
    const game = new Game(null, prng(4));
    const before = game.calls.length;
    game.humanBids('8NT');
    expect(game.calls.length).toBe(before);
    if (game.auction.currentPlayer() === 'South') {
      game.humanBids('Pass');
      expect(game.calls.length).toBeGreaterThan(before);
    }
  });
});

describe('claims in solo play', () => {
  it('South declares, claims on lead with the button showing, and the board ends on the claim', async () => {
    const { checkClaim } = await import('./claim');
    const { fromLin, toLin } = await import('./lin');
    const { TableModel } = await import('./tableModel.svelte');
    let claimed = 0;
    for (let seed = 1; seed < 80 && claimed < 3; seed++) {
      const game = new Game(null, prng(seed));
      game.newBoard();
      for (let g = 0; g < 40 && !game.auction.isComplete; g++) {
        game.humanBids(game.calls.some(([p]) => p === 'South') ? 'Pass'
          : game.auction.legalCalls().includes('1NT') ? '1NT' : 'Pass');
      }
      if (game.contract?.declarer !== 'South') continue;
      game.startPlay();
      const m = new TableModel(() => game);
      for (let g = 0; g < 60 && !game.gameOver; g++) {
        if (game.phase === 'trick_done') { game.nextTrick(); continue; }
        const who = game.whoseTurn();
        if (!who) break;
        const left = 13 - game.tricksLog.length;
        if (!game.trick.length && left <= 4) {
          expect(m.claimFrom).toBe(who);
          for (const html of renderAll(game)) expect(html).toContain('Claim');
          const pos = m.claimPosition()!;
          let k = left;
          while (k > 1 && checkClaim(pos, k) !== 'holds') k--;
          if (checkClaim(pos, k) !== 'holds') break;
          const before = game.tricksTaken['N/S'];
          game.claim(k);
          expect(game.phase).toBe('done');
          expect(game.tricksTaken['N/S']).toBe(before + k);
          expect(game.tricksTaken['N/S'] + game.tricksTaken['E/W']).toBe(13);
          const record = game.history.at(-1)!;
          expect(record.tricks_log.length).toBe(13 - left);
          expect(fromLin(toLin(record)).tricks_taken).toEqual(record.tricks_taken);
          renderAll(game);
          claimed++;
          break;
        }
        // On lead, from 8 tricks left (CLAIM_MAX_LEFT); never mid-trick.
        expect(m.claimFrom).toBe(game.trick.length || left > 8 ? null : who);
        game.humanPlays(who, legalPlays(game.hands[who], game.trick.length ? game.trick[0][1].suit : null)[0]);
      }
    }
    expect(claimed).toBe(3);
  });
});
