// The BELT ruleset (rulesets.ts) and its robots (belt.ts) against the Python
// (bridge/rulesets.py, belt.py): the rules by hand, the robots call for call
// and card for card on boards from tests/fixtures/export_ts_fixtures.py,
// the sampled play solved by the WebAssembly solver under BELT's rule.
import { describe, expect, it } from 'vitest';
import beltGames from './__fixtures__/belt_games.json';
import beltChallenge from './__fixtures__/belt_challenge.json';
import { parseCard, parseHand, removeCard, cardKey, type Card, type Seat, type Suit } from './card';
import { AuctionState, clockwiseFrom, legalPlays, resolveTrick, type Play } from './auction';
import { shownLengths, visibleHands } from './ai';
import { BELT, SECOND_HIGHEST } from './rulesets';
import { FORCED_ALERT, beltBidExplained, beltPlay, forcedDoubles, setBeltSolver,
  setOpeningLeadNoCash } from './belt';
import { grade, par, parFromTricks, robotTable } from './challenge';
import { scoreContract } from './scoring';
import { DdSolver } from '../dd/solver';
import { wasmSampledSolver } from '../dd/sampled';
import wasmData from '../dd/solver.wasm?inline';

const LONG = 300_000;
const C = (t: string): Card => parseCard(t);
const trick = (leader: Seat, ...cards: string[]): Play[] =>
  clockwiseFrom(leader).slice(0, cards.length).map((s, i) => [s, C(cards[i])]);
const auction = (...calls: string[]): AuctionState => {
  const a = new AuctionState('North', 'None', BELT);
  for (const c of calls) a.applyCall(a.currentPlayer(), c);
  return a;
};

describe('the BELT rules', () => {
  it('lets the highest card win', () => {
    const t = trick('North', 'AH', '5H', 'KH', '2H');
    expect(resolveTrick(t, 'NT', BELT)).toBe('North');
    expect(resolveTrick(t, 'NT')).toBe('South');
    expect(resolveTrick(trick('North', 'AH', '2S', 'KH', 'AS'), 'S', BELT)).toBe('West');
  });

  it('forbids passing out an undoubled bid, not a doubled or redoubled one', () => {
    const a = auction('1H', 'Pass', 'Pass');
    expect(a.mustBelt()).toBe(true);
    expect(a.legalCalls()).not.toContain('Pass');
    expect(a.legalCalls()).toContain('X');
    expect(new AuctionState('North', 'None', SECOND_HIGHEST).legalCalls()).toContain('Pass');
    const xx = auction('1H', 'Pass', 'Pass', 'X', 'XX', 'Pass', 'Pass');
    expect(xx.legalCalls()).toContain('Pass');
    xx.applyCall(xx.currentPlayer(), 'Pass');
    expect(xx.getContract()!.doubled).toBe('XX');
  });

  it('prices par with every contract doubled', () => {
    const tricks = (strain: string, side: string) => (strain === 'S' && side === 'N/S' ? 8 : side === 'E/W' ? 2 : 4);
    const belt = parFromTricks(tricks as never, 'N/S', 'None', BELT);
    expect([belt.level, belt.strain, belt.doubled, belt.score]).toEqual([1, 'S', 'XX', 720]);
  });

  it('marks a forced double and leaves it in', () => {
    const a = auction('1H', 'Pass', 'Pass');
    const weak = parseHand('5S 4S 3S 2S 6H 5H 4H 7D 6D 5D 8C 7C 6C');
    expect(beltBidExplained('West', weak, a)).toEqual(['X', FORCED_ALERT]);
    a.applyCall('West', 'X');
    expect([...forcedDoubles(a)]).toEqual([3]);
    expect(beltBidExplained('North', weak, a)[0]).toBe('Pass');
  });

  it('leads blind without cashing a lone ace, as belt.py (OPENING_LEAD_NO_CASH)', () => {
    const hand = parseHand('KS QS JS 10S KH JH 3H AD 8D QC 9C 7C 5C');
    try {
      setOpeningLeadNoCash(false);
      expect(cardKey(beltPlay('West', hand, [], 'H', []))).toBe(cardKey(C('AD')));
      setOpeningLeadNoCash(true);
      expect(cardKey(beltPlay('West', hand, [], 'H', []))).toBe(cardKey(C('KS')));
      const ak = parseHand('AS KS 5S 3S KH JH 3H 9D 8D QC 9C 7C 5C');
      expect(cardKey(beltPlay('West', ak, [], 'H', []))).toBe(cardKey(C('AS')));
    } finally {
      setOpeningLeadNoCash(true);
    }
  });

  it('keeps the doubler\'s partner quiet when a person runs from it', () => {
    const seven = parseHand('5S 4S 3S 8H 6H KD JD 7D 5D 2D QC 9C 3C');
    expect(beltBidExplained('East', seven, auction('1H', 'Pass', 'Pass', 'X', '1S'))[0]).toBe('Pass');
  });
});

type FxCall = [Seat, string, string | null, string[]];
interface FxGame {
  dealer: Seat; vul: any; hands: Record<Seat, string>; calls: FxCall[];
  contract: any; plays: [Seat, string][]; tricks: any; result: any;
}

