// The TypeScript engine must reproduce the Python engine exactly: every call,
// alert, card, score and grade. Fixtures come from
// tests/fixtures/export_ts_fixtures.py; rerun it whenever the Python changes.
import { describe, expect, it } from 'vitest';
import games from './__fixtures__/games.json';
import evals from './__fixtures__/evals.json';
import scoring from './__fixtures__/scoring.json';
import challengeFx from './__fixtures__/challenge.json';
import { parseCard, parseHand, removeCard, cardKey, type Card, type Seat, type Suit } from './card';
import { AuctionState, clockwiseFrom, legalPlays, resolveTrick, type Play } from './auction';
import { aiBidExplained, aiPlay, evalHandSh, hcp, shownLengths, visibleHands } from './ai';
import { scoreContract } from './scoring';
import { ddTricks, grade, par, robotTable } from './challenge';
import { boardsLimit } from '../../test-limits';

type FxCall = [Seat, string, string | null, string[]];
interface FxGame {
  dealer: Seat; vul: any; hands: Record<Seat, string>; calls: FxCall[];
  contract: any; plays: [Seat, string][]; tricks: any; result: any;
}

describe('scoring', () => {
  it('matches every contract, doubling, vulnerability and trick count', () => {
    for (const [level, strain, doubled, vul, side, won, winner, made, points, detail] of scoring as any[]) {
      const other = side === 'N/S' ? 'E/W' : 'N/S';
      const r = scoreContract(
        { level, strain, doubled, vulnerability: vul, side, tricks_needed: level + 6 },
        { [side]: won, [other]: 13 - won } as any,
      );
      expect([r.winner, r.made, r.points, r.detail]).toEqual([winner, made, points, detail]);
    }
  });
});

describe('hand evaluation', () => {
  it('reproduces eval_hand_sh to the last bit', () => {
    for (const e of evals as any[]) {
      const hand = parseHand(e.hand);
      const ev = evalHandSh(hand);
      expect(hcp(hand)).toBe(e.hcp);
      expect(ev.honour_pts).toBe(e.honour_pts);
      expect(ev.suit_pts).toEqual(e.suit_pts);
      expect(ev.total_pts).toBe(e.total_pts);
      expect(ev.lengths).toEqual(e.lengths);
      expect(ev.is_balanced).toBe(e.is_balanced);
    }
  });
});

// The two replays below are the slowest tests by far: minutes, not seconds,
// since the endgame search starts at five cards (2026-10-22). The 800 boards
// were one test with a 20 minute limit: 15 minutes here with two of four
// cores busy (2026-12-22), so a busy machine failed it. They run a hundred
// boards a test, 95-130 s each, with the limit for a hundred boards.
const CHUNK = 100;
const LONG = boardsLimit(CHUNK);

/** [first, end) index ranges of `n` items, `size` at a time. */
const chunks = (n: number, size: number): [number, number][] =>
  Array.from({ length: Math.ceil(n / size) }, (_, i) => [i * size, Math.min(n, (i + 1) * size)]);

