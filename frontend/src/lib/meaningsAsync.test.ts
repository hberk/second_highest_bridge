// The bidding box's meanings off the page: the same answer as on it.
import { describe, expect, it } from 'vitest';
import { AuctionState } from './engine/auction';
import { FORCED_ALERT } from './engine/belt';
import { beltCallMeanings } from './engine/beltBidding';
import type { Seat } from './engine/card';
import { callMeanings, rememberSample, sampleData, sampledAlready } from './meanings';
import { meaningsFor } from './meaningsAsync';

function auctionOf(dealer: Seat, calls: string[], ruleset: string | null = null): AuctionState {
  const a = new AuctionState(dealer, 'None', ruleset);
  for (const c of calls) a.applyCall(a.currentPlayer(), c);
  return a;
}

describe('meaningsFor', () => {
  it('answers as callMeanings does, here on the page (no Worker in tests)', async () => {
    const a = auctionOf('North', ['1D', '1H']);
    const m = await meaningsFor(a);
    expect([...m]).toEqual([...callMeanings(auctionOf('North', ['1D', '1H']))]);
  });

  it('copies the auction when asked, so a later call does not change the answer', async () => {
    const a = auctionOf('East', ['1S']);
    const asked = meaningsFor(a);
    a.applyCall(a.currentPlayer(), 'Pass');
    expect([...(await asked)]).toEqual([...callMeanings(auctionOf('East', ['1S']))]);
  });

  it('keeps the forced double under Buy it or belt it', async () => {
    const a = auctionOf('North', ['1H', 'Pass', 'Pass'], 'belt');
    expect(a.mustBelt()).toBe(true);
    expect((await meaningsFor(a)).get('X')).toBe(FORCED_ALERT);
  });

  it("reads Belt's own system from its tables, at once", async () => {
    const a = auctionOf('North', ['1H'], 'belt');
    expect(sampledAlready(a)).toBe(false);
    expect([...(await meaningsFor(a))]).toEqual([...beltCallMeanings(auctionOf('North', ['1H'], 'belt'))]);
    expect(sampledAlready(a)).toBe(false);   // nothing sampled
  });
});

describe('a worker sample', () => {
  it('reads back the same once remembered on the page', () => {
    // As the worker takes it, then as the page keeps it: plain data both ways.
    const data = JSON.parse(JSON.stringify(sampleData(auctionOf('West', ['1C', 'X']))));
    const fresh = auctionOf('West', ['1C', 'X']);
    rememberSample(fresh, data);
    expect(sampledAlready(fresh)).toBe(true);
    expect([...callMeanings(fresh)]).toEqual(data.meanings);
  });
});
