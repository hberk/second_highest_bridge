import { test, expect } from 'vitest';
import { AuctionState } from './auction';
import { aiBidExplained } from './ai';
import { card } from './card';
function hand(t: string) { return t.split(' ').map((x) => card(x.slice(-1) as any, x.slice(0, -1) as any)); }
function bid(dealer: string, vul: string, cards: string, calls: string[]) {
  const a = new AuctionState(dealer as any, vul as any);
  for (const c of calls) a.applyCall(a.currentPlayer(), c);
  return aiBidExplained(a.currentPlayer(), hand(cards), a);
}
// tests/test_opp_aware.py: the opponents' bids read with ours (INTERFERENCE_READ)
// and the fixes picked with it, boards from the PR #77 comparison.
test('a seven-card suit runs from partner\'s doubled natural misfit', () => {
  expect(bid('South', 'N/S', 'KS 3S AH QH JH 10H 9H 4H 2H KD QD 6D 6C',
    ['Pass', 'Pass', '1H', '2NT', '3S', 'X'])).toEqual(['4H', '7+ ♥, misfit: running from the double.']);
});

test('the Michaels bidder is not asked for a stopper', () => {
  expect(bid('South', 'E/W', 'KS QS JS 10S 7S 9H QD JD 7D 6D 3D 9C 8C',
    ['1H', '2H', '2S', 'Pass', '3H', 'Pass', 'Pass', '3S', 'Pass'])[0]).not.toBe('3NT');
});

test('an advancer who passed is not sent back to the first call', () => {
  expect(bid('West', 'Both', 'JS 9S 8S 9H 8H 7D 5D 4D JC 10C 6C 5C 2C',
    ['1S', '2S', '3H', 'Pass', '4S', 'Pass', 'Pass'])[0]).toBe('Pass');
});

test('their save over our game: SAVE_DOUBLE is off, so we bid on', () => {
  expect(bid('West', 'Both', 'KS 10S 7S 6S 4S 2S KH 7H 9D AC QC 7C 4C',
    ['1S', '2S', '3H', 'Pass', '4S', 'Pass', 'Pass', '5H'])[0]).toBe('5S');
});

test('four trumps compete over a fourth-seat minor', () => {
  const calls = ['Pass', 'Pass', 'Pass', '2D', 'Pass', 'Pass', 'X', 'Pass', '2H'];
  expect(bid('East', 'Both', '4S 3S QH 6H 3H AD 6D 4D 2D AC 9C 8C 6C', calls)).toEqual(['3D', '4+ ♦, competing.']);
  expect(bid('East', 'Both', '4S 3S QH 6H 3H 2H AD 6D 4D AC 9C 8C 6C', calls)[0]).toBe('Pass');
});

// PR #79 review fixes (tests/test_opp_aware.py, tests/test_bidding_rebids.py).
test('a weak jump overcall is raised on judgement points', () => {
  expect(bid('North', 'None', 'QS 9S 8S 7S 6S 4S KH 7H 3H 8D 5D 4D 2C', ['1C', '2H', 'Pass']))
    .toEqual(['3H', '3+ ♥, pre-emptive raise.']);
});

test('no six over their five: a penalty double instead', () => {
  expect(bid('East', 'None', 'AH QH AD QD 8D 7D JC 8C 7C 6C 5C 3C 2C',
    ['1C', '1H', '2C', '4S', '5C', 'Pass', 'Pass', '5S'])).toEqual(['X', 'Penalty: no six over their five-level bid.']);
});