describe('games', () => {
  // A hundred boards a test, so each test's limit is for a hundred boards and
  // a failure names its range.
  it.each(chunks((games as FxGame[]).length, CHUNK))('replays boards %i to %i call for call and card for card', (from, to) => {
    for (const [gi, g] of (games as FxGame[]).entries()) {
      if (gi < from || gi >= to) continue;
      const where = `game ${gi}`;
      const hands = Object.fromEntries(
        Object.entries(g.hands).map(([s, t]) => [s, parseHand(t)])) as Record<Seat, Card[]>;
      const auction = new AuctionState(g.dealer, g.vul);
      for (const [ci, [who, call, why, legal]] of g.calls.entries()) {
        expect(auction.currentPlayer(), where).toBe(who);
        expect(auction.legalCalls(), `${where} call ${ci}`).toEqual(legal);
        if (why !== null) {
          const alerts: Record<number, string> = {};
          g.calls.slice(0, ci).forEach(([, , w], i) => { if (w) alerts[i] = w; });
          expect(aiBidExplained(who, hands[who], auction, alerts), `${where} call ${ci}`)
            .toEqual([call, why]);
        }
        auction.applyCall(who, call);
      }
      expect(auction.getContract(), where).toEqual(g.contract);
      if (!g.contract) continue;

      // South's cards were random in odd games; replay them rather than ask the AI.
      const human = gi % 2 === 1;
      const { trump, dummy } = g.contract;
      // What the robots' bidding showed (a random South's calls have no alert).
      const alerts: Record<number, string> = {};
      g.calls.forEach((call: unknown[], i: number) => { if (call[2]) alerts[i] = call[2] as string; });
      const shown = shownLengths(g.calls.map((call: unknown[]) => [call[0], call[1]] as [Seat, string]), alerts, g.vul);
      const played: Card[] = [];
      const history: Play[][] = [];
      const taken = { 'N/S': 0, 'E/W': 0 };
      let leader: Seat = g.contract.leader;
      let k = 0;
      for (let t = 0; t < 13; t++) {
        const trick: Play[] = [];
        for (const seat of clockwiseFrom(leader)) {
          const [fxSeat, fxCard] = g.plays[k++];
          expect(seat, where).toBe(fxSeat);
          const expected = parseCard(fxCard);
          if (human && seat === 'South') {
            const legal = legalPlays(hands[seat], trick.length ? trick[0][1].suit as Suit : null);
            expect(legal.map(cardKey), where).toContain(cardKey(expected));
          } else {
            const got = aiPlay(seat, hands[seat], trick, trump, played,
              visibleHands(seat, g.contract, hands), history, shown);
            expect(cardKey(got), `${where} trick ${t + 1} ${seat}`).toBe(fxCard);
          }
          removeCard(hands[seat], expected);
          trick.push([seat, expected]);
        }
        const winner = resolveTrick(trick, trump);
        taken[winner === 'North' || winner === 'South' ? 'N/S' : 'E/W']++;
        played.push(...trick.map(([, c]) => c));
        history.push([...trick]);
        leader = winner;
      }
      expect(taken, where).toEqual(g.tricks);
      expect(scoreContract(g.contract, taken), where).toEqual(g.result);
    }
  }, LONG);
});

describe('challenge', () => {
  it.each(chunks((challengeFx as any[]).length, CHUNK))('reproduces every robot table, grade and par in the library, deals %i to %i', (from, to) => {
    for (const fx of (challengeFx as any[]).slice(from, to)) {
      const where = `deal ${fx.deal_id}`;
      const table = robotTable(fx.deal_id, fx.dealer, fx.vul);
      expect(table.calls, where).toEqual(fx.calls);
      expect(Object.fromEntries(Object.entries(table.alerts).map(([k, v]) => [String(k), v])), where)
        .toEqual(fx.alerts);
      expect(table.contract, where).toEqual(fx.contract);
      expect(table.tricks_log.flatMap((t) => t.plays.map(([p, c]) => [p, cardKey(c)])), where)
        .toEqual(fx.plays);
      expect(table.tricks_taken, where).toEqual(fx.tricks_taken);
      expect(table.result, where).toEqual(fx.result);
      expect(grade(fx.deal_id, 'N/S', table.contract, table.declarer_tricks, fx.vul), where)
        .toEqual(fx.grade);
      for (const vul of ['None', 'N/S', 'E/W', 'Both'] as const) {
        for (const side of ['N/S', 'E/W'] as const) {
          expect(par(fx.deal_id, side, vul), `${where} ${vul} ${side}`).toEqual(fx.par[vul][side]);
        }
      }
      for (const [k, n] of Object.entries(fx.dd)) {
        const [strain, who] = k.split(':');
        const side = who.includes('/') ? who : who === 'North' || who === 'South' ? 'N/S' : 'E/W';
        expect(ddTricks(fx.deal_id, strain as any, side as any, who.includes('/') ? undefined : who as any), `${where} ${k}`).toBe(n);
      }
    }
  }, LONG);
});

describe('double, then a new suit', () => {
  // The user's Bidding training deal, 2026-10-28; mirrors test_gib.py.
  const bidAfter = (cards: string, calls: string[]) => {
    const auction = new AuctionState('West', 'None');
    for (const c of calls) auction.applyCall(auction.currentPlayer(), c);
    return aiBidExplained(auction.currentPlayer(), parseHand(cards), auction);
  };
  const start = ['1H', 'Pass', 'Pass', 'X', '2H', 'Pass', 'Pass'];
  it('shows 18+ HCP, and a doubler without them passes', () => {
    const [call, why] = bidAfter('AS KS JS 7S 2S AH 8H QD JD AC KC 10C 8C', start);
    expect(call).toBe('2S');
    expect(why).toContain('18+ HCP');
    expect(bidAfter('AS QS JS 7S 2S 8H KD JD 3D KC 10C 8C 2C', start)[0]).toBe('Pass');
  });
  it('is raised on three', () => {
    const [call] = bidAfter('QS 6S 5S 10H 9H KD 9D 8D 7D QC 9C 6C 5C', [...start, '2S', 'Pass']);
    expect(['3S', '4S']).toContain(call);
  });
});

