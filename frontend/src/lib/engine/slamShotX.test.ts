import { test, expect } from 'vitest';
import { AuctionState } from './auction';
import { aiBidExplained, SLAM_SHOT_ALERT } from './ai';
import { card } from './card';
function hand(t: string) { return t.split(' ').map((x) => card(x.slice(-1) as any, x.slice(0, -1) as any)); }
function bid(t: string, calls: string[]) {
  const a = new AuctionState('South' as any, 'None' as any);
  for (const c of calls) a.applyCall(a.currentPlayer(), c);
  return aiBidExplained(a.currentPlayer(), hand(t), a);
}
// tests/test_gib.py: the user's board, 2026-12-15 (SLAM_SHOT_X).
const west = 'KS 4S 2S KH 8H 5H AD JD 8D 7D 6D 9C 4C';
const east = '10S 9S 6S AH JH 10H KD QD 9D 3D JC 10C 5C';
test('a slam bid out of nowhere is doubled with three trumps', () => {
  expect(bid(west, ['6S'])).toEqual(['X', SLAM_SHOT_ALERT]);
  expect(bid(east, ['6S', 'Pass', 'Pass'])[0]).toBe('X');
  expect(bid(east, ['6S', 'X', 'Pass'])[0]).toBe('Pass');
});
test('the doubler needs 8 judgement points of its own', () => {
  expect(bid('KS 4S 2S 9H 8H 5H JD 8D 7D 6D 9C 4C 3C', ['6S'])).toEqual(['Pass', 'No action.']);
});
test('a slam reached through an auction is left to the trump rule', () => {
  expect(bid(west, ['1S', 'Pass', '4NT', 'Pass', '5H', 'Pass', '6S'])[0]).toBe('Pass');
});
