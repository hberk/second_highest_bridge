import { test, expect } from 'vitest';
import { AuctionState } from './auction';
import { aiBidExplained } from './ai';
import { card } from './card';
import { CONVERT_LENGTH_ALERT } from './gib';
function hand(t: string) { return t.split(' ').map((x) => card(x.slice(-1) as any, x.slice(0, -1) as any)); }
// tests/test_gib.py: the user's idea, 2026-12-08 (CONVERT_LENGTH_ALERT).
test('a pass converting the takeout double states its length', () => {
  expect(CONVERT_LENGTH_ALERT).toBe(true);
  const a = new AuctionState('North' as any, 'None' as any);
  for (const c of ['Pass', '1D', '2C', 'Pass', 'Pass', 'X', 'Pass']) a.applyCall(a.currentPlayer(), c);
  expect(aiBidExplained('West', hand('7S 6S AH QH 7H 6H 3H 9D 3D QC 10C 9C 4C'), a))
    .toEqual(['Pass', "Penalty: converting partner's double, 4+ ♣."]);
});