describe('our 2♣ overcall is never a strong 2♣', () => {
  // The user's deal and the PR #54 review, 2026-10-30; mirrors test_gib.py.
  const bidAfter = (dealer: Seat, cards: string, calls: string[]) => {
    const auction = new AuctionState(dealer, 'None');
    for (const c of calls) auction.applyCall(auction.currentPlayer(), c);
    return aiBidExplained(auction.currentPlayer(), parseHand(cards), auction);
  };
  it('passes 3♦ after a balancing 2♣ on a passed 10 HCP', () => {
    const north = 'QS 9S 6S 4S KH QH JH 4H JD 2D 7C 6C 2C';
    const calls = ['Pass', 'Pass', 'Pass', '1D', 'Pass', 'Pass', '2C', 'X', '3C', 'Pass', 'Pass', '3D'];
    expect(bidAfter('North', north, calls)[0]).toBe('Pass');
  });
  it('answers keycard in clubs', () => {
    const calls = ['Pass', 'Pass', 'Pass', '1D', 'Pass', 'Pass', '2C', 'Pass', '3C', 'Pass', '4NT', 'Pass'];
    expect(bidAfter('North', 'AS 3S 9H 8H 6H 8D 7D AC KC JC 9C 8C 5C', calls)[0]).toBe('5C');
  });
  it('is not game forcing over 1NT or after their response', () => {
    const weak = '9S 7S 5S 3S 8H 7H 5H 3H QD 2D 7C 6C 2C';
    expect(bidAfter('East', weak, ['1NT', '2C', 'Pass', '2D', 'Pass', '2H', 'Pass'])[0]).toBe('Pass');
    const mid = 'QS 7S 5S 3S KH QH JH 4H JD 2D 7C 6C 2C';
    expect(bidAfter('East', mid, ['1D', 'Pass', '1H', '2C', 'Pass', '2S', 'Pass', '3S', 'Pass'])[0]).toBe('Pass');
  });
});

describe('a doubled suit left in is not rebid, and a lone rebid shows six', () => {
  // The user's board (2026-11-04), as tests/test_bidding.py has it.
  const five = parseHand('AS QS 10S 8S 2S AH QH 10H 8D 7D AC 10C 7C');
  const six = parseHand('AS QS 10S 8S 3S 2S AH QH 10H 8D 7D AC 10C');
  const after = (calls: string[]) => {
    const a = new AuctionState('North', 'None');
    const seats: Seat[] = ['North', 'East', 'South', 'West'];
    calls.forEach((c, i) => a.applyCall(seats[i % 4], c));
    return a;
  };
  it('passes 1♠ doubled and left in, on five or six', () => {
    const a = after(['1D', 'Pass', 'Pass', '1S', 'X', 'Pass', 'Pass']);
    expect(aiBidExplained('West', five, a)[0]).toBe('Pass');
    expect(aiBidExplained('West', six, a)).toEqual(['Pass', 'Doubled and left in: no higher in the same suit.']);
  });
  it('rebids 2♠ alone on six, not five', () => {
    const a = after(['1D', 'Pass', 'Pass', '1S', '2D', 'Pass', 'Pass']);
    expect(aiBidExplained('West', five, a)).toEqual(['Pass', 'Partner has passed; not enough to bid again alone.']);
    expect(aiBidExplained('West', six, a)).toEqual(['2S', '6+ ♠. Rebidding my own suit.']);
  });
});

describe("partner's game stands, a three-level lone rebid shows six", () => {
  // The user's training deal (2026-10-28), as tests/test_bidding.py has it.
  const north = parseHand('AS JS 8S 4S 3S 2S QH 8H 6H 2H AC KC QC');
  const five = parseHand('AS JS 8S 4S 3S QH 8H 6H 2H AC KC QC 2C');
  it('rebids 3♠ on six, passes on five, and passes partner’s 4♠', () => {
    const a = new AuctionState('North', 'None');
    for (const [who, c] of [['North', '1S'], ['East', '3D'], ['South', 'Pass'], ['West', 'Pass']] as [Seat, string][]) a.applyCall(who, c);
    expect(aiBidExplained('North', north, a)).toEqual(['3S', '6+ ♠. Rebidding my own suit.']);
    expect(aiBidExplained('North', five, a)[0]).toBe('Pass');
    for (const [who, c] of [['North', '3S'], ['East', 'Pass'], ['South', '4S'], ['West', 'Pass']] as [Seat, string][]) a.applyCall(who, c);
    expect(aiBidExplained('North', north, a)[0]).toBe('Pass');
  });
});