describe('the Belt robots', () => {
  it(`replay ${(beltGames as FxGame[]).length} boards call for call and card for card`, async () => {
    const dd = await DdSolver.fromBytes(await (await fetch(wasmData)).arrayBuffer());
    setBeltSolver(wasmSampledSolver(dd, BELT));
    for (const [gi, g] of (beltGames as FxGame[]).entries()) {
      const where = `belt game ${gi}`;
      const hands = Object.fromEntries(
        Object.entries(g.hands).map(([s, t]) => [s, parseHand(t)])) as Record<Seat, Card[]>;
      const a = new AuctionState(g.dealer, g.vul, BELT);
      for (const [ci, [who, call, why, legal]] of g.calls.entries()) {
        expect(a.currentPlayer(), where).toBe(who);
        expect(a.legalCalls(), `${where} call ${ci}`).toEqual(legal);
        if (why !== null) {
          const alerts: Record<number, string> = {};
          g.calls.slice(0, ci).forEach(([, , w], i) => { if (w) alerts[i] = w; });
          expect(beltBidExplained(who, hands[who], a, alerts), `${where} call ${ci}`).toEqual([call, why]);
        }
        a.applyCall(who, call);
      }
      expect(a.getContract(), where).toEqual(g.contract);
      if (!g.contract) continue;
      const human = gi % 2 === 1;
      const trump = g.contract.trump;
      const alerts: Record<number, string> = {};
      g.calls.forEach((call, i) => { if (call[2]) alerts[i] = call[2]; });
      const shown = shownLengths(g.calls.map((call) => [call[0], call[1]] as [Seat, string]), alerts, g.vul);
      const played: Card[] = [];
      const history: Play[][] = [];
      const taken = { 'N/S': 0, 'E/W': 0 };
      let leader: Seat = g.contract.leader;
      let k = 0;
      for (let t = 0; t < 13; t++) {
        const tr: Play[] = [];
        for (const seat of clockwiseFrom(leader)) {
          const [fxSeat, fxCard] = g.plays[k++];
          expect(seat, where).toBe(fxSeat);
          const expected = parseCard(fxCard);
          if (human && seat === 'South') {
            const legal = legalPlays(hands[seat], tr.length ? tr[0][1].suit as Suit : null);
            expect(legal.map(cardKey), where).toContain(cardKey(expected));
          } else {
            const got = beltPlay(seat, hands[seat], tr, trump, played,
              visibleHands(seat, g.contract, hands), history, shown);
            expect(cardKey(got), `${where} trick ${t + 1} ${seat}`).toBe(fxCard);
          }
          removeCard(hands[seat], expected);
          tr.push([seat, expected]);
        }
        const winner = resolveTrick(tr, trump, BELT);
        taken[winner === 'North' || winner === 'South' ? 'N/S' : 'E/W']++;
        played.push(...tr.map(([, c]) => c));
        history.push([...tr]);
        leader = winner;
      }
      expect(taken, where).toEqual(g.tricks);
      expect(scoreContract(g.contract, taken), where).toEqual(g.result);
    }
    setBeltSolver(null);
  }, LONG);
});

describe("Belt's fallback solver", () => {
  it('gives the WebAssembly values on random endings', async () => {
    const dd = await DdSolver.fromBytes(await (await fetch(wasmData)).arrayBuffer());
    const wasm = wasmSampledSolver(dd, BELT);
    const deck = (['S', 'H', 'D', 'C'] as Suit[]).flatMap((s) =>
      ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'].map((r) => C(`${r}${s}`)));
    let seed = 20261221;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
    const seats: Seat[] = ['North', 'East', 'South', 'West'];
    for (let k = 0; k < 40; k++) {
      const cards = [...deck].sort(() => rnd() - 0.5);
      const n = 4 + (k % 3);
      const hands = Object.fromEntries(seats.map((p, i) => [p, cards.slice(i * n, (i + 1) * n)])) as Record<Seat, Card[]>;
      const leader = seats[k % 4];
      const trump = [null, 'S', 'H', 'D', 'C'][k % 5];
      const legal = legalPlays(hands[leader], null);
      const { beltBitSolver } = await import('./ai');
      const a = beltBitSolver(hands, [], leader, trump, legal);
      const b = wasm(hands, [], leader, trump, legal);
      for (const c of legal) expect(a.get(cardKey(c)), `ending ${k} ${cardKey(c)}`).toBe(b.get(cardKey(c)));
    }
  }, LONG);
});

describe('Belt Challenge', () => {
  it('reproduces the robot tables, grades and par of the Belt library', async () => {
    const dd = await DdSolver.fromBytes(await (await fetch(wasmData)).arrayBuffer());
    setBeltSolver(wasmSampledSolver(dd, BELT));
    for (const fx of beltChallenge as any[]) {
      const where = `belt deal ${fx.deal_id}`;
      const table = robotTable(fx.deal_id, fx.dealer, fx.vul, BELT);
      expect(table.ruleset, where).toBe(BELT);
      expect(table.calls, where).toEqual(fx.calls);
      expect(Object.fromEntries(Object.entries(table.alerts).map(([k, v]) => [String(k), v])), where)
        .toEqual(fx.alerts);
      expect(table.contract, where).toEqual(fx.contract);
      expect(table.tricks_log.flatMap((t) => t.plays.map(([p, c]) => [p, cardKey(c)])), where)
        .toEqual(fx.plays.map(([p, c]: [string, string]) => [p, cardKey(C(c))]));
      expect(table.tricks_taken, where).toEqual(fx.tricks_taken);
      expect(table.result, where).toEqual(fx.result);
      expect(grade(fx.deal_id, 'N/S', table.contract, table.declarer_tricks, fx.vul, BELT), where)
        .toEqual(fx.grade);
      for (const vul of ['None', 'N/S', 'E/W', 'Both'] as const) {
        for (const side of ['N/S', 'E/W'] as const) {
          expect(par(fx.deal_id, side, vul, BELT), `${where} ${vul} ${side}`).toEqual(fx.par[vul][side]);
        }
      }
    }
    setBeltSolver(null);
  }, LONG);
});
