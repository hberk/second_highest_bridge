import { test, expect } from 'vitest';
import { AuctionState } from './auction';
import { aiBidExplained } from './ai';
import { card } from './card';
function hand(t: string) { return t.split(' ').map((x) => card(x.slice(-1) as any, x.slice(0, -1) as any)); }
function bid(cards: string, calls: string[]) {
  const a = new AuctionState('North' as any, 'None' as any);
  for (const c of calls) a.applyCall(a.currentPlayer(), c);
  return aiBidExplained(a.currentPlayer(), hand(cards), a);
}
// tests/test_gib.py: test_opener_bids_game_over_a_preemptive_raise_with_judgement_points.
test('opener bids game over a pre-emptive raise on 16+ judgement points', () => {
  expect(bid('QS JS 9S KH QH 10H 8H 6H 10D 8D KC QC 2C', ['1H', '2D', '3H', 'Pass'])).toEqual(['4H', 'To play, ♥.']);
  expect(bid('AS 10S 8S KH QH JH 8H 5H AD 10D 10C 6C 2C', ['1H', '2D', '3H', 'Pass'])[0]).toBe('Pass');
  expect(bid('KS 9S KH 10H 5H 2H QD 4D 3D AC QC 9C 7C', ['1C', '2S', '3C', 'Pass'])).toEqual(['3NT', 'To play.']);
});

// tests/test_gib.py: test_opener_reopens_and_the_passed_responder_answers.
test('opener reopens and the passed responder answers', () => {
  expect(bid('JS AH KH 10H 5H AD JD 7D 2D QC 9C 8C 6C', ['1D', 'Pass', 'Pass', '1S'])).toEqual(['X', 'Reopening: short in ♠, 14+ HCP.']);
  expect(bid('KS QS KH JH 4H 3H 2H JD AC KC 8C 7C 3C', ['1H', 'Pass', 'Pass', '1S'])).toEqual(['2C', '5+ ♥, 5+ ♣, 14+ HCP.']);
  expect(bid('KS 6S 5S JH 10H 9H 4H QD 9D 6D 8C 6C 5C', ['1S', 'Pass', 'Pass', '2D', 'X', 'Pass'])).toEqual(['2S', '3+ ♠ support, answering the double.']);
  expect(bid('QS 9S 8S 2S 5H 4H 3H 2H QD 8D 3D 8C 6C', ['1D', 'Pass', 'Pass', '2C', 'X', 'Pass'])).toEqual(['2H', 'Longest suit other than theirs, ♥. Answering the double.']);
});

// tests/test_gib.py: test_opener_rebids_over_a_one_level_overcall_and_responder_follows.
test('opener rebids over a one-level overcall and responder follows', () => {
  expect(bid('AS 4S 3S JH 4H AD KD 7D 5D 3D JC 3C 2C', ['1D', 'Pass', '1H', '1S'])).toEqual(['1NT', '12-14 HCP, balanced, a stopper in their suit.']);
  expect(bid('KS 9S 3S AH AD QD 10D 5D 3D KC 10C 7C 6C', ['1D', 'Pass', '1H', '1S'])).toEqual(['2C', '4+ ♣, 16+ HCP.']);
  expect(bid('7S 4S AH 4H AD KD 9D 8D KC QC 9C 4C 2C', ['1C', 'Pass', '1H', '1S'])[0]).toBe('Pass');
  expect(bid('KS QS 3S 8H 4H 2H QD JD 6D 5D 3D 2D JC', ['1C', 'Pass', '1D', '1H', '1NT', 'Pass'])).toEqual(['2D', '6+ ♦. Rebidding my own suit.']);
  expect(bid('2S KH JH 10H 9H 5H AD QD 10D 3D JC 10C 4C', ['1D', 'Pass', '1H', '1S', '1NT', 'Pass'])).toEqual(['2D', '5+ ♥, 4+ ♦.']);
});

// tests/test_gib.py: test_opener_invites_2nt_after_support_double_and_minimum (off by default).
test('opener passes after the support double and a minimum (the 2NT invite is off)', () => {
  expect(bid('KS QS 3S 10H 6H KD QD 9D 6D KC QC 10C 2C', ['1D', 'Pass', '1S', '2C', 'X', 'Pass', '2S', 'Pass'])[0]).toBe('Pass');
});

