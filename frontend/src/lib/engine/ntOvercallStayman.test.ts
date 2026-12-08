import { test, expect } from 'vitest';
import { AuctionState } from './auction';
import { aiBidExplained } from './ai';
import { card } from './card';
import { NT_OVERCALL_STAYMAN_ALERT } from './gib';
function hand(t: string) { return t.split(' ').map((x) => card(x.slice(-1) as any, x.slice(0, -1) as any)); }
function bid(h: string, calls: string[], dealer = 'North') {
  const a = new AuctionState(dealer as any, 'None' as any);
  for (const c of calls) a.applyCall(a.currentPlayer(), c);
  return aiBidExplained(a.currentPlayer(), hand(h), a);
}
// tests/test_gib.py test_opener_suit_after_our_nt_overcall_is_stayman:
// (1x) 1NT (2y), a bid of opener's suit is Stayman, never natural.
const c = ['1S', '1NT', '2D'];
const asker = 'KS 7S 5S AH QH 8H 5H 9D 8D 7D QC 9C 2C';
test("a bid of opener's suit after our 1NT overcall is Stayman", () => {
  expect(bid(asker, c)).toEqual(['2S', NT_OVERCALL_STAYMAN_ALERT]);
  expect(bid(asker, ['1C', '1NT', '2D'])[0]).toBe('3C');
  expect(bid('AS QS 5S KH JH 9H 4H KD JD 6D AC 8C 7C', [...c, '2S', 'Pass'])).toEqual(
    ['3H', '4+ ♥, answering Stayman.']);
  expect(bid('AS QS 5S KH JH 9H KD JD 6D 4D AC 8C 7C', [...c, '2S', 'Pass'])).toEqual(
    ['3NT', 'No four-card major to show.']);
  expect(bid(asker, [...c, '2S', 'Pass', '3H', 'Pass'])[0]).toBe('4H');
  expect(bid(asker, [...c, '2S', 'Pass', '3NT', 'Pass'])[0]).toBe('Pass');
  expect(bid('QS JS 9S 8S 7S 5H 4H 3H 8D 7D 9C 8C 2C', c)[0]).toBe('Pass');
});
