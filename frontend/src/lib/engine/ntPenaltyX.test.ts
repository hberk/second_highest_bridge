import { test, expect, afterEach } from 'vitest';
import { AuctionState } from './auction';
import { aiBidExplained, NT_PENALTY_ALERT, NT_PENALTY_X, setNtPenaltyX } from './ai';
import { card } from './card';
function hand(t: string) { return t.split(' ').map((x) => card(x.slice(-1) as any, x.slice(0, -1) as any)); }
// tests/test_gib.py: the user's board, 2026-12-15 (NT_PENALTY_X).
const hands: Record<string, string> = {
  West: 'QS 10S 8S 3S AH 10H 8H QD 10D 4D AC KC 8C',
  North: 'KS 7S 6S KH 3H 2H JD QC JC 7C 6C 5C 2C',
  East: 'AS 5S 2S JH 9H 5H 4H AD 9D 3D 2D 9C 4C',
};
const saved = NT_PENALTY_X;
afterEach(() => setNtPenaltyX(saved));
test('their 3NT is doubled when our side showed the values', () => {
  for (const [bar, want] of [[null, 'Pass'], [20, 'X'], [24, 'Pass']] as const) {
    setNtPenaltyX(bar);
    const a = new AuctionState('West' as any, 'None' as any);
    const alerts: Record<number, string> = {};
    for (const c of ['1NT', '2C', 'X', '3NT', 'Pass', 'Pass']) {
      const p = a.currentPlayer();
      if (p !== 'South') alerts[a.calls.length] = aiBidExplained(p, hand(hands[p]), a)[1];
      a.applyCall(p, c);
    }
    const [call, why] = aiBidExplained('East', hand(hands.East), a, alerts);
    expect(call).toBe(want);
    if (call === 'X') expect(why).toBe(NT_PENALTY_ALERT);
  }
});
test('a Blackwood 4NT is never doubled for penalty', () => {
  setNtPenaltyX(20);
  const a = new AuctionState('West' as any, 'None' as any);
  for (const c of ['1NT', 'Pass', 'Pass', '2S', 'Pass', '4NT']) a.applyCall(a.currentPlayer(), c);
  const alerts: Record<number, string> = { 0: '15-17 HCP, balanced.', 5: 'Keycard Blackwood for ♠. Artificial.' };
  expect(aiBidExplained('East', hand(hands.East), a, alerts)[1]).not.toBe(NT_PENALTY_ALERT);
  alerts[5] = 'To play.';
  expect(aiBidExplained('East', hand(hands.East), a, alerts)).toEqual(['X', NT_PENALTY_ALERT]);
});
