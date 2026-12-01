import { test, expect } from 'vitest';
import { AuctionState } from './auction';
import { aiBidExplained } from './ai';
import { card } from './card';
function hand(t: string) { return t.split(' ').map((x) => card(x.slice(-1) as any, x.slice(0, -1) as any)); }
function bid(h: string, calls: string[], dealer = 'West') {
  const a = new AuctionState(dealer as any, 'None' as any);
  for (const c of calls) a.applyCall(a.currentPlayer(), c);
  return aiBidExplained(a.currentPlayer(), hand(h), a);
}
// tests/test_gib.py: bridgebum's defense to Michaels and the Unusual 2NT
// (2026-11-28), call and alert as the Python engine gives them.
test('the double of a two-suiter shows values, as in the Python engine', () => {
  const south = '2S KH JH 9H 4H AD QD 6D 3D KC 8C 5C 2C';
  expect(bid(south, ['Pass', '1S', '2S'])).toEqual(['X', 'Values, penalty interest in their suits, 2 or fewer ♠.']);
  expect(bid(south, ['Pass', '1S', '2S', 'X', '3H', 'Pass', 'Pass'])).toEqual(['X', 'Penalty: 3+ ♥.']);
  expect(bid('AS KS JS 9S 4S QH 10H 9H 5H KD 6D 3D 8C', ['Pass', '1S', '2S', 'X', '3H'])).toEqual(['X', 'Penalty: 4+ ♥.']);
  expect(bid('AS QS KH JH AD QD 6D 3D KC 8C 5C 2C 3C', ['Pass', '1H', '2H'])[0]).toBe('X');
  expect(bid('AS QS 3S KH JH 2H AD QD 6D KC 8C 5C 2C', ['Pass', '1C', '2C'])).toEqual(['X', 'Values, penalty interest in their suits.']);
});

test('the cuebids over a two-suiter, as in the Python engine', () => {
  expect(bid('2S 3S QS KH JH AD QD 6D 3D KC 8C 5C 2C', ['Pass', '1S', '2S'])).toEqual(
    ['3H', 'Cuebid: 3+ ♠, 10+ HCP. Limit raise or better. Artificial.']);
  expect(bid('2S 3S QS KH JH AD QD 6D 3D KC 8C 5C 2C', ['Pass', '1D', '2D'])[0]).toBe('2S');
  expect(bid('KS QS 10S 4S 3S 4H AD QD 6D 3D KC 8C 5C', ['Pass', '1H', '2NT'])).toEqual(
    ['3C', 'Cuebid: 5+ ♠, 12+ HCP, game forcing. Artificial.']);
  expect(bid('KS QS 10S 4H 3H 2H AD QD 6D 3D KC 8C 5C', ['Pass', '1H', '2NT'])[0]).toBe('3D');
  expect(bid('AH KH JH 9H 4H AS 5S KD 6D 3D 8C 5C 2C', ['Pass', '1H', '2NT', '3D', 'Pass'])).toEqual(['3H', 'Minimum, ♥.']);
});

// tests/test_gib.py: the double fit after the lower cuebid, and opener's
// minimum pass over their bid after the cuebid raise (2026-11-30).
test('the double fit after the lower cuebid over Michaels, as in the Python engine', () => {
  const opener = 'AS 9S 6S 8H 7H KD QD 2D KC 10C 9C JC 6C';
  const responder = 'KS 8S 2S 6H AD JD 9D 8D 7D AC 5C 4C 3C';
  expect(bid(opener, ['1C', '2C', '2H', 'Pass'], 'North')).toEqual(['3D', '3+ ♦. Forcing.']);
  expect(bid(responder, ['1C', '2C', '2H', 'Pass', '3D', 'Pass'], 'North')).toEqual(['4C', '4+ ♣, double fit.']);
  expect(bid(opener, ['1C', '2C', '2H', 'Pass', '3D', 'Pass', '4C', 'Pass'], 'North')).toEqual(['5C', 'To play, ♣.']);
  expect(bid('AS 9S 6S 8H 7H KD QD 2D 3D KC 10C 9C 6C', ['1C', '2C', '2H', 'Pass', '3D', 'Pass', '4C', 'Pass'], 'North')).toEqual(['4D', 'Minimum, ♦.']);
  expect(bid('QS 9S 6S 8H 7H KD 3D 2D KC 10C 9C JC 6C', ['1C', '2C', '2H', 'Pass', '3D', 'Pass', '4C', 'Pass'], 'North')).toEqual(['Pass', 'Minimum.']);
});

test('opener passes a minimum over their bid after the cuebid raise, as in the Python engine', () => {
  const minimum = 'QS 4S 3S AH 10H 8H 4H 2H 8D KC 8C 7C 2C';
  expect(bid(minimum, ['1H', '2H', '2S', '3C'], 'South')).toEqual(['Pass', 'Minimum.']);
  expect(bid(minimum, ['1H', '2H', '2S', 'Pass'], 'South')).toEqual(['3H', 'Minimum, ♥.']);
  expect(bid('KS 4S 3S AH QH 8H 4H 2H 8D KC QC 7C 2C', ['1H', '2H', '2S', '3C'], 'South')).toEqual(['3H', 'Competing, ♥: a little extra.']);
  expect(bid('KS 9S 6S 8S 5H 3H 2H AD 10D 9D 6D 7C 2C', ['1H', '2H', '2S', '3C', 'Pass', 'Pass'], 'South')).toEqual(['3H', 'Competing, ♥.']);
  expect(bid('KS 9S 6S 5H 3H 2H AD 10D 9D QC 10C 9C 2C', ['1H', '2H', '2S', '3C', 'Pass', 'Pass'], 'South')).toEqual(['X', 'Penalty: 4+ ♣.']);
});

// tests/test_gib.py: the fourth-seat two-bid shows six, the raise counts the
// fit, and opener competes to 5M on 11 trumps after partner's jump (2026-12-01).
test('fourth-seat two-bid and the jump to game, as in the Python engine', () => {
  const seven = 'AH KH 10H 9H 7H 5H 4H KD QD 10D 7D 7C 2C';
  const six = 'AH KH 10H 9H 7H 5H KD QD 10D 7D 2D 7C 2C';
  expect(bid(seven, ['Pass', 'Pass', 'Pass'])[0]).toBe('1H');
  expect(bid(six, ['Pass', 'Pass', 'Pass'])).toEqual(['2H', '6 ♥, 11-15 points. Fourth seat.']);
  const calls = ['Pass', 'Pass', 'Pass', '2H', 'Pass'];
  expect(bid('AS 10S 8S 8H 6H 3H 2H JD 9D 6D 5D AC 10C', calls, 'South')).toEqual(
    ['Pass', 'Not enough for game opposite a fourth-seat two-bid.']);
  expect(bid(seven, ['1H', '2H', '4H', '4S'])[0]).toBe('5H');
  expect(bid(six, ['1H', '2H', '4H', '4S'])).toEqual(['Pass', 'Partner placed the contract.']);
});