// tests/test_gib.py: test_opener_over_their_four_level_jump_after_our_preemptive_raise.
test('opener over their four-level jump after our pre-emptive raise', () => {
  expect(bid('AS QS AH KH QH 10H 3H 2H 7D 5D 3D KC 9C', ['1H', '2S', '3H', '4S'])).toEqual(['5H', 'Extra shape. To play, ♥.']);
  expect(bid('QH JH 9H 8H 5H AD QD 6D 4D 2D 6C 4C 2C', ['1H', '2S', '3H', '4S'])[0]).toBe('5H');
  expect(bid('AS QS 4S AH KH QH 10H 3H KD 5D 3D KC 9C', ['1H', '2S', '3H', '4S'])).toEqual(['Pass', 'No extra values.']);
});

// tests/test_gib.py: test_responder_raises_or_passes_over_a_doubled_preempt.
test('responder raises or passes over a doubled pre-empt', () => {
  expect(bid('AS 9S 8S QH 6H 4H 3H 6D 5D 3D KC 10C 8C', ['2S', 'X'])).toEqual(['3S', '3+ ♠, competitive.']);
  expect(bid('KS QS JS 4S 3S QH 9H 2H QD JD 6D 4D 5C', ['2H', 'X'])).toEqual(['3H', '3+ ♥, competitive.']);
  expect(bid('QS JS 7S 8H 2H AD 8D 7D 5D 8C 7C 4C 3C', ['2H', 'X'])).toEqual(['Pass', 'Fewer than 3 ♥.']);
  expect(bid('4S KH JH 10H 8H 6H 5H 3H 5D 2D AC 8C 2C', ['3S', 'X'])).toEqual(['Pass', 'Fewer than 3 ♠.']);
});

// tests/test_gib.py: test_lebensohl_over_their_weak_two_doubled.
test('Lebensohl over their weak two doubled', () => {
  expect(bid('KS 10S 3S 2S JH 4H 3H 9D 3D 2D 9C 7C 2C', ['2H', 'X', 'Pass'])).toEqual(['2S', 'Longest suit other than theirs. Answering the double, ♠.']);
  expect(bid('JS 5S 4S 9H 10D 8D 7D 6D 3D 10C 8C 4C 3C', ['2H', 'X', 'Pass'])).toEqual(['2NT', 'Lebensohl: weak. Asks for 3♣.']);
  const relay = ['2H', 'X', 'Pass', '2NT', 'Pass'];
  expect(bid('AS QS 4S 2S 6H AD KD 5D 3D KC QC 6C 2C', relay)).toEqual(['3C', 'Relay, forced. Artificial.']);
  expect(bid('JS 5S 4S 9H 10D 8D 7D 6D 3D 10C 8C 4C 3C', [...relay, '3C', 'Pass'])).toEqual(['3D', 'Weak. To play, ♦.']);
  const weak = '9S 8S QH 8H 7H 5H 2H KD JD 6D 5C 4C 2C';
  expect(bid(weak, ['2S', 'X', 'Pass'])[0]).toBe('2NT');
  expect(bid(weak, ['2S', 'X', 'Pass', '2NT', 'Pass', '3C', 'Pass'])[0]).toBe('3H');
  expect(bid('9S 8S 7H 5H KD QD JD 8D 6D AC 5C 4C 2C', ['2S', 'X', 'Pass'])).toEqual(['3D', '8+ points, longest suit, ♦.']);
  expect(bid('9S 8S KH QH 8H 7H 5H AD 6D 5D 5C 4C 2C', ['2S', 'X', 'Pass'])).toEqual(['4H', '5+ ♥, 9+ points. To play.']);
});

// tests/test_gib.py: test_expert_gap_rules.
test('rules from expert calls at the handoff gaps', () => {
  expect(bid('JS 9S 3S AH QH 8H 7H 2H 8D 3D KC 10C 2C', ['1H', '2D', 'Pass', 'Pass'])).toEqual(['X', 'Reopening double: takeout. Partner may pass for penalty.']);
  expect(bid('JS 9S AH QH 8H 7H 2H 8D 3D 4D KC 10C 2C', ['1H', '2D', 'Pass', 'Pass'])[0]).toBe('Pass');
  expect(bid('KS 9S 3S AH QH 8H 7H 2H KD QD 10D 2D 3C', ['1H', '3C', 'Pass', 'Pass'])).toEqual(['X', 'Reopening: short in ♣, extra values.']);
  expect(bid('KS 9S 3S QH 8H 7H 6H 2H KD 10D 4D 2D 3C', ['1H', '3C', 'Pass', 'Pass'])[0]).toBe('Pass');
  const afterX = ['1H', '3C', 'Pass', 'Pass', 'X', 'Pass'];
  expect(bid('KS 10S 7S 3S 4H 9D 8D 5D 2D 9C 8C 7C 2C', afterX)).toEqual(['3S', 'Natural, answering the reopening double.']);
  expect(bid('QS 7S 9H 4H 3H KD QD 10D 8D 9C 8C 5C 2C', afterX)).toEqual(['3H', 'Natural, answering the reopening double.']);
  expect(bid('QS 7S 3S 9H 4H KD QD 10D 8D 9C 8C 5C 2C', afterX)[0]).toBe('3D');
  const balance = ['1D', 'Pass', '1H', '2C', 'Pass', 'Pass'];
  expect(bid('KS 10S 7S 3S QH 9H 4H 2H 9D 5D 2D 8C 2C', balance)).toEqual(['X', 'Balancing: short in ♣.']);
  expect(bid('2S 10S 7S 3S QH 9H 4H 2H 9D 5D 2D 8C 2C', balance)[0]).toBe('Pass');
  expect(bid('KS 10S 7S 4H AD KD 8D 5D 2D KC 10C 7C 2C', [...balance, 'X', 'Pass'])).toEqual(['Pass', 'Penalty: 3+ ♣.']);
  expect(bid('KS 10S 7S 4H 3H 2H AD KD 8D 5D 2D 7C 2C', [...balance, 'X', 'Pass'])[0]).toBe('2H');
});

