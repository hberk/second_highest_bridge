import { test, expect } from 'vitest';
import { AuctionState } from './auction';
import { aiBidExplained } from './ai';
import { card } from './card';
function hand(t: string) { return t.split(' ').map((x) => card(x.slice(-1) as any, x.slice(0, -1) as any)); }
function bid(cards: string, dealer: string, calls: string[]) {
  const a = new AuctionState(dealer as any, 'None' as any);
  for (const c of calls) a.applyCall(a.currentPlayer(), c);
  const [call, why] = aiBidExplained(a.currentPlayer(), hand(cards), a);
  return { call, why };
}
// tests/test_gib.py: the five logic bugs of the Nov 11 robot review.
test('a natural overcall over Stayman is not Cappelletti', () => {
  const east = '10C 8C 7C 6C 4C AD 6D 5D 4H QS 8S 5S 4S';
  const r = bid(east, 'East', ['Pass', 'Pass', 'Pass', '1NT', 'Pass', '2C', '2H', 'Pass']);
  expect(r.call).not.toBe('2NT');
  expect(bid(east, 'South', ['1NT', '2H', 'Pass']).call).toBe('2NT');
});
test('six cards after a transfer: 3S, never "5"', () => {
  const east = 'QC 8C 4C 9D 5D 10H 3H KS QS 8S 5S 4S 2S';
  const r = bid(east, 'South', ['Pass', '1NT', 'Pass', '2H', 'Pass', '2S', 'Pass']);
  expect(r.call).toBe('3S');
  expect(r.why).toContain('6+');
});
test('opener passes back after responder passed their double', () => {
  const north = 'AC 4C 2C AD KD 8D 2D KH 6H 2H KS 10S 9S';
  expect(bid(north, 'North', ['1NT', 'Pass', '2D', 'Pass', '2H', 'Pass', 'Pass', 'X']).call).toBe('Pass');
});
test('the Lebensohl relay after a runout is answered with 3C', () => {
  const west = 'AC 8C 2C 9D 7D 6D 4D AH KH 9H 3H AS 4S';
  const r = bid(west, 'East', ['Pass', 'Pass', '1NT', 'X', 'Pass', '2H', 'Pass', '2S', '2NT', 'Pass']);
  expect(r.call).toBe('3C');
});
test('a transfer doubled after our 1NT overcall is completed or bid', () => {
  const opener = 'AC QC 9C JD 9D 6D 3D AH 10H 7H KS QS 7S';
  expect(bid(opener, 'East', ['Pass', '1H', '1NT', 'Pass', '2H', 'X']).call).toBe('2S');
  const west = 'JC 6C 5C 4C 2C AD 2D 7H QS JS 8S 4S 3S';
  expect(bid(west, 'South', ['Pass', 'Pass', '1H', '1NT', 'Pass', '2H', 'X', 'Pass', 'Pass']).call).toBe('2S');
});
// tests/test_gib.py: FIT_OVER_3NT and its guards (the Opus review, 2026-11-12).
test('bid the fit, not 3NT, in a 2/1 auction', () => {
  const west = '7S 4S 3S AH 5H KD 10D 8D 7D AC KC 4C 2C';
  expect(bid(west, 'East', ['1D', 'Pass', '2C', 'Pass', '2D', 'Pass']).call).toBe('3D');
});
test('New Minor Forcing shows no length in the minor', () => {
  const west = 'JS 7S 6S KH 10H KD 8D 6D 2D AC KC 10C 8C';
  expect(bid(west, 'West', ['1D', 'Pass', '1H', 'Pass', '1NT', 'Pass', '2C', 'Pass']).call).toBe('3NT');
  const w2 = 'KS 7S 9H 8H QD JD 8D 2D AC QC JC 8C 3C';
  expect(bid(w2, 'West', ['1C', 'Pass', '1H', 'Pass', '1NT', 'Pass', '2D', 'Pass']).call).toBe('3NT');
});
test('the fit rule never lands on Stayman over 1NT', () => {
  const south = 'JS KH QH 2H JD KC JC 9C 7C 5C 4C 3C 2C';
  expect(bid(south, 'North', ['1NT', 'Pass']).call).toBe('3NT');
});
// tests/test_gib.py: MINOR_NO_3NT (the user's deal, 2026-11-12).
// Since 2026-11-28 the 3D raise promises four and this hand bids 5D
// (MINOR_RAISE_FOUR, MINOR_RAISE_GAME); a minimum with the singleton passes.
test('no 3NT on a minor fit with a singleton: 5D, or pass a minimum', () => {
  const south = 'KS QS JS 9S AH 9H 4H AD QD 10D 8D 5D 4C';
  const calls = ['1D', 'Pass', '1H', 'Pass', '1S', 'Pass', '3D', 'Pass'];
  expect(bid(south, 'South', calls).call).toBe('5D');
  expect(bid('KS QS 8S 7S AH 9H 4H AD QD 10D 8D 5D 4C', 'South', calls).call).toBe('Pass');
  expect(bid('10S KH QH JH 5H KD JD 4D 2D QC 9C 7C 2C', 'South', calls.slice(0, 6))).toEqual(
    { call: '3D', why: '4+ ♦, invitational.' });
});
test('no pass of a game force: 5C with a void', () => {
  const south = 'QS 9S 8S 7S JH 9H 6H 5H 4H 10C 6C 4C 2C';
  expect(bid(south, 'North', ['2C', 'Pass', '2D', 'Pass', '3C', 'Pass']).call).toBe('5C');
});
// tests/test_gib.py: board 140 (2026-11-17), 3D from the pass-out seat.
test('an inverted raiser competes to 3D in the pass-out seat', () => {
  const east = 'KS JS AH 9H 3H QD 10D 7D 6D 4D 9C 8C 2C';
  const r = bid(east, 'West', ['1D', 'Pass', '2D', '2S', 'Pass', 'Pass']);
  expect(r.call).toBe('3D');
  expect(r.why).toContain('fit');
  expect(bid('KS JS 4H 3H 2H QD 10D 7D 6D 4D 9C 8C 2C', 'West', ['1D', 'Pass', '2D', '2S', 'Pass', 'Pass']).call).toBe('Pass');
});
// tests/test_gib.py test_cappelletti_six_four_majors_bid_the_one_suiter.
test('6-4 in the majors over their 1NT bids 2C, not 2D', () => {
  const r = bid('AS KS QS 8S 7S 3S AH KH 4H 2H 6D JC 8C', 'North', ['1NT']);
  expect([r.call, r.why]).toEqual(['2C', 'One long suit, 6+. Artificial.']);
  expect(bid('AS KS 9S 7S 3S KH 10H 8H 6H 4D 2D 9C 3C', 'North', ['1NT']).call).toBe('2D');
  expect(bid('AS KS 9S 7S 3S 2S KH 10H 8H 6H 4H 2D 3C', 'North', ['1NT']).call).toBe('2D');
});
