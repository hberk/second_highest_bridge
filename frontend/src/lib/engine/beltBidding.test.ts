// Belt's own bidding system (beltBidding.ts) against the Python
// (belt_bidding.py): every robot call and alert, and the bid pad's meanings,
// on 300 auctions from tests/fixtures/export_ts_fixtures.py (a random human
// South on odd boards, so the robots also read calls they would not make).
import { describe, expect, it } from 'vitest';
import beltSystem from './__fixtures__/belt_system.json';
import beltedSystem from './__fixtures__/belted_system.json';
import { parseHand, type Seat } from './card';
import { AuctionState } from './auction';
import { BELT, BELTED } from './rulesets';
import { beltCallMeanings, beltSystemBid, setStrict, FORCED_ALERT } from './beltBidding';
import { beltBidExplained, setOwnSystem } from './belt';
import { callMeaning, callMeanings } from '../meanings';

type Board = {
  dealer: Seat; vul: string; hands: Record<Seat, string>;
  calls: [Seat, string, string | null, Record<string, string> | null][];
};

describe("Belt's own bidding system", () => {
  for (const [name, boards, rules] of [['Belt', beltSystem, BELT], ['Second highest, belted (JP)', beltedSystem, BELTED]] as const) it(`${name}: matches the Python call for call, alert for alert, meaning for meaning`, () => {
    setStrict(true);
    let robot = 0, pads = 0;
    for (const [n, b] of (boards as unknown as Board[]).entries()) {
      const a = new AuctionState(b.dealer, b.vul as never, rules);
      for (const [k, [who, call, why, meanings]] of b.calls.entries()) {
        const where = `board ${n} call ${k}`;
        if (meanings) {
          expect(Object.fromEntries(beltCallMeanings(a)), where).toEqual(meanings);
          pads++;
        }
        if (why !== null) {
          expect(beltSystemBid(who, parseHand(b.hands[who]), a), where).toEqual([call, why]);
          robot++;
        }
        a.applyCall(who, call);
      }
    }
    setStrict(false);
    expect(robot).toBeGreaterThan(2000);
    expect(pads).toBeGreaterThan(300);
  }, 300_000);
});

describe('the switch (belt.OWN_SYSTEM)', () => {
  it('sends the Belt robots and the bid pad to the same tables', () => {
    const a = new AuctionState('North', 'None', BELT);
    for (const c of ['1S', 'Pass', 'Pass']) a.applyCall(a.currentPlayer(), c);
    const weak = parseHand('5S 4S 3S 2S 6H 5H 4H 7D 6D 5D 8C 7C 6C');
    setOwnSystem(true);
    try {
      expect(beltBidExplained('West', weak, a)).toEqual(['X', FORCED_ALERT]);
      expect(callMeanings(a)).toEqual(beltCallMeanings(a));
      expect(callMeanings(a).get('X')).toBe(FORCED_ALERT);
      expect(callMeaning(a, 'X')).toBe(FORCED_ALERT);
    } finally {
      setOwnSystem(false);
    }
  });
});

describe('a person bids at the seven level (PR 95 review)', () => {
  it('the robots answer it, and the pad reads every call after it', async () => {
    const { prng } = await import('../meanings');
    const { RANKS, SUITS, card, sortHand } = await import('./card');
    const seats: Seat[] = ['North', 'East', 'South', 'West'];
    const rnd = prng(95);
    for (const opening of ['1C', '1H', '1S', '1NT', '2C']) {
      for (let passes = 0; passes < 3; passes++) {
        for (const strain of ['C', 'D', 'H', 'S', 'NT']) {
          for (let n = 0; n < 4; n++) {
            const deck = SUITS.flatMap((s) => RANKS.map((r) => card(s, r)));
            for (let i = deck.length - 1; i > 0; i--) {
              const j = Math.floor(rnd() * (i + 1));
              [deck[i], deck[j]] = [deck[j], deck[i]];
            }
            const hands = Object.fromEntries(seats.map((p, i) => [p, sortHand(deck.slice(13 * i, 13 * i + 13))]));
            const a = new AuctionState('North', 'None', BELT);
            for (const c of [opening, ...Array(passes).fill('Pass'), `7${strain}`]) a.applyCall(a.currentPlayer(), c);
            while (!a.isComplete) {
              expect(beltCallMeanings(a)).toBeInstanceOf(Map);
              const who = a.currentPlayer();
              const [call] = beltSystemBid(who, hands[who], a);
              a.applyCall(who, call);
            }
          }
        }
      }
    }
  });
});
