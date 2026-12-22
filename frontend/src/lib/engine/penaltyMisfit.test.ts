import { test, expect } from 'vitest';
import { AuctionState } from './auction';
import { aiBidExplained, PENALTY_MISFIT_JP } from './ai';
import { card } from './card';
function hand(t: string) { return t.split(' ').map((x) => card(x.slice(-1) as any, x.slice(0, -1) as any)); }
// tests/test_gib.py: the user's board, 2026-12-22 (PENALTY_MISFIT_JP).
test('North doubles 3H when East bid hearts alone', () => {
  expect(PENALTY_MISFIT_JP).toBe(4);
  const hands: Record<string, string> = {
    North: 'KS 9S 2S 10H 8H 7H 5H 4H AD KD 8C 3C 2C',
    East: '7S 3S AH KH QH JH 6H 2H 6D 3D 2D QC 4C',
    South: 'JS 10S 4S 9H 3H QD JD 10D 9D 7D 4D JC 9C',
    West: 'AS QS 8S 6S 5S 8D 5D AC KC 10C 7C 6C 5C',
  };
  const a = new AuctionState('North' as any, 'None' as any);
  const alerts: Record<number, string> = {};
  while (!a.isComplete) {
    const seat = a.currentPlayer();
    const [call, why] = aiBidExplained(seat, hand(hands[seat]), a, alerts);
    alerts[a.calls.length] = why;
    a.applyCall(seat, call);
  }
  expect(a.calls.map(([, c]) => c).slice(0, 9)).toEqual(['Pass', '1H', '3D', 'X', 'Pass', '3H', 'Pass', 'Pass', 'X']);
});
