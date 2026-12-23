// The robots ask one auction about thousands of hands (does a double here
// already mean something, what would each call show), so what only the calls
// decide is worked out once (`kept`, and gib's `once`). An auction that has
// answered for other hands must answer as a fresh one does.
import { describe, expect, it } from 'vitest';
import games from './__fixtures__/games.json';
import type { Card, Seat, Vulnerability } from './card';
import { AuctionState } from './auction';
import { aiBidExplained } from './ai';
import { gibBid } from './gib';
import { prng, sampleHand } from '../meanings';

const HANDS = 5;

interface FxGame { dealer: Seat; vul: Vulnerability; calls: [Seat, string, string | null, string[]][] }
type Bidder = (who: Seat, hand: Card[], auction: AuctionState, alerts: Record<number, string>) => unknown;

/** `bidder` with one auction for all the hands and a fresh one for each, at
 *  every call of the first `boards` fixture boards: how many it was asked. */
function sharedAgainstFresh(boards: number, bidder: Bidder): number {
  const rnd = prng(2026);
  let asked = 0;
  for (const [g, game] of (games as unknown as FxGame[]).slice(0, boards).entries()) {
    const auction = new AuctionState(game.dealer, game.vul);
    const alerts: Record<number, string> = {};
    for (const [i, [who, call, alert]] of game.calls.entries()) {
      for (let k = 0; k < HANDS; k++) {
        const hand = sampleHand(rnd);
        expect(bidder(who, hand, auction, alerts), `game ${g} call ${i} hand ${k}`)
          .toEqual(bidder(who, hand, auction.replay(), alerts));
        asked++;
      }
      auction.applyCall(who, call);
      if (alert) alerts[i] = alert;
    }
  }
  return asked;
}

describe('one auction asked about many hands', () => {
  it("answers GIB's rules as a fresh auction does", () => {
    expect(sharedAgainstFresh(800, gibBid)).toBeGreaterThan(20_000);
  });

  // Fewer boards: each new auction with a penalty double to consider samples 4,000 hands.
  it('answers the whole bidding as a fresh auction does', () => {
    expect(sharedAgainstFresh(100, aiBidExplained)).toBeGreaterThan(2_500);
  });
});