// tests/test_gib.py: test_negative_doubler_raises_openers_1nt.
test('the negative doubler raises opener\'s 1NT', () => {
  const calls = ['1C', '1H', 'X', 'Pass', '1NT', 'Pass'];
  expect(bid('KS 9S 3S 2S QH 5H 3H AD 10D 9D QC 10C 9C', calls)).toEqual(['2NT', 'Invites 3NT.']);
  expect(bid('KS QS 3S 2S QH 5H 3H KD 10D 9D QC 10C 9C', calls)).toEqual(['3NT', 'Game values. To play.']);
  expect(bid('AS 9S 3S 2S KH 5H 3H AD 10D 9D QC 10C 9C', calls)[0]).toBe('Pass');
  expect(bid('AS QS 3S KH 5H AD 10D 9D QC 10C 9C 8C 2C', [...calls, '2NT', 'Pass'])).toEqual(['3NT', 'Accepting the invitation.']);
  expect(bid('JS 4S 3S KH 5H AD 10D 9D QC 10C 9C 8C 2C', [...calls, '2NT', 'Pass'])[0]).toBe('Pass');
});

test('Lebensohl after our 1NT overcall and their suit bid', () => {
  const c = ['1D', '1NT', '2H'];
  expect(bid('QS JS 9S 8S 7S 3S 5H 4H 9D 8D 7C 5C 2C', c)).toEqual(['2S', '5+ ♠, to play.']);
  expect(bid('7S 5S 6H 5H 4H 9D 8D QC JC 9C 8C 7C 2C', c)).toEqual(['2NT', 'Lebensohl: relay to 3C. Artificial.']);
  expect(bid('KS 7S 5S 6H 5H AH 9D 8D 7D QC JC 9C 2C', c)).toEqual(['3NT', 'Game values, stopper.']);
  expect(bid('KS QS 5S AH QH JH KD 9D 8D AC 9C 8C 7C', [...c, '2NT', 'Pass'])).toEqual(['3C', 'Completing the Lebensohl relay, ♣.']);
});


// tests/test_gib.py: test_usbc_gap_rules.
test('the doubler runs from their redouble; opener names a lower fourth suit', () => {
  const xx = ['1H', 'X', 'XX', 'Pass', 'Pass'];
  const run = 'Natural, not playing their redouble.';
  expect(bid('KS JS 4S 2S QH 5H KD JD 4D 3D KC 9C 6C', xx)).toEqual(['1S', run]);
  expect(bid('AS KS JS 7S 6S 9H 6H AD 3D AC 8C 5C 4C', xx)).toEqual(['1S', run]);
  expect(bid('KS 6S 3S QH JH 10H 9H 7H KD 3D QC 5C 2C', xx)[0]).toBe('Pass');
  expect(bid('8S 6S 5S KH 7H AD KD 10D 3D KC 10C 7C 6C', ['1D', 'Pass', '1H', '1S'])).toEqual(['2C', '4+ \u2663, natural.']);
});

// tests/test_opp_aware.py: test_first_suit_over_partners_cuebid_is_not_again.
test('a first suit over partner\'s cuebid is not alerted as bid again', () => {
  expect(bid('KS 10S 8S 7S 6S 3S 9H 10D 6D 4D 2D 10C 4C', ['Pass', '1NT', 'Pass', '2D', '2H', 'Pass'])).toEqual(['2S', "My longest suit, over partner's cuebid."]);
});
