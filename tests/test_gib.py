"""GIB 2/1, the robots' default system (gib.py), pinned call by call.

Each test builds the auction a convention lives in and a hand that should
use it, then checks the call AND that its alert names the convention -- so a
reader at the table and a robot partner read the same meaning. The sweep at
the end holds the whole module to zero illegal calls.
"""
from __future__ import annotations
import random
import sys
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

import ai
import gib
from card import Card, RANKS, SUITS, deal
from game import AuctionState, PLAYERS


def hand(text: str) -> list:
    return [Card(token[-1], token[:-1]) for token in text.split()]


def after(*calls: str, dealer: str = 'North') -> AuctionState:
    auction = AuctionState(dealer=dealer, vulnerability='None')
    for call in calls:
        auction.apply_call(auction.current_player(), call)
    return auction


def bid(cards: str, *calls: str, dealer: str = 'North') -> tuple:
    auction = after(*calls, dealer=dealer)
    return ai.ai_bid_explained(auction.current_player(), hand(cards), auction)


def test_minor_raise_four_and_five_of_the_minor():
    # The user's board (2026-11-28): 1♦ 1♥ 1♠ 3♦ passed on ♠KQJ9 ♥A94 ♦AQT85
    # ♣4 opposite ♠T ♥KQJ5 ♦KJ42 ♣Q972, 5♦ +420. The raise promises four
    # (MINOR_RAISE_FOUR) and opener counts 15 + 3 (ninth trump) + 3
    # (singleton) = 21 for game (MINOR_RAISE_GAME).
    south = 'KS QS JS 9S AH 9H 4H AD QD 10D 8D 5D 4C'
    north = '10S KH QH JH 5H KD JD 4D 2D QC 9C 7C 2C'
    three = '10S 8S KH QH JH 5H KD JD 4D QC 9C 7C 2C'
    calls = ('Pass', '1D', 'Pass', '1H', 'Pass', '1S', 'Pass')
    assert bid(north, *calls, dealer='East') == ('3D', '4+ ♦, invitational.')
    assert bid(three, *calls, dealer='East')[0] != '3D'
    assert bid(south, *calls, '3D', 'Pass', dealer='East') == ('5D', 'To play, ♦.')
    weaker = 'KS QS 8S 7S AH 9H 4H AD QD 10D 8D 5D 4C'      # 11 + 3 + 3 = 17
    assert bid(weaker, *calls, '3D', 'Pass', dealer='East') == ('Pass', 'Declining the invitation.')
    flat = 'KS QS JS 9S AH 9H AD QD 10D 8D 5D 4C 3C'         # no shortness: 3NT
    assert bid(flat, *calls, '3D', 'Pass', dealer='East')[0] == '3NT'


def test_spades_first_with_five_five_majors():
    # The user's board (2026-11-22): 1♦ 1♥ 3♦ 3NT down one on ♠QT732 ♥KT832
    # ♦J ♣A6 opposite ♠A ♥A74 ♦AKQ974 ♣T97. With SPADES_FIRST_55, 1♠ then 3♥
    # reaches 4♥.
    north = 'AS AH 7H 4H AD KD QD 9D 7D 4D 10C 9C 7C'
    south = 'QS 10S 7S 3S 2S KH 10H 8H 3H 2H JD AC 6C'
    weak = 'QS 10S 7S 3S 2S KH 10H 8H 3H 2H JD 6C 5C'
    saved = gib.SPADES_FIRST_55
    try:
        gib.SPADES_FIRST_55 = False
        assert bid(south, '1D', 'Pass')[0] == '1H'
        gib.SPADES_FIRST_55 = True
        assert bid(south, '1D', 'Pass')[0] == '1S'
        assert bid('QS 10S 7S 3S KH 10H 8H 3H 2H JD 5D AC 6C', '1D', 'Pass')[0] == '1H'
        calls = ('1D', 'Pass', '1S', 'Pass', '3D', 'Pass')
        assert bid(south, *calls) == ('3H', '5+ ♥, 5+ ♠. Game forcing.')
        assert bid(north, *calls, '3H', 'Pass') == ('4H', 'To play, ♥.')
        assert bid(south, '1D', 'Pass', '1S', 'Pass', '2NT', 'Pass')[0] == '3H'
        for rebid in ('1NT', '2D'):
            calls = ('1D', 'Pass', '1S', 'Pass', rebid, 'Pass')
            assert bid(weak, *calls) == ('2H', '5+ ♥, 5+ ♠, to play.')
            assert bid(north, *calls, '2H', 'Pass')[0] == 'Pass'
            assert bid('KS 5S 4S 7H AD KD QD 9D 7D 4D 10C 9C 7C', *calls, '2H', 'Pass')[0] == '2S'
    finally:
        gib.SPADES_FIRST_55 = saved


def test_minor_preference_needs_four():
    # The user's board (2026-11-17): 1♦ 1♥ 1♠, three small diamonds and a flat
    # hand bid 1NT, not a 2♦ preference.
    calls = ('Pass', 'Pass', '1D', 'Pass', '1H', 'Pass', '1S', 'Pass')
    assert bid('10S 4S AH QH JH 10H 5H 5D 4D 3D KC 7C 5C', *calls, dealer='South') == ('1NT', 'Minimum.')
    # Four diamonds, or three with a side singleton, still prefer 2♦.
    assert bid('4S AH QH JH 10H 5H 6D 5D 4D 3D KC 7C 5C', *calls, dealer='South')[0] == '2D'
    assert bid('4S AH QH JH 10H 5H 5D 4D 3D KC 7C 5C 2C', *calls, dealer='South')[0] == '2D'


def test_free_minor_raise_needs_four():
    # The user's board (2026-12-22): 1♦ (2♣) 2♦ on ♠QT7653 ♥KT ♦432 ♣J4,
    # "we don't have a fit, I only promise 4". Three flat diamonds pass.
    calls = ('1D', '2C')
    north = 'QS 10S 7S 6S 5S 3S KH 10H 4D 3D 2D JC 4C'
    assert bid(north, *calls, dealer='South') == ('Pass', 'Nothing to show.')
    # Four diamonds, or three with a side singleton, still raise.
    assert bid('QS 10S 7S 6S 5S KH 10H 5D 4D 3D 2D JC 4C', *calls, dealer='South')[0] == '2D'
    assert bid('QS 10S 7S 6S 5S 3S KH 10H 9H 4D 3D 2D JC', *calls, dealer='South')[0] == '2D'
    saved = gib.RESPONDER_MINOR_RAISE_FOUR
    try:
        gib.RESPONDER_MINOR_RAISE_FOUR = False
        assert bid(north, *calls, dealer='South')[0] == '2D'
    finally:
        gib.RESPONDER_MINOR_RAISE_FOUR = saved


def test_takeout_double_1nt_advance():
    # The user's board (2026-11-21): 1♥ P P X P on ♠964 ♥J632 ♦K98 ♣A76
    # answers 1NT, not 1♠ on three spades.
    south = '9S 6S 4S JH 6H 3H 2H KD 9D 8D AC 7C 6C'
    call, why = bid(south, '1H', 'Pass', 'Pass', 'X', 'Pass', dealer='East')
    assert (call, why) == ('1NT', '6-10 HCP, ♥ stopper, no 4-card suit to bid.')
    assert bid(south, '1H', 'X', 'Pass', dealer='North')[0] == '1NT'
    # Four spades, five diamonds or no stopper still name a suit.
    assert bid('9S 6S 4S 3S JH 6H 3H KD 9D 8D AC 7C 6C', '1H', 'X', 'Pass', dealer='North')[0] == '1S'
    assert bid('9S QH 6H 3H 2H KD 9D 8D 5D 4D AC 7C 6C', '1H', 'X', 'Pass', dealer='North')[0] != '1NT'
    assert bid('9S 6S 4S 10H 6H 3H 2H KD 9D 8D AC 7C 6C', '1H', 'X', 'Pass', dealer='North')[0] != '1NT'
    # Over a minor, a four-card suit at the one level is named first.
    assert bid('9S 6S 4S 6H 3H 2H KD 9D 8D 5D AC QC 6C', '1C', 'X', 'Pass', dealer='North')[0] in ('1D', '2D')
    call, why = bid('9S 6S 4S 6H 3H 2H KD 9D 8D AC QC 7C 6C', '1C', 'X', 'Pass', dealer='North')
    assert (call, why) == ('1NT', '6-10 HCP, ♣ stopper, no 4-card suit to bid.')
    # A four-card minor at the two level is still named (TAKEOUT_1NT_ONLY_THREE).
    assert bid('9S 6S 4S JH 6H 3H KD 9D 8D 2D AC 7C 6C', '1H', 'X', 'Pass', dealer='North')[0] != '1NT'
    # The doubler counts judgement points (kings and queens 3) against
    # NT_GAME, as opposite our 1NT: game on 22+, an invitation on 18-21.
    calls = ('1H', 'X', 'Pass', '1NT', 'Pass')
    assert bid('KS QS 7S 5S 8H KD QD 6D 2D KC QC 10C 9C', *calls, dealer='North') == ('2NT', 'Invites 3NT.')
    assert bid('KS QS 7S 5S 8H KD QD 6D 2D KC QC JC 9C', *calls, dealer='North')[0] == '2NT'
    assert bid('KS QS 7S 5S 8H KD QD JD 2D KC QC 10C 9C', *calls, dealer='North')[0] == '2NT'
    assert bid('KS QS JS 5S 8H KD QD JD 2D KC QC JC 9C', *calls, dealer='North')[0] == '3NT'
    # Three aces count little here: 19 HCP, judge 16, passes.
    assert bid('AS KS 7S 5S 8H AD KD 6D 2D KC QC 10C 9C', *calls, dealer='North')[0] == 'Pass'
    # The advancer accepts on 10+.
    invited = calls + ('2NT', 'Pass')
    assert bid('QS 6S 4S QH 10H 3H 2H KD 9D 8D AC 7C 6C', *invited, dealer='North')[0] == '3NT'
    assert bid(south, *invited, dealer='North')[0] == 'Pass'


def test_takeout_double_2nt_3nt_advance():
    # (1x) X (P) 2NT invites on 11-15 balanced with a stopper, 3NT is 16+:
    # notrump games need 28 between the hands here (TAKEOUT_NT_ADVANCE).
    call, why = bid('KS 6S 4S KH JH 3H AD 9D 8D QC 7C 6C 2C', '1H', 'X', 'Pass', dealer='North')
    assert (call, why) == ('2NT', '11-15 HCP, ♥ stopper, balanced. Invites 3NT.')
    call, why = bid('KS 6S 4S KH JH 3H AD QD 8D AC 7C 6C 2C', '1H', 'X', 'Pass', dealer='North')
    assert (call, why) == ('3NT', '16+ HCP, ♥ stopper, balanced. To play.')
    # A four-card spade suit, or no heart stopper, is not notrump.
    assert bid('KS 6S 4S 3S KH JH AD 9D 8D QC 7C 6C 2C', '1H', 'X', 'Pass', dealer='North')[0] != '2NT'
    assert bid('KS 6S 4S 5H 4H 3H AD KD 8D QC JC 6C 2C', '1H', 'X', 'Pass', dealer='North')[0] != '2NT'
    # Not after a balancing double: the advancer passed 1♥ once already.
    assert bid('KS 6S 4S KH JH 3H AD 9D 8D QC 7C 6C 2C', '1H', 'Pass', 'Pass', 'X', 'Pass',
               dealer='West')[0] not in ('2NT', '3NT')
    # The doubler raises 2NT on 15+ and passes 3NT.
    calls = ('1H', 'X', 'Pass', '2NT', 'Pass')
    assert bid('AS KS 7S 5S 8H AD KD 6D 2D QC 10C 9C 4C', *calls, dealer='North')[0] == '3NT'
    assert bid('AS QS 7S 5S 8H AD JD 6D 2D KC 10C 9C 4C', *calls, dealer='North') == ('Pass', 'Declining the invitation.')
    assert bid('AS KS 7S 5S 8H AD KD 6D 2D QC 10C 9C 4C', '1H', 'X', 'Pass', '3NT', 'Pass',
               dealer='North')[0] == 'Pass'


# ── Openings ──────────────────────────────────────────────────────────────────

def test_openings():
    assert bid('AS KS 4S QH JH 3H KD 9D 4D 2D AC 7C 3C')[0] == '1NT'      # 16 bal
    assert bid('AS KS 4S QH JH 3H AD QD 4D 2D AC 7C 3C')[0] == '2NT'      # 20 bal
    call, why = bid('AS KS QS JS AH KH 3H AD KD 4D 2D 7C 3C')              # 25
    assert call == '2C' and 'Strong' in why
    assert bid('AS KS 9S 7S 3S 4H 2H 3D AC QC 9C 7C 3C')[0] == '1S'       # 5-5 black
    assert bid('QS 9S 7S KH 2H KD JD 4D 2D AC 9C 7C 3C')[0] == '1D'       # 4-4 minors
    assert bid('AS QS 7S 2S KH 9H 2H 4D 3D 2D AC 9C 3C')[0] == '1C'       # 3-3 minors
    call, why = bid('8S 4S KH QH 10H 9H 6H 5H 7D 4D 2D 9C 3C')
    assert call == '2H' and 'Weak two' in why
    # GIB's 2C is strong, so six weak clubs are no weak two.
    assert bid('8S 4S 9H 6H 5H 7D 4D KC QC 10C 9C 7C 3C')[0] == 'Pass'


def test_weak_two_suit_by_seat_and_vulnerability():
    # The training deal: Q-10-9 of hearts is 5 judgement points, enough
    # anywhere. Six small is 0: a weak two only at favourable or equal,
    # and not in second seat; 2 points (a 9 and a 10) is the unfavourable
    # bar in first or third seat.
    def opens(cards: str, vul: str, *calls: str) -> str:
        auction = AuctionState(dealer='North', vulnerability=vul)
        for call in calls:
            auction.apply_call(auction.current_player(), call)
        return ai.ai_bid_explained(auction.current_player(), hand(cards), auction)[0]
    training = 'JS 2S QH 10H 9H 8H 6H 5H KD 10D 8D 7D 6C'
    assert opens(training, 'E/W', 'Pass') == '2H'      # 2nd seat, unfavourable
    assert opens(training, 'N/S', 'Pass') == '2H'
    small = 'JS 2S 8H 7H 6H 5H 4H 3H KD QD 8D 7D 6C'
    assert opens(small, 'None') == '2H'
    assert opens(small, 'E/W') == '2H'                  # favourable for North
    assert opens(small, 'N/S') == 'Pass'                # unfavourable
    assert opens(small, 'None', 'Pass') == 'Pass'       # second seat
    two = 'JS 2S 10H 9H 6H 5H 4H 3H KD QD 8D 7D 6C'
    assert opens(two, 'N/S') == '2H'
    assert opens(two, 'N/S', 'Pass', 'Pass') == '2H'    # third seat
    assert opens(two, 'Both', 'Pass') == '2H'           # second seat, equal: 1



def test_eight_card_minor_opens_at_four():
    # The user's board (2026-12-08): East dealt ♠QJ5 ♥9 ♦KQJ98543 ♣J, 10 HCP,
    # and opened 3♦. Seven cards open at three, eight at four.
    east = 'QS JS 5S 9H KD QD JD 9D 8D 5D 4D 3D JC'
    saved = gib.PREEMPT_FOUR_MINOR
    try:
        gib.PREEMPT_FOUR_MINOR = False
        assert bid(east)[0] == '3D'
        gib.PREEMPT_FOUR_MINOR = True
        call, alert = bid(east)
        assert call == '4D' and alert.startswith('8+')
        seven = 'QS JS 5S 9H 7H KD QD JD 9D 8D 5D 4D JC'
        assert bid(seven)[0] == '3D'
    finally:
        gib.PREEMPT_FOUR_MINOR = saved


def test_penalty_pass_instead_of_a_weak_five_level_answer():
    # The user's board (2026-12-08): 4♦ X P with ♠976 ♥54 ♦AT7 ♣T9874 bid
    # 5♣ and went five down doubled; 4♦ doubled was two down.
    north = '9S 7S 6S 5H 4H AD 10D 7D 10C 9C 8C 7C 4C'
    call, alert = bid(north, '4D', 'X', 'Pass', dealer='East')
    assert call == 'Pass' and alert.startswith('Penalty pass')
    six = '9S 7S 6H 5H AD 10D 7D 10C 9C 8C 7C 4C 3C'
    assert bid(six, '4D', 'X', 'Pass', dealer='East')[0] == '5C'

# ── Notrump: Stayman, transfers, Texas, Gerber, quantitative ─────────────────

def test_stayman():
    call, why = bid('KS JS 3S KH QH 7H 2H 8D 9D 6D 9C 5C 3C', '1NT', 'Pass')
    assert call == '2C' and 'Stayman' in why
    call, why = bid('AS KS 4S QH JH 3H 2H KD 9D 4D AC 7C 3C', '1NT', 'Pass', '2C', 'Pass')
    assert call == '2H', why
    # Level is judged on this game's card values (gib.Hand.judge): kings and
    # queens count, aces barely. 8 judgement points opposite 15-17 invite;
    # 11 bid the major game (gib.GAME_MAJOR).
    invite = 'KS 7S 3S AH 10H 7H 2H JD 9D 6D 9C 5C 3C'
    assert gib.Hand(hand(invite)).judge == 8
    assert bid(invite, '1NT', 'Pass', '2C', 'Pass', '2H', 'Pass')[0] == '3H'
    assert bid('KS 7S 3S AH 10H 7H 2H QD 9D 6D JC 5C 3C',
               '1NT', 'Pass', '2C', 'Pass', '2H', 'Pass')[0] == '3H'     # 10
    game = 'KS 7S 3S AH 10H 7H 2H QD 9D 6D QC 5C 3C'
    assert gib.Hand(hand(game)).judge + gib.NT1[0] >= gib.GAME_MAJOR
    assert bid(game, '1NT', 'Pass', '2C', 'Pass', '2H', 'Pass')[0] == '4H'


def test_smolen_over_1nt_and_2nt():
    """5-4 in the majors with game values: Stayman, and when partner denies a
    major, Smolen -- jump in the four-card major to show five of the other,
    so the notrump hand declares it (the user, 2026-11-01)."""
    resp = 'KS QS 8S 7S 3S KH QH 7H 2H 9D 6D 5C 3C'         # 5 spades, 4 hearts
    assert bid(resp, '1NT', 'Pass')[0] == '2C'
    call, why = bid(resp, '1NT', 'Pass', '2C', 'Pass', '2D', 'Pass')
    assert call == '3H' and why.startswith('Smolen: 5 ♠, 4 ♥'), why
    assert bid(resp, '1NT', 'Pass', '2C', 'Pass', '2H', 'Pass')[0] == '4H'
    # Opener: four of the five-card major with three of it, else 3NT.
    three = 'AS 9S 4S KH QH 3H KD QD 4D 2D AC 7C 3C'
    two = 'AS 9S KH QH 3H KD QD 4D 2D AC 7C 3C 2C'
    assert bid(three, '1NT', 'Pass', '2C', 'Pass', '2D', 'Pass', '3H', 'Pass')[0] == '4S'
    assert bid(two, '1NT', 'Pass', '2C', 'Pass', '2D', 'Pass', '3H', 'Pass')[0] == '3NT'
    assert bid(two, '1NT', 'Pass', '2C', 'Pass', '2D', 'Pass', '3S', 'Pass')[0] == '4H'
    for last in ('4S', '3NT'):
        assert bid(resp, '1NT', 'Pass', '2C', 'Pass', '2D', 'Pass', '3H', 'Pass',
                   last, 'Pass')[0] == 'Pass'
    # Over 2NT the same, a level up: 3♣ Stayman, 3♦ denies, 3♠ shows 5♥.
    resp2 = 'KS 8S 7S 3S QH JH 7H 6H 2H 9D 6D 5C 3C'
    assert bid(resp2, '2NT', 'Pass')[0] == '3C'
    call, why = bid(resp2, '2NT', 'Pass', '3C', 'Pass', '3D', 'Pass')
    assert call == '3S' and 'Smolen' in why
    assert bid(three, '2NT', 'Pass', '3C', 'Pass', '3D', 'Pass', '3S', 'Pass')[0] == '4H'
    # The jump agrees the five-card suit for slam conventions.
    assert gib.agreed_trump(['1NT', '2C', '2D', '3H', '4S']) == 'S'
    assert gib.agreed_trump(['2C', '2D', '2NT', '3C', '3D', '3S', '4H']) == 'H'
    # A raise of opener's major is still the invitation it was.
    assert gib.agreed_trump(['1NT', '2C', '2H', '3H']) == 'H'


def test_stayman_when_they_overcall():
    """1NT-2♣-(2♦): opener still shows a four-card major at the two level, and
    responder's game force carries on. Both used to pass: fresh deal 9642
    passed out 3♦ with a 4-4 heart fit and game values (2026-11-02)."""
    opener = 'QS 6S 3S KH JH 10H 4H JD 4D AC KC QC 6C'
    call, why = bid(opener, '1NT', 'Pass', '2C', '2D')
    assert call == '2H' and why.startswith('4+'), why
    # No major: four of their suit and a stopper double for penalty, else pass.
    assert bid('AS 9S 4S KH QH 3H KD QD 4D 2D AC 7C 3C', '1NT', 'Pass', '2C', '2D') \
        == ('X', 'Penalty: 4+ \u2666.')
    assert bid('AS 9S 4S KH QH 3H KD 4D 2D AC 7C 3C 2C', '1NT', 'Pass', '2C', '2D')[0] == 'Pass'
    resp = 'KS 10S 4S 2S AH QH 8H 7H 3H QD 10D 10C 2C'
    assert bid(resp, '1NT', 'Pass', '2C', '2D', '2H', '2S')[0] == '4H'
    # Opener passed: five hearts and game values bid 3♥, and opener raises it.
    west = 'QS 10S 5S 3S AH KH JH 9H 6H QD JD 10C 9C'
    call, why = bid(west, '1NT', 'Pass', '2C', '2D', 'Pass', '2S')
    assert call == '3H' and 'game forcing' in why, why
    assert bid('KS 7S QH 8H 7H AD 10D 8D 4D AC QC 6C 4C',
               '1NT', 'Pass', '2C', '2D', 'Pass', '2S', '3H', 'Pass')[0] == '4H'
    # Over 2NT the same, a level up.
    assert bid(opener.replace('JD', 'AD'), '2NT', 'Pass', '3C', '3D')[0] == '3H'


def test_game_after_they_overcall_stayman():
    """We still reach game over their bid (the user, 2026-11-02: 2NT P 3♣ (3♦)
    went P P P with 31 HCP). A 2NT opener with a stopper bids 3NT, so its pass
    denies one; responder's game force bids 3NT with a stopper, doubles with
    four of their suit, and with neither passes (3NT without a stopper, or a
    double on values, measured worse)."""
    nt2 = 'AS KS 3S AH QH 2H KD QD 5D KC JC 4C 3C'
    assert bid(nt2, '2NT', 'Pass', '3C', '3D') == ('3NT', '\u2666 stopper, no major to show.')
    assert bid('AS KS 3S AH QH 2H 5D 4D 3D AC KC QC 4C', '2NT', 'Pass', '3C', '3D')[0] == 'Pass'
    after = ('2NT', 'Pass', '3C', '3D', 'Pass', 'Pass')
    assert bid('QS JS 5S 4S KH JH 4H 3H 7D 6D QC 5C 2C', *after)[0] == 'Pass'
    assert bid('QS JS 5S 4S KH JH 4H 3H KD 6D QC 5C 2C', *after) == ('3NT', 'To play.')
    after = ('1NT', 'Pass', '2C', '2D', 'Pass', 'Pass')
    assert bid('KS QS 5S 4S KH QH 4H 3H 7D 6D KC QC 2C', *after)[0] == 'Pass'
    assert bid('KS QS 5S 4S KH QH 4H 3H KD 6D KC QC 2C', *after) == ('3NT', 'To play.')
    assert bid('KS JS 5S 4S AH 3H KD JD 9D 6D QC 5C 2C', *after) \
        == ('X', 'Penalty: values, no major fit.')
    # A penalty double stands, until they run from it (fresh deal 2270, seed 14M).
    assert bid('AS KS 3S QH 3H 2H QD 5D 4D AC JC 4C 3C',
               '1NT', 'Pass', '2C', '2D', 'Pass', 'Pass', 'X', 'Pass')[0] == 'Pass'
    west = 'QS 10S 5S 3S AH KH JH 9H 6H QD JD 10C 9C'
    assert bid(west, '1NT', 'Pass', '2C', '2D', 'X', '2S', dealer='East')[0] == '3H'


def test_jacoby_and_texas_transfers():
    call, why = bid('7S 3S QH 10H 8H 7H 2H 9D 6D 5D 9C 5C 3C', '1NT', 'Pass')
    assert call == '2D' and 'Transfer' in why
    # Super-accept: a maximum, judged the variant's way, and four of the major.
    call, why = bid('KS QS 4S KH QH 3H 2H KD QD 4D QC 7C 3C', '1NT', 'Pass', '2D', 'Pass')
    assert call == '3H' and 'Super-accept' in why
    # Aces and kings make 17 HCP but a poor maximum here: just complete.
    call, _ = bid('AS KS 4S QH JH 3H 2H KD 9D 4D AC 7C 3C', '1NT', 'Pass', '2D', 'Pass')
    assert call == '2H'
    call, why = bid('KS QS 9S 8S 7S 3S 4H 2H KD QD KC 5C 3C', '1NT', 'Pass')
    assert call == '4H' and 'Texas' in why
    assert bid('AS JS 4S QH JH 3H KD 9D 4D 2D AC 7C 3C',
               '1NT', 'Pass', '4H', 'Pass')[0] == '4S'


def test_systems_on_over_our_1nt_overcall():
    """(1x)-1NT is played like a 1NT opening, every round, while they pass:
    the overcaller answers Stayman and completes transfers. It used to read
    partner's transfer as natural and pass it, leaving us in their suit."""
    overcall = ('1D', '1NT', 'Pass')
    nt = 'AS KS 4S QH JH 3H KD 9D 4D 2D AC 7C 3C'                 # no 4-card major
    call, why = bid(nt, *overcall, '2D', 'Pass')
    assert call == '2H' and 'transfer' in why, (call, why)
    call, why = bid(nt, *overcall, '2H', 'Pass')
    assert call == '2S' and 'transfer' in why, (call, why)
    call, why = bid(nt, *overcall, '2C', 'Pass')
    assert call == '2D' and 'No 4-card major' in why, (call, why)
    weak5 = '8S 7S 3S QH 10H 9H 7H 2H 9D 6D 4C 5C 3C'
    assert bid(weak5, *overcall)[0] == '2D'
    # Every call matches the same seat's call after a 1NT opening.
    for cards, tail in ((weak5, ('2D', 'Pass', '2H', 'Pass')),
                        ('KS 7S 3S AH 10H 7H 2H QD 9D 6D JC 5C 3C',
                         ('2C', 'Pass', '2H', 'Pass'))):
        assert bid(cards, *overcall, *tail)[0] == bid(cards, '1NT', 'Pass', *tail)[0]
    # Once they bid again, systems are off.
    a = after('1D', '1NT', 'Pass', '2D', '2S')
    assert not gib.Ctx(a.current_player(), hand(nt), a).nt_overcall


def test_opener_reopens_with_a_double_when_short_in_their_suit():
    """1x (y) P (P): responder may be sitting with a penalty double, so opener
    reopens with a double on 0-1 cards in their suit, or 2 with 15+ HCP. Every
    hand here is one the robots used to rebid or pass on."""
    for cards, auction in (
            ('AS KS 9S 8S AH KH QH 7H 5H 9D 10C 6C 2C', ('1H', '2D')),   # 16, singleton
            ('AS JS 10S 3S AH KH 9H 7H 2H 3D JC 7C 2C', ('1H', '2D')),   # 13: it passed
            ('AH QH 8H 6H AD 8D 4D AC QC JC 8C 5C 3C', ('1C', '1S')),    # void
            ('KS 8S AH 9H 7H AD KD QD 4D 3D 9C 5C 3C', ('1D', '1S'))):   # 2 cards, 16
        call, why = bid(cards, *auction, 'Pass', 'Pass')
        assert call == 'X' and 'Reopening' in why, (cards, call, why)
    # A doubleton and a minimum doubles only with 3+ in both other suits
    # (EXPERT_REOPEN_TWO, 2026-12-07); not with a short suit, nor a long suit on a minimum.
    assert bid('KS 8S QH 9H 7H AD KD 8D 4D 3D 9C 5C 3C', '1D', '1S', 'Pass', 'Pass') == (
        'X', 'Reopening double: takeout. Partner may pass for penalty.')
    assert bid('KS 8S QH 9H 7H 6H AD KD 8D 4D 3D 9C 5C', '1D', '1S', 'Pass', 'Pass')[0] != 'X'
    assert bid('10S AH 3H AD KD JD 6D 5D 4D 3D 9C 5C 3C', '1D', '1S', 'Pass', 'Pass')[0] == '2D'
    # Responder converts with length and honours in their suit, else answers.
    after_x = ('1H', '2D', 'Pass', 'Pass', 'X', 'Pass')
    call, why = bid('QS 7S 3S 9H 4H KD QD 10D 8D 5D 9C 8C 2C', *after_x)
    assert call == 'Pass' and 'Penalty' in why
    assert bid('QS 10S 7S 3S 4H 9D 8D 5D KC 9C 8C 7C 2C', *after_x)[0] == '2S'
    assert bid('9S 7S 3S QH 4H 9D 8D 5D 6C 10C 8C 7C 2C', *after_x)[0] == '2H'


def test_opener_bids_the_fit_after_they_raise_over_a_negative_double():
    """1x (1y) X (2y): the negative double promised four in the unbid major.
    The fallback read partner as having passed and bid that fit 0 times in
    27 survey hands; these are some of them."""
    # Minimum: the cheapest bid in partner's suit.
    call, why = bid('KS 9S 8S 5S QH 9H 8H 7D 4D 2D AC KC 7C', '1C', '1H', 'X', '2H')
    assert call == '2S' and "partner's suit" in why, (call, why)
    assert bid('AS KS 8S 3S 8H 6H AD QD 9D 3D 9C 7C 2C', '1D', '1H', 'X', '2H')[0] == '2S'
    assert bid('8S 4S AH KH 7H 5H AD KD 10D 9D 3D 2D 3C', '1D', '1S', 'X', '2S')[0] == '3H'
    # 15-17 jumps; both majors promised, four of each: hearts, the cheaper.
    call, why = bid('AS 8S 5S 4S AH KH 6H 3H 4D KC QC 9C 6C', '1C', '1D', 'X', '2D')
    assert call == '3H' and '15+ HCP' in why, (call, why)
    # A jump that is already game reads the same as 18+ bidding game.
    assert bid('AH QH 7H 5H AD QD 9D 7D 3D AC 8C 4C 3C', '1D', '1S', 'X', '2S')[0] == '4H'
    # No fit: a six-card suit rebids; 17+ doubles; a minimum passes.
    assert bid('AS 4S AH KH 7H 8D 5D AC JC 10C 9C 8C 2C', '1C', '1S', 'X', '2S')[0] == '3C'
    call, why = bid('QS 7S 5S AH 7H 6H KD 6D AC KC QC JC 2C', '1C', '1H', 'X', '2H')
    assert call == 'X' and 'extra values' in why, (call, why)
    assert bid('QS 7S 5S AH 7H 6H 8D 6D AC JC 9C 4C 2C', '1C', '1H', 'X', '2H')[0] == 'Pass'
    # Responder answers opener's double: penalty with their suit, else bids.
    after_x = ('1C', '1H', 'X', '2H', 'X', 'Pass')
    call, why = bid('KS 9S 8S 5S QH JH 10H 8H 7D 4D 2D 7C 3C', *after_x)
    assert call == 'Pass' and 'Penalty' in why
    assert bid('KS 9S 8S 5S 3S 9H 8H 7D 4D 2D 7C 3C 4C', *after_x)[0] == '2S'


def test_opener_shows_strength_after_they_overcall_the_response():
    """1x (P) 1y (2z): the fallback raised every four-card fit to the two
    level, 12 HCP or 18, and passed 18-19 balanced hands."""
    def call(cards, *auction):
        return bid(cards, *auction)[0]
    # Four-card support: 12-14 raises, 15-17 jumps, 18+ bids game.
    assert call('9S 6S KH 9H 8H 4H AD 4D AC KC 7C 6C 2C', '1C', 'Pass', '1H', '2D') == '2H'
    assert call('AS QS JS 6S AH QH 10H 8H 6H 3H QC 10C 4C', '1H', 'Pass', '1S', '2C') == '3S'
    assert call('AS KS 8S 7S AH JH 8H 6H AD 4D 3D QC 3C', '1D', 'Pass', '1H', '2C') == '4H'
    # No fit: 2NT is 18-19 balanced with a stopper; 16+ shows a new four-card
    # suit; a six-card suit jumps with 15+; a minimum passes.
    assert call('AS 6S AH 7H 6H AD 8D 5D KC QC JC 6C 3C', '1C', 'Pass', '1S', '2D') == '2NT'
    assert call('AS QS 10S 7S AH JD 5D 3D KC QC 8C 4C 2C', '1C', 'Pass', '1H', '2D') == '2S'
    assert call('9S KH QH JH 10H 9H 8H KD QD JD 10D KC JC', '1H', 'Pass', '1S', '2C') == '3H'
    assert call('AS 5S 3S 9H 3H AD JD 6D KC QC 10C 8C 5C', '1C', 'Pass', '1H', '2D') == 'Pass'
    # Exactly three is still the support double.
    assert call('KS 5S 3S 9H 3H 4H AD JD 6D KC QC 10C 8C', '1C', 'Pass', '1S', '2D') == 'X'


def test_gerber_answers_aces():
    call, why = bid('AS JS 4S QH JH 3H KD 9D 4D 2D AC 7C 3C', '1NT', 'Pass', '4C', 'Pass')
    assert call == '4S' and '2 aces' in why


# ── Major-suit raises ─────────────────────────────────────────────────────────

def test_jacoby_2nt_and_splinters():
    call, why = bid('KS QS 7S 3S AH 10H 7H KD 9D 6D 9C AC 3C', '1S', 'Pass')
    assert call == '2NT' and 'Jacoby' in why
    call, why = bid('KS QS 7S 3S AH 10H 7H 2H KD 9D 6D AC 3C'.replace('2H', '5H')
                    .replace('3C', '4D'), '1S', 'Pass')
    assert call == '4C' and 'Splinter' in why
    # Jacoby rebid: shortness is shown first.
    call, why = bid('AS KS 9S 7S 3S KH 4H 3H AD 9D 8D 4D 2C', '1S', 'Pass', '2NT', 'Pass')
    assert call == '3C' and 'Shortness' in why


def test_drury_by_a_passed_hand():
    call, why = bid('KS JS 3S QH 9H 7H AD 9D 6D 5D 9C 5C 3C',
                    'Pass', 'Pass', '1H', 'Pass', dealer='South')
    # South passed, North opened 1H in third seat: 10 HCP and three hearts.
    assert call == '2C' and 'Drury' in why


def test_two_over_one_is_game_forcing():
    call, why = bid('KS 3S AH 7H 2H QD 10D 9D 6D 5D AC 5C 3C', '1S', 'Pass')
    assert call == '2D' and 'Game forcing' in why
    # With four of each minor, the lower: 2C.
    call, why = bid('KS 3S AH 7H 2H QD 10D 9D 6D AC 5C 4C 3C', '1S', 'Pass')
    assert call == '2C' and 'Game forcing' in why


# ── Competition ───────────────────────────────────────────────────────────────

def test_negative_double():
    call, why = bid('7S 3S KH QH 7H 2H AD 9D 6D 5D 9C 5C 3C', '1C', '1S')
    assert call == 'X' and 'Negative' in why


def test_five_card_major_is_bid_not_doubled():
    """The user's training deal: 1D (1H) with six spades bids 1S."""
    call, why = bid('AS KS JS TS 5S 3S 8H JD 8D 3D TC 6C 2C', '1D', '1H', dealer='South')
    assert call == '1S' and why == "4+ \u2660, 6+ HCP.", (call, why)
    # Four spades still double.
    call, why = bid('KS JS 5S 3S 8H JD 8D 3D 2D TC 6C 2C AC', '1D', '1H', dealer='South')
    assert call == 'X', (call, why)


def test_answers_to_a_negative_double_say_what_they_show():
    """A user's correction: the answer is a description, not "answering"."""
    # 1D (1H) X (P): five diamonds, three spades -> 2D, denying four spades.
    call, why = bid('K9S 7S QS AD QD JD 9D 4D 8H 3H AC 9C 2C'.replace('K9S', 'KS'),
                    '1D', '1H', 'X', 'Pass')
    assert call == '2D' and why == "5+ \u2666, fewer than 4 \u2660 or \u2663.", (call, why)
    # Four spades: shown at the cheapest level.
    call, why = bid('KS 9S 7S 2S AD QD JD 4D 8H 3H AC 9C 2C', '1D', '1H', 'X', 'Pass')
    assert call == '1S' and why == "4+ \u2660.", (call, why)


def test_negative_doubler_gives_preference_to_openers_first_suit():
    """The user's board (2026-11-09): P 1D (1S) X (P) 2C (P). South, three
    diamonds and one club, passed 2C; 2D makes and 2C goes down two."""
    calls = ('Pass', '1D', '1S', 'X', 'Pass', '2C', 'Pass')
    south = 'AS QS 8S 7S 5S 9H 4H 3H 2H AD KD 4D JC'
    assert bid(south, *calls, dealer='West') == ('2D', 'Preference to \u2666.')
    # As long in each: opener's first suit is the longer, so back to it.
    assert bid('AS QS 8S 7S 9H 4H 3H 2H AD 4D 3D JC 2C', *calls, dealer='West')[0] == '2D'
    # Longer clubs (or four of them): opener's 2C is the spot.
    assert bid('AS QS 8S 7S 5S 9H 4H 3H 2H AD JC 3C 2C', *calls, dealer='West')[0] != '2D'
    # North, the opener, passes the preference.
    north = '9S AH QH JH JD 10D 8D 5D 2D KC 10C 3C 2C'
    assert bid(north, *calls, '2D', 'Pass', dealer='West') == ('Pass', "Partner's preference stands.")
    # A six-card suit of the doubler's own is still rebid (fresh deal 1115).
    east = 'JS 9S AH QH 10H 8H 7H 5H 5D JC 10C 7C 5C'
    assert bid(east, '1S', '2C', 'X', 'Pass', '2D', 'Pass', dealer='West')[0] == '2H'
    # ...and a preference to a major is not a raise: opener does not bid game.
    west = 'AS QS 8S 5S 4S AD QD JD 9D 7D 9C 8C 2C'
    assert bid(west, '1S', '2C', 'X', 'Pass', '2D', 'Pass', '2S', 'Pass', dealer='West')[0] == 'Pass'


def test_advancer_goes_back_to_partners_first_suit():
    """The user's training board (2026-11-21): (2S) 3H (4S) P (P) 5D (X).
    North, four hearts and one diamond, passed 5D doubled (-500); the first
    suit is the longer or as long, so equal or more length goes back to it."""
    north = '9S 9H 8H 7H 3H AD KC QC 9C 8C 7C 4C 3C'
    calls = ('2S', '3H', '4S', 'Pass', 'Pass', '5D', 'X')
    assert bid(north, *calls, dealer='East') == ('5H', "Preference to \u2665, partner's first suit.")
    assert bid(north, *calls[:-1], 'Pass', dealer='East')[0] == '5H'
    # Over 4S itself North still passes: no new rule pushes the five level.
    assert bid(north, *calls[:3], dealer='East')[0] == 'Pass'
    # Equal length goes back at the same level...
    calls = ('1C', '1S', '2C', 'Pass', 'Pass', '2H', 'Pass')
    assert bid('QS 3S 2S KH 5H 4H JD 4D 3D 2D 6C 5C 4C', *calls, dealer='East')[0] == '2S'
    # ...longer in the second suit passes.
    assert bid('QS 2S KH 5H 4H 3H JD 4D 3D 2D 6C 5C 4C', *calls, dealer='East')[0] == 'Pass'


def test_five_two_preference_over_four_three():
    """The user's training board (2026-11-21): P 1H P 1S P 2D P P P on
    QJ976 K8 AJT 542 opposite 2 AQJT6 K654 KT9: 2D took three tricks, 2H
    five. A 5-2 fit plays better than a 4-3, so a doubleton in the five-card
    first suit goes back to it with three of the second."""
    calls = ('Pass', '1H', 'Pass', '1S', 'Pass', '2D', 'Pass')
    south = 'QS JS 9S 7S 6S KH 8H AD JD 10D 5C 4C 2C'
    assert bid(south, *calls, dealer='South') == ('2H', 'Preference to \u2665.')
    # Four diamonds: the 4-4 fit is the bigger one, pass.
    assert bid('QS JS 9S 7S 6S 8H AD JD 10D 2D 5C 4C 2C', *calls, dealer='South')[0] == 'Pass'
    # A singleton heart is not a fit.
    assert bid('QS JS 9S 7S 6S 8H AD JD 10D 6C 5C 4C 2C', *calls, dealer='South')[0] == 'Pass'
    # 1S 1NT 2D: a doubleton spade and three diamonds give preference too.
    calls = ('1S', 'Pass', '1NT', 'Pass', '2D', 'Pass')
    assert bid('5S 4S KH 8H 7H 6H AD JD 10D 6C 5C 4C 2C', *calls)[0] == '2S'
    # A minor opening promised no five: 1D 1S 2C with two diamonds and three
    # clubs still passes.
    calls = ('1D', 'Pass', '1S', 'Pass', '2C', 'Pass')
    assert bid('QS JS 9S 7S 6S 8H 7H 6H JD 2D 5C 4C 2C', *calls)[0] != '2D'


def test_invitational_preference_over_2nt():
    """The user's board (2026-11-22): 1H 1S 2D 2NT, down one, on K9652 Q4
    KT5 K42 opposite AT4 AKJ97 AJ96 7. With PREFER_OVER_2NT, an invitational
    responder with a doubleton in opener's major gives preference instead,
    and opener's maximum makes the try."""
    calls = ('1H', 'Pass', '1S', 'Pass', '2D', 'Pass')
    south = 'KS 9S 6S 5S 2S QH 4H KD 10D 5D KC 4C 2C'
    old = gib.PREFER_OVER_2NT, gib.PREFER_CONTINUE
    gib.PREFER_OVER_2NT = False
    assert bid(south, *calls) == ('2NT', 'Invitational.')
    gib.PREFER_OVER_2NT = True
    try:
        assert bid(south, *calls) == ('2H', 'Preference to \u2665.')
        # Four diamonds: no preference, 2NT as before.
        assert bid('KS 9S 6S 5S 2S QH 4H KD 10D 5D 3D KC 2C', *calls)[0] == '2NT'
        # Opener passes the preference, even a maximum (PREFER_CONTINUE None).
        pref = calls + ('2H', 'Pass')
        top = 'QS 4S AH KH QH JH 7H KD QD JD 6D 7C 2C'
        assert bid(top, *pref)[0] == 'Pass'
        # With PREFER_CONTINUE a maximum tries 2NT; a minimum still passes.
        gib.PREFER_CONTINUE = 18
        assert bid('AS 10S 4S AH KH JH 9H 7H AD JD 9D 6D 7C', *pref)[0] == 'Pass'
        assert bid(top, *pref) == ('2NT', 'Maximum. Invitational.')
        # Responder accepts with the old 2NT hand, declines with less.
        tried = pref + ('2NT', 'Pass')
        assert bid(south, *tried)[0] == '3NT'
        assert bid('KS 9S 6S 5S 2S QH 4H JD 7D 5D QC 4C 2C', *tried)[0] == 'Pass'
    finally:
        gib.PREFER_OVER_2NT, gib.PREFER_CONTINUE = old


def test_negative_doubler_and_opener_raise_the_longest_fit():
    """The user's call (2026-11-09): after 1x (y) X (P) 2z (P) the doubler
    with 11+ and an eight-card fit in opener's suits invites at 3 (game on
    15+ in a major); opener accepts on 14+. An 18+ opener invites over the
    preference. Without an eight-card fit the preference stands."""
    c = ('1D', '1S', 'X', 'Pass', '2C', 'Pass')
    assert bid('AS 8S KH JH 3H 2H KD 9D 4D 2D QC 5C 2C', *c)[0] == '3D'
    assert bid('8S 4S KH JH 3H 2H AD 9D 4D AC 5C 3C 2C', *c)[0] == '3C'
    assert bid('AS QS 8S KH JH 3H 2H KD 9D 4D QC 5C 2C', *c)[0] == '2D'      # no 8-card fit
    m = ('1S', '2C', 'X', 'Pass', '2D', 'Pass')
    assert bid('KS 8S 4S KH JH 3H 2H AD 9D 4D QC 5C 2C', *m) == \
        ('3S', '11+ HCP, 3+ \u2660. Invitational.')
    assert bid('KS 8S 4S AH KH 3H 2H AD 9D 4D QC 5C 2C', *m)[0] == '4S'
    assert bid('AS KS QS 7S 5S AH 4H KD 4D 3D 2D 6C 2C', *m, '3S', 'Pass')[0] == '4S'
    assert bid('AS KS 9S 7S 5S QH 4H KD 4D 3D 2D 6C 2C', *m, '3S', 'Pass')[0] == 'Pass'
    pref = m + ('2S', 'Pass')
    assert bid('AS KS QS 7S 5S AH 4H AD KD 4D 3D 6C 2C', *pref)[0] == '3S'
    assert bid('AS KS QS JS 7S 5S AH 4H AD KD 4D 6C 2C', *pref)[0] == '4S'
    assert bid('AS KS QS 7S 5S AH 4H KD 4D 3D 2D 6C 2C', *pref)[0] == 'Pass'
    assert bid('KS 8S 4S QH JH 3H 2H KD 9D 4D 6C 5C 2C', *pref, '3S', 'Pass')[0] == '4S'
    assert bid('9S 8S 4S QH JH 3H 2H KD 9D 4D 6C 5C 2C', *pref, '3S', 'Pass')[0] == 'Pass'
    # No game in a minor: opener passes 3D whatever its strength, and an 18+
    # opener leaves a preference to a minor where it is.
    assert bid('KS 7S AH 9H 4H AD KD QD 8D 3D KC QC 2C', *c, '3D', 'Pass')[0] == 'Pass'
    assert bid('KS 7S AH 9H 4H AD KD QD 8D 3D AC KC QC', *c, '2D', 'Pass')[0] == 'Pass'


def test_support_double():
    call, why = bid('AS 4S KH 8H 3H KD QD 9D 7D 2D QC 5C 3C', '1D', 'Pass', '1H', '2C')
    assert call == 'X' and 'Support double' in why


def test_raise_beside_support_double_shows_four():
    # The 2026-11-04 board: 1♦ P 1♥ (1♠) 2♥ on ♥KJT3. Three hearts would
    # have doubled, so the raise shows four whichever branch bids it.
    calls = ('1D', 'Pass', '1H', '1S')
    assert bid('KS JS 8S KH JH 10H 3H KD QD JD 5D 9C 3C', *calls) == ('2H', '4+ ♥ support.')
    assert bid('KS JS 8S KH JH 3H KD QD JD 5D 9C 3C 2C', *calls)[0] == 'X'
    # Over 2♠ there is no support double: the raise keeps its old alert.
    assert gib.support_x_raise(after('1D', 'Pass', '1H', '2S').calls, 'North', 'H') is False


def test_support_double_then_they_raise():
    # The 2026-10-31 board: four diamonds opposite three is no fit to
    # compete to 3♦ once they raise; five is.
    calls = ('Pass', '1C', 'Pass', '1D', '1H', 'X', '2H')
    assert bid('AS 10S JH 3H KD 9D 7D 2D QC 9C 5C 4C 2C', *calls, dealer='East')[0] == 'Pass'
    assert bid('AS 10S JH KD 9D 7D 3D 2D QC 9C 5C 4C 2C', *calls, dealer='East')[0] == '3D'
    # Unopposed, the four-card suit is still bid, but at two: the jump to
    # three needs five (SUPPORT_X_INVITE).
    calls = ('Pass', '1C', 'Pass', '1D', '1H', 'X', 'Pass')
    assert bid('AS 10S JH 3H KD 9D 7D 2D QC 9C 5C 4C 2C', *calls, dealer='East')[0] == '2D'


def test_support_double_invite_needs_five():
    # The user's board, 2026-11-07: P P 1C P 1S (2H) X P. Opener showed
    # exactly three spades, so four make a seven-card fit: 2S, never 3S.
    calls = ('Pass', 'Pass', '1C', 'Pass', '1S', '2H', 'X', 'Pass')
    assert bid('QS JS 9S 5S 9H 8H AD KD JD 6D 10C 8C 4C', *calls, dealer='West') == \
        ('2S', 'Minimum, or invitational with four ♠.')
    assert bid('QS JS 9S 5S 2S 9H AD KD JD 6D 10C 8C 4C', *calls, dealer='West') == \
        ('3S', 'Invitational, ♠.')


def test_opener_1nt_after_their_balance():
    # The user's board (2026-12-22): P 1H P P 1S, 1NT had no meaning and
    # opener passed 18 HCP. Any 1X P P 1Y: 1NT is 18-19, balanced, Y stopped.
    saved = gib.BALANCED_AFTER_BALANCE
    try:
        gib.BALANCED_AFTER_BALANCE = True
        calls = ('Pass', '1H', 'Pass', 'Pass', '1S')
        south = 'AS KS QH JH 10H 6H 4H AD JD 10D AC 9C 8C'
        assert bid(south, *calls, dealer='East') == \
            ('1NT', '18-19 HCP, balanced, ♠ stopper.')
        # No stopper, or a minimum: pass, as before.
        assert bid('5S 4S AH QH JH 10H 6H AD KD 10D AC 9C 8C', *calls, dealer='East')[0] == 'Pass'
        assert bid('AS KS QH JH 10H 6H 4H 9D 8D 2D AC 9C 8C', *calls, dealer='East')[0] == 'Pass'
        assert bid('AS QS 4S AH 6H 4H KD QD 10D 2D AC 9C 8C',
                   '1D', 'Pass', 'Pass', '1H', dealer='South') == \
            ('1NT', '18-19 HCP, balanced, ♥ stopper.')
        gib.BALANCED_AFTER_BALANCE = False
        assert bid(south, *calls, dealer='East')[0] == 'Pass'
    finally:
        gib.BALANCED_AFTER_BALANCE = saved


def test_support_redouble():
    # 1D P 1S (X): exactly three spades redoubles; four raise, alerted 4+.
    calls = ('1D', 'Pass', '1S', 'X')
    assert bid('KS 9S 4S KH QH 5H AD 9D 5D 3D QC 8C 7C', *calls, dealer='South') == \
        ('XX', 'Support redouble: exactly 3 ♠.')
    assert bid('KS 9S 4S 2S KH QH 5H AD 9D 5D 3D QC 8C', *calls, dealer='South') == \
        ('2S', '4+ ♠ support.')
    # Responder answers it as a support double: four spades pass over their
    # bid, five compete; opener with three and a minimum then passes.
    four = 'QS 10S 8S 5S AH 8H 6H 3H QD 7D 2D 10C 3C'
    assert bid(four, '1D', 'Pass', '1S', 'X', 'XX', '2C', dealer='South')[0] == 'Pass'
    assert bid('QS 10S 8S 5S 3S AH 8H 6H QD 7D 2D 10C 3C',
               '1D', 'Pass', '1S', 'X', 'XX', '2C', dealer='South')[0] == '2S'
    assert bid('KS 9S 4S KH QH 5H AD 9D 5D 3D QC 8C 7C',
               '1D', 'Pass', '1S', 'X', 'XX', '2C', 'Pass', 'Pass', dealer='South')[0] == 'Pass'


def test_three_card_minor_raise_needs_shortness():
    # The user's board, 2026-11-04: 1D P 1S X P 2C. Partner's 1D can be
    # four, so three diamonds raise only with a side singleton or void.
    calls = ('1D', 'Pass', '1S', 'X', 'Pass', '2C')
    assert bid('QS 10S 8S 5S 3S AH 8H 6H 3H QD 7D 2D 10C', *calls, dealer='South')[0] == '2D'
    assert bid('QS 10S 8S 5S 3S AH 8H 6H QD 7D 2D 10C 3C', *calls, dealer='South')[0] == 'Pass'
    assert bid('QS 10S 8S 5S 3S AH 8H QD 7D 6D 2D 10C 3C', *calls, dealer='South')[0] == '2D'


def test_their_transfer_suit_is_ours_to_bid():
    # 1NT P 2D P 2H P P: their 2D showed hearts, so diamonds are ours to a
    # hand that can bid them at three: 6+ cards and 12+ HCP (the gap
    # analysis and the user's rule, 2026-11-04).
    calls = ('1NT', 'Pass', '2D', 'Pass', '2H', 'Pass', 'Pass')
    strong = '9S 7S 9H AD KD QD 7D 3D 2D AC 10C 8C 3C'
    assert bid(strong, *calls, dealer='East')[0] == '3D'
    gib.THEIR_SHOWN_SUITS = False
    try:
        assert bid(strong, *calls, dealer='East')[0] == 'Pass'
    finally:
        gib.THEIR_SHOWN_SUITS = True
    # Six diamonds and 9 HCP: still theirs, still a pass.
    assert bid('9S 7S 9H AD KD 8D 7D 3D 2D QC 10C 8C 3C', *calls, dealer='East')[0] == 'Pass'
    # The transfer's own suit stays theirs; Stayman shows none.
    ctx = gib.Ctx('South', hand(strong), after('1NT', 'Pass', '2D', dealer='East'))
    assert gib._their_suits(ctx) == ['H']
    ctx = gib.Ctx('South', hand('9S 7S 9H AD KD 3D 2D AC KC QC 10C 8C 3C'),
                  after('1NT', 'Pass', '2C', dealer='East'))
    assert gib._their_suits(ctx) == []


def test_partner_reads_our_bid_in_their_transfer_suit_as_natural():
    # The PR #63 review: partner, without six diamonds, read our natural 3D
    # over 1NT P 2D P 2H P P as a cuebid and bid 4S "again over the cuebid"
    # (partner never bid spades). Our side's first bid after their artificial
    # bid, in its suit, is natural for both of us.
    calls = ('1NT', 'Pass', '2D', 'Pass', '2H', 'Pass', 'Pass', '3D', 'Pass')
    call, why = bid('AS KS QS 7S 4S 3S KH 5H 3D AC QC 7C 2C', *calls)
    assert call == '4S' and 'cuebid' not in why
    a = after(*calls)
    assert not ai._is_cuebid('West', a, 'D')
    assert gib._their_suits(gib.Ctx('West', hand('9S 9H 3D 2C'), a)) == ['H']
    # Their real suit is still theirs.
    assert ai._is_cuebid('West', a, 'H')


def test_doubler_answers_responsive_double():
    # (1C) X (2C) X (P): partner's responsive double shows both majors; the
    # doubler bids the better one, never passes (the gap analysis, 2026-11-04).
    call, why = bid('AS 9S 7S 2S KH QH 9H 3H AD 8D 7D 3C 2C', '1C', 'X', '2C', 'X', 'Pass',
                    dealer='East')
    assert call == '2S' and 'responsive' in why
    assert bid('AS 9S 7S KH QH 9H 3H 2H AD 8D 7C 3C 2C', '1D', 'X', '2D', 'X', 'Pass',
               dealer='East')[0] == '2H'
    # Over hearts the two unbid suits are diamonds and spades.
    assert bid('AS 9S 7S KD QD 9D 3D 2H AC 8C 7C 3C 2D', '1H', 'X', '2H', 'X', 'Pass',
               dealer='East')[0] == '3D'
    # Switched off, the fallback reads it as penalty and passes.
    gib.RESPONSIVE_ANSWER = False
    try:
        assert bid('AS 9S 7S 2S KH QH 9H 3H AD 8D 7D 3C 2C', '1C', 'X', '2C', 'X', 'Pass',
                   dealer='East')[0] == 'Pass'
    finally:
        gib.RESPONSIVE_ANSWER = True


def test_answer_to_responsive_double_is_not_raised_to_game():
    # The user's deal, 2026-11-05: 1D P 1H X 2H X P 2S P. East's 2S only
    # answered the responsive double; read as the 18+ double-then-suit, it
    # took West's 8-count to 4S, doubled and down two.
    calls = ('1D', 'Pass', '1H', 'X', '2H', 'X', 'Pass', '2S', 'Pass')
    west = 'QS 8S 3S 2S KH 3H JD 10D QC 10C 7C 5C 2C'
    assert bid(west, *calls, dealer='South')[0] == 'Pass'
    gib.DOUBLER_SUIT_NOT_ANSWER = False
    try:
        assert bid(west, *calls, dealer='South')[0] == '4S'
    finally:
        gib.DOUBLER_SUIT_NOT_ANSWER = True


def test_responsive_doubler_bids_game_with_extras():
    # (1S) P (P) X (2S) X (P) 3H (3S): the responsive doubler with 11+ HCP and
    # four of partner's answered major bids game, even over their competition.
    calls = ('1S', 'Pass', 'Pass', 'X', '2S', 'X', 'Pass', '3H', '3S')
    east = 'JS 8S 5S AH KH QH 7H QD 8D 7D 2D JC 9C'
    call, why = bid(east, *calls, dealer='North')
    assert call == '4H' and why.startswith('4+ ')
    gib.RESPONSIVE_GAME_HCP = None
    try:
        assert bid(east, *calls, dealer='North')[0] == 'Pass'
    finally:
        gib.RESPONSIVE_GAME_HCP = 11


def test_responsive_game_needs_a_responsive_double():
    # The review of PR #66: the game rule fired on any lone X of mine. Partner's
    # 3H over their hearts is a cuebid, not a suit to play; my X of 1NT was for
    # penalties and partner's 2H ran from it; a late X after passing is not
    # responsive either. Each is a pass; the switch's own case still bids game.
    south = 'KS 8S 5S AH QH 7H 2H QD 8D 7D JC 9C 2C'
    assert bid(south, '1H', 'X', '2H', 'X', 'Pass', '3H', 'Pass', dealer='West')[0] == 'Pass'
    assert bid(south, '1D', 'X', '1NT', 'X', 'Pass', '2H', 'Pass', dealer='West')[0] == 'Pass'
    late = 'KS QS 5S 2S QH 7H 2H QD 8D 7D AC 9C 2C'
    assert bid(late, '1C', 'X', '1H', 'Pass', '2H', 'Pass', 'Pass', 'X', 'Pass', '2S', 'Pass',
               dealer='West')[0] == 'Pass'
    east = 'JS 8S 5S AH KH QH 7H QD 8D 7D 2D JC 9C'
    assert bid(east, '1S', 'Pass', 'Pass', 'X', '2S', 'X', 'Pass', '3H', '3S')[0] == '4H'


def test_keycard_answer_then_they_bid():
    # 1H 2NT 4H 4NT 5C (5D): with four keycards opposite 0/3 none is missing,
    # so the slam is bid over their bid; with two, two are missing: double.
    calls = ('1H', 'Pass', '2NT', 'Pass', '4H', 'Pass', '4NT', 'Pass', '5C', '5D')
    assert bid('AS KS 4S AH QH 9H 8H AD QD 3D AC 7C 2C', *calls)[0] == '6H'
    assert bid('KS QS 4S AH QH 9H 8H AD QD 3D KC 7C 2C', *calls)[0] == 'X'
    # Over 6D, above five of the trump suit: two keycards missing still doubles.
    calls = ('1S', 'Pass', '2NT', 'Pass', '4S', 'Pass', '4NT', 'Pass', '5H', '6D')
    assert bid('QS JS 9S 8S AH KH 4H KD QD 3D KC 7C 2C', *calls)[0] == 'X'
    assert bid('AS QS 9S 8S AH KH 4H KD QD 3D KC 7C 2C', *calls)[0] == '6S'


def test_free_after_their_bid():
    # Partner's Michaels, then they raise: two spades and an unknown minor
    # are no reason to bid at three.
    assert bid('JS 7S 2H KD JD 10D 9D 8D KC JC 9C 7C 2C',
               'Pass', 'Pass', '1H', '2H', '3H', dealer='East')[0] == 'Pass'


def test_michaels_and_unusual():
    call, why = bid('KS QS 9S 7S 3S AH JH 8H 6H 2H 4D 2D 3C', '1C')
    assert call == '2C' and 'Michaels' in why
    call, why = bid('3S 2S 4H 9D KD QD 8D 6D AC JC 8C 6C 2C', '1S')
    assert call == '2NT' and 'Unusual' in why
    # Partner picks between the two suits shown.
    call, why = bid('8S 4S 3S 2S 9H 3H JD 8D 6D 5D 4C 3C 2C', '1S', '2NT', 'Pass')
    assert call == '3D' and "partner's two suits" in why


def test_weak_jump_overcall():
    call, why = bid('KS QS 10S 9S 8S 3S 4H 2H 7D 6D 9C 5C 3C', '1H')
    assert call == '2S' and 'Weak jump overcall' in why


def test_weak_jump_shift_over_their_takeout_double():
    """1C (X): a jump in a new suit is weak. A user's West passed this hand."""
    call, why = bid('KS JS 9S 8S 7S 3S 2S 10H 4H 5D 4D 3D 5C', '1C', 'X')
    assert call == '2S' and 'Weak jump shift' in why
    # Only at the two level: six clubs over 1D would jump to 3C, so no.
    call, why = bid('9S 3S 10H 4H 2H 5D 4D KC JC 9C 8C 7C 3C', '1D', 'X')
    assert call != '3C', (call, why)


def test_lebensohl_sign_off_is_passed():
    """1NT-(2H)-2NT-(P)-3C-(P)-3D: after the relay, responder's suit is to play.
    A user caught opener bidding 3NT over it."""
    opener = 'AS 9S 4S AH 8H 4H KD 9D 4D 2D KC QC 3C'          # 16, heart stopper
    call, why = bid(opener, '1NT', '2H', '2NT', 'Pass', '3C', 'Pass', '3D', 'Pass')
    assert call == 'Pass', (call, why)


def test_cappelletti_over_their_1nt():
    call, why = bid('AS KS 9S 7S 3S KH 10H 8H 6H 4D 2D 9C 3C', '1NT')
    assert call == '2D' and 'Artificial' in why


def test_cappelletti_six_four_majors_bid_the_one_suiter():
    """The deal 203 hand (2026-11-22): 6-4 in the majors bids 2♣, not 2♦,
    over their 1NT, at any strength; 5-4 and 6-5 still bid 2♦."""
    six_four = 'AS KS QS 8S 7S 3S AH KH 4H 2H 6D JC 8C'
    call, why = bid(six_four, '1NT')
    assert (call, why) == ('2C', "One long suit, 6+. Artificial."), (call, why)
    assert bid('AS KS 9S 7S 3S KH 10H 8H 6H 4D 2D 9C 3C', '1NT')[0] == '2D'
    assert bid('AS KS 9S 7S 3S 2S KH 10H 8H 6H 4H 2D 3C', '1NT')[0] == '2D'
    saved = gib.CAPPELLETTI_SIX_FOUR
    try:
        gib.CAPPELLETTI_SIX_FOUR = False
        assert bid(six_four, '1NT')[0] == '2D'
    finally:
        gib.CAPPELLETTI_SIX_FOUR = saved


def test_light_six_card_major_overcalls_1nt():
    """The user's board (2026-12-21): P P 1NT on 9 KQT852 A62 942, 9 HCP
    and 10 JP, passed; 2H makes. A six-card major bids the one-suiter's 2C
    from 8 JP (CAPPELLETTI_SIX_JP); 7 JP, or a six-card minor, still passes."""
    calls = ('Pass', 'Pass', '1NT')
    user = '9S KH QH 10H 8H 5H 2H AD 6D 2D 9C 4C 2C'
    assert bid(user, *calls, dealer='West') == ('2C', "One long suit, 6+. Artificial.")
    seven = '8S KH JH 8H 6H 5H 2H QD 3D 2D 7C 4C 2C'
    assert bid(seven, *calls, dealer='West')[0] == 'Pass'
    minor = '9S 4S AH 6H 2H KD QD 10D 8D 5D 2D 4C 2C'
    assert bid(minor, *calls, dealer='West')[0] == 'Pass'
    saved = gib.CAPPELLETTI_SIX_JP
    try:
        gib.CAPPELLETTI_SIX_JP = None
        assert bid(user, *calls, dealer='West')[0] == 'Pass'
    finally:
        gib.CAPPELLETTI_SIX_JP = saved


def test_penalty_double_of_1nt_is_for_balanced_hands():
    # The user's deal (2026-11-13): 1NT P P X with 5-1-3-4 15 HCP, partner
    # transferred to hearts on a void in spades, and 2H played on a 5-1 fit.
    east = 'AS 10S 8S 6S 5S JH AD KD 5D QC JC 10C 4C'
    balanced = 'AS 10S 8S JH 5H AD KD 5D QC JC 10C 4C 3C'
    no_cappelletti = 'AS 10S 8S 6S JH AD KD 5D 3D QC JC 10C 4C'   # 4-1-4-4
    saved = gib.NT_X_SHAPE
    try:
        gib.NT_X_SHAPE = None
        assert bid(east, '1NT', 'Pass', 'Pass', dealer='South')[0] == 'X'
        for mode in ('cappelletti', 'strict'):
            gib.NT_X_SHAPE = mode
            call, why = bid(east, '1NT', 'Pass', 'Pass', dealer='South')
            assert call == '2S' and 'minor' in why, (mode, call, why)
            assert bid(balanced, '1NT', 'Pass', 'Pass', dealer='South')[0] == 'X'
        gib.NT_X_SHAPE = 'cappelletti'
        assert bid(no_cappelletti, '1NT', 'Pass', 'Pass', dealer='South')[0] == 'X'
        gib.NT_X_SHAPE = 'strict'
        assert bid(no_cappelletti, '1NT', 'Pass', 'Pass', dealer='South')[0] == 'Pass'
        # 'two': the two-suiter bids, the strong one-suiter still doubles.
        gib.NT_X_SHAPE = 'two'
        assert bid(east, '1NT', 'Pass', 'Pass', dealer='South')[0] == '2S'
        one = 'KS QS JS 9S 6S 5S JH AD KD 5D QC 10C 4C'
        assert bid(one, '1NT', 'Pass', 'Pass', dealer='South')[0] == 'X'
    finally:
        gib.NT_X_SHAPE = saved


def test_lebensohl_relayer_names_his_suit_after_the_runout_double():
    # Found measuring NT_X_SHAPE (2026-11-13): 1NT X P 2H P 2S 2NT P 3C P,
    # and responder passed 3C on two clubs; 3C doubled went five down.
    north = 'QS 7S QH 8H 7H 6H 2H JD 9D 6D 4D 10C 8C'
    calls = ('1NT', 'X', 'Pass', '2H', 'Pass', '2S', '2NT', 'Pass', '3C', 'Pass')
    saved = gib.LEBENSOHL_RELAYER_FIX
    try:
        gib.LEBENSOHL_RELAYER_FIX = False
        assert bid(north, *calls, dealer='South')[0] == 'Pass'
        gib.LEBENSOHL_RELAYER_FIX = True
        assert bid(north, *calls, dealer='South')[0] == '3H'
        south = 'AS KS 9S 3S AH 5H 4H 3H KD 3D 2D JC 7C'
        assert bid(south, *calls, '3H', 'Pass', dealer='South')[0] == 'Pass'
    finally:
        gib.LEBENSOHL_RELAYER_FIX = saved


def test_takeout_doubles_stop_at_4h():
    strong = 'AS KS QH JH 7H 2H AD QD 9D 6D AC 5C 3C'
    assert bid(strong, '4H')[0] == 'X'
    # Over 4S no takeout double; four trumps and the values make it a penalty
    # double instead (ai.PENALTY_DOUBLE).
    call, why = bid(strong.replace('AS KS', 'AH KH').replace('QH JH 7H 2H', 'QS JS 7S 2S'), '4S')
    assert call != 'X' or why.startswith('Penalty'), (call, why)


def test_takeout_double_of_a_minor_with_both_majors():
    # The user's hand (2026-11-03): West opened 1D, North passed 4-4-3-2.
    both = 'AS KS QS 7S QH JH 9H 2H TD 9D 8D JC 4C'
    saved = gib.MAJORS_TAKEOUT
    try:
        gib.MAJORS_TAKEOUT = True
        assert bid(both, '1D')[0] == 'X'
        assert bid(both.replace('TD 9D 8D JC 4C', 'TC 9C 8C JD 4D'), '1C')[0] == 'X'
        # Four of their suit (4-4-4-1) still passes: experts doubled 0 of 20.
        assert bid('AS KS QS 7S QH JH 9H 2H TD 9D 8D 6D JC', '1D')[0] != 'X'
        # Balancing on BALANCE_DISCOUNT fewer HCP (MAJORS_TAKEOUT_BALANCE).
        assert bid(both, '1D', 'Pass', 'Pass')[0] == 'X'
        gib.MAJORS_TAKEOUT = False
        assert bid(both, '1D')[0] == 'Pass'
    finally:
        gib.MAJORS_TAKEOUT = saved


# ── Slam conventions ──────────────────────────────────────────────────────────

def test_keycard_blackwood_0314():
    # 1S - 2NT (Jacoby) - 4S (minimum) - 4NT: opener answers keycards for spades.
    one_key = 'KS QS 9S 7S 3S KH 4H 3H AD 9D 8D 4D 2C'     # A + trump K = 2, Q
    call, why = bid(one_key, '1S', 'Pass', '2NT', 'Pass', '4S', 'Pass', '4NT', 'Pass')
    assert call == '5S' and 'trump queen' in why
    no_queen = one_key.replace('QS', 'JS')
    call, why = bid(no_queen, '1S', 'Pass', '2NT', 'Pass', '4S', 'Pass', '4NT', 'Pass')
    assert call == '5H' and 'no trump queen' in why


def test_agreed_trump_reads_conventions():
    assert gib.agreed_trump(['1S', '2NT']) == 'S'           # Jacoby
    assert gib.agreed_trump(['1H', '4C']) == 'H'            # splinter
    assert gib.agreed_trump(['1NT', '4D', '4H']) == 'H'     # Texas
    assert gib.agreed_trump(['1NT', '2C', '2H']) is None    # Stayman shows nothing yet
    assert gib.agreed_trump(['1D', '1S', '2S']) == 'S'


# ── Card play: who sees what ───────────────────────────────────────────────────

def test_declarer_sees_its_own_two_hands_and_never_a_defender():
    """Declarer plays dummy AND its own hand, so it sees both -- and nothing
    else. Defenders see dummy only. Nobody plays double dummy."""
    hands = {s: [Card('S', r)] for s, r in zip(PLAYERS, '2345')}
    contract = {'declarer': 'East', 'dummy': 'West'}
    for seat in ('East', 'West'):
        assert set(ai.visible_hands(seat, contract, hands)) == {'East', 'West'}
    for seat in ('North', 'South'):
        assert set(ai.visible_hands(seat, contract, hands)) == {'West'}


def _users_board_before_trick_11():
    """A user's 2D by East, ten tricks in; North has led the 8C to trick 11."""
    tricks = [
        'South 9S West 3S North 2S East 6S', 'East JH South AH West KH North 3H',
        'West JC North 6C East KC South 5C', 'West QS North 5S East 10S South KS',
        'West 9C North 2C East 4D South 9D', 'East 10H South 9H West 8H North 7H',
        'South 7S West 4S North 4C East JS', 'South 5H West 3C North 6D East 6H',
        'North 10C East 5D South 2D West 7C', 'South 4H West 8S North 7D East QH']
    history = []
    for line in tricks:
        parts = line.split()
        history.append([(parts[i], Card(parts[i + 1][-1], parts[i + 1][:-1]))
                        for i in range(0, 8, 2)])
    played = [c for t in history for _, c in t]
    return history, played


def test_the_endgame_is_searched_not_guessed():
    """Every ruff lost trick 11, so one trick of look-ahead threw the J♦ and kept
    A♦ K♦. Keeping J♦ A♦ wins trick 12: a middle card under the queen is
    second-highest. The search ruffs with the king."""
    history, played = _users_board_before_trick_11()
    east, west = hand('AD KD JD'), hand('AS QC 8D')
    view = ai.visible_hands('East', {'declarer': 'East', 'dummy': 'West'},
                            {'East': east, 'West': west})
    card = ai.ai_play('East', east, [('North', Card('C', '8'))], 'D', played,
                      visible=view, history=history)
    assert str(card) == 'K♦', card


def test_the_endgame_search_never_peeks_at_hidden_cards():
    """Fair play: the robot sees its own hand, dummy, the cards played and who
    has shown out -- never the hidden hands. So swapping the defenders' unseen
    cards must not change its choice. `ai_play` is not even given them."""
    import inspect
    assert 'hands' not in inspect.signature(ai.ai_play).parameters
    history, played = _users_board_before_trick_11()
    east, west = hand('AD KD JD'), hand('AS QC 8D')
    view = ai.visible_hands('East', {'declarer': 'East', 'dummy': 'West'},
                            {'East': east, 'West': west})
    # The call carries no defender's cards at all: the view is East and West only.
    assert set(view) == {'East', 'West'}


def test_second_hand_covers_to_promote_dummy():
    """A user's 3NT: North leads the 8C, East holds K64 with dummy's 9C still to
    play. Covering with the king makes the nine second-highest; low lets the
    eight hold. Declarer sees dummy, so it can find this -- fairly."""
    initial = {'North': hand('QS 10S 8S 7S 4S 10H 2H AC QC 8C 7C 5C 3C'),
               'East': hand('AS KS 2S AH 8H 6H 9D 6D 4D KC JC 6C 4C'),
               'South': hand('9S 3S KH QH JH 9H 3H KD QD JD 7D 5D 10C'),
               'West': hand('JS 6S 5S 7H 5H 4H AD 10D 8D 3D 2D 9C 2C')}
    tricks = ['South JH West 4H North 10H East 6H', 'North QC East JC South 10C West 2C',
              'East KS South 3S West JS North QS', 'North 8S East 2S South 9S West 5S',
              'North 7S East AS South KH West 6S', 'North 4S East 4D South QH West 2D']
    history = []
    for line in tricks:
        parts = line.split()
        history.append([(parts[i], Card(parts[i + 1][-1], parts[i + 1][:-1]))
                        for i in range(0, 8, 2)])
    hands = {s: list(c) for s, c in initial.items()}
    for plays in history:
        for seat, card in plays:
            hands[seat].remove(card)
    played = [c for plays in history for _, c in plays]
    view = ai.visible_hands('East', {'declarer': 'East', 'dummy': 'West'}, hands)
    card = ai.ai_play('East', hands['East'], [('North', Card('C', '8'))], None, played,
                      visible=view, history=history)
    assert str(card) == 'K♣', card


def test_fourth_hand_plays_for_partner():
    """A user's 3H: North led the 7H, East the 8H, South the 2H. Dummy's king
    makes East's eight second-highest; the four let the seven win. Fourth
    hand used to ask only whether IT won the trick."""
    trick = [('North', Card('H', '7')), ('East', Card('H', '8')), ('South', Card('H', '2'))]
    west = hand('AH KH 4H QC 9C 7S')
    assert str(ai._play_last(ai.legal_plays(west, 'H'), trick, 'H')) == 'K\u2665'


def test_a_void_robot_keeps_its_trumps_on_a_lost_trick():
    """Roadmap 3.11, the user's rule: a trump goes off-suit only to ruff for a
    win. South has ruffed the diamond with the 5H; West's 6H would lose to it
    (of two trumps the lower wins), so West throws the 7C, not the trump."""
    trick = [('North', Card('D', '9')), ('East', Card('D', '2')), ('South', Card('H', '5'))]
    west = hand('6H 7C')
    saved = ai.KEEP_TRUMPS
    try:
        ai.KEEP_TRUMPS = False
        assert ai._play_last(ai.legal_plays(west, 'D'), trick, 'H') == Card('H', '6')
        ai.KEEP_TRUMPS = True
        assert ai._play_last(ai.legal_plays(west, 'D'), trick, 'H') == Card('C', '7')
        # A ruff that wins still ruffs: alone in trumps, the 6H takes the trick.
        trick[2] = ('South', Card('D', '4'))
        assert ai._play_last(ai.legal_plays(west, 'D'), trick, 'H') == Card('H', '6')
    finally:
        ai.KEEP_TRUMPS = saved


def test_a_three_level_cuebid_raise_needs_more():
    """1H-(2C): a cuebid raise here forces 3H. On three trumps and 10 HCP the
    same user's board went two down; the hand now raises to 2H instead."""
    west = '7S 6S 5S 3S AH KH 4H 10D 8D 4D QC JC 9C'
    call, why = bid(west, 'Pass', '1H', '2C', dealer='North')
    assert call == '2H' and why == "3+ \u2665, competitive.", (call, why)
    # Four trumps still cuebid.
    four = '7S 6S 5S AH KH 4H 3H 10D 8D 4D QC JC 9C'
    call, why = bid(four, 'Pass', '1H', '2C', dealer='North')
    assert call == '3C' and 'Cuebid' in why, (call, why)


# ── Robustness ────────────────────────────────────────────────────────────────

def test_no_illegal_call_over_many_auctions():
    gib.ILLEGAL.clear()
    random.seed(41)
    for index in range(600):
        hands = deal()
        auction = AuctionState(dealer=PLAYERS[index % 4], vulnerability='None')
        while not auction.is_complete and len(auction.calls) < 80:
            who = auction.current_player()
            auction.apply_call(who, ai.ai_bid(who, hands[who], auction))
        assert auction.is_complete
    assert not gib.ILLEGAL, f"illegal calls caught by the guard: {gib.ILLEGAL[:3]}"


def test_raised_major_then_3nt_from_a_human_opener():
    """1♠-2♠-3NT is no game try: the robot used to look up a 'NT' suit length
    and crash. Robots never bid it; a human South does. It offers a choice of
    games, and three trumps with no short suit stay in 3NT."""
    call, _ = bid('AS 9S 7S KH 8H 4H 3H 2H 8D 7D 10C 9C 3C',
                  '1S', 'Pass', '2S', 'Pass', '3NT', 'Pass', dealer='South')
    assert call == 'Pass'


def test_responder_chooses_between_3nt_and_four_of_the_major():
    """Roadmap 3.7, the user's call: 1M-2M-3NT offers a choice of games.
    Three trumps and no short suit pass; a fourth trump or a short suit
    bids 4M."""
    call, _ = bid('KS 7S 5S QH 8H 4H QD 9D 6D 3D KC 7C 2C', '1H', 'Pass', '2H', 'Pass', '3NT', 'Pass')
    assert call == 'Pass', call
    call, why = bid('KS 7S 5S QH 8H 4H 2H 9D 6D 3D KC 7C 2C', '1H', 'Pass', '2H', 'Pass', '3NT', 'Pass')
    assert call == '4H' and 'Choice of games' in why, (call, why)
    call, _ = bid('KS 8S 7S 5S 2S QH 8H 4H QD 9D 6D 3D KC', '1H', 'Pass', '2H', 'Pass', '3NT', 'Pass')
    assert call == '4H', call


def test_opener_splinters_in_their_suit_after_they_overcall_the_response():
    """Deal 329: 1♣ (P) 1♥ (2♦) with ♠K752 ♥Q753 ♦— ♣AKQ63 raised to 2♥,
    and 3♦ ended it; 7♥ makes. Four trumps, 0-1 in their suit and 19+
    with dummy points (void 5, singleton 3) jump in their suit, game forcing."""
    gib.ILLEGAL.clear()
    call, why = bid('KS 7S 5S 2S QH 7H 5H 3H AC KC QC 6C 3C', '1C', 'Pass', '1H', '2D')
    assert call == '4D' and 'Splinter' in why and 'Game forcing' in why, (call, why)
    # A singleton needs 16 HCP: 15 raises with a jump instead.
    assert bid('KS 7S 5S 2S KH 7H 5H 3H 4D AC KC QC 3C', '1C', 'Pass', '1H', '2D')[0] == '3H'
    assert bid('AS 7S 5S 2S KH 7H 5H 3H 4D AC KC QC 3C', '1C', 'Pass', '1H', '2D')[0] == '4D'
    # No splinter above game: 4♠ over 1♥ (2♠), nor for a minor.
    assert bid('9S AH KH 7H 5H AD KD 7D 2D AC QC 6C 3C', '1C', 'Pass', '1H', '2S')[0] != '4S'
    # Responder bids game over it.
    call, _ = bid('AS KH JH 10H 6H 4H 10D 4D 10C 9C 8C 7C 2C',
                  '1C', 'Pass', '1H', '2D', '4D', 'Pass')
    assert call == '4H', call
    assert not gib.ILLEGAL, gib.ILLEGAL


def test_responder_bids_game_over_a_three_level_jump_overcall():
    """Deal 346: ♠AK96 ♥K ♦QJ10432 ♣J6 passed 1♠ (3♥): the cuebid is above
    three, 3♠ shows 6-9, and nothing else fit. 3+ support and 11+ bids game."""
    assert bid('AS KS 9S 6S KH QD JD 10D 4D 3D 2D JC 6C', '1S', '3H')[0] == '4S'
    # 10 HCP still does not: deals 1 and 381 went down in game...
    assert bid('9S 6S 5S 4S KH QH 8H 6H AD 4D 3D JC 2C', '1H', '3D')[0] != '4H'
    # ...unless five trumps make ten: then it jams at once (gib.JAM_GAME).
    assert bid('9S 6S 4S KH QH 8H 6H 3H AD 4D 3D JC 2C', '1H', '3D') == \
        ('4H', 'Game in ♥: to make or to jam the auction.')
    # Weak hands still raise to three.
    assert bid('9S 6S 4S KH QH 6H 3H JD 4D 3D 8C 6C 2C', '1H', '3D')[0] == '3H'


def test_ten_trumps_jam_to_game_at_once():
    """The user's Challenge deal (2026-10-28): 2♠ (X) with ♠A10652 ♥853 ♦J8
    ♣Q96 passed, bid 4♠ and 5♠ a round late, and E/W made 6♥. Partner's weak
    two shows six, so eleven trumps: bid game now, and only now."""
    south = 'AS 10S 6S 5S 2S 8H 5H 3H JD 8D QC 9C 6C'
    assert bid(south, '2S', 'X', dealer='North') == \
        ('4S', 'Game in ♠: to make or to jam the auction.')
    # The pre-empter then leaves it to the jammer.
    north = 'KS QS JS 8S 4S 3S JH 10D 9D 6D 4D 2D 4C'
    assert bid(north, '2S', 'X', '4S', '5H', dealer='North')[0] == 'Pass'


def test_trump_length_counts_in_a_major_raise():
    """The user's deal (2026-10-28): 1♥ with ♠K5 ♥K9864 ♦K84 ♣832 raised to
    2♥. Nine HCP and two trumps past three make eleven: a limit raise."""
    assert bid('KS 5S KH 9H 8H 6H 4H KD 8D 4D 8C 3C 2C', '1H', 'Pass') == \
        ('3H', '4+ ♥. Limit raise.')


def test_competes_to_the_level_of_the_fit():
    """Deal 354: 3♥ (X) P (4♣) P (P) with ♠A985 ♥1073 ♦962 ♣KQ4. Partner's
    pre-empt shows seven, so ten trumps: the Law of Total Tricks bids 4♥,
    which makes, where the robots used to defend 4♣."""
    north = 'AS 9S 8S 5S 10H 7H 3H 9D 6D 2D KC QC 4C'
    auction = ('3H', 'X', 'Pass', '4C', 'Pass', 'Pass')
    call, why = bid(north, *auction, dealer='South')
    assert (call, why) == ('4H', '3+ ♥, competitive.'), (call, why)
    gib.LOTT = False
    try:
        assert bid(north, *auction, dealer='South')[0] == 'Pass'
    finally:
        gib.LOTT = True
    # Deal 333: (1♣) 1♠ (3♣) with ♠109875 ♥J74 ♦Q1093 ♣7, 3 HCP: ten trumps
    # and a singleton raise to 3♠, and GIB's free raise reads the same.
    # (With five spades that is ten: the overcall jam, JAM_OVERCALL_VUL, bids
    # 4♠ at once; this part is about the raise, so the jam is off for it.)
    weak = '10S 9S 8S 7S 5S JH 7H 4H QD 10D 9D 3D 7C'
    assert bid(weak, '1C', '1S', '3C', dealer='West')[0] == '4S'
    gib.JAM_OVERCALL_VUL = None
    try:
        assert bid(weak, '1C', '1S', '3C', dealer='West') == ('3S', '3+ ♠, competitive.')
        gib.LOTT_SHORT = False
        assert bid(weak, '1C', '1S', '3C', dealer='West')[0] == 'Pass'
    finally:
        gib.LOTT_SHORT = True
        gib.JAM_OVERCALL_VUL = 'any'
    # Nine trumps compete to three, not four.
    assert bid('AS 9S 8S 5S 10H 7H 9D 6D 3D 2D KC QC 4C', *auction,
               dealer='South')[0] == 'Pass'


def test_game_is_judged_on_the_fit():
    """Deal 248: 1♣ (P) 1♠ (P) 2♠ (P) with ♠Q985 ♥KQ9 ♦J10965 ♣10. Opener's
    raise shows four, so eight trumps, two short of the ten a game wants
    here: the hand passes 2♠ (ten tricks were not there) instead of 4♠.
    Since RAISE_TRY_GAME (2026-11-13) the direct game test adds the six back,
    so this 15-point hand bids 4♠ again: the fresh deals measured that as a
    gain overall, deal 248 is one it loses."""
    north = 'QS 9S 8S 5S KH QH 9H JD 10D 9D 6D 5D 10C'
    auction = ('Pass', '1C', 'Pass', '1S', 'Pass', '2S', 'Pass')
    assert bid(north, *auction, dealer='East')[0] == '4S'
    gib.RAISE_TRY_GAME = 0
    try:
        assert bid(north, *auction, dealer='East')[0] == 'Pass'
        gib.FIT_COUNT = False
        assert bid(north, *auction, dealer='East')[0] == '4S'
    finally:
        gib.FIT_COUNT = True
        gib.RAISE_TRY_GAME = 6
    # A void opposite the fit counts too.
    assert gib._fit_bonus(gib.Hand(hand(north)), 'S', 4) == -6
    assert gib._fit_bonus(gib.Hand(hand('QS 9S 8S 5S 4S KH QH 9H JD 10D 9D 6D 5D')), 'S', 5) == 3


def test_advancer_bids_game_over_a_two_suited_overcall():
    """Deal 163: (1♦) 2NT (P) with ♠Q2 ♥2 ♦Q10974 ♣KQJ96 chose 3♣, the same
    call as with two clubs, and N/S defended 4♦ where 7♣ makes. 3+ in one
    of partner's suits and game values bids game."""
    # A minor game is judged on gib.GAME, 32 from 2026-10-23; the branch is
    # checked at GIB's 25, where this hand has game values.
    game = gib.GAME
    gib.GAME = 25
    try:
        call, why = bid('QS 2S 2H QD 10D 9D 7D 4D KC QC JC 10C 9C', '1D', '2NT', 'Pass', dealer='West')
    finally:
        gib.GAME = game
    assert call == '5C' and 'game values' in why, (call, why)
    # A weak hand still takes the cheapest preference.
    assert bid('8S 2S 2H 9D 8D 7D 5D 4D 10C 9C 6C 3C 2C', '1D', '2NT', 'Pass',
               dealer='West')[0] == '3C'


def test_advancer_bids_game_on_fit_and_shortness():
    """The user's board 12 (2026-11-19): (1♦) 2NT (P) with ♠Q2 ♥2 ♦QT974
    ♣KQJ96 bid 3♣; partner held ♠KJ9 ♥AQ973 ♦- ♣A8754 and clubs make 13.
    16 judgement points + 6 for the 4th and 5th trump + 3 for the singleton
    = 25, past TWO_SUITER_FIT_GAME."""
    south = 'QS 2S 2H QD 10D 9D 7D 4D KC QC JC 9C 6C'
    call, why = bid(south, '1D', '2NT', 'Pass', dealer='West')
    assert call == '5C' and 'game values' in why, (call, why)
    saved = gib.TWO_SUITER_FIT_GAME
    gib.TWO_SUITER_FIT_GAME = None
    try:
        assert bid(south, '1D', '2NT', 'Pass', dealer='West')[0] == '3C'
    finally:
        gib.TWO_SUITER_FIT_GAME = saved
    # Three trumps never count, whatever the points.
    assert bid('QS 2S 2H QD 10D 9D 7D 4D 3D 2D KC QC JC', '1D', '2NT', 'Pass',
               dealer='West')[0] == '3C'


def test_advancer_blasts_game_with_six_of_partners_major():
    """The user's deal (2026-11-12): (1♣) 2♣ (2♠) with ♠- ♥KQJ963 ♦AJT73
    ♣65 bid 3♥, not game values; 4♥ made. Six of partner's major is game."""
    north = 'KH QH JH 9H 6H 3H AD JD 10D 7D 3D 6C 5C'
    call, why = bid(north, '1C', '2C', '2S', dealer='East')
    assert call == '4H' and 'long fit' in why, (call, why)
    assert bid(north, '1C', '2C', 'Pass', dealer='East')[0] == '4H'
    # Five of them and a weak hand still takes the cheapest bid (with KQJ9 of
    # them it is game on TWO_SUITER_FIT_GAME_MAJOR, 11 + 6 = 17 points).
    five = '2S 9H 8H 6H 5H 4H AD JD 10D 7D 3D 6C 5C'
    assert bid(five, '1C', '2C', '2S', dealer='East')[0] == '3H'
    assert bid('KH QH JH 9H 6H AD JD 10D 7D 3D 6C 5C 2C', '1C', '2C', '2S',
               dealer='East')[0] == '4H'
    blast, fit = gib.TWO_SUITER_BLAST, gib.TWO_SUITER_FIT_GAME_MAJOR
    gib.TWO_SUITER_BLAST, gib.TWO_SUITER_FIT_GAME_MAJOR = 0, None
    try:
        assert bid(north, '1C', '2C', '2S', dealer='East')[0] == '3H'
    finally:
        gib.TWO_SUITER_BLAST, gib.TWO_SUITER_FIT_GAME_MAJOR = blast, fit


def test_later_rounds_read_our_two_suiter_as_two_suits():
    """After (1♦) 2NT, partner's 3♣ is a preference, not Stayman over a 2NT
    opening: the overcaller sees the club fit."""
    ctx = gib.Ctx('North', hand('KS JS 9S AH QH 9H 7H 3H AC 8C 7C 5C 4C'),
                  after('1D', '2NT', 'Pass', '3C', 'Pass', dealer='West'))
    two = gib._our_two_suiter(ctx)
    assert two == ('C', 'H'), two
    assert gib._two_suiter_lengths(ctx.seq, 1, two)['C'] == 3
    assert gib._two_suiter_lengths(ctx.seq, 0, two) == {'C': 5, 'D': 0, 'H': 5, 'S': 0}


def test_their_contract_is_not_our_game_reached():
    """Deal 118: 1♠ (2♣) 2♠ (3♠) 4♣ (P) P (4♠): East passed 4♠ as "Game
    reached" -- it was their contract, and it goes four down. With game
    values shown, double for penalty; without them, pass and say why."""
    call, why = bid('10S 2S AH QH 5H 4H JD 10D KC 9C 7C 4C 2C',
                    '1S', '2C', 'Pass', '2S', '3S', '4C', 'Pass', 'Pass', '4S')
    assert call == 'X' and 'Penalty' in why, (call, why)
    # Deal 67: (1♦ by them) ... 2NT (3NT) with no game values of our own.
    call, why = bid('QS 8S 5S 2S AH QH 6H 5H 4H 8D 5D QC 4C',
                    '1D', '2C', 'X', 'Pass', '2NT', '3NT', dealer='East')
    assert call == 'Pass' and 'Game reached' not in why, (call, why)


def test_our_two_club_overcall_is_not_a_strong_two_club_opening():
    """Deal 67: (1♦) 2♣ (X) P (2NT): South, 10 HCP, read its own overcall as
    a strong 2♣, game forcing, bid 3NT and went six down. Now it passes."""
    call, why = bid('4S 3S 8H 2H QD JD 10D 3D AC KC 10C 6C 3C',
                    '1D', '2C', 'X', 'Pass', '2NT', dealer='East')
    assert call == 'Pass', (call, why)
    ctx = gib.Ctx('North', hand('KS 10S 9S 7S 6S 9H 7H 3H AD 9D 2D 9C 7C'),
                  after('1D', '2C', 'Pass', dealer='East'))
    assert gib._our_two_level_overcall(ctx) == ('C', None)
    assert not gib._game_forced(['2C'], ctx)
    # Over 1NT, 2♣ is artificial: not read as a natural overcall.
    ctx = gib.Ctx('North', hand('KS 10S 9S 7S 6S 9H 7H 3H AD 9D 2D 9C 7C'),
                  after('1NT', '2C', 'Pass', dealer='East'))
    assert gib._our_two_level_overcall(ctx) is None


def test_balancing_two_club_overcall_is_not_a_strong_two_club_opening():
    """The user's deal (2026-10-30): P P P (1♦) P P 2♣ (X) 3♣ P P (3♦).
    North, a passed hand with 10 HCP, read South's balancing 2♣ as a strong
    2♣ and bid 3NT. Balancing shows 6-17 HCP: North passes."""
    north = 'QS 9S 6S 4S KH QH JH 4H JD 2D 7C 6C 2C'
    calls = ('Pass', 'Pass', 'Pass', '1D', 'Pass', 'Pass', '2C', 'X', '3C', 'Pass', 'Pass', '3D')
    call, why = bid(north, *calls)
    assert call == 'Pass', (call, why)
    ctx = gib.Ctx('North', hand(north), after(*calls))
    assert gib._our_two_level_overcall(ctx) == ('C', None)
    assert gib._balanced_in(ctx)
    # Straight over it, or after their response, is not balancing.
    ctx = gib.Ctx('North', hand(north), after('1D', '2C', 'Pass', dealer='East'))
    assert not gib._balanced_in(ctx)
    ctx = gib.Ctx('North', hand(north), after('1D', 'Pass', '1S', '2C', 'Pass', dealer='East'))
    assert gib._our_two_level_overcall(ctx) == ('C', None) and not gib._balanced_in(ctx)


def test_no_balancing_or_direct_two_club_overcall_reads_as_strong():
    """The user's check (2026-10-30): after any one-level opening, P P 2♣
    (or 2♣ straight over it) is never a strong 2♣. Over 1♦/1♥/1♠ it is
    natural clubs, so partner's 2♣ is not forcing and shows its suit; over
    1♣ it is the Michaels cuebid, both majors, and stays artificial."""
    north = 'QS 9S 6S 4S KH QH JH 4H JD 2D 7C 6C 2C'
    def advancer(*calls, dealer='North'):
        auction = after(*calls, dealer=dealer)
        return gib.Ctx(auction.current_player(), hand(north), auction)
    for opening in ('1D', '1H', '1S'):
        for calls, dealer in ((('Pass', 'Pass', 'Pass', opening, 'Pass', 'Pass', '2C', 'Pass'), 'North'),
                              (('Pass', opening, 'Pass', 'Pass', '2C', 'Pass'), 'North'),
                              ((opening, '2C', 'Pass'), 'East')):
            ctx = advancer(*calls, dealer=dealer)
            assert ctx.seq == ['2C'] and ctx.partners() == ['2C'] and not ctx.we_opened, calls
            assert ctx.natural, calls
            assert gib._our_two_level_overcall(ctx) == ('C', None), calls
            assert gib.shown_suit(ctx.seq, 0, ctx.natural) == 'C', calls
            assert not gib._forcing(ctx, '2C'), calls
            assert not gib._game_forced(ctx.seq, ctx), calls
    for calls, dealer in ((('Pass', 'Pass', 'Pass', '1C', 'Pass', 'Pass', '2C', 'Pass'), 'North'),
                          (('1C', '2C', 'Pass'), 'East')):
        ctx = advancer(*calls, dealer=dealer)
        assert not ctx.natural, calls
        assert gib._our_two_suiter(ctx) == ('H', 'S'), calls
    # 2♣ over 2♦ (natural, advancer bid diamonds) then 2NT is not 2♣-2♦-2NT,
    # 22-24 balanced with Stayman and transfers after it.
    ctx = gib.Ctx('North', hand(north), after('Pass', 'Pass', 'Pass', '1H', 'Pass', 'Pass',
                                              '2C', 'Pass', '2D', 'Pass', '2NT', 'Pass'))
    assert ctx.natural and gib.shown_suit(ctx.seq, 1, ctx.natural) == 'D'
    # Our own 2♣ opening is still strong.
    ctx = advancer('2C', 'Pass')
    assert ctx.we_opened and not ctx.natural and gib.shown_suit(ctx.seq, 0, ctx.natural) is None


def test_two_club_overcall_answers_keycard_in_clubs():
    """Partner's 4NT after (1♦) P P 2♣ P 3♣ asks for keycards in clubs.
    Read as a strong 2♣, the clubs never counted and the overcaller passed
    4NT."""
    call, why = bid('AS 3S 9H 8H 6H 8D 7D AC KC JC 9C 8C 5C',
                    'Pass', 'Pass', 'Pass', '1D', 'Pass', 'Pass', '2C', 'Pass', '3C', 'Pass',
                    '4NT', 'Pass')
    assert call == '5C' and 'keycards' in why, (call, why)


def test_cappelletti_one_suiter_answers_the_relay():
    """Board 79 (the user's deal, 2026-11-07): (1NT) 2♣ (P) 2♦ (P) is pass or
    correct. With diamonds the 2♣ bidder passes 2♦; it bid 3♦."""
    for calls in (('1NT', '2C', 'Pass', '2D', 'Pass'),
                  ('1NT', 'Pass', 'Pass', '2C', 'Pass', '2D', 'Pass')):
        call, why = bid('8S 4S 2H AD KD QD 10D 9D 8D QC JC 10C 2C', *calls, dealer='West')
        assert call == 'Pass', (calls, call, why)
        for cards, want in (('8S 4S AH KH QH 10H 9H 8H 2D QC JC 10C 2C', '2H'),
                            ('AS KS QS 10S 9S 8S 2H 2D 8D QC JC 10C 2C', '2S'),
                            ('8S 4S 2H 2D 8D 3D AC KC QC JC 10C 9C 2C', '3C')):
            assert bid(cards, *calls, dealer='West')[0] == want, (calls, cards)


def test_two_clubs_over_1nt_or_after_their_response_is_not_strong():
    """Review of PR #54: (1NT) 2♣ is Cappelletti, a one-suiter, and (1♦) P
    (1♥) 2♣ a natural overcall. Both were still read as a strong 2♣: a 2 HCP
    advancer bid 4♥ after 2♣ P 2♦ P 2♥, a 9 HCP one bid 4NT or 3NT."""
    weak = '9S 7S 5S 3S 8H 7H 5H 3H QD 2D 7C 6C 2C'
    for calls in (('1NT', 'Pass', 'Pass', '2C', 'Pass', '2D', 'Pass', '2H', 'Pass'),
                  ('1NT', '2C', 'Pass', '2D', 'Pass', '2H', 'Pass')):
        call, why = bid(weak, *calls, dealer='East')
        assert call == 'Pass', (calls, call, why)
    mid = 'QS 7S 5S 3S KH QH JH 4H JD 2D 7C 6C 2C'
    for calls in (('1D', 'Pass', '1H', '2C', 'Pass', '2S', 'Pass', '3S', 'Pass'),
                  ('1D', 'Pass', '1S', '2C', 'Pass', '2H', 'Pass', '3C', 'Pass'),
                  ('1H', 'Pass', '1S', '2C', 'Pass', '2D', 'Pass', '2NT', 'Pass')):
        call, why = bid(mid, *calls, dealer='East')
        assert call in ('Pass', '3C'), (calls, call, why)
    for opening, response in (('1D', '1H'), ('1D', '1S'), ('1H', '1S'),
                              ('1S', '1NT'), ('1D', '1NT')):
        auction = after(opening, 'Pass', response, '2C', 'Pass', dealer='East')
        ctx = gib.Ctx(auction.current_player(), hand(mid), auction)
        assert ctx.natural and not gib._balanced_in(ctx), (opening, response)
        assert not gib._forcing(ctx, '2C') and not gib._game_forced(ctx.seq, ctx)
    # Their suit, a jump, or after their double is no natural overcall.
    for calls in (('1D', 'Pass', '1H', '2D', 'Pass'), ('1H', 'Pass', '1S', '3C', 'Pass'),
                  ('1C', 'Pass', '1H', '2C', 'Pass')):
        auction = after(*calls, dealer='East')
        ctx = gib.Ctx(auction.current_player(), hand(mid), auction)
        assert gib._our_two_level_overcall(ctx) is None, calls


def test_opener_splinters_after_a_single_raise():
    """Roadmap 3.8, the user's call: 1♥-2♥-3♠ is a splinter, a singleton or
    void in spades and a hand good enough to force game."""
    call, why = bid('AS KH QH 9H 7H 6H AD 8D 5D KC QC 4C 3C', '1H', 'Pass', '2H', 'Pass')
    assert call == '3S' and 'Splinter' in why and 'Game forcing' in why, (call, why)
    call, why = bid('AS KS QS 9S 7S AH 8H 5H 2H KD QD 4D 3C', '1S', 'Pass', '2S', 'Pass')
    assert call == '4C' and 'Splinter' in why, (call, why)


def test_responder_bids_game_over_openers_splinter():
    """It is game forcing. Before, 3♠ read as a help-suit try, and declining
    it with 3♥ was illegal, so the guard bid 4♥ for it."""
    gib.ILLEGAL.clear()
    call, _ = bid('KS 7S 5S 2S 10H 8H 4H QD 9D 6D KC 7C 2C', '1H', 'Pass', '2H', 'Pass', '3S', 'Pass')
    assert call == '4H', call
    call, _ = bid('KS 7S 5S KH 8H 4H 3H QD 9D 6D 2D 7C 2C', '1S', 'Pass', '2S', 'Pass', '4D', 'Pass')
    assert call == '4S', call
    assert not gib.ILLEGAL, gib.ILLEGAL


def test_no_crash_or_illegal_call_with_a_human_at_the_table():
    """The sweep above is robots only, and they always answer each other's
    conventions. A human at a random seat makes calls the branches never
    expected (jumping to 3NT over Stayman, passing a forcing bid)."""
    gib.ILLEGAL.clear()
    rng = random.Random(2026_10_18)
    deck = [Card(s, r) for s in SUITS for r in RANKS]
    for index in range(2000):
        rng.shuffle(deck)
        hands = {p: sorted(deck[i * 13:(i + 1) * 13], reverse=True,
                           key=lambda c: (SUITS.index(c.suit), c.value()))
                 for i, p in enumerate(PLAYERS)}
        human = PLAYERS[rng.randrange(4)]
        auction = AuctionState(dealer=PLAYERS[index % 4], vulnerability='None')
        while not auction.is_complete and len(auction.calls) < 80:
            who = auction.current_player()
            if who == human:
                legal = auction.legal_calls()
                bids = [c for c in legal if c[0].isdigit()]
                roll = rng.random()
                if roll < 0.10 and 'X' in legal:
                    call = 'X'
                elif roll < 0.17 and '3NT' in legal:
                    call = '3NT'
                elif roll < 0.40 and bids:
                    call = rng.choice(bids[:10])
                else:
                    call = 'Pass'
            else:
                call = ai.ai_bid(who, hands[who], auction)
            auction.apply_call(who, call)
        assert auction.is_complete
    assert not gib.ILLEGAL, f"illegal calls caught by the guard: {gib.ILLEGAL[:3]}"


def test_smolen_only_over_the_stayman_denial():
    """The human-at-the-table sweep, 2026-11-05: a human opened 2NT and
    answered Stayman 4♦, doubled; the robot tried 3♥ Smolen below it."""
    west = 'QS JS 9S 6S 5S AH JH 6H 5H JD 6D QC 10C'
    call, why = bid(west, '2NT', 'Pass', '3C', 'Pass', '4D', 'X', dealer='East')
    assert call == 'Pass', (call, why)
    assert bid(west, '2NT', 'Pass', '3C', 'Pass', '3D', 'Pass', dealer='East')[0] == '3H'


def test_opener_answers_the_shortness_ask():
    """The user's board, 2026-11-22: 1♠ 2♠ 2NT (short-suit try), and a person
    asks 3♣ where the shortness is. Robot opener names it; the robots never ask."""
    north = 'QS JS 10S 9S 8S 2S 10H AD KD QD AC 7C 3C'
    calls = ('1S', 'Pass', '2S', 'Pass', '2NT', 'Pass')
    import meanings
    assert meanings.gib_alert(after(*calls), '3C') == gib.SHORT_ASK_ALERT
    assert meanings.gib_alert(after(*calls), '3D') is None
    call, why = bid(north, *calls, '3C', 'Pass')
    assert (call, why) == ('3H', 'Short ♥: a singleton or void. Artificial.')
    assert bid(north, *calls, '3C', 'Pass', '3H', 'Pass', '3S', 'Pass')[0] == 'Pass'
    # Hearts: 2♠ is the try, 2NT the ask, 3♥ says spades.
    assert gib._short_reply('H', 'S') == '3H' and gib._short_reply('S', 'C') == '3S'
    hearts = ('1H', 'Pass', '2H', 'Pass', '2S', 'Pass')
    assert meanings.gib_alert(after(*hearts), '2NT') == gib.SHORT_ASK_ALERT
    west = 'AS KH QH JH 8H 7H AD 3D AC QC 9C 5C 2C'
    assert bid(west, *hearts, '2NT', 'Pass')[0] == '3H'
    # Not when they have bid.
    assert gib.understood_alert(after('1S', '2D', '2S', 'Pass', '2NT', 'Pass'), '3C') is None


def test_game_try_counts_the_trumps():
    """2026-11-22: after a game try, 9 trumps bid game and 8 stop."""
    north = 'QS JS 10S 9S 8S 10H 2H AD KD QD AC 7C 3C'    # five spades, 2NT try
    calls = ('1S', 'Pass', '2S', 'Pass', '2NT', 'Pass')
    assert bid('KS 6S 5S KH 5H 3H 9D 6D 2D KC QC 9C 6C', *calls)[0] == '3S'
    assert bid('KS 6S 5S 4S 5H 3H 9D 6D 2D KC QC 9C 6C', *calls)[0] == '4S'   # four trumps
    assert bid(north, *calls, '3S', 'Pass') == ('Pass', 'Partner declined the game try.')
    six = 'QS JS 10S 9S 8S 2S 10H AD KD QD AC 7C 3C'      # the user's North
    assert bid(six, *calls, '3S', 'Pass')[0] == '4S'


def test_expert_gap_rules():
    """Rules from championship play at the handoff gaps (2026-12-07): opener
    reopens with a doubleton or over a three-level overcall, partner takes the
    three-level double out; responder's balancing double and opener's answer.
    The doubler's extras rule lost and stays off."""
    assert bid('JS 9S 3S AH QH 8H 7H 2H 8D 3D KC 10C 2C', '1H', '2D', 'Pass', 'Pass') == (
        'X', 'Reopening double: takeout. Partner may pass for penalty.')
    assert bid('JS 9S AH QH 8H 7H 2H 8D 3D 4D KC 10C 2C', '1H', '2D', 'Pass', 'Pass')[0] == 'Pass'
    assert bid('KS 9S 3S AH QH 8H 7H 2H KD QD 10D 2D 3C', '1H', '3C', 'Pass', 'Pass') == (
        'X', 'Reopening: short in \u2663, extra values.')
    assert bid('KS 9S 3S QH 8H 7H 6H 2H KD 10D 4D 2D 3C', '1H', '3C', 'Pass', 'Pass')[0] == 'Pass'
    after_x = ('1H', '3C', 'Pass', 'Pass', 'X', 'Pass')
    assert bid('KS 10S 7S 3S 4H 9D 8D 5D 2D 9C 8C 7C 2C', *after_x) == (
        '3S', 'Natural, answering the reopening double.')
    assert bid('QS 7S 9H 4H 3H KD QD 10D 8D 9C 8C 5C 2C', *after_x) == (
        '3H', 'Natural, answering the reopening double.')
    assert bid('QS 7S 3S 9H 4H KD QD 10D 8D 9C 8C 5C 2C', *after_x)[0] == '3D'   # never left in
    balance = ('1D', 'Pass', '1H', '2C', 'Pass', 'Pass')
    assert bid('KS 10S 7S 3S QH 9H 4H 2H 9D 5D 2D 8C 2C', *balance) == (
        'X', 'Balancing: short in \u2663.')
    assert bid('2S 10S 7S 3S QH 9H 4H 2H 9D 5D 2D 8C 2C', *balance)[0] == 'Pass'
    assert bid('KS 10S 7S 4H AD KD 8D 5D 2D KC 10C 7C 2C', *balance, 'X', 'Pass') == (
        'Pass', 'Penalty: 3+ \u2663.')
    assert bid('KS 10S 7S 4H 3H 2H AD KD 8D 5D 2D 7C 2C', *balance, 'X', 'Pass')[0] == '2H'


def test_negative_doubler_raises_openers_1nt():
    """1x (1y) X (P) 1NT (P): GIB's catch-all passed every hand "No game."
    (the 2026-12-07 gap map by IMPs lost). 2NT on 14-15 judgement points,
    3NT on 16+; opener accepts the invite on 14+ (NEG_X_NT_RAISE)."""
    calls = ('1C', '1H', 'X', 'Pass', '1NT', 'Pass')
    assert bid('KS 9S 3S 2S QH 5H 3H AD 10D 9D QC 10C 9C', *calls) == ('2NT', 'Invites 3NT.')
    assert bid('KS QS 3S 2S QH 5H 3H KD 10D 9D QC 10C 9C', *calls) == ('3NT', 'Game values. To play.')
    assert bid('AS 9S 3S 2S KH 5H 3H AD 10D 9D QC 10C 9C', *calls)[0] == 'Pass'     # 13
    assert bid('AS QS 3S KH 5H AD 10D 9D QC 10C 9C 8C 2C', *calls, '2NT', 'Pass') == (
        '3NT', 'Accepting the invitation.')
    assert bid('JS 4S 3S KH 5H AD 10D 9D QC 10C 9C 8C 2C', *calls, '2NT', 'Pass')[0] == 'Pass'


def test_lebensohl_after_our_1nt_overcall():
    """(1x) 1NT (2y) ?: the user's call (2026-12-08): Lebensohl as over our
    1NT opening, where GIB's catch-all passed every hand "No game."
    (NT_OVERCALL_LEBENSOHL)."""
    c = ('1D', '1NT', '2H')
    assert bid('QS JS 9S 8S 7S 3S 5H 4H 9D 8D 7C 5C 2C', *c) == ('2S', '5+ ♠, to play.')
    assert bid('7S 5S 6H 5H 4H 9D 8D QC JC 9C 8C 7C 2C', *c) == (
        '2NT', 'Lebensohl: relay to 3C. Artificial.')
    assert bid('KS 7S 5S 6H 5H AH 9D 8D 7D QC JC 9C 2C', *c) == ('3NT', 'Game values, stopper.')
    assert bid('KS QS 5S AH QH JH KD 9D 8D AC 9C 8C 7C', *c, '2NT', 'Pass') == (
        '3C', 'Completing the Lebensohl relay, ♣.')
    gib.NT_OVERCALL_LEBENSOHL = False
    try:
        assert bid('QS JS 9S 8S 7S 3S 5H 4H 9D 8D 7C 5C 2C', *c)[0] == 'Pass'
    finally:
        gib.NT_OVERCALL_LEBENSOHL = True



def test_opener_suit_after_our_nt_overcall_is_stayman():
    """(1x) 1NT (2y): a bid of opener's suit is Stayman, never natural, as the
    1NT bidder already stops it (the user, 2026-12-08; NT_OVERCALL_STAYMAN).
    Over 2♣ the double is already Stayman."""
    c = ('1S', '1NT', '2D')
    # 11 HCP with four hearts: 2♠ asks, not 3NT.
    assert bid('KS 7S 5S AH QH 8H 5H 9D 8D 7D QC 9C 2C', *c) == ('2S', gib.NT_OVERCALL_STAYMAN_ALERT)
    assert bid('KS 7S 5S AH QH 8H 5H 9D 8D 7D QC 9C 2C', '1C', '1NT', '2D')[0] == '3C'
    # The overcaller shows the major, else bids 3NT.
    assert bid('AS QS 5S KH JH 9H 4H KD JD 6D AC 8C 7C', *c, '2S', 'Pass') == (
        '3H', '4+ ♥, answering Stayman.')
    assert bid('AS QS 5S KH JH 9H KD JD 6D 4D AC 8C 7C', *c, '2S', 'Pass') == (
        '3NT', 'No four-card major to show.')
    # Partner raises the fit to game, else 3NT; the overcaller passes either.
    assert bid('KS 7S 5S AH QH 8H 5H 9D 8D 7D QC 9C 2C', *c, '2S', 'Pass', '3H', 'Pass')[0] == '4H'
    assert bid('KS 7S 5S AH QH 8H 5H 9D 8D 7D QC 9C 2C', *c, '2S', 'Pass', '3NT', 'Pass')[0] == 'Pass'
    assert bid('AS QS 5S KH JH 9H 4H KD JD 6D AC 8C 7C', *c, '2S', 'Pass', '3H', 'Pass', '4H', 'Pass')[0] == 'Pass'
    # Five of opener's suit is no longer bid: weak, the hand passes.
    # No natural game in opener's suit (it splits badly): 3NT, not 4♥.
    assert bid('AS AH QH JH 10H 8H 3H 2H AD QD 5D JC 6C', '1H', '1NT', '2D')[0] == '3NT'
    # Texas stays on for a major neither of them bid: 4♥ for spades, completed.
    assert bid('AS KS QS 9S 8S 7S 5H 9D 8D 4D QC 9C 2C', '1H', '1NT', '2D') == (
        '4H', 'Texas: 6+ ♠. Artificial.')
    assert bid('KH 5H 4H AS QS 7S AD QD 9D 6D AC 8C 7C', '1H', '1NT', '2D', '4H', 'Pass')[0] == '4S'
    assert bid('AS KS QS 9S 8S 7S 5H 9D 8D 4D QC 9C 2C',
               '1H', '1NT', '2D', '4H', 'Pass', '4S', 'Pass')[0] == 'Pass'
    weak = 'QS JS 9S 8S 7S 5H 4H 3H 8D 7D 9C 8C 2C'
    assert bid(weak, *c)[0] == 'Pass'
    gib.NT_OVERCALL_STAYMAN = False
    try:
        assert bid(weak, *c) == ('2S', '5+ ♠, to play.')
    finally:
        gib.NT_OVERCALL_STAYMAN = True

def test_usbc_gap_rules():
    """The USBC vugraph gap replay (2026-12-15): the takeout doubler never
    leaves their contract redoubled (USBC_XX_RUN), and opener names a lower
    fourth suit over their overcall (USBC_OPENER_NEW_SUIT)."""
    xx = ('1H', 'X', 'XX', 'Pass', 'Pass')
    run = 'Natural, not playing their redouble.'
    # 4-4 in spades and diamonds: 1♠ is cheaper than 2♦.
    assert bid('KS JS 4S 2S QH 5H KD JD 4D 3D KC 9C 6C', *xx) == ('1S', run)
    # The 18+ doubler's own suit takes the same words here.
    assert bid('AS KS JS 7S 6S 9H 6H AD 3D AC 8C 5C 4C', *xx) == ('1S', run)
    # Five of theirs: it may stay.
    assert bid('KS 6S 3S QH JH 10H 9H 7H KD 3D QC 5C 2C', *xx)[0] == 'Pass'
    assert bid('8S 6S 5S KH 7H AD KD 10D 3D KC 10C 7C 6C', '1D', 'Pass', '1H', '1S') == (
        '2C', '4+ ♣, natural.')
    ai.USBC_XX_RUN = ai.USBC_OPENER_NEW_SUIT = False
    try:
        assert bid('KS JS 4S 2S QH 5H KD JD 4D 3D KC 9C 6C', *xx)[0] == 'Pass'
        assert bid('8S 6S 5S KH 7H AD KD 10D 3D KC 10C 7C 6C', '1D', 'Pass', '1H', '1S')[0] == 'Pass'
    finally:
        ai.USBC_XX_RUN = ai.USBC_OPENER_NEW_SUIT = True


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_') and callable(fn):
            fn()
            print(f"PASS {name}")
    print("\nGIB 2/1 verified.")


def test_a_known_major_fit_plays_in_game_not_3nt():
    """The user's call, 2026-10-23: instead of 3NT, or passing partner's 3NT,
    bid 4M on a known eight-card major fit. Opener's rebid of the major shows
    six, partner's notrump two (fresh deals 1237 and 4403)."""
    # Opener with seven spades pulls 1♠-2♣-2♠-3NT: 3NT took 2 tricks, 4♠ ten.
    call, _ = bid('AS JS 8S 6S 5S 4S 3S AH QH 9H 8H AD 2C',
                  '1S', 'Pass', '2C', 'Pass', '2S', 'Pass', '3NT', 'Pass')
    assert call == '4S', call
    # Responder with a doubleton bids 4♥ over 1♥-2♣-2♥, not 3NT.
    call, _ = bid('AS 7S 3S 6H 5H KD 6D 5D AC QC JC 6C 4C',
                  '1H', 'Pass', '2C', 'Pass', '2H', 'Pass')
    assert call == '4H', call
    # Completing a transfer shows no length: five spades opposite 1NT stays a
    # choice of games.
    call, why = bid('QS 9S 8S 7S 2S KH 8H 6H KD 2D QC 8C 5C',
                    '1NT', 'Pass', '2H', 'Pass', '2S', 'Pass')
    assert call == '3NT' and 'choice of games' in why, (call, why)


def test_a_game_forcing_auction_is_never_passed_below_game():
    """The user's board, 2026-11-21: P 1♥ P 2♣ P 2♥ P 2NT P, and North passed
    2NT as if it invited. "2♣ was game forcing"."""
    north = 'JS 5S KH 10H 9H 7H 4H 2H AD JD 10D QC 7C'
    call, why = bid(north, 'Pass', '1H', 'Pass', '2C', 'Pass', '2H', 'Pass', '2NT', 'Pass',
                    dealer='West')
    assert call == '3H' and 'Game forcing' in why, (call, why)
    # Robots alone (fresh deal 215): 1♠ 2♥ 2♠ 3♦ was passed, "Declining the invitation".
    call, _ = bid('AS 9S 7S 5S 4S 3S JH 5H AC QC JC 7C 5C',
                  '1S', 'Pass', '2H', 'Pass', '2S', 'Pass', '3D', 'Pass')
    assert call != 'Pass', call
    # A raise is no game force: 1♥ 2♥ 3♣ is a game try, and 3♥ can be passed.
    call, _ = bid('AS 7S 3S KH 6H 5H 9D 6D 5D 4D 8C 6C 4C',
                  '1H', 'Pass', '2H', 'Pass', '3C', 'Pass')
    assert call == '3H', call
    # Game forced, no fit, nothing to show: 2NT, which now has a meaning.
    call, why = bid('KS QS 3S 6H KD 6D 5D 4D AC QC JC 6C 4C',
                    '1H', 'Pass', '2C', 'Pass', '2H', 'Pass')
    assert (call, why) == ('2NT', gib.GF_2NT_ALERT), (call, why)


def test_after_a_positive_answer_to_2c_the_2nt_rebid_has_no_transfers():
    """Fresh deal 269 (seed 7M, the PR #75 review): 2♣ 2♥ 2NT, the game
    forcing 2NT, then North's 3♥ rebid was read as a transfer to spades (the
    systems-on reading of 2♣ 2♦ 2NT), and South bid 4♠ on a 5-1 fit. Now
    North, with six hearts, bids 4♥ over 2NT, and a natural 3♥ is never
    taken for spades."""
    assert gib.shown_suit(['2C', '2H', '2NT', '3H'], 3) == 'H'
    assert gib.shown_suit(['2C', '2D', '2NT', '3H'], 3) == 'S'    # systems on
    north = '2S AH KH 10H 9H 8H 2H JD 8D 7D JC 10C 2C'
    calls = ('2C', 'Pass', '2H', 'Pass', '2NT', 'Pass')
    assert bid(north, *calls, dealer='South')[0] == '4H'
    south = 'AS KS QS 8S 6S QH JH AD KD 9D 4D KC 8C'
    assert bid(south, *calls, '3H', 'Pass', dealer='South')[0] != '4S'


def test_strong_hand_raises_partners_weak_two_over_their_overcall():
    """The user's board, 2026-11-21: 2♥ (2♠) P on ♠93 ♥AKJ ♦KJT98 ♣K73,
    15 HCP; 6♥ makes. RAISE_PREEMPT_STRONG lets the LoTT raise a pre-empt
    on any strength above LOTT_RAISE; off, the hand passed."""
    south = '9S 3S AH KH JH KD JD 10D 9D 8D KC 7C 3C'
    calls = ('2H', '2S')
    assert bid(south, *calls) == ('3H', '3+ \u2665, competitive.')
    old = gib.RAISE_PREEMPT_STRONG
    try:
        gib.RAISE_PREEMPT_STRONG = False
        assert bid(south, *calls)[0] == 'Pass'
    finally:
        gib.RAISE_PREEMPT_STRONG = old


def test_a_double_of_an_artificial_bid_directs_the_lead():
    """The user's call, 2026-10-28 (Bidding training): P P P 2♣ P 2♦ X with
    ♦KJT97 is lead-directing, not takeout -- 5+ cards and 4+ judgement points
    in the suit. Partner passes, and leads the suit."""
    south = '10S 7S 8H 4H 3H KD JD 10D 9D 7D JC 9C 6C'
    calls = ('Pass', 'Pass', 'Pass', '2C', 'Pass', '2D')
    call, why = bid(south, *calls)
    assert call == 'X' and why.startswith('Lead-directing') and '5+ \u2666' in why, (call, why)
    north = 'JS 5S 4S 2S JH 7H AD 5D 4D 3D 7C 4C 2C'
    call, _ = bid(north, *calls, 'X', '2NT')
    assert call == 'Pass', call
    # Over Stayman: five weak clubs (no honour) is no lead to ask for.
    weak = '8S 7S 6S 5H 4H 3H 8D 7D 8C 7C 6C 5C 4C'
    call, _ = bid(weak, '1NT', 'Pass', '2C')
    assert call == 'Pass', call
    # The opening lead: partner's suit.
    auction = after(*calls, 'X', '2NT', 'Pass', '3NT', 'Pass', 'Pass', 'Pass')
    alerts = {i: ai.ai_bid_explained(w, hand(south if w == 'South' else north), _replay(auction, i))[1]
              for i, (w, c) in enumerate(auction.calls) if c == 'X'}
    shown = ai.shown_lengths(list(auction.calls), alerts)
    lead = ai.ai_play('North', hand(north), [], None, [], visible={}, history=[], shown=shown)
    assert lead.suit == 'D', lead


def test_a_lead_directing_doubler_never_bids_again():
    """The user's rule, 2026-10-28: the double is made because bidding is too
    dangerous, so the doubler passes whatever partner does next (it used to
    bid 3♦ and 4♦ here, reading partner's 3♣ and 3♦ as support)."""
    south = 'AS KS 7S 8H 4H KD QD JD 10D 9D 7D 9C 6C'
    calls = ('Pass', 'Pass', 'Pass', '2C', 'Pass', '2D', 'X')
    for more in (('2NT', '3C', 'Pass'), ('2H', '3D', '3H'), ('2NT', '3S', 'Pass')):
        call, why = bid(south, *calls, *more)
        assert call == 'Pass' and 'for the lead' in why, (more, call, why)


def _replay(auction, n):
    out = AuctionState(dealer=auction.dealer, vulnerability=auction.vulnerability)
    for w, c in auction.calls[:n]:
        out.apply_call(w, c)
    return out


def test_advancers_2nt_is_the_limit_raise_when_the_cuebid_passes_three():
    """The user's call, 2026-10-28 (Challenge deal 276): over 1♦ (2♣) 2♦ a
    3♦ cuebid forces 3NT or 4♣, so 2NT is the limit raise or better and
    partner can sign off in 3♣; the cuebid only asks for a stopper."""
    east = 'AS JS 8S 4S JH 4H 2H AD 8D 6D QC 6C 3C'
    call, why = bid(east, '1D', '2C', '2D', dealer='South')
    assert call == '2NT' and 'Limit raise or better' in why, (call, why)
    west = 'AH 7H 6H 3H 10D 9D 5D AC KC 10C 9C 8C 5C'
    call, _ = bid(west, '1D', '2C', '2D', '2NT', 'Pass', dealer='South')
    assert call == '3C', call
    call, _ = bid(east, '1D', '2C', '2D', '2NT', 'Pass', '3C', 'Pass', dealer='South')
    assert call == 'Pass', call
    # 13+ HCP and no diamond stopper: the cuebid asks for one.
    asker = 'AS KS 8S 4S KH QH 2H 8D 6D 4D QC 6C 3C'
    call, why = bid(asker, '1D', '2C', '2D', dealer='South')
    assert call == '3D' and 'stopper' in why, (call, why)
    call, _ = bid(west, '1D', '2C', '2D', '3D', 'Pass', dealer='South')
    assert call == '4C', call
    call, _ = bid(asker, '1D', '2C', '2D', '3D', 'Pass', '4C', 'Pass', dealer='South')
    assert call == 'Pass', call


def test_runouts_after_1nt_is_doubled():
    """The user's runouts over a penalty double of 1NT (2026-10-28, training
    board 25, where the 1NT opener bid Stayman after 1NT-(X)-Pass-(Pass))."""
    opener = 'AS KS 4S QH JH 3H KD 9D 4D 2D AC 7C 3C'                    # 16, 3-3-4-3
    call, _ = bid(opener, '1NT', 'X', 'Pass', 'Pass')
    assert call == 'Pass', call
    # Opener may pull a pass with a five-card suit.
    five = 'AS KS 4S QH JH 3H KD 9D 4D 2D 8D AC 3C'
    call, why = bid(five, '1NT', 'X', 'Pass', 'Pass')
    assert call == '2D' and '5+' in why, (call, why)
    # Responder: XX with one long suit, 2C/2D/2H two-suiters, Pass otherwise.
    call, why = bid('7S 3S QH 10H 8H 7H 2H 9D 6D 5D 9C 5C 3C', '1NT', 'X')
    assert call == 'XX' and 'Runout' in why, (call, why)
    call, why = bid('7S 3S QH 10H 8H 7H 9D 6D 5D 2D 9C 5C 3C', '1NT', 'X')
    assert call == '2D' and 'Runout' in why, (call, why)
    call, _ = bid('7S 3S 2S 10H 8H 7H 9D 6D 5D 2D QC 5C 3C', '1NT', 'X')
    assert call == 'Pass', call
    call, _ = bid('AS KS 3S QH 10H 8H 7H 2H 9D 6D 5D 5C 3C', '1NT', 'X')
    assert call == 'Pass', call                                       # 9 HCP: willing
    # 5 HCP: we have half the deck, so even a two-suiter stays in (RUNOUT_MAX).
    call, why = bid('7S 3S KH 10H 8H 7H 9D 6D 5D QD 9C 5C 3C', '1NT', 'X')
    assert call == 'Pass' and '5+ HCP' in why, (call, why)
    # Opener answers: XX forces 2C; 2D is passed with a fit, else relayed.
    call, _ = bid(opener, '1NT', 'X', 'XX', 'Pass')
    assert call == '2C', call
    call, _ = bid(opener, '1NT', 'X', '2D', 'Pass')
    assert call == 'Pass', call
    call, why = bid('AS KS 4S QH JH 3H 2H KD 9D 4D AC 7C 3C', '1NT', 'X', '2D', 'Pass')
    assert call == '2H' and 'Pass or correct' in why, (call, why)
    # Responder passes or corrects.
    call, _ = bid('7S 3S QH 10H 8H 7H 2H 9D 6D 5D 9C 5C 3C', '1NT', 'X', 'XX', 'Pass', '2C', 'Pass')
    assert call == '2H', call
    call, _ = bid('QS 10S 8S 7S 3S 9D 6D 5D 2D 9C 5C 3C 2H', '1NT', 'X', '2D', 'Pass', '2H', 'Pass')
    assert call == '2S', call
    call, _ = bid('QS 10S 8S 7S 3S 9D 6D 5D 2D 9C 5C 3C 2H',
                  '1NT', 'X', '2D', 'Pass', '2H', 'Pass', '2S', 'Pass')
    assert call == 'Pass', call


def test_the_notrump_bidder_never_uses_stayman_or_transfers():
    """The user, 2026-10-28: the 1NT bidder never has Stayman or transfers;
    they belong to responder. Robots alone and with a random human seat."""
    random.seed(2028)
    alerts = ('Stayman', 'Transfer', 'Texas', 'Gerber', 'Minor Stayman')
    for index in range(400):
        hands = deal()
        auction = AuctionState(dealer=PLAYERS[index % 4], vulnerability='None')
        rnd = random.Random(index)
        nt_by = None
        while not auction.is_complete and len(auction.calls) < 60:
            who = auction.current_player()
            if who == 'East' and index % 2 and rnd.random() < 0.5:
                call = rnd.choice(['Pass', 'X'] if 'X' in auction.legal_calls()
                                  else ['Pass'])
                why = ''
            else:
                call, why = ai.ai_bid_explained(who, hands[who], auction)
            bids = [c for _, c in auction.calls if c not in ('Pass', 'X', 'XX')]
            if nt_by is None and bids == [] and call in ('1NT', '2NT'):
                nt_by = who
            if who == nt_by and call not in ('1NT', '2NT'):
                assert not any(a in why for a in alerts), (auction.calls, call, why)
            auction.apply_call(who, call)


def test_new_minor_forcing_answers_low_and_finds_the_six_two_fit():
    """The user's calls, 2026-10-28 (Bidding training): opener answers new
    minor forcing at the two level whatever the strength, and responder with
    six of the major plays the 6-2 fit rather than pass opener's 2♥."""
    opener = 'JS 5S 4S 8H 7H 3H AD KD 10D 8D KC QC 9C'               # 13 HCP, 3 ♥
    call, why = bid(opener, '1D', 'Pass', '1H', 'Pass', '1NT', 'Pass', '2C', 'Pass')
    assert call == '2H' and why == '3 ♥.', (call, why)
    north = 'KS 10S 8S 6S 5S 4S 9H 8H QD QC 9C 8C 4C'
    call, why = bid(north, 'Pass', '1D', 'Pass', '1S', 'Pass', '1NT', 'Pass', '2C', 'Pass',
                    '2H', 'Pass', dealer='East')
    assert call == '2S' and '6+' in why, (call, why)


def test_checkback_over_openers_2nt_rebid():
    """The user's call, 2026-10-28: over 1♦ 1♥ 2NT, 3♣ asks for three-card
    support or the other major before choosing game."""
    south = '5S 4S 3S 2S 10H 9H 8H 7H 4H 9D KC QC 6C'
    call, why = bid(south, '1D', 'Pass', '1H', 'Pass', '2NT', 'Pass')
    assert call == '3C' and 'Checkback' in why, (call, why)
    north = 'AS KS AH JH 3H AD QD 8D 2D 7C 5C 3C 2C'
    call, _ = bid(north, '1D', 'Pass', '1H', 'Pass', '2NT', 'Pass', '3C', 'Pass')
    assert call == '3H', call
    call, _ = bid(south, '1D', 'Pass', '1H', 'Pass', '2NT', 'Pass', '3C', 'Pass', '3H', 'Pass')
    assert call == '4H', call


def test_cuebid_raise_of_a_minor_needs_length():
    """The user's rule, 2026-10-30 (Challenge board, Pass 1♦ (1♥) 2♥ on
    ♦832): a cuebid raise of 1♦ needs 4+ diamonds and of 1♣ 5+ clubs, since
    a minor opening can be short. Without, responder bids as if there were no
    fit, and raises only with nothing else to bid."""
    call, _ = bid('KS QS JH 9H 8H 4H 8D 3D 2D KC QC 6C 4C', 'Pass', '1D', '1H', dealer='West')
    assert call == '2NT', call
    call, _ = bid('KS QS 9S JH 8H 4H 8D 3D 2D KC QC 6C 4C', 'Pass', '1D', '1H', dealer='West')
    assert call == '2D', call
    call, why = bid('KS QS 9S 8H 4H 8D 3D 2D KD QC 6C 4C 2C', 'Pass', '1D', '1H', dealer='West')
    assert call == '2H' and why.startswith('Cuebid: 4+'), (call, why)
    call, _ = bid('KS QS 9S 8H 4H 8D 3D KD AC QC 6C 4C 7H', 'Pass', '1C', '1H', dealer='West')
    assert call != '2H', call
    call, why = bid('KS QS 9S 8H 4H 8D 3D KD AC QC 6C 4C 2C', 'Pass', '1C', '1H', dealer='West')
    assert call == '2H' and why.startswith('Cuebid: 5+'), (call, why)


def test_cuebidder_bids_five_of_partners_minor_with_a_singleton():
    """The user's board, 2026-12-01: 1♦ (2♣) P (2♦) P (3♣) P, East ♠Q ♥QT
    ♦KQJ874 ♣AKT6 (19 JP) passed: its 3NT met the no-3NT-with-a-singleton
    guard, which passed partner's 3♣. 5♣ makes 12 tricks. CUE_MINOR_GAME
    bids five; without a singleton the 3NT stays."""
    east = 'QS QH 10H KD QD JD 8D 7D 4D AC KC 10C 6C'
    calls = ('1D', '2C', 'Pass', '2D', 'Pass', '3C', 'Pass')
    call, why = bid(east, *calls, dealer='South')
    assert call == '5C', (call, why)
    old, gib.CUE_MINOR_GAME = gib.CUE_MINOR_GAME, None
    try:
        call, _ = bid(east, *calls, dealer='South')
        assert call == 'Pass', call
    finally:
        gib.CUE_MINOR_GAME = old
    call, _ = bid('QS 9S QH 10H KD QD JD 8D 7D AC KC 10C 6C', *calls, dealer='South')
    assert call == '3NT', call


def test_preemptive_jump_raise_of_a_minor_needs_five():
    """The user's rule, 2026-11-17 (P 1♣ (1♥) 3♣ on ♠A5 ♥94 ♦JT942 ♣A642):
    a 1♣ opener may hold three, so the pre-emptive jump raise of a minor over
    an overcall or a double needs 5+ trumps. Four still do in a major."""
    hand = 'AS 5S 9H 4H JD 10D 9D 4D 2D AC 6C 4C 2C'
    call, why = bid(hand, 'Pass', '1C', '1H', dealer='South')
    assert call == '2C', (call, why)
    call, why = bid('AS 5S 9H 4H JD 10D 9D 4D AC 6C 4C 3C 2C', 'Pass', '1C', '1H', dealer='South')
    assert call == '3C' and why.startswith('5+'), (call, why)
    call, why = bid(hand, 'Pass', '1C', 'X', dealer='South')
    assert call != '3C', (call, why)
    call, why = bid('AS 5S 9S 4S JH 10H 4H 2H 9D 2D 6C 4C 2C', 'Pass', '1H', '1S', dealer='South')
    assert call == '3H' and why.startswith('4+'), (call, why)


def test_light_response_with_a_singleton_in_openers_minor():
    """The user's call, 2026-10-28: 5 HCP and a singleton diamond respond
    rather than leave partner in 1♦; with three diamonds it still passes."""
    call, why = bid('5S 4S 3S 2S 10H 9H 8H 7H 4H 9D KC QC 6C', '1D', 'Pass')
    assert call == '1H' and 'short' in why, (call, why)
    call, _ = bid('5S 4S 3S 2S 10H 9H 8H 7H 9D 8D 4D KC QC', '1D', 'Pass')
    assert call == 'Pass', call


def test_a_preemptor_does_not_bid_again_unless_partner_asks():
    """The user's rule, 2026-10-28 (training deal 270): after a weak two the
    pre-emptor passes unless partner's call is the last one and asks for an
    answer. Before, North bid 3NT over West's 3♦ cuebid. The penalty double
    is kept, by the user's choice."""
    north = hand('8S JH 6H 4H 3H KD QD 10D 6D 4D 3D JC 10C')
    cue = {4: 'Cuebid: 3+ ♥, 10+ HCP. Artificial.'}

    def north_bids(*calls):
        return ai.ai_bid_explained('North', north, after(*calls, dealer='West'), cue)

    assert north_bids('Pass', '2D', '2H', '2S', '3D') == ('Pass', ai.PREEMPTED)
    # Had West passed, North must answer partner's new suit.
    assert north_bids('Pass', '2D', '2H', '2S', 'Pass')[0] == '3D'
    # Partner's raise is to play.
    assert north_bids('Pass', '2D', '2H', '3D', '3H') == ('Pass', ai.PREEMPTED)
    # Four trumps behind declarer: the penalty double stands.
    call, why = north_bids('Pass', '2D', '2H', '2S', '3D', 'Pass', '4H', 'Pass', 'Pass')
    assert call == 'X' and why.startswith('Penalty'), (call, why)


def test_double_then_a_new_suit_shows_18():
    """The user's call, 2026-10-28 (Bidding training): 1♥ P P X 2♥ P P 2♠
    is too strong to overcall, 18+ HCP and 5+ spades, not an overcall; a
    doubler without 18 passes, and advancer raises on three."""
    south = 'AS KS JS 7S 2S AH 8H QD JD AC KC 10C 8C'
    call, why = bid(south, '1H', 'Pass', 'Pass', 'X', '2H', 'Pass', 'Pass', dealer='West')
    assert call == '2S' and '18+ HCP' in why, (call, why)
    weaker = 'AS QS JS 7S 2S 8H KD JD 3D KC 10C 8C 2C'
    call, _ = bid(weaker, '1H', 'Pass', 'Pass', 'X', '2H', 'Pass', 'Pass', dealer='West')
    assert call == 'Pass', call
    north = 'QS 6S 5S 10H 9H KD 9D 8D 7D QC 9C 6C 5C'
    call, why = bid(north, '1H', 'Pass', 'Pass', 'X', '2H', 'Pass', 'Pass', '2S', 'Pass',
                    dealer='West')
    assert call in ('3S', '4S') and '3+' in why, (call, why)


def test_double_then_a_long_suit_at_the_three_level():
    """The user's deal, 2026-11-06: 2♦ X P 2♠ P, and North passed a 20-count
    with seven hearts. With 6+ cards the doubler's suit goes to the three
    level, and the alert says six; with five it stays a pass."""
    north = 'KS 6S 4S AH KH JH 10H 7H 4H 2H KD QD AC'
    call, why = bid(north, '2D', 'X', 'Pass', '2S', 'Pass', dealer='West')
    assert call == '3H' and why.startswith('6+ ♥, 18+ HCP'), (call, why)
    five = 'KS 6S 4S AH KH JH 10H 7H KD QD AC 3C 2C'
    call, _ = bid(five, '2D', 'X', 'Pass', '2S', 'Pass', dealer='West')
    assert call != '3H', call


def test_a_takeout_doubler_answers_partners_cuebid():
    # The cuebid forces an answer; passing it left us in their suit (review
    # of the combined bidding PR, 2026-10-29). Main bid 2S here.
    doubler = 'AS QS 7S 2S KH 9H 7H 2H 4D AC 9C 7C 3C'
    for opening in ('1C', '1D'):
        call, _ = bid(doubler, opening, 'X', 'Pass', f"2{opening[1]}", 'Pass')
        assert call in ('2H', '2S'), (opening, call)
    # Without the cuebid, a new suit still needs 18+.
    call, _ = bid('AS QS 7S 3H 2H KD QD 4D 2D AC 9C 7C 3C', '1H', 'X', '2H', 'Pass', 'Pass')
    assert call == 'Pass', call


def test_runouts_end_when_they_run_first():
    # 1NT (X) P (2H) P P: responder's pass of the double was "willing to
    # play", not a runout, so the usual competition decides. Main bid 2S.
    call, _ = bid('AS KS 9S 8S 7S 6S 4H 2H QD 4D 2D 7C 3C',
                  '1NT', 'X', 'Pass', '2H', 'Pass', 'Pass')
    assert call == '2S', call


def test_light_response_bids_up_the_line():
    # Four of each major, short in opener's diamonds: 1H, as with 7+.
    call, why = bid('KS 7S 5S 4S QH 9H 8H 4H 3D 9C 7C 6C 2C', '1D', 'Pass')
    assert call == '1H' and 'short' in why, (call, why)


def test_checkback_continuation_needs_a_one_level_major():
    # 1D 2C 2NT 3C 4C: 3C showed clubs, not checkback, so responder's
    # checkback continuation (3NT, illegal over 4C) must not answer.
    gib.ILLEGAL.clear()
    auction = after('1D', 'Pass', '2C', 'Pass', '2NT', 'Pass', '3C', 'Pass', '4C', 'Pass')
    gib.gib_bid(auction.current_player(), hand('KS 9S 4S 3S 2H KD 4D AC KC QC 9C 7C 3C'), auction)
    assert not gib.ILLEGAL, gib.ILLEGAL


# ── Championship study (2026-10-29) ───────────────────────────────────────────

def test_balancing_lowers_the_floor_not_the_ceiling():
    # 1♦ P P: a five-card suit reopens 4 HCP lighter, and a 17 count still
    # overcalls (the review found it passing when the top dropped too).
    call, why = bid('AS KS JS 5S 4S KH QH 3H 7D 6D 3D AC 2C', '1D', 'Pass', 'Pass')
    assert call == '1S' and 'Balancing' in why
    call, why = bid('9S 4S 3S 6H 2H AD KD 7D 6D 5D JC 6C 2C', '1H', 'Pass', 'Pass')
    assert call == '2D' and 'Balancing' in why
    # Not in the direct seat: 8 HCP there passes.
    assert bid('9S 4S 3S 6H 2H AD KD 7D 6D 5D JC 6C 2C', '1H')[0] == 'Pass'


def test_balancing_over_a_weak_two_needs_six_cards():
    # 2♦ P P (the user's deals, 2026-11-03): QJT742 AT 92 T75 balances 2♠
    # on 7 HCP; AKQJ K4 42 96432 no longer balances 3♣ on five poor clubs.
    call, why = bid('QS JS 10S 7S 4S 2S AH 10H 9D 2D 10C 7C 5C', '2D', 'Pass', 'Pass')
    assert (call, why) == ('2S', '5+ ♠ (6+ under 10 HCP), 7-17 HCP. Balancing.')
    assert bid('AS KS QS JS KH 4H 4D 2D 9C 6C 4C 3C 2C', '2D', 'Pass', 'Pass')[0] == 'Pass'
    # A five-card suit at the two level still needs the plain 10 HCP.
    assert bid('QS JS 10S 7S 4S AH 10H 3H 9D 2D 10C 7C 5C', '2D', 'Pass', 'Pass')[0] == 'Pass'
    # Not in the direct seat: 7 HCP there passes.
    assert bid('QS JS 10S 7S 4S 2S AH 10H 9D 2D 10C 7C 5C', '2D')[0] == 'Pass'


def test_three_level_overcall_after_their_1nt_needs_six_cards():
    # 1NT P 2NT P 3♣ P P (the user's deal, 2026-11-13): AK Q64 K9842 965 no
    # longer bids 3♦ on five poor diamonds, and does not double instead.
    auction = ('1NT', 'Pass', '2NT', 'Pass', '3C', 'Pass', 'Pass')
    assert bid('AS KS QH 6H 4H KD 9D 8D 4D 2D 9C 6C 5C', *auction) == ('Pass', 'No action.')
    # Six diamonds still compete, and say so.
    assert bid('AS KS QH 6H KD 9D 8D 4D 3D 2D 9C 6C 5C', *auction) == \
        ('3D', '6+ ♦, 12-17 HCP. Overcall.')
    # Over a weak two, five cards still overcall at the three level.
    assert bid('AS 4S QH 6H 4H AD KD 8D 4D 2D 9C 6C 5C', '2S')[0] == '3D'


def test_lott_total_competes_one_level_more_with_values_only():
    # 1♠ 2♥ 3♠: nine hearts, a singleton spade, their eight-card fit: 4♥ with
    # 6 HCP, but never with 3 (the user's call after review).
    assert bid('4S KH QH 8H 2H JD 9D 7D 6D 5D 8C 6C 2C', '1S', '2H', '3S')[0] == '4H'
    assert bid('4S QH 10H 8H 2H JD 9D 7D 6D 5D 8C 6C 2C', '1S', '2H', '3S')[0] == 'Pass'


def test_forced_continuation_reads_partners_call():
    # 1♦ 1♠ P 1NT 2♦ P P: partner's 1♠ is natural, so my own 1NT forces
    # nothing and four clubs stay silent (it used to bid 3♣).
    assert bid('8S 4S KH 9H 3H QD 10D 4D 3D KC 8C 6C 2C',
               '1D', '1S', 'Pass', '1NT', '2D', 'Pass', 'Pass')[0] == 'Pass'


def test_takeout_doubler_answers_partners_cuebid():
    # 1♥ X P 2♥ P: forcing, never passed (the user's call, 2026-10-29).
    call, why = bid('AS QS 3S AH KH JH 4H KD QD 3D QC 3C 2C',
                    '1H', 'X', 'Pass', '2H', 'Pass')
    assert call == '3NT' and 'cuebid' in why
    assert bid('AS QS 3S KS 4H 2H KD QD 3D 9D QC 3C 2C',
               '1H', 'X', 'Pass', '2H', 'Pass')[0] == '2S'
    call, why = bid('AS QS 3S 5S 4H 2H KD QD 3D 9D QC 3C 2C',
                    '1D', 'X', 'Pass', '2D', 'Pass')
    assert call == '2S' and why.startswith('4+')


# ── Bidding meanings, the user's training deals of 2026-11-01 ────────────────

def test_no_takeout_double_after_a_super_accept():
    # 1NT P 2♦ P 3♥: a super accept is no place for a takeout double (4♥
    # made, -420); over the plain 2♥ completion it stays.
    north = 'KS 9S 5S 3S 4H AD QD 5D 2D KC JC 5C 2C'
    assert bid(north, '1NT', 'Pass', '2D', 'Pass', '3H', dealer='West')[0] == 'Pass'
    assert bid(north, '1NT', 'Pass', '2D', 'Pass', '2H', dealer='West')[0] == 'X'


def test_responder_raises_openers_minor_after_1nt():
    # 1♠ P 1NT P 2♦ P: 3♦ is natural and invitational, 10-11 HCP, 4+
    # diamonds (it went 2NT, -100); opener declines on a minimum.
    call, why = bid('AS JH 10H 9H 4H KD JD 8D 6D 3D JC 10C 9C',
                    '1S', 'Pass', '1NT', 'Pass', '2D', 'Pass')
    assert call == '3D' and why.startswith('4+')
    assert bid('KS QS 9S 4S 3S KH 8H AD 7D 4D 2D 7C 5C',
               '1S', 'Pass', '1NT', 'Pass', '2D', 'Pass', '3D', 'Pass')[0] == 'Pass'
    # Clubs need five: 2♣ is often a three-card suit.
    assert bid('AS JH 10H 9H 4H KD JD 8D 6D JC 10C 9C 3C',
               '1S', 'Pass', '1NT', 'Pass', '2C', 'Pass')[0] == '2NT'


def test_double_of_their_stayman_asks_for_a_lead():
    # P 1♠ 1NT P 2♣: their Stayman, systems on. 18 HCP rebids the spades
    # (the double read as 18+, partner doubled 2♥ on ♥T8732, -670).
    assert bid('KS QS JS 9S 6S 4S 4H AD KD 7D KC QC 10C',
               'Pass', '1S', '1NT', 'Pass', '2C', dealer='West')[0] == '2S'
    call, why = bid('KS QS JS 9S 6S 4H AD 7D KC QC JC 10C 9C',
                    'Pass', '1S', '1NT', 'Pass', '2C', dealer='West')
    assert call == 'X' and why.startswith('Lead-directing')


def test_delayed_two_of_their_minor_is_natural():
    # 1♣ P 1♦ P 1♥: having passed 1♣, 2♣ is clubs, not Michaels.
    call, why = bid('6S 2S 9H 8H 5H AD 2D AC QC JC 7C 6C 3C',
                    '1C', 'Pass', '1D', 'Pass', '1H', dealer='East')
    assert call == '2C' and 'Natural' in why
    assert bid('6S 2S 9H 8H 5H 9D 2D AC QC JC 7C 6C 3C',
               '1C', 'Pass', '1D', 'Pass', '1H', dealer='East')[0] == 'Pass'
    # Partner doesn't pick a major from a two-suiter that wasn't shown.
    call, why = bid('QS JS 10S 9S 4H 3H 2H QD 10D 8D 5D 3D 4C',
                    '1C', 'Pass', '1D', 'Pass', '1H', '2C', '2H', dealer='East')
    assert call == 'Pass' and 'two suits' not in why
    # The immediate cue bid is still Michaels: four spades and a singleton
    # are game on TWO_SUITER_FIT_GAME_MAJOR (10 + 3 + 3 = 16).
    assert bid('QS JS 10S 9S 4H 3H 2H QD 10D 8D 5D 3D 4C',
               '1C', '2C', 'Pass', dealer='East')[0] == '4S'


def _vul_bid(cards: str, vul: str, *calls: str, dealer: str = 'North') -> tuple:
    auction = AuctionState(dealer=dealer, vulnerability=vul)
    for call in calls:
        auction.apply_call(auction.current_player(), call)
    return ai.ai_bid_explained(auction.current_player(), hand(cards), auction)


def test_partners_raise_of_my_suit_is_not_partners_suit():
    """The user's boards, 2026-11-01. The fallback read partner's raise of
    the suit I bid first as partner's own suit and raised it again, alerting
    "3+ support, agreeing the suit": P 1♦ (1♠) 2♣ (2♠) 3♣ P 4♣ (training
    deal 43). With the opponents silent since the raise, only game is worth
    bidding."""
    east = 'KS QS 3S 9H 8H 3H 9D AC JC 8C 5C 4C 3C'
    call, why = bid(east, 'Pass', '1D', '1S', '2C', '2S', '3C', 'Pass', dealer='South')
    assert call == 'Pass' and 'agreeing' not in why, (call, why)


def test_a_weak_jump_overcaller_does_not_bid_again():
    """The user's boards, 2026-11-01: a weak jump overcall is a pre-empt.
    1♣ (2♦) X P 2♥ P P (3♦) P P: West does not go on to 4♦ (training deal
    118); 1♦ (2♠) X (3♠) P: North does not go on to 4♠ (deal 121)."""
    west = 'AS 8S 6S 9H 8H 7H 5H AD JD 8D 7D 4D 2D'
    call, why = bid(west, '1C', '2D', 'X', 'Pass', '2H', 'Pass', 'Pass', '3D', 'Pass',
                    dealer='South')
    assert (call, why) == ('Pass', ai.PREEMPTED), (call, why)
    north = 'AS 10S 7S 6S 5S 4S KH 10H 6H 2H 10D 9D QC'
    call, why = bid(north, '1D', '2S', 'X', '3S', 'Pass', dealer='West')
    assert (call, why) == ('Pass', ai.PREEMPTED), (call, why)
    # Before partner's raise the jump overcaller bids as before.
    assert gib.weak_jump_overcall('North', after('1D', '2S', 'Pass', '3D', dealer='West').calls) == 1
    # Their double of partner's cuebid leaves the question standing.
    call, _ = bid(north, '1D', '2S', 'Pass', '3D', 'X', dealer='West')
    assert call != 'Pass', call
    assert gib.weak_jump_overcall('North', after('1D', '2S', dealer='West').calls) == 1
    # A simple overcall, and a jump in the pass-out seat, are not pre-empts.
    assert gib.weak_jump_overcall('North', after('1D', '1S', dealer='West').calls) is None
    assert gib.weak_jump_overcall('South', after('1D', 'Pass', 'Pass', '2S',
                                                 dealer='West').calls) is None
    # Straight over a third-seat opening, P P 1♣ (2♥), is a pre-empt too: the
    # jump is the fourth call, but not a fourth-seat opening (review, 2026-11-02).
    west = '5S KH QH JH 10H 9H 6H QD 7D 6D 8C 6C 5C'
    call, why = bid(west, 'Pass', 'Pass', '1C', '2H', 'Pass', '3H', '3S', dealer='North')
    assert (call, why) == ('Pass', ai.PREEMPTED), (call, why)


def test_jam_over_partners_weak_jump_overcall_when_not_vulnerable():
    """The user's board, 2026-11-01: 1♦ (2♠) X with four spades: 4♠ to jam
    the auction on the ten-card fit when we are not vulnerable (the user's
    pick, 2026-11-02), else 3♠."""
    south = 'KS 9S 3S 2S 8H 5H 6D 3D KC 10C 8C 6C 5C'
    call, why = _vul_bid(south, 'E/W', '1D', '2S', 'X', dealer='West')
    assert call == '4S' and why.startswith('Game in'), (call, why)
    assert _vul_bid(south, 'None', '1D', '2S', 'X', dealer='West')[0] == '4S'
    call, _ = _vul_bid(south, 'N/S', '1D', '2S', 'X', dealer='West')
    assert call == '3S', call


def test_no_limit_raise_over_partners_weak_jump_overcall():
    """The user's board, 2026-12-01: 1♠ (3♥) P with ♠A54 ♥A84 ♦Q5 ♣QJ954
    cue-bid 3♠ as a limit raise and 4♥ went down. Over a pre-empt the
    advancer places the contract (WJO_PLACE): pass here, game on 14+ JP."""
    north = 'AS 5S 4S AH 8H 4H QD 5D QC JC 9C 5C 4C'
    assert bid(north, '1S', '3H', 'Pass', dealer='East')[0] == 'Pass'
    big = 'AS 5S 4S AH 8H 4H KD QD AC KC QC 5C 4C'
    assert bid(big, '1S', '3H', 'Pass', dealer='East')[0] == '4H'
    # A two-level jump: a pre-emptive raise to three, not a 3♣ cuebid.
    assert bid(north.replace('QC JC 9C 5C 4C', 'QC JC 9C 5C 4D'), '1C', '2H', 'Pass',
               dealer='East')[0] == '3H'


def test_2nt_over_their_overcall_is_natural_not_jacoby():
    # P 1♥ (1♠) 2NT P: 2NT showed 11-12 and a spade stopper, so five hearts
    # have no fit and no game force (user's item 20: 4♥ went one down, 3NT
    # made). Uncontested, 1♥ P 2NT is still Jacoby.
    north = '9S AH JH 6H 5H 3H AD QD 8D 6D AC 9C 3C'
    assert bid(north, 'Pass', '1H', '1S', '2NT', 'Pass', dealer='West')[0] != '4H'
    assert bid(north, '1H', 'Pass', '2NT', 'Pass')[0] == '3S'


def test_advancer_names_a_long_suit_with_a_jump():
    # (1♣) 1♦ (1♠): ♠KT95 ♥QT975432 ♦7, 5 HCP, passed twice (user's item 6).
    # Eight hearts bid game; seven jump one level.
    call, why = bid('KS 10S 9S 5S QH 10H 9H 7H 5H 4H 3H 2H 7D', '1C', '1D', '1S', dealer='South')
    assert call == '4H' and why.startswith('8+')     # LONG_GAME's alert
    assert bid('KS 10S 9S 5S QH 10H 9H 7H 5H 4H 3H 7D 2D', '1C', '1D', '1S', dealer='South')[0] == '3H'
    # Too weak (3 HCP): pass, as before.
    assert bid('JS 10S 9S 5S QH 10H 9H 7H 5H 4H 3H 7D 2D', '1C', '1D', '1S', dealer='South')[0] == 'Pass'


def test_advancer_names_a_long_suit_with_values_at_the_three_level():
    # The user's board, 2026-11-09 (challenge deal 160): (1♠) 2♥ (P) with
    # ♠Q8 ♥A9 ♦— ♣AJ9875432, 11 HCP, passed three times (LONG_ADVANCE stops
    # at 9 HCP, a plain new suit needs the two level). Clubs by West make 11
    # tricks. Nine clubs bid game (LONG_GAME); eight bid 3♣ (LONG_ADVANCE_STRONG).
    call, why = bid('QS 8S AH 9H AC JC 9C 8C 7C 5C 4C 3C 2C', '1S', '2H', 'Pass', dealer='North')
    assert call == '5C' and why.startswith('9+'), (call, why)
    call, why = bid('QS 8S 7S AH 9H AC JC 9C 8C 7C 5C 4C 3C', '1S', '2H', 'Pass', dealer='North')
    assert call == '3C' and why.startswith('7+'), (call, why)
    # Six clubs: no change.
    assert bid('QS 8S 7S AH 9H 3D 2D AC JC 9C 8C 7C 5C', '1S', '2H', 'Pass',
               dealer='North')[0] == 'Pass'


def test_eight_card_major_opens_game():
    # The user's challenge deal 51, 2026-11-09: North ♠5 ♥AKQJT9764 ♦J4 ♣3
    # opened 1♥ and rebid 2♥. LONG_GAME: it opens 4♥.
    call, why = bid('5S AH KH QH JH 10H 9H 7H 6H 4H JD 4D 3C', dealer='North')
    assert call == '4H' and why.startswith('8+'), (call, why)


def test_eight_card_major_blasts_game_over_their_opening():
    # The user's board, 2026-11-03: 1♣ by South, West ♠AKJ86542 ♥4 ♦K95 ♣6
    # overcalled 1♠ and bid 2♠, 3♠, 4♠ in turn. Game at once (BLAST_GAME).
    west = 'AS KS JS 8S 6S 5S 4S 2S 4H KD 9D 5D 6C'
    call, why = bid(west, '1C', dealer='South')
    assert call == '4S' and why.startswith('8+'), (call, why)
    # Seven spades: the old overcall.
    assert bid('AS KS JS 8S 6S 5S 4S 3H 4H KD 9D 5D 6C', '1C', dealer='South')[0] != '4S'


def test_reverse_over_their_overcall_and_the_club_raise():
    # The same board: 1♣ (1♠) 1NT (P) with ♠— ♥AKQT2 ♦43 ♣AKQT95 passed,
    # and 2♥ had no meaning. With REVERSE_CONTESTED it is a reverse, North
    # raises clubs with four, and South bids the club game.
    south = 'AH KH QH 10H 2H 4D 3D AC KC QC 10C 9C 5C'
    north = 'QS 10S 3S 9H 5H AD QD JD 2D JC 8C 4C 2C'
    saved = gib.REVERSE_CONTESTED, gib.REVERSE_Z_LEN
    try:
        for z_len in (4, 5):
            gib.REVERSE_CONTESTED, gib.REVERSE_Z_LEN = True, z_len
            call, why = bid(south, '1C', '1S', '1NT', 'Pass', dealer='South')
            assert call == '2H' and 'Reverse' in why, (call, why)
            call, why = bid(north, '1C', '1S', '1NT', 'Pass', '2H', '2S', dealer='South')
            assert call == '3C' and why.startswith('4+'), (call, why)
            assert bid(south, '1C', '1S', '1NT', 'Pass', '2H', '2S', '3C', 'Pass',
                       dealer='South')[0] == '5C'
        gib.REVERSE_CONTESTED = False
        assert bid(south, '1C', '1S', '1NT', 'Pass', dealer='South')[0] == 'Pass'
    finally:
        gib.REVERSE_CONTESTED, gib.REVERSE_Z_LEN = saved


def test_overcaller_answers_2nt_asking_for_the_minor():
    """The user's deal, 2026-11-03: P P 1NT 2♥ P 2NT P. 2♥ showed hearts and
    a 4+ minor, 2NT asked which (its alert says so), and North passed: two
    down in 2NT with nine clubs. North bids 3♣."""
    north = 'KS JH 10H 8H 7H 2H 10D 5D 2D AC QC JC 9C'
    calls = ('Pass', 'Pass', '1NT', '2H', 'Pass', '2NT', 'Pass')
    call, why = bid(north, *calls, dealer='East')
    assert call == '3C' and why.startswith('4+'), (call, why)
    # The asker passes the answer.
    south = 'JS 7S 6S 3S 2S 3H AD QD JD 4D 10C 5C 3C'
    assert bid(south, *calls, '3C', 'Pass', dealer='East')[0] == 'Pass'
    # Spades and diamonds: 3♦.
    spades = 'KS JS 8S 7S 2S 2H AD QD JD 9D 10C 5C 2C'
    assert bid(spades, 'Pass', 'Pass', '1NT', '2S', 'Pass', '2NT', 'Pass', dealer='East')[0] == '3D'
    # Once they have bid again (here a transfer, 2♠ over it), no answer.
    assert bid(spades, '1NT', 'Pass', '2H', '2S', 'Pass', '2NT', 'Pass', dealer='West')[0] != '3D'


def test_negative_double_over_their_two_major_after_1nt():
    """The user's system (2026-11-03): Lebensohl with negative doubles, so
    1NT (2♥) X shows 8+ HCP, not four hearts, and a pass denies values."""
    call, why = bid('KS 4S QH 7H 3H JD 8D 5D 2D QC 7C 6C 3C', '1NT', '2H', dealer='West')
    assert call == 'X' and why.startswith('Negative'), (call, why)
    # A five-card suit at 8-9 HCP still bids it, to play.
    assert bid('KS JS 8S 4S 2S 7H 3H KD 8D 5D 2D JC 6C', '1NT', '2H', dealer='West')[0] == '2S'
    # Opener: four of theirs passes for penalty; four spades bids them.
    assert bid('AS 5S KH JH 4H 3H AD QD 7D 4D KC 8C 5C', '1NT', '2H', 'X', 'Pass', dealer='West')[0] == 'Pass'
    assert bid('AS QS 5S 2S KH 8H 4H AD JD 7D KC 5C 2C', '1NT', '2H', 'X', 'Pass', dealer='West')[0] == '2S'
    # The overcaller answers the 2NT ask over the double too.
    north = 'KS JH 10H 8H 7H 2H 10D 5D 2D AC QC JC 9C'
    assert bid(north, '1NT', '2H', 'X', '2NT', 'Pass', dealer='West')[0] == '3C'


def test_negative_double_over_1nt_reaches_game_and_competes():
    # Review of PR #62 (2026-11-03): 10+ HCP doubled for want of a stopper,
    # then passed opener's 2♠ and 3♣ with 26 between the hands; and over
    # 1NT (2♥) X (3♥) both hands passed with four spades and 27 HCP.
    resp = 'QS 6S 3S 5H 4H KD QD 6D 5D AC JC 8C 2C'           # 12 HCP, no ♥ stopper
    assert bid(resp, '1NT', '2H')[0] == 'X'
    assert bid(resp, '1NT', '2H', 'X', 'Pass', '2S', 'Pass')[0] == '4S'
    assert bid(resp, '1NT', '2H', 'X', 'Pass', '3C', 'Pass')[0] == '5C'
    opener = 'AS KS 5S 4S KH 3H 2H AD 7D 4D QC 9C 3C'
    assert bid(opener, '1NT', '2H', 'X', '3H')[0] == '3S'
    assert bid(resp, '1NT', '2H', 'X', '3H', '3S', 'Pass')[0] == '4S'
    call, why = bid(resp, '1NT', '2H', 'X', '3H', 'Pass', 'Pass')
    assert call == 'X' and why.startswith('Penalty'), (call, why)
    assert bid(opener, '1NT', '2H', 'X', '3H', 'Pass', 'Pass', 'X', 'Pass')[0] == 'Pass'
    # Four of their suit: opener doubles their raise, and responder leaves it in.
    four = 'AS KS 5S AH KH 3H 2H QD 7D 4D QC 9C 3C'
    assert bid(four, '1NT', '2H', 'X', '3H')[0] == 'X'
    assert bid(resp, '1NT', '2H', 'X', '3H', 'X', 'Pass')[0] == 'Pass'
    # 8-9 HCP stays out.
    assert bid('QS 6S 3S 5H 4H KD 9D 6D 5D AC 9C 8C 2C',
               '1NT', '2H', 'X', '3H', 'Pass', 'Pass')[0] == 'Pass'


def test_reverser_bids_game_over_the_raise_of_its_major():
    # 1♣ (1♠) 1NT (P) 2♥ (P) 3♥ (P): 18 HCP 6-5 passed (review of PR #62).
    south = 'AH KH QH 10H 2H 4D 3D AC KC QC 10C 9C 5C'
    assert bid(south, '1C', '1S', '1NT', 'Pass', '2H', 'Pass', '3H', 'Pass',
               dealer='South')[0] == '4H'
    # A minimum 5-4 reverse stays in 3♥.
    assert bid('AH KH 9H 2H 4D 3D 2D 5S AC KC QC 9C 5C', '1C', '1S', '1NT', 'Pass', '2H',
               'Pass', '3H', 'Pass', dealer='South')[0] == 'Pass'


def test_six_five_michaels_invites_over_partners_choice():
    # "6-5, come alive" (the user, 2026-11-03): 1♦ 2♦ P 2♥ P, West
    # ♠KQ985 ♥AQ9543 ♦J ♣3 passed and game made. Now 3♥ invites, and East
    # with four hearts and 8 HCP accepts.
    west = 'KS QS 9S 8S 5S AH QH 9H 5H 4H 3H JD 3C'
    east = 'JS 10H 8H 7H 2H QD 8D AC KC JC 8C 5C 4C'
    call, why = bid(west, '1D', '2D', 'Pass', '2H', 'Pass', dealer='South')
    assert call == '3H' and 'Invites' in why, (call, why)
    call, why = bid(east, '1D', '2D', 'Pass', '2H', 'Pass', '3H', 'Pass', dealer='South')
    assert call == '4H', (call, why)
    # Over their double of partner's choice, pass: they pay a level lower.
    assert bid(west, '1D', '2D', 'Pass', '2H', 'X', dealer='South')[0] == 'Pass'
    # 5-5 still passes partner's choice below 17 HCP.
    assert bid('KS QS 9S 8S 5S AH QH 9H 5H 4H 7C JD 3C', '1D', '2D', 'Pass', '2H', 'Pass',
               dealer='South')[0] == 'Pass'


def test_partners_opening_suit_rebid_is_not_a_cuebid():
    # Pass (1♦) 2♦ P 2♠ P P 3♠ P 4♦ P: East's 3♠ was the cuebid; West's 4♦
    # rebids the suit West opened. East bid 4♠ on ♠86, -2,100 doubled.
    east = '8S 6S 8H 7H AD QD JD 7D 6D 4D QC JC 2C'
    call, why = bid(east, 'Pass', '1D', '2D', 'Pass', '2S', 'Pass', 'Pass', '3S', 'Pass',
                    '4D', 'Pass', dealer='South')
    assert call == 'Pass', (call, why)


def test_two_suiter_competes_to_the_level_of_the_fit():
    # Seed 7M deal 117: 1♥ 2♥ (Michaels) 3♥ 3♠ 4♥ with South ♠K9654 ♥Q ♦A3
    # ♣96543. North's free 3♠ promised length, so ten trumps: 4♠.
    south = 'KS 9S 6S 5S 4S QH AD 3D 9C 6C 5C 4C 3C'
    saved = ai.TWO_SUITER_FIT_COMPETE
    try:
        for on in (True, False):
            ai.TWO_SUITER_FIT_COMPETE = on
            call, why = bid(south, '1H', '2H', '3H', '3S', '4H', dealer='East')
            assert call == ('4S' if on else 'Pass'), (on, call, why)
    finally:
        ai.TWO_SUITER_FIT_COMPETE = saved


def test_no_part_score_penalty_double_after_a_strong_opening():
    # The user's board, 2026-11-04: 2NT P 3♣ P 3♠ and West doubled with ♠K984,
    # 10 JP. They will reach game anyway; the double only shows the trumps.
    west = 'KS 9S 8S 4S JH 10H 6H 5H KD 10D 3D 4C 2C'
    auction = after('2NT', 'Pass', '3C', 'Pass', '3S', dealer='South')
    strong = {0: '20-21 HCP, balanced.'}
    saved = ai.PENALTY_STRONG_STOP
    try:
        for on in (True, False):
            ai.PENALTY_STRONG_STOP = on
            call, why = ai.ai_bid_explained('West', hand(west), auction, strong)
            assert call == ('Pass' if on else 'X'), (on, call, why)
    finally:
        ai.PENALTY_STRONG_STOP = saved
    # A game is still doubled: 2NT P 3♣ P 3♠ P 4♠.
    auction = after('2NT', 'Pass', '3C', 'Pass', '3S', 'Pass', '4S', dealer='South')
    west = 'KS QS 9S 8S 4S 10H 6H 5H KD 10D 3D 4C 2C'
    call, why = ai.ai_bid_explained('West', hand(west), auction, strong)
    assert call == 'X', (call, why)


# The user's training deal 30, 2026-11-04 (dealer South, E/W vulnerable).
_D30 = {
    'North': 'KS QS 6S 4S 3S QD 7D 6D 3D KC QC 9C 2C',
    'East': 'AH KH 9H 8H 5H AD KD 10D 2D 10C 7C 5C 3C',
    'South': '10S 9S 8S QH 7H 4H 9D 8D 5D AC 8C 6C 4C',
    'West': 'AS JS 7S 5S 2S JH 10H 6H 3H 2H JD 4D JC',
}


def test_jam_over_partners_simple_overcall():
    """P P 1♠ (2♥) 2♠: West's five hearts make ten with the overcall, so 4♥
    at once, vulnerable or not ("west should just jam 4H immediately")."""
    for vul in ('E/W', 'None'):
        call, why = _vul_bid(_D30['West'], vul, 'Pass', 'Pass', '1S', '2H', '2S', dealer='South')
        assert call == '4H' and why.startswith('Game in'), (vul, call, why)
    # Four hearts are not ten: no jam.
    west4 = 'AS JS 7S 5S 2S 4S JH 10H 6H 3H JD 4D JC'
    assert _vul_bid(west4, 'E/W', 'Pass', 'Pass', '1S', '2H', '2S', dealer='South')[0] != '4H'
    saved = gib.JAM_OVERCALL_VUL
    try:
        gib.JAM_OVERCALL_VUL = None
        assert _vul_bid(_D30['West'], 'E/W', 'Pass', 'Pass', '1S', '2H', '2S', dealer='South')[0] == '3H'
    finally:
        gib.JAM_OVERCALL_VUL = saved


def test_long_trumps_count_toward_the_penalty_double():
    """The user's question, 2026-11-21: P P 1♠ (2♥) 2♠ (4♥) 4♠ (P) P, and
    West passed with ♠AJ752: 6 JP plus 13.5 for partner's 10-17 overcall,
    half a point short of PENALTY_JUDGE. 4♠ takes seven tricks. The fifth
    trump now counts PENALTY_TRUMP_JP."""
    hands = {s: hand(t) for s, t in _D30.items()}
    saved = ai.PENALTY_TRUMP_JP, ai.PENALTY_JUDGE_GAME
    try:
        ai.PENALTY_JUDGE_GAME = None     # the bar of 20 the deal was played at
        for jp in (None, 4):
            ai.PENALTY_TRUMP_JP = jp
            auction = AuctionState(dealer='South', vulnerability='Both')
            for call in ('Pass', 'Pass', '1S', '2H', '2S', '4H', '4S', 'Pass', 'Pass'):
                p = auction.current_player()
                ai.ai_bid_explained(p, hands[p], auction)
                auction.apply_call(p, call)
            call, why = ai.ai_bid_explained('West', hands['West'], auction)
            assert call == ('X' if jp else 'Pass'), (jp, call, why)
    finally:
        ai.PENALTY_TRUMP_JP, ai.PENALTY_JUDGE_GAME = saved


def test_penalty_bars_split_part_score_and_game():
    """The study of 2026-11-28: PENALTY_JUDGE_PART and PENALTY_JUDGE_GAME set
    separate bars. Deal 30 without the trump-length points is West's 19.5
    against their 4♠ game: only the game bar moves it."""
    hands = {s: hand(t) for s, t in _D30.items()}
    saved = ai.PENALTY_TRUMP_JP, ai.PENALTY_JUDGE_PART, ai.PENALTY_JUDGE_GAME
    try:
        for part, game, want in ((None, None, 'Pass'), (19, None, 'Pass'),
                                 (None, 19, 'X'), (99, 19, 'X')):
            ai.PENALTY_TRUMP_JP, ai.PENALTY_JUDGE_PART, ai.PENALTY_JUDGE_GAME = None, part, game
            auction = AuctionState(dealer='South', vulnerability='Both')
            for call in ('Pass', 'Pass', '1S', '2H', '2S', '4H', '4S', 'Pass', 'Pass'):
                p = auction.current_player()
                ai.ai_bid_explained(p, hands[p], auction)
                auction.apply_call(p, call)
            call, why = ai.ai_bid_explained('West', hands['West'], auction)
            assert call == want, (part, game, call, why)
    finally:
        ai.PENALTY_TRUMP_JP, ai.PENALTY_JUDGE_PART, ai.PENALTY_JUDGE_GAME = saved


def test_no_competing_past_the_six_level():
    """Without the jam the deal ran P P 1♠ 2♥ 2♠ 3♥ 3♠ 4♥ 4♠ 5♥ 5♠ 6♥ 6♠ 7♥:
    each side void in the other's suit counted 13 tricks. Over their bid
    nobody now goes past six (with ai.SIX_OVER_FIVE off: on, it stops at
    5♠ doubled)."""
    hands = {s: hand(t) for s, t in _D30.items()}
    saved = gib.JAM_OVERCALL_VUL, ai.SIX_OVER_FIVE
    try:
        gib.JAM_OVERCALL_VUL = None
        auction = AuctionState(dealer='South', vulnerability='E/W')
        while not auction.is_complete:
            p = auction.current_player()
            auction.apply_call(p, ai.ai_bid(p, hands[p], auction))
        assert auction.get_contract()['level'] == 5, auction.calls
        ai.SIX_OVER_FIVE = False
        auction = AuctionState(dealer='South', vulnerability='E/W')
        while not auction.is_complete:
            p = auction.current_player()
            call, why = ai.ai_bid_explained(p, hands[p], auction)
            auction.apply_call(p, call)
        calls = [c for _, c in auction.calls]
        assert '7H' not in calls and auction.get_contract()['level'] == 6, calls
        assert ai.COMPETE_CAP_ALERT.format(6) in ai._robot_alerts(auction).values()
    finally:
        gib.JAM_OVERCALL_VUL, ai.SIX_OVER_FIVE = saved


def test_advancer_bids_game_over_a_three_level_takeout_double():
    # The user's deal, 2026-11-04: 3♥ P P X P, West ♠KJT94 ♥AQ7 ♦8 ♣8542
    # (10 HCP, 11 points) bid 3♠, the call 0 HCP makes too. Game.
    west = 'KS JS 10S 9S 4S AH QH 7H 8D 8C 5C 4C 2C'
    call, why = bid(west, '3H', 'Pass', 'Pass', 'X', 'Pass', dealer='South')
    assert call == '4S' and why.startswith('9+ points, 5+')
    assert bid(west, '3H', 'X', 'Pass', dealer='East')[0] == '4S'
    # Weak (7 points): still the cheapest answer. Four spades only: 3♠.
    assert bid('KS JS 10S 9S 4S 9H 7H 3H 8D 8C 5C 4C 2C',
               '3H', 'X', 'Pass', dealer='East')[0] == '3S'
    assert bid('KS JS 10S 9S AH QH 7H 3H 8D 8C 5C 4C 2C',
               '3C', 'X', 'Pass', dealer='East')[0] in ('3S', '3H')


def test_cuebids_over_their_unusual_2nt_are_answered():
    """The user's board, 2026-11-04: Pass 1♠ (2NT) 3♣ (Pass), and North
    passed the artificial limit raise, -200 in 3♣. Opener now signs off in
    the major with a minimum, and answers the game-forcing cuebid with game.
    Since 2026-11-28 (bridgebum's unusual vs unusual, `UNUSUAL_DEFENSE`) the
    dearer cuebid, 3♦, is the limit raise and 3♣ the game force."""
    north = 'AS JS 5S 4S 3S JH 4H 2H AD 7D 4D KC 10C'
    call, why = bid(north, 'Pass', '1S', '2NT', '3D', 'Pass', dealer='West')
    assert call == '3S', (call, why)
    call, why = bid(north, 'Pass', '1S', '2NT', '3C', 'Pass', dealer='West')
    assert call == '4H', (call, why)       # 5+ hearts opposite three
    # Responder, after opener's sign-off: game with 13+.
    south = 'KS 10S 8S AH QH 10H 9H 8H AD JD 5D 9C 2C'
    call, why = bid(south, 'Pass', '1S', '2NT', '3D', 'Pass', '3S', 'Pass', dealer='West')
    assert call == '4S', (call, why)


def test_advancer_picks_a_minor_after_our_minors_over_a_weak_two():
    """Fresh deals, 2026-11-04: (2♠) 4♠ (both minors, 16+) P and partner
    passed the cuebid with five diamonds; 4NT (10-15) was passed too."""
    north = '8S 6S 5S KH QH 9H 6H QD JD 9D 5D 2D 10C'
    for overcall in ('4S', '4NT'):
        call, why = bid(north, 'Pass', '2S', overcall, 'Pass')
        assert call == '5D', (overcall, call, why)


def test_a_two_club_rebid_shows_six_clubs():
    """Board 53, 2026-11-04: 1♣ 1NT 2♣ was alerted 4+ clubs; it shows six,
    five only with a singleton or void (or 15+ HCP and no other bid). Other
    five-club minimums pass 1NT or rebid 1NT."""
    five = 'QS 5S QH 8H 3H KD JD 4D AC JC 8C 6C 4C'           # 2-3-3-5, 13 HCP
    six = 'KS 5S QH 8H 3H KD 2D AC JC 8C 6C 4C 3C'
    short = '5S QH 8H 3H KD JD 4D 2D AC JC 8C 6C 4C'         # 1-3-4-5
    major = 'JS 5S KH QH 8H 3H KD 4D AC JC 8C 6C 4C'          # 2-4-2-5, 14 HCP
    assert bid(five, '1C', 'Pass', '1NT', 'Pass')[0] == 'Pass'
    assert bid(major, '1C', 'Pass', '1NT', 'Pass')[0] == 'Pass'
    assert bid(major, '1C', 'Pass', '1S', 'Pass') == ('1NT', '11-14 HCP.')
    single = '5S KH QH 8H 3H KD JD 4D AC JC 8C 6C 4C'         # 1-4-3-5
    for cards in (six, short, single):
        call, why = bid(cards, '1C', 'Pass', '1NT', 'Pass')
        assert (call, why) == ('2C', '5+ ♣, usually 6. 11-15 HCP.'), (cards, call, why)
    call, why = bid(six, '1C', 'Pass', '1H', 'Pass')
    assert (call, why) == ('2C', '5+ ♣, usually 6. 11-18 HCP.')
    gib.CLUB_REBID_LEN = None
    try:
        assert bid(major, '1C', 'Pass', '1NT', 'Pass')[0] == '2C'
    finally:
        gib.CLUB_REBID_LEN = 6


def test_systems_on_over_our_double_of_their_1nt():
    """The user's deal, 2026-11-04: 1NT P P (X) P and West passed with six
    spades; then 2♣ (their runout) 2♥ and West passed again with ♥72."""
    west = 'AS 10S 6S 5S 4S 3S 7H 2H JD 9D QC 5C 4C'
    call, why = bid(west, '1NT', 'Pass', 'Pass', 'X', 'Pass', dealer='South')
    assert call == '2H' and 'Transfer' in why, (call, why)
    east = 'KS JS 7S QH 9H 5H 4H 3H KD QD 6D KC JC'
    call, _ = bid(east, '1NT', 'Pass', 'Pass', 'X', 'Pass', '2H', 'Pass', dealer='South')
    assert call == '2S', call
    # A hand without a five-card major still leaves the double in.
    call, why = bid('AS 10S 6S 5S 7H 2H JD 9D 8D QC 5C 4C 3C',
                    '1NT', 'Pass', 'Pass', 'X', 'Pass', dealer='South')
    assert call == 'Pass' and 'Penalty' in why, (call, why)
    # Once partner bids again, the double no longer makes me pass.
    call, _ = bid(west, '1NT', 'Pass', 'Pass', 'X', 'Pass', 'Pass', '2C', '2H', 'Pass',
                  dealer='South')
    assert call == '2S', call


def test_stayman_over_our_double_of_their_1nt():
    """The user, 2026-11-21: Stayman stays available after 1NT P P (X) P.
    The robots use it as garbage Stayman (NT_X_STAYMAN 'weak'); good hands
    still pass the double, and the doubler answers anyone's 2♣ as Stayman."""
    assert gib.NT_X_STAYMAN == 'weak'
    weak = 'QS 9S 8S 2S JH 8H 7H 4H 9D 8D 6D 5C 4C'
    calls = ('1NT', 'Pass', 'Pass', 'X', 'Pass')
    call, why = bid(weak, *calls, dealer='South')
    assert call == '2C' and 'Stayman' in why, (call, why)
    call, why = bid(weak, *calls, '2C', 'Pass', '2D', 'Pass', dealer='South')
    assert call == '2H' and 'pass or correct' in why, (call, why)
    doubler = 'AS KS 7S QH 9H AD KD QD 4D KC JC 3C 2C'
    call, _ = bid(doubler, *calls, '2C', 'Pass', '2D', 'Pass', '2H', 'Pass',
                  dealer='South')
    assert call == '2S', call
    call, _ = bid(weak, *calls, '2C', 'Pass', '2H', 'Pass', dealer='South')
    assert call == 'Pass', call
    # The doubler answers Stayman, whatever the 2♣ bidder holds.
    call, why = bid('AS KS 7S 6S QH 9H AD KD QD 4D KC JC 3C', *calls, '2C', 'Pass',
                    dealer='South')
    assert call == '2S' and '4+' in why, (call, why)
    # Values: defend.
    call, _ = bid('AS KS 8S 2S KH 8H 7H 4H 9D 8D 6D 5C 4C', *calls, dealer='South')
    assert call == 'Pass', call
    gib.NT_X_STAYMAN = None
    try:
        assert bid(weak, *calls, dealer='South')[0] == 'Pass'
    finally:
        gib.NT_X_STAYMAN = 'weak'


def test_systems_on_over_their_2c():
    """The user's deal, 2026-11-04: 1NT (2♣) X (Stayman) P 2♦ P and East
    passed with ♠JT762 ♥A93 ♦A42 ♣KT. Now 2♥ transfers; after Stayman's
    denial, 2NT invites."""
    east = 'JS 10S 7S 6S 2S AH 9H 3H AD 4D 2D KC 10C'
    call, why = bid(east, '1NT', '2C', dealer='West')
    assert call == '2H' and 'Transfer' in why, (call, why)
    west = 'KS 8S 4S KH JH KD QD 10D 7D AC 7C 5C 4C'
    call, _ = bid(west, '1NT', '2C', '2H', 'Pass', dealer='West')
    assert call == '2S', call
    call, why = bid(east, '1NT', '2C', 'X', 'Pass', '2D', 'Pass', dealer='West')
    assert call == '2NT', (call, why)
    # The minor transfers stay on (NT_2C_MINOR_TRANSFERS, the user 2026-11-13):
    # 3♣ shows diamonds, 2NT clubs, and opener completes.
    call, why = bid('8S 5S 3S 7H 4H JD 9D 7D 6D 4D 2D 5C 2C', '1NT', '2C', dealer='West')
    assert call == '3C' and 'Transfer' in why and '♦' in why, (call, why)
    call, why = bid('8S 5S 3S 7H 4H 2D QC JC 9C 7C 6C 4C 2C', '1NT', '2C', dealer='West')
    assert call == '2NT' and 'Transfer' in why and '♣' in why, (call, why)
    opener = 'AS KS 10S 8S AH 9H 8H 10D 9D 7D AC 10C 3C'
    assert bid(opener, '1NT', '2C', '2NT', 'Pass', dealer='West')[0] == '3C'
    assert bid(opener, '1NT', '2C', '3C', 'Pass', dealer='West')[0] == '3D'
    # A weak five-card diamond suit passes: 2NT, Lebensohl's relay before, is
    # the club transfer now, and a minor transfer wants six (the user).
    five = '8S 5S 3S 7H 4H 2H QD JD 9D 7D 6D 5C 2C'
    assert bid(five, '1NT', '2C', dealer='West')[0] == 'Pass'



def test_stayman_double_over_their_2c_shows_a_major():
    """The user's deal, 2026-11-13: 1NT (2♣) X (2♦) and North's double was
    explained as Stayman on ♠763 ♥KQJ ♦- ♣K976532: no major, seven of their
    suit. With NT_2C_X_MAJOR the double promises a four-card major (the hand
    passes 2♣); with STAYMAN_X_CONTESTED opener answers it over their 2♦."""
    north = '7S 6S 3S KH QH JH KC 9C 7C 6C 5C 3C 2C'
    south = 'AS KS 10S 8S 2S AH 9H 8H 10D 9D 7D AC 10C'
    with_major = '7S 6S 3S 2S KH QH JH KC 9C 7C 5C 3C 2C'
    saved = gib.NT_2C_X_MAJOR, gib.STAYMAN_X_CONTESTED
    try:
        gib.NT_2C_X_MAJOR = gib.STAYMAN_X_CONTESTED = False
        # The double says what it shows: a major, or an invitation without one.
        assert bid(north, '1NT', '2C', dealer='South') == ('X', gib.STAYMAN_DOUBLE)
        assert 'invitational' in gib.STAYMAN_DOUBLE and len(gib.STAYMAN_DOUBLE) < 70
        assert bid(south, '1NT', '2C', 'X', '2D', dealer='South')[0] == 'Pass'
        gib.NT_2C_X_MAJOR = gib.STAYMAN_X_CONTESTED = True
        assert bid(north, '1NT', '2C', dealer='South')[0] == 'Pass'
        call, why = bid(with_major, '1NT', '2C', dealer='South')
        assert call == 'X' and '4+' in why and 'major' in why, (call, why)
        assert bid(south, '1NT', '2C', 'X', '2D', dealer='South') == ('2S', '4+ ♠.')
        call, _ = bid(with_major, '1NT', '2C', 'X', '2D', '2S', 'Pass', dealer='South')
        assert call in ('3S', '4S'), call
        # They only passed: systems on, as before.
        assert bid(south, '1NT', '2C', 'X', 'Pass', dealer='South')[0] == '2S'
    finally:
        gib.NT_2C_X_MAJOR, gib.STAYMAN_X_CONTESTED = saved

TRANSFER_INTERFERED_CASES = [
    # (dealer, calls, hand, call): the review of PR #65, 2026-11-05.
    ('West', ('1NT', '2C', '2H', 'X'), 'KS 8S 4S KH JH 4H QD 10D 7D AC 7C 5C 4C', '2S'),
    ('West', ('1NT', '2C', '2H', 'X'), 'KS 8S KH JH 4H 3H QD 10D 7D AC 7C 5C 4C', 'Pass'),
    ('West', ('1NT', '2C', '2H', 'X', 'Pass', 'Pass'),
     'JS 10S 7S 6S 2S 9H 3H 8D 4D 2D KC 10C 9C', '2S'),
    ('West', ('1NT', '2C', '2H', '3C'), 'KS 8S 4S KH JH 4H QD 10D 7D AC 7C 5C 4C', '3S'),
    ('West', ('1NT', '2C', '2D', 'X', 'Pass', 'Pass'),
     'JS 10S 7S 6H 2H 9H 3H 8H 4D 2D KC 10C 9C', '2H'),
    ('South', ('1NT', 'Pass', 'Pass', 'X', 'Pass', '2H', 'X', 'Pass', 'Pass'),
     '10S 9S 6S 5S 4S 3S 7H 2H JD 9D 8C 5C 4C', '2S'),
    ('North', ('1NT', 'X', 'Pass', '2H', 'X', 'Pass', 'Pass'),
     'AS 10S 6S 5S 4S 3S 7H 2H JD 9D QC 5C 4C', '2S'),
]


def test_a_doubled_transfer_is_still_a_transfer():
    """Systems on over their 2♣ and over our double of their 1NT: when they
    double the transfer or bid over it, opener completes with three, and
    the transfer bidder runs to the suit when the transfer is left doubled."""
    for dealer, calls, cards, want in TRANSFER_INTERFERED_CASES:
        call, why = bid(cards, *calls, dealer=dealer)
        assert call == want, (calls, call, why)


def test_fourth_seat_over_a_1nt_response():
    """The user's challenge deal 206, 2026-11-10: 1♠ P 1NT and East passed
    ♠T ♥AKJ83 ♦A6 ♣A8654 ("No action." whenever their last bid was
    notrump). Now a natural two-level suit, else a takeout double; and the
    answer to that double never names a suit they bid (it was 2♠)."""
    east = '10S AH KH JH 8H 3H AD 6D AC 8C 6C 5C 4C'
    call, why = bid(east, '1S', 'Pass', '1NT', dealer='South')
    assert call == '2H' and 'Overcall' in why, (call, why)
    # The same over a minor opening.
    call, _ = bid('KS QS 9S 7S 3S AH 9H 2H KD 4D 2D 7C 3C', '1C', 'Pass', '1NT', dealer='South')
    assert call == '2S', call
    # Short in theirs, no five-card suit: takeout double.
    call, why = bid('5S KH QH 9H 2H AD QD 4D 2D KC 9C 7C 3C', '1S', 'Pass', '1NT', dealer='South')
    assert call == 'X' and 'Takeout' in why, (call, why)
    # Partner of the doubler with spades: not 2♠.
    west = 'KS 9S 8S 7S 6S 4H 3H 2H 9D 8D 7C 5C 2C'
    call, _ = bid(west, '1S', 'Pass', '1NT', 'X', 'Pass', dealer='South')
    assert call != '2S' and call[1] in 'CDH', call
    # Too weak for either: pass, as before.
    call, _ = bid('5S KH QH 9H 7H 2H 8D 4D 2D 9C 7C 4C 3C', '1S', 'Pass', '1NT', dealer='South')
    assert call == 'Pass', call


def test_game_over_a_takeout_double_never_in_their_suit():
    """2♥ P 3♦ X P: `_advance_game` left out only their last strain, so five
    hearts and 9+ answered 4♥, opener's suit (the review of PR #68; the
    user's rule, 2026-11-11). Game in the other major still stands."""
    hearts = 'AH KH QH JH 9H 4S 3S 2S KC 3C 2C 5D 4D'
    call, _ = bid(hearts, '2H', 'Pass', '3D', 'X', 'Pass')
    assert call[1:] != 'H', call
    spades = '4H 3H AS KS QS JS 9S 2C KC 3C 7C 5D 4D'
    assert bid(spades, '2H', 'Pass', '3D', 'X', 'Pass')[0] == '4S'


# ── The five logic bugs of the Nov 11 robot review (REPORT finding 7) ─────────
# Each hand is the one from a fresh random deal the review flagged.

def test_natural_overcall_over_stayman_is_not_cappelletti():
    """1NT P 2♣ 2♥: partner's 2♥ is the natural overcall it was alerted as,
    not a two-suiter, so 2NT "Asks for partner's minor" was a bug (deal 2397)."""
    east = '10C 8C 7C 6C 4C AD 6D 5D 4H QS 8S 5S 4S'
    call, why = bid(east, '1NT', 'Pass', '2C', '2H', 'Pass', dealer='East')
    assert call != '2NT' and 'minor' not in why, (call, why)
    # Directly over their 1NT, 2♥ is still Cappelletti: 2NT asks for the minor.
    call, why = bid(east, '1NT', '2H', 'Pass', dealer='South')
    assert call == '2NT' and 'minor' in why, (call, why)


def test_six_card_major_after_transfer_never_says_five():
    """1NT 2♥ 2♠ with six spades: 3♠ invitational (or 4♠), never "5 ♠", and
    never notrump with a known fit (deal 982)."""
    east = 'QC 8C 4C 9D 5D 10H 3H KS QS 8S 5S 4S 2S'
    call, why = bid(east, 'Pass', '1NT', 'Pass', '2H', 'Pass', '2S', 'Pass', dealer='South')
    assert call == '3S' and '6+' in why, (call, why)
    # With five it is still the choice of games / invitational NT.
    five = 'QC 8C 4C 9D 5D 10H 3H KS QS 8S 5S 4S AH'
    call, why = bid(five, 'Pass', '1NT', 'Pass', '2H', 'Pass', '2S', 'Pass', dealer='South')
    assert call in ('2NT', '3NT') and '5 ♠' in why, (call, why)


def test_opener_does_not_run_responders_rule_after_a_double():
    """1NT 2♦ 2♥ (X) P P back to the opener: Pass, not 3NT "5 ♥, choice of
    games" with three hearts (deals 968 and 2102)."""
    north = 'AC 4C 2C AD KD 8D 2D KH 6H 2H KS 10S 9S'
    calls = ('1NT', 'Pass', '2D', 'Pass', '2H', 'Pass', 'Pass', 'X')
    call, why = bid(north, *calls, dealer='North')
    assert call == 'Pass', (call, why)
    south = 'AC 6C 4C 2C KD 8D 6D KH 2H AS KS 6S 4S'
    call, why = bid(south, '1NT', 'Pass', '2H', 'Pass', '2S', 'X', 'Pass', 'Pass', dealer='South')
    assert call == 'Pass', (call, why)


def test_lebensohl_relay_after_a_runout_is_answered():
    """1NT (X) P (2♥) P (2♠) 2NT (P): opener completes the relay with 3♣
    instead of passing "Nothing to add" (deal 1225)."""
    west = 'AC 8C 2C 9D 7D 6D 4D AH KH 9H 3H AS 4S'
    calls = ('Pass', 'Pass', '1NT', 'X', 'Pass', '2H', 'Pass', '2S', '2NT', 'Pass')
    call, why = bid(west, *calls, dealer='East')
    assert call == '3C' and 'relay' in why, (call, why)


def test_transfer_doubled_after_our_nt_overcall_is_not_passed_out():
    """(1♥) 1NT (P) 2♥ (X): opener completes the transfer with three spades;
    with fewer, the transfer bidder bids 2♠ itself (deals 813, 1018, 2708)."""
    opener = 'AC QC 9C JD 9D 6D 3D AH 10H 7H KS QS 7S'
    call, why = bid(opener, 'Pass', '1H', '1NT', 'Pass', '2H', 'X', dealer='East')
    assert call == '2S' and 'transfer' in why, (call, why)
    # Opener with two spades passes, and the transfer bidder bids 2♠ itself.
    west = 'JC 6C 5C 4C 2C AD 2D 7H QS JS 8S 4S 3S'
    call, why = bid(west, 'Pass', 'Pass', '1H', '1NT', 'Pass', '2H', 'X', 'Pass', 'Pass', dealer='South')
    assert call == '2S' and 'to play' in why, (call, why)


def test_opener_does_not_double_for_extra_values():
    """1♠ (2♣) P (3♣) with 19 HCP and a club void doubled, "18+ HCP, extra
    values", and partner left it in: 3♣ doubled made for 670 (deal 110;
    EXTRAS_DOUBLE, the user's call, 2026-11-12). Opener passes."""
    hand = 'AS KS QS JS 3S 2S QH 9H 4H 2H AD KD 5D'
    call, _ = bid(hand, '1S', '2C', 'Pass', '3C')
    assert call == 'Pass', call


# ── Bid the fit, not 3NT (FIT_OVER_3NT), and its guards (the Opus review) ─────

def test_fit_over_3nt_in_a_two_over_one_auction():
    """1♦ 2♣ 2♦ with four diamonds: 3♦ "To play", not 3NT (deal 887, seed 7M)."""
    west = '7S 4S 3S AH 5H KD 10D 8D 7D AC KC 4C 2C'
    call, why = bid(west, '1D', 'Pass', '2C', 'Pass', '2D', 'Pass', dealer='East')
    assert call == '3D' and 'To play' in why, (call, why)


def test_new_minor_forcing_shows_no_length():
    """1♦ 1♥ 1NT 2♣ is New Minor Forcing: opener's 3NT stays 3NT, not 3♣ "To
    play", which partner passed holding ♥AQJ7652 (deal 4272, seed 7M)."""
    west = 'JS 7S 6S KH 10H KD 8D 6D 2D AC KC 10C 8C'
    call, _ = bid(west, '1D', 'Pass', '1H', 'Pass', '1NT', 'Pass', '2C', 'Pass', dealer='West')
    assert call == '3NT', call
    west = 'KS 7S 9H 8H QD JD 8D 2D AC QC JC 8C 3C'               # deal 3107: 1♣ ... 2♦
    call, _ = bid(west, '1C', 'Pass', '1H', 'Pass', '1NT', 'Pass', '2D', 'Pass', dealer='West')
    assert call == '3NT', call


def test_fit_over_3nt_never_lands_on_stayman():
    """1NT P with eight clubs: 3NT, not 2♣ "To play" that opener answers as
    Stayman (deal 3859, seed 7M)."""
    south = 'JS KH QH 2H JD KC JC 9C 7C 5C 4C 3C 2C'
    call, _ = bid(south, '1NT', 'Pass', dealer='North')
    assert call == '3NT', call


# ── No 3NT on a minor fit with a short suit (MINOR_NO_3NT) ────────────────────

def test_no_3nt_on_a_minor_fit_with_a_singleton():
    """The user's deal (2026-11-12): 1♦ 1♥ 1♠ 3♦ with a singleton club. 3NT
    went down; no 3NT. Since 2026-11-28 the raise promises four and this hand
    bids 5♦ (MINOR_RAISE_GAME); a minimum with the singleton still passes."""
    south = 'KS QS JS 9S AH 9H 4H AD QD 10D 8D 5D 4C'
    call, _ = bid(south, '1D', 'Pass', '1H', 'Pass', '1S', 'Pass', '3D', 'Pass', dealer='South')
    assert call == '5D', call
    saved = gib.MINOR_RAISE_GAME
    try:
        gib.MINOR_RAISE_GAME = None
        call, _ = bid(south, '1D', 'Pass', '1H', 'Pass', '1S', 'Pass', '3D', 'Pass', dealer='South')
        assert call == 'Pass', call
    finally:
        gib.MINOR_RAISE_GAME = saved


def test_no_pass_of_a_game_force_with_a_void():
    """2♣ 2♦ 3♣ is game forcing: with a void in diamonds, 5♣, not 3NT and
    not a pass (deal 276, seed 7M)."""
    south = 'QS 9S 8S 7S JH 9H 6H 5H 4H 10C 6C 4C 2C'
    call, why = bid(south, '2C', 'Pass', '2D', 'Pass', '3C', 'Pass', dealer='North')
    assert call == '5C' and 'To play' in why, (call, why)


# ── Responder's game after opener's single raise (RAISE_TRY_GAME) ─────────────

def test_responder_bids_game_over_a_single_raise():
    """1♦ 1♥ 2♥ with ♠Q3 ♥A1095 ♦KQ975 ♣K10 (17 judgement points): 4♥, not
    pass (the user's deal, 2026-11-13; East-West take 12 tricks)."""
    east = 'QS 3S AH 10H 9H 5H KD QD 9D 7D 5D KC 10C'
    call, why = bid(east, '1D', 'Pass', '1H', 'Pass', '2H', 'Pass', dealer='West')
    assert call == '4H' and 'To play' in why, (call, why)


def test_stayman_3nt_shows_the_other_major():
    # The user's deal (2026-11-17): 1NT-2♣-2♥-3NT. Stayman then 3NT over
    # hearts shows four spades, so the opener with four corrects to 4♠.
    south = 'QS JS 7S 6S AH KH JH 5H 7D 5D AC 10C 9C'
    north = 'AS 5S 4S 3S QH QD JD 6D 4D KC QC 3C 2C'
    call, why = bid(north, '1NT', 'Pass', '2C', 'Pass', '2H', 'Pass', dealer='West')
    assert call == '3NT' and why == '4 ♠, fewer than 4 ♥. To play.'
    call, why = bid(south, '1NT', 'Pass', '2C', 'Pass', '2H', 'Pass', '3NT', 'Pass')
    assert call == '4S' and '4+ ♠' in why
    # Three spades: the opener passes.
    three = 'QS JS 7S AH KH JH 5H 7D 5D AC 10C 9C 2C'
    assert bid(three, '1NT', 'Pass', '2C', 'Pass', '2H', 'Pass', '3NT', 'Pass')[0] == 'Pass'
    # Over 2♠ it shows hearts, which the 2♠ bidder denied: pass.
    spades = 'AS KS JS 5S QH JH 5H 7D 5D AC 10C 9C 2C'
    assert bid(spades, '1NT', 'Pass', '2C', 'Pass', '2S', 'Pass', '3NT', 'Pass')[0] == 'Pass'
    # 2NT-3♣-3♥-3NT too.
    big = 'AS KS 7S 6S AH KH JH 5H KD 5D AC 10C 9C'
    assert bid(big, '2NT', 'Pass', '3C', 'Pass', '3H', 'Pass', '3NT', 'Pass')[0] == '4S'


# ── More lead-directing doubles (LEAD_DOUBLE_MORE, LEAD_DOUBLE_SYSTEMS_ON) ────

def test_a_double_of_drury_directs_the_lead():
    """The user's call, 2026-11-17 (Bidding training board 414): East deals,
    P P 1♥ P 2♣ is Drury, so South's double asks for a club lead; it was
    explained as a takeout double, 13+. A takeout hand now passes."""
    calls = ('Pass', 'Pass', '1H', 'Pass', '2C')
    south = 'KS 7S 2S 8H 3H QD 6D 5D AC QC JC 10C 9C'
    call, why = bid(south, *calls, dealer='East')
    assert call == 'X' and why.startswith('Lead-directing') and '5+ ♣' in why, (call, why)
    call, _ = bid('AS QS 7S 2S 4H KD JD 6D 5D AC KC 3C 2C', *calls, dealer='East')
    assert call == 'Pass', call
    # Opener answers Drury as if South had passed: 2♦, full values (it bid
    # 2♠, a natural new suit, over the double).
    west = 'QS 9S 4S AH QH 9H 6H 3H KD 7D 5D 9C 4C'
    call, why = bid(west, *calls, 'X', dealer='East')
    assert call == '2D' and 'Full opening' in why, (call, why)
    # North passes, then leads a club against 2♥.
    north = 'JS 8S 6S 5S 7H 5H 2H AD 10D 9D 8D 6C 5C'
    call, _ = bid(north, *calls, 'X', '2H', dealer='East')
    assert call == 'Pass', call
    auction = after(*calls, 'X', '2H', 'Pass', 'Pass', 'Pass', dealer='East')
    alerts = {5: ai.ai_bid_explained('South', hand(south), _replay(auction, 5))[1]}
    shown = ai.shown_lengths(list(auction.calls), alerts)
    lead = ai.ai_play('North', hand(north), [], 'H', [], visible={}, history=[], shown=shown)
    assert lead.suit == 'C', lead


def test_doubles_of_other_artificial_suit_bids_direct_the_lead():
    """New minor forcing, checkback and the short-suit game try are as
    artificial as Drury: a double of each asks for that suit's lead."""
    clubs = 'KS 7S 2S 8H 3H QD 6D 5D AC QC JC 10C 9C'
    for calls in (('1H', 'Pass', '1S', 'Pass', '1NT', 'Pass', '2C'),      # new minor forcing
                  ('1D', 'Pass', '1S', 'Pass', '2NT', 'Pass', '3C')):     # checkback
        call, why = bid(clubs, *calls)
        assert call == 'X' and why.startswith('Lead-directing'), (calls, call, why)
    spades = 'AS QS JS 10S 4S 8H 3H QD 6D 5D 4D 7C 2C'
    call, why = bid(spades, '1H', 'Pass', '2H', 'Pass', '2S')              # short-suit try
    assert call == 'X' and '5+ ♠' in why, (call, why)
    # Natural bids stay natural: 1♥ 2♣ by an unpassed hand shows clubs.
    call, _ = bid(clubs, '1H', 'Pass', '2C')
    assert call == 'Pass', call


def test_new_minor_forcing_doubled_is_still_answered():
    """1♥ P 1♠ P 1NT P 2♣ X: opener answers new minor forcing as if West had
    passed; it used to pass, leaving 2♣ doubled (seed 1,120 of the scan)."""
    north = 'QS 9S 4S AH QH 9H 6H 3H KD 7D 5D 9C 4C'
    call, _ = bid(north, '1H', 'Pass', '1S', 'Pass', '1NT', 'Pass', '2C', 'X')
    assert call != 'Pass', call


# ── A passed responder over a balancing action (PASSED_RESPONDER_RAISE) ───────

def test_passed_responder_raises_to_two_over_a_balancing_double():
    """P P 1♠ P P X P 2♥: East already passed 1♠, so the jump to 3♠ pre-empts
    nothing; the simple 2♠ competes (the user's board, 2026-11-21)."""
    east = '10S 9S 6S 4S 9H 7H 7D 6D 4D 2D AC JC 8C'
    call, why = bid(east, 'Pass', 'Pass', '1S', 'Pass', 'Pass', 'X', 'Pass', '2H', dealer='East')
    assert call == '2S' and 'Competing' in why, (call, why)


def test_unpassed_responder_still_jumps_over_a_direct_overcall():
    east = '10S 9S 6S 4S 9H 7H 7D 6D 4D 2D AC JC 8C'
    call, why = bid(east, '1S', '2H', dealer='West')
    assert call == '3S' and 'Pre-emptive' in why, (call, why)


# ── Competing to the three level from the pass-out seat (LOTT_BALANCE) ────────

def test_inverted_raiser_competes_to_3d_in_the_pass_out_seat():
    """1♦ P 2♦ 2♠ P P: East's inverted raise showed 10+ and partner's 1♦ 3+
    diamonds, so with five East has eight trumps and bids 3♦ rather than
    passing (the user's board 140, 2026-11-17)."""
    east = 'KS JS AH 9H 3H QD 10D 7D 6D 4D 9C 8C 2C'
    call, why = bid(east, '1D', 'Pass', '2D', '2S', 'Pass', 'Pass', dealer='West')
    assert call == '3D' and 'fit' in why, (call, why)


def test_pass_out_seat_competes_only_with_five_trumps_and_values():
    weak = 'KS JS 4H 3H 2H QD 10D 7D 6D 4D 9C 8C 2C'    # 3 HCP: no
    call, _ = bid(weak, '1D', 'Pass', '2D', '2S', 'Pass', 'Pass', dealer='West')
    assert call == 'Pass', call
    four = 'KS JS AH 9H 3H 10D 7D 6D 4D 9C 8C 2C 5S'    # four diamonds: no
    call, _ = bid(four, '1D', 'Pass', '2D', '2S', 'Pass', 'Pass', dealer='West')
    assert call != '3D', call


# ── Responder's game after a contested single raise (CONTESTED_RAISE_GAME) ───

def test_responder_bids_game_over_their_three_level_after_partners_raise():
    """1♣ (1♥) 1♠ (P) 2♠ (3♥): West's six spades and 11 HCP bid 4♠, the
    game `responder_rebid` bids unopposed (the user's board, 2026-11-21:
    3♠ and E/W take 12 tricks). Off, the LoTT's 3♠."""
    west = 'KS JS 8S 7S 6S 2S KH 9H 4H AD 6D 3D 3C'
    calls = ('1C', '1H', '1S', 'Pass', '2S', '3H')
    saved = gib.CONTESTED_RAISE_GAME
    try:
        gib.CONTESTED_RAISE_GAME = True
        assert bid(west, *calls, dealer='East')[0] == '4S'
        assert bid(west, *calls[:5], 'Pass', dealer='East')[0] == '4S'
        weak = 'KS JS 8S 7S 6S 2S 5H 9H 4H AD 6D 3D 3C'      # 8 HCP: compete only
        assert bid(weak, *calls, dealer='East')[0] != '4S'
        five = 'KS JS 8S 7S 6S KH 9H 4H 2H AD 6D 3D 3C'      # five spades: no
        assert bid(five, *calls, dealer='East')[0] != '4S'
        gib.CONTESTED_RAISE_GAME = False
        assert bid(west, *calls, dealer='East')[0] == '3S'
    finally:
        gib.CONTESTED_RAISE_GAME = saved


# ── The takeout doubler after partner's advance (ADVANCE_RAISE_HCP) ───────────

def test_minimum_doubler_does_not_raise_the_advance():
    """P P P 1♦ P P X P 1♠ P: the passed hand's balancing double, 9 HCP and
    three spades, raised to 2♠ with a responder's "6+ points. Limited." alert,
    as if partner had opened (the user's training deal 136, 2026-11-21)."""
    north = 'QS 3S 2S AH QH 6H 3H 8D 2D JC 8C 7C 4C'
    call, why = bid(north, 'Pass', 'Pass', 'Pass', '1D', 'Pass', 'Pass', 'X', 'Pass',
                    '1S', 'Pass', dealer='South')
    assert call == 'Pass', (call, why)


def test_strong_doubler_raises_the_advance_with_the_doubler_alert():
    east = 'KS QS 5S 4S AH KH 6H 3H 4D AC 9C 7C 3C'     # 16 HCP, four spades
    call, why = bid(east, '1D', 'X', 'Pass', '1S', 'Pass')
    assert call[-1] == 'S' and why == '3+ ♠ support, 16+ HCP. Extras after the double.', (call, why)
    assert 'Limited' not in why


def test_doubler_cuebid_of_their_suit_is_alerted_as_a_cuebid():
    west = 'KS AH QH 5H KD QD 7D 2D AC QC JC 6C 5C'     # 21 HCP
    call, why = bid(west, '1C', 'X', 'Pass', '1S', 'Pass', dealer='South')
    assert call == '2C' and why == 'Cuebid: 18+ HCP, a strong hand.', (call, why)


def test_balancing_double_of_a_weak_two_on_shortness():
    # The user's deal (2026-11-21): West A976 - Q9842 QJ87 passed 2♥ P P;
    # East's KJ632 sat behind the hearts. With the switches on, West doubles
    # and East leaves it in.
    old = gib.BALANCE_WEAK_TWO_X, gib.WEAK_TWO_X_PENALTY
    gib.BALANCE_WEAK_TWO_X, gib.WEAK_TWO_X_PENALTY = 8, 5
    try:
        west = 'AS 9S 7S 6S QD 9D 8D 4D 2D QC JC 8C 7C'
        call, why = bid(west, 'Pass', '2H', 'Pass', 'Pass', dealer='West')
        assert call == 'X' and why.startswith('Balancing takeout: 7+ HCP')
        # A doubleton heart needs the full 13.
        assert bid('AS 9S 7S 5H 4H QD 9D 8D 2D QC JC 8C 7C',
                   'Pass', '2H', 'Pass', 'Pass', dealer='West')[0] == 'Pass'
        east = 'KS 4S KH JH 6H 3H 2H AD 7D 3D 10C 5C 2C'
        call, why = bid(east, 'Pass', '2H', 'Pass', 'Pass', 'X', 'Pass', dealer='West')
        assert call == 'Pass' and why.startswith('Penalty')
        # Small hearts answer the double.
        assert bid('KS 4S 8H 6H 3H 2H AD 7D 5D 3D 10C 5C 2C',
                   'Pass', '2H', 'Pass', 'Pass', 'X', 'Pass', dealer='West')[0] != 'Pass'
    finally:
        gib.BALANCE_WEAK_TWO_X, gib.WEAK_TWO_X_PENALTY = old


def test_double_of_their_constructive_game_is_for_penalty():
    """The user's training deal 374 (2026-11-22): 1♥ P 2♥ P 3♠ P 4♥ P P,
    North ♠K86 ♥Q974 ♦T2 ♣T862 passed (X was takeout, 13+) and 4♥ went four
    down. GAME_PENALTY_X and PENALTY_FIT_JP make the double a penalty one."""
    north = 'KS 8S 6S QH 9H 7H 4H 10D 2D 10C 8C 6C 2C'
    game = ('1H', 'Pass', '2H', 'Pass', '3S', 'Pass', '4H', 'Pass', 'Pass')
    takeout = 'AS QS 7S 3S 2H AD KD 9D 4D KC QC 5C 3C'
    call, why = bid(north, *game, dealer='West')
    assert call == 'X' and why.startswith('Penalty'), (call, why)
    # The takeout hand no longer doubles their game.
    assert bid(takeout, *game, dealer='West')[0] != 'X'
    # Part scores keep the takeout double: 1♥ P 2♥ P P X.
    call, why = bid(takeout, '1H', 'Pass', '2H', 'Pass', 'Pass', dealer='West')
    assert call == 'X' and 'akeout' in why, (call, why)
    # Pre-emptive raises to game are not game values.
    assert gib.game_values_shown([('West', '1H'), ('East', '2H'), ('West', '3S'),
                                  ('East', '4H')], '4H')
    assert not gib.game_values_shown([('West', '2H'), ('East', '4H')], '4H')
    assert not gib.game_values_shown([('West', '1H'), ('East', '4H')], '4H')
    assert not gib.game_values_shown([('West', '3H'), ('East', '4H')], '4H')
    old = gib.GAME_PENALTY_X, ai.PENALTY_FIT_JP
    gib.GAME_PENALTY_X, ai.PENALTY_FIT_JP = False, None
    ai._FREE.clear()
    try:
        assert bid(north, *game, dealer='West')[0] == 'Pass'
        assert bid(takeout, *game, dealer='West')[0] == 'X'
    finally:
        gib.GAME_PENALTY_X, ai.PENALTY_FIT_JP = old
        ai._FREE.clear()


def _alert(dealer: str, *calls: str, call: str) -> str | None:
    from meanings import gib_alert
    auction = AuctionState(dealer=dealer, vulnerability='None')
    for c in calls:
        auction.apply_call(auction.current_player(), c)
    return gib_alert(auction, call)


def test_a_raise_of_a_suit_i_showed_first_is_not_support():
    """The user's board, 2026-11-22: (1NT) P (P) 2♦ (P) 2♥ (P) 3♥. The 2♦ is
    Cappelletti for the majors and 2♥ partner's choice, so 3♥ and 4♥ agree
    my suit; they were alerted "3+ ♥ support, agreeing the suit"."""
    prefix = ('1NT', 'Pass', 'Pass', '2D', 'Pass')
    assert _alert('West', *prefix, call='2H') == "Choosing between partner's majors, ♥."
    # gib.ARTIFICIAL_READ: the raise is the two-suiter's invitation (the
    # user, 2026-11-22: "3♥ should show extra values"), never game alone.
    why = _alert('West', *prefix, '2H', 'Pass', call='3H')
    assert why == "♥ agreed, extra values or shape. Invites.", why
    # Michaels: 1♠ (2♠) P (3♥) P 4♥ by the Michaels bidder.
    why = _alert('East', '1S', '2S', 'Pass', '3H', 'Pass', call='4H')
    assert why and 'support' not in why and why.startswith('♥ agreed'), why
    # The double of Michaels shows values, no suit (MICHAELS_DEFENSE), so 4♠
    # raises opener's spades; a natural 1♥ showed its suit.
    assert _alert('South', '1H', '2H', 'X', '3D', '3S', 'Pass', call='4S') == "3+ ♠ support, game values."
    assert _alert('South', '1C', 'Pass', '1D', 'Pass', '1H', 'X', '2H', 'Pass',
                  call='4H') == "♥ agreed, game values."


def test_which_calls_show_a_suit_without_naming_it():
    calls = lambda dealer, *cs: list(zip(
        [PLAYERS[(PLAYERS.index(dealer) + k) % 4] for k in range(len(cs))], cs))
    assert ai._call_shows(calls('West', '1NT', 'Pass', 'Pass', '2D'), 3) == {'H', 'S'}
    assert ai._call_shows(calls('West', '1NT', '2NT'), 1) == {'C', 'D'}
    assert ai._call_shows(calls('West', '1NT', '2H'), 1) == {'H'}
    assert ai._call_shows(calls('North', '1D', '2D'), 1) == {'H', 'S'}
    assert ai._call_shows(calls('North', '1H', '2H'), 1) == {'S'}
    assert ai._call_shows(calls('North', '1H', '2NT'), 1) == {'C', 'D'}
    assert ai._call_shows(calls('North', '1C', '1H', 'X'), 2) == {'S'}
    assert ai._call_shows(calls('North', '1C', '1D', 'X'), 2) == {'H', 'S'}
    assert ai._call_shows(calls('North', '1H', '2H', 'X'), 2) == set()     # values over Michaels
    assert ai._call_shows(calls('North', 'Pass', 'Pass', '1H', 'Pass', '2C'), 4) == {'H'}
    # Natural calls show nothing hidden: an overcall, a response, an
    # unpassed 2♣, and a double after our side has bid twice.
    assert ai._call_shows(calls('North', '1C', '1H'), 1) == set()
    assert ai._call_shows(calls('North', '1H', 'Pass', '2C'), 2) == set()
    assert ai._call_shows(calls('North', '1NT', 'Pass', '2D'), 2) == set()
    assert ai._call_shows(calls('North', '1C', 'Pass', '1H', '1S', 'X'), 4) == set()


def test_lone_three_level_rebid_needs_a_seventh_card_or_16():
    # The gap survey (2026-11-22): 1♠ (2♣) P (2♠) 3♠ on six spades and 10 HCP
    # went for 4♠ doubled. From the three level a lone rebid needs 7 cards or 16+.
    six = 'AS KS JS 9S 5S 3S QH 8H 4H 7D 6D 5C 3C'
    assert bid(six, '1S', '2C', 'Pass', '2S')[0] != '3S'
    seven = 'AS KS JS 9S 5S 3S 2S QH 8H 4H 7D 6D 5C'
    assert bid(seven, '1S', '2C', 'Pass', '2S')[0] == '3S'


def test_game_force_without_a_fit_rebids_a_six_card_suit():
    # 1♦ P 2♣ P 2♠ P: six clubs rebid before the generic 2NT (GF_NO_FIT_SUITS).
    call, why = bid('9S AH KH 9H 2H KD 7D KC QC JC 9C 4C 2C', '1D', 'Pass', '2C', 'Pass', '2S', 'Pass')
    assert (call, why) == ('3C', '6+ ♣. Game forcing.'), (call, why)


def test_opener_bids_game_over_a_preemptive_raise_with_judgement_points():
    # The handoff survey (2026-11-24): 1x (2y) 3x (P) passed every hand as
    # "No extra values." PREEMPT_RAISE_GAME_JUDGE: game on 16+ judgement points.
    rich = 'QS JS 9S KH QH 10H 8H 6H 10D 8D KC QC 2C'
    assert bid(rich, '1H', '2D', '3H', 'Pass') == ('4H', 'To play, ♥.')
    aces = 'AS 10S 8S KH QH JH 8H 5H AD 10D 10C 6C 2C'
    assert bid(aces, '1H', '2D', '3H', 'Pass')[0] == 'Pass'
    minor = 'KS 9S KH 10H 5H 2H QD 4D 3D AC QC 9C 7C'
    assert bid(minor, '1C', '2S', '3C', 'Pass') == ('3NT', 'To play.')


def test_opener_reopens_and_the_passed_responder_answers():
    # The handoff survey (2026-11-24): 1x (P) P (1y) ? never reopened, and once
    # it did the passed responder left the double in on weak hands.
    assert bid('JS AH KH 10H 5H AD JD 7D 2D QC 9C 8C 6C', '1D', 'Pass', 'Pass', '1S') == (
        'X', 'Reopening: short in ♠, 14+ HCP.')
    assert bid('KS QS KH JH 4H 3H 2H JD AC KC 8C 7C 3C', '1H', 'Pass', 'Pass', '1S') == (
        '2C', '5+ ♥, 5+ ♣, 14+ HCP.')
    # Partner raises opener's suit first, else bids four-card suits up the line.
    assert bid('KS 6S 5S JH 10H 9H 4H QD 9D 6D 8C 6C 5C', '1S', 'Pass', 'Pass', '2D', 'X', 'Pass') == (
        '2S', '3+ ♠ support, answering the double.')
    assert bid('QS 9S 8S 2S 5H 4H 3H 2H QD 8D 3D 8C 6C', '1D', 'Pass', 'Pass', '2C', 'X', 'Pass') == (
        '2H', 'Longest suit other than theirs, ♥. Answering the double.')


def test_opener_rebids_over_a_one_level_overcall_and_responder_follows():
    # The handoff survey (2026-11-24): 1x (P) 1y (1z) ? always passed.
    assert bid('AS 4S 3S JH 4H AD KD 7D 5D 3D JC 3C 2C', '1D', 'Pass', '1H', '1S') == (
        '1NT', '12-14 HCP, balanced, a stopper in their suit.')
    assert bid('KS 9S 3S AH AD QD 10D 5D 3D KC 10C 7C 6C', '1D', 'Pass', '1H', '1S') == (
        '2C', '4+ ♣, 16+ HCP.')
    # No reverse on 16 with 5-4: 1♣ P 1♥ (1♠) 2♦ went for 2,110.
    assert bid('7S 4S AH 4H AD KD 9D 8D KC QC 9C 4C 2C', '1C', 'Pass', '1H', '1S')[0] == 'Pass'
    # Responder over the 1NT: a six-card suit, or a second four-card suit.
    assert bid('KS QS 3S 8H 4H 2H QD JD 6D 5D 3D 2D JC', '1C', 'Pass', '1D', '1H', '1NT', 'Pass') == (
        '2D', '6+ ♦. Rebidding my own suit.')
    assert bid('2S KH JH 10H 9H 5H AD QD 10D 3D JC 10C 4C', '1D', 'Pass', '1H', '1S', '1NT', 'Pass') == (
        '2D', '5+ ♥, 4+ ♦.')


def test_raise_of_fourth_seat_two_bid_invites():
    # The user's board (2026-11-28): P P P 2♥ P and South's 3♥ read
    # "Pre-emptive raise". Everyone passed first, so 2♥ is sound (11-15) and
    # I am a passed hand: 3♥ invites, 4♥ is game, a weak hand passes.
    calls = ('Pass', 'Pass', 'Pass', '2H', 'Pass')
    assert bid('KS 8S 4S 2S 9H 7H 3H QD 8D 5D 2D 9C 3C', *calls, dealer='East')[0] == 'Pass'
    assert bid('KS QS 4S KH 9H 7H 3H QD 8D 5D 2D 9C 3C', *calls, dealer='East') == \
        ('3H', '3+ ♥, invitational.')
    assert bid('KS QS 4S KH 10H 9H 7H 3H QD 8D 5D 3C 2C', *calls, dealer='East') == \
        ('4H', 'To play, ♥.')
    # The opener accepts on judgement points, not on HCP.
    accept, decline = 'KS 5S KH QH 10H 9H 8H 3H QD 4D 7C 5C 2C', 'AS 5S KH QH JH 9H 8H 3H KD 4D 7C 5C 2C'
    assert bid(accept, *calls, '3H', 'Pass', dealer='East')[0] == '4H'
    assert bid(decline, *calls, '3H', 'Pass', dealer='East')[0] == 'Pass'
    # A weak two is still raised pre-emptively.
    assert bid('KS 8S 4S 2S 9H 7H 3H QD 8D 5D 2D 9C 3C', '2H', 'Pass') == \
        ('3H', '3+ ♥, pre-emptive raise.')


def test_passed_advancer_does_not_answer_a_stale_double():
    # The user's board (2026-11-28): 1♣ X 2♠ P 3♦ P P 3♥ on ♠JT6 ♥Q43 ♦AK3
    # ♣8532, -200. North passed freely over 2♠ and South, the doubler, passed
    # 3♦: the double of 1♣ asks nothing any more (PASSED_ADVANCER_STANDS).
    north = 'JS 10S 6S QH 4H 3H AD KD 3D 8C 5C 3C 2C'
    calls = ('1C', 'X', '2S', 'Pass', '3D', 'Pass', 'Pass')
    assert bid(north, *calls, dealer='East')[0] == 'Pass'
    assert bid(north, '1C', 'X', '2S', dealer='East')[0] == 'Pass'
    saved = gib.PASSED_ADVANCER_STANDS, ai.STOOD_PASS
    try:
        # Either switch alone stops the 3H (ai.STOOD_PASS 'fit' covers this
        # board too); with both off it comes back.
        gib.PASSED_ADVANCER_STANDS = False
        assert bid(north, *calls, dealer='East')[0] == 'Pass'
        ai.STOOD_PASS = None
        assert bid(north, *calls, dealer='East')[0] == '3H'
    finally:
        gib.PASSED_ADVANCER_STANDS, ai.STOOD_PASS = saved


def test_defense_to_michaels_and_unusual_2nt_follows_bridgebum():
    """The user's board (2026-11-28): P 1♠ (2♠) X was alerted "Negative: 4+
    ♥, 8+ HCP", reading the Michaels cuebid as natural spades. Bridgebum's
    defense (https://www.bridgebum.com/defense_to_michaels.php and
    https://www.bridgebum.com/unusual_vs_unusual.php): the double shows
    values and penalty interest; the cuebid of their higher known suit is a
    limit raise; of the lower one, five of the fourth suit."""
    saved = gib.MICHAELS_DEFENSE, gib.UNUSUAL_DEFENSE
    try:
        gib.MICHAELS_DEFENSE = gib.UNUSUAL_DEFENSE = True
        south = '2S KH JH 9H 4H AD QD 6D 3D KC 8C 5C 2C'
        call, why = bid(south, 'Pass', '1S', '2S', dealer='West')
        assert call == 'X' and why.startswith('Values') and '♥' not in why, why
        # 13 HCP, two spades, three hearts: it used to pass ("Nothing to show").
        assert bid('2S 3S KH JH 9H AD QD 6D 3D KC 8C 5C 2C', 'Pass', '1S', '2S', dealer='West')[0] == 'X'
        # A strong hand always has a call (the whole-auction audit,
        # 2026-11-28: 15 HCP passed 1♥ (2♥)): the double without a fit...
        assert bid('AS QS KH JH AD QD 6D 3D KC 8C 5C 2C 3C', 'Pass', '1H', '2H', dealer='West')[0] == 'X'
        assert bid('AS QS 3S KH JH 2H AD QD 6D KC 8C 5C 2C', 'Pass', '1C', '2C', dealer='West')[0] == 'X'
        # ...the cuebid with one.
        assert bid('AS QS 3S KH JH 2H AD QD 6D KC 8C 5C 2C', 'Pass', '1H', '2H', dealer='West')[0] == '2S'
        # Limit raise: the cuebid of their known suit (hearts over 1♠).
        assert bid('2S 3S QS KH JH AD QD 6D 3D KC 8C 5C 2C', 'Pass', '1S', '2S', dealer='West')[0] == '3H'
        # Over 1♦ (2♦ both majors) the higher major is the raise.
        assert bid('2S 3S QS KH JH AD QD 6D 3D KC 8C 5C 2C', 'Pass', '1D', '2D', dealer='West')[0] == '2S'
        # Over 1♥ (2NT): 3♣ is game forcing with five spades, 3♦ the raise.
        assert bid('KS QS 10S 4S 3S 4H AD QD 6D 3D KC 8C 5C', 'Pass', '1H', '2NT', dealer='West')[0] == '3C'
        assert bid('KS QS 10S 4H 3H 2H AD QD 6D 3D KC 8C 5C', 'Pass', '1H', '2NT', dealer='West')[0] == '3D'
        north = 'AH KH JH 9H 4H AS 5S KD 6D 3D 8C 5C 2C'
        assert bid(north, 'Pass', '1H', '2NT', '3D', 'Pass', dealer='West') == ('3H', 'Minimum, ♥.')
        # Follow-ups: opener doubles their run-out with four, responder with
        # three and 12+ once it comes round; then the double stands.
        assert bid('AS KS JS 9S 4S QH 10H 9H 5H KD 6D 3D 8C', 'Pass', '1S', '2S', 'X', '3H',
                   dealer='West') == ('X', 'Penalty: 4+ ♥.')
        assert bid(south, 'Pass', '1S', '2S', 'X', '3H', 'Pass', 'Pass', dealer='West') == \
            ('X', 'Penalty: 3+ ♥.')
        assert bid('AS KS JS 9S 4S 3S QH 10H KD 6D 3D 8C 7C', 'Pass', '1S', '2S', 'X', '3H',
                   'Pass', 'Pass', 'X', 'Pass', dealer='West')[0] == 'Pass'
        calls = [(PLAYERS[(PLAYERS.index('West') + k) % 4], c)
                 for k, c in enumerate(('Pass', '1H', '2H', 'X'))]
        assert ai._call_shows(calls, 3) == set()
    finally:
        gib.MICHAELS_DEFENSE, gib.UNUSUAL_DEFENSE = saved


# ── No game on a known 8-card minor fit outside a game force (GAME_MINOR_8) ───

def test_no_3nt_on_an_eight_card_minor_fit():
    """1♦ 1♠ 2♥ 3♦: the fit is eight and nothing forces game, so opener
    passes 3♦ instead of bidding 3NT (fresh deal 2144, seed 7M: +510)."""
    north = 'KS 2S KH QH 8H 6H AD KD 9D 7D 6D JC 9C'
    auction = ('1D', 'Pass', '1S', 'Pass', '2H', 'Pass', '3D', 'Pass')
    call, _ = bid(north, *auction, dealer='North')
    assert call == 'Pass', call
    saved = gib.GAME_MINOR_DOWN
    gib.GAME_MINOR_DOWN = False
    try:
        call, _ = bid(north, *auction, dealer='North')
    finally:
        gib.GAME_MINOR_DOWN = saved
    assert call == '3NT', call


def test_rebid_minor_reads_five_for_the_stop():
    """1♣ 1♠ 2♣: opener's rebid shows five or six clubs, so with four the fit
    is nine and the 8-card stop leaves game alone (MINOR_REBID_READ_FIVE)."""
    south = 'KS JS 7S 2S JH 7H 6H KD 4D KC QC 7C 4C'
    saved = (gib.MINOR_REBID_BAR, gib.MINOR_REBID_READ_FIVE)
    try:
        gib.MINOR_REBID_BAR = 28
        call, _ = bid(south, '1C', 'Pass', '1S', 'Pass', '2C', 'Pass', dealer='North')
        assert call == '5C', call
        gib.MINOR_REBID_READ_FIVE = False
        call, _ = bid(south, '1C', 'Pass', '1S', 'Pass', '2C', 'Pass', dealer='North')
        assert call != '5C', call
    finally:
        gib.MINOR_REBID_BAR, gib.MINOR_REBID_READ_FIVE = saved


def test_unpassed_responders_one_level_suit_forces_opener_over_their_overcall():
    # The user's board (2026-11-28): 1♣ (1♦) 1♥ (P) was passed out on
    # ♠8732 ♥4 ♦AK6 ♣KJ952; the 1♦ overcall does not take away the force.
    east = '8S 7S 3S 2S 4H AD KD 6D KC JC 9C 5C 2C'
    west = 'QS 10S 9S 6S AH QH 7H 6H 3H 2H 8D AC 4C'
    saved = gib.ONE_LEVEL_FORCING
    try:
        gib.ONE_LEVEL_FORCING = False
        assert bid(east, '1C', '1D', '1H', 'Pass', dealer='East')[0] == 'Pass'
        gib.ONE_LEVEL_FORCING = True
        assert bid(east, '1C', '1D', '1H', 'Pass', dealer='East') == ('1S', '4+ ♠.')
        assert bid(west, '1C', '1D', '1H', 'Pass', '1S', 'Pass', dealer='East')[0] == '2S'
        # Over a takeout double too.
        assert bid(east, '1C', 'X', '1H', 'Pass', dealer='East')[0] == '1S'
        # Fourth hand bid over 1♥: partner gets another call, opener may pass.
        assert bid(east, '1C', '1D', '1H', '2D', dealer='East')[0] != '1S'
        # A passed responder's new suit is not forcing.
        assert bid(east, 'Pass', 'Pass', '1C', '1D', '1H', 'Pass', dealer='West')[0] in (
            'Pass', '1S')
    finally:
        gib.ONE_LEVEL_FORCING = saved


def test_opener_reads_the_cuebid_over_michaels_as_a_raise():
    # Combined PR check (2026-11-30, fresh deal 952 seed 9M): 1♥ (2♥ Michaels)
    # 2♠ is responder's limit raise of hearts, but opener's two-level forcing
    # rule read it as spades and bid 4♠, doubled, -1,900.
    north = 'KS QS 3S KH 10H 8H 4H 2H 8D KC QC 10C 9C'
    assert bid(north, 'Pass', '1H', '2H', '2S', 'Pass', dealer='West') == ('4H', 'To play, ♥.')
    south = 'AS 9S 6S 8H 7H 5H 3H 2H KD 10D AC JC 6C'
    assert bid(south, '1H', '2H', '2S', 'Pass', dealer='South') == ('3H', 'Minimum, ♥.')


def test_double_fit_after_the_lower_cuebid_over_michaels():
    # The user's review of PR #77 (2026-11-30): 1♣ (2♣) 2♥ (5+ ♦, forcing)
    # P 3♦ "To play" P 4♦ P P, with ♣KJT96 opposite ♣A543 unseen. Opener
    # raises with three, forcing; responder's 4♣ shows the double fit;
    # opener bids game in the longer fit.
    opener = 'AS 9S 6S 8H 7H KD QD 2D KC 10C 9C JC 6C'
    responder = 'KS 8S 2S 6H AD JD 9D 8D 7D AC 5C 4C 3C'
    calls = ('1C', '2C', '2H', 'Pass')
    assert bid(opener, *calls, dealer='North') == ('3D', '3+ ♦. Forcing.')
    calls += ('3D', 'Pass')
    assert bid(responder, *calls, dealer='North') == ('4C', '4+ ♣, double fit.')
    calls += ('4C', 'Pass')
    assert bid(opener, *calls, dealer='North') == ('5C', 'To play, ♣.')        # 14 JP
    # Game only with extras (DOUBLE_FIT_GAME_JUDGE): a minimum passes 4♣
    # with five clubs, else corrects to the 5-3 diamond fit.
    assert bid('AS 9S 6S 8H 7H KD QD 2D 3D KC 10C 9C 6C', *calls, dealer='North') == (
        '4D', 'Minimum, ♦.')
    assert bid('QS 9S 6S 8H 7H KD 3D 2D KC 10C 9C JC 6C', *calls, dealer='North') == (
        'Pass', 'Minimum.')
    saved = gib.DOUBLE_FIT_CUE
    try:
        gib.DOUBLE_FIT_CUE = False
        gib.INTERFERENCE_READ = False     # the old reading: 2♥ was natural
        assert bid(opener, '1C', '2C', '2H', 'Pass', dealer='North')[0] == '3D'
        assert bid(responder, '1C', '2C', '2H', 'Pass', '3D', 'Pass', dealer='North')[0] == '4D'
    finally:
        gib.DOUBLE_FIT_CUE = saved
        gib.INTERFERENCE_READ = True


def test_opener_passes_a_minimum_over_their_bid_after_the_cuebid_raise():
    # The user (2026-11-30): 1♥ (2♥) 2♠ (3♣) with a minimum, pass; partner
    # gets another call. 3♥ shows a little extra.
    minimum = 'QS 4S 3S AH 10H 8H 4H 2H 8D KC 8C 7C 2C'
    assert bid(minimum, '1H', '2H', '2S', '3C', dealer='South') == ('Pass', 'Minimum.')
    assert bid(minimum, '1H', '2H', '2S', 'Pass', dealer='South') == ('3H', 'Minimum, ♥.')
    extra = 'KS 4S 3S AH QH 8H 4H 2H 8D KC QC 7C 2C'          # 13 JP
    assert bid(extra, '1H', '2H', '2S', '3C', dealer='South') == ('3H', 'Competing, ♥: a little extra.')
    responder = 'KS 9S 6S 8S 5H 3H 2H AD 10D 9D 6D 7C 2C'
    assert bid(responder, '1H', '2H', '2S', '3C', 'Pass', 'Pass', dealer='South') == (
        '3H', 'Competing, ♥.')
    holding = 'KS 9S 6S 5H 3H 2H AD 10D 9D QC 10C 9C 2C'
    assert bid(holding, '1H', '2H', '2S', '3C', 'Pass', 'Pass', dealer='South') == (
        'X', 'Penalty: 4+ ♣.')


def test_fourth_seat_two_bid_is_six_and_opener_competes_after_the_jump():
    # Fresh deal 117 seed 7M (the user, 2026-12-01): P P P 2♥ on seven hearts,
    # West passed with four trumps, and 1♥ (2♥) 4♥ (4♠) P let 4♠ make.
    seven = 'AH KH 10H 9H 7H 5H 4H KD QD 10D 7D 7C 2C'
    six = 'AH KH 10H 9H 7H 5H KD QD 10D 7D 2D 7C 2C'
    assert bid(seven, 'Pass', 'Pass', 'Pass', dealer='West')[0] == '1H'
    assert bid(six, 'Pass', 'Pass', 'Pass', dealer='West') == ('2H', '6 ♥, 11-15 points. Fourth seat.')
    # West's 6 judgement points and four trumps stay short of an invitation.
    west = 'AS 10S 8S 8H 6H 3H 2H JD 9D 6D 5D AC 10C'
    calls = ('Pass', 'Pass', 'Pass', '2H', 'Pass')
    assert bid(west, *calls, dealer='South') == (
        'Pass', 'Not enough for game opposite a fourth-seat two-bid.')
    # After partner's jump to 4♥ and their 4♠, seven trumps compete to 5♥.
    assert bid(seven, '1H', '2H', '4H', '4S', dealer='West')[0] == '5H'
    assert bid(six, '1H', '2H', '4H', '4S', dealer='West') == ('Pass', 'Partner placed the contract.')


def test_opener_invites_2nt_after_support_double_and_minimum():
    # The user's rule, 2026-12-07: 1x (P) 1y (2z) X (P) 2y (P) ? passes unless
    # 18+ with their suit stopped, then 2NT invites. Measured to lose: off.
    calls = ('1D', 'Pass', '1H', '2C', 'X', 'Pass', '2H', 'Pass')
    spades = ('1D', 'Pass', '1S', '2C', 'X', 'Pass', '2S', 'Pass')
    strong = 'KS QS 3S 10H 6H KD QD 9D 6D KC QC 10C 2C'
    assert gib.SUPPORT_X_2NT is None and bid(strong, *spades)[0] == 'Pass'
    gib.SUPPORT_X_2NT = 18
    try:
        assert bid(strong, *spades) == ('2NT', 'Invitational, 18+ points, ♣ stopped.')
        # 19 HCP is only 16 judgement points here: aces count 1.
        assert bid('KS 8S 3S 10H 6H 2H AD KD QD 6D AC KC 10C', *spades)[0] == 'Pass'
        assert bid('AS KS 10S 2S QH JH 9H AD KD JD 8D 4D 10C', *calls)[0] == 'Pass'  # no club stopper
        two = calls + ('2NT', 'Pass')
        assert bid('KS QS 4S KH 8H 7H 5H 9D 4D QC 5C 4C 3C', *two) == ('3NT', 'Accepting. To play.')
        assert bid('QS 9S 4S QH 8H 7H 5H 9D 4D 6C 5C 4C 3C', *two) == ('Pass', 'Minimum: no game.')
        assert bid('QS 9S QH 8H 7H 5H 2H 9D 4D 6C 5C 4C 3C', *two) == ('3H', '5+ ♥, minimum. To play.')
    finally:
        gib.SUPPORT_X_2NT = None


def test_opener_over_their_four_level_jump_after_our_preemptive_raise():
    # The user's rule, 2026-12-07: 1M (2y) 3M (4y) ? -- 5M on extra shape,
    # otherwise pass (the double on extra strength measured to lose: off).
    assert bid('AS QS AH KH QH 10H 3H 2H 7D 5D 3D KC 9C', '1H', '2S', '3H', '4S') == (
        '5H', 'Extra shape. To play, ♥.')
    assert bid('QH JH 9H 8H 5H AD QD 6D 4D 2D 6C 4C 2C', '1H', '2S', '3H', '4S')[0] == '5H'
    assert bid('AS QS 4S AH KH QH 10H 3H KD 5D 3D KC 9C', '1H', '2S', '3H', '4S') == (
        'Pass', 'No extra values.')
    # 4♥ is still there over 4♦: the fallback decides, not this rule.
    assert ai._preempt_raise_five('West', hand('AS QS 4S AH KH QH 10H 3H KD 5D 3D KC 9C'),
                                  after('1H', '2D', '3H', '4D'), [], ('Pass', '')) is None


def test_responder_raises_or_passes_over_a_doubled_preempt():
    # The user's rule, 2026-12-07: 2x/3x (X) ? raise to the total trumps' level
    # with 3+, otherwise pass.
    assert bid('AS 9S 8S QH 6H 4H 3H 6D 5D 3D KC 10C 8C', '2S', 'X') == ('3S', '3+ ♠, competitive.')
    assert bid('KS QS JS 4S 3S QH 9H 2H QD JD 6D 4D 5C', '2H', 'X') == ('3H', '3+ ♥, competitive.')
    assert bid('KS 7S 6S 2S KH 9H 8H 2H JD 8D 3D KC 10C', '2H', 'X')[0] == '4H'   # GIB's own jam
    assert bid('QS JS 7S 8H 2H AD 8D 7D 5D 8C 7C 4C 3C', '2H', 'X') == ('Pass', 'Fewer than 3 ♥.')
    assert bid('4S KH JH 10H 8H 6H 5H 3H 5D 2D AC 8C 2C', '3S', 'X') == ('Pass', 'Fewer than 3 ♠.')


def test_lebensohl_over_their_weak_two_doubled():
    # The user's system, 2026-12-07, from bridgebum's Lebensohl over weak twos,
    # as measured and kept: the 2NT relay for a weak hand that must bid at three.
    # Two of a suit when it is there, on any hand short of game.
    assert bid('KS 10S 3S 2S JH 4H 3H 9D 3D 2D 9C 7C 2C', '2H', 'X', 'Pass') == (
        '2S', 'Longest suit other than theirs. Answering the double, ♠.')
    assert bid('JS 5S 4S 9H 10D 8D 7D 6D 3D 10C 8C 4C 3C', '2H', 'X', 'Pass') == (
        '2NT', 'Lebensohl: weak. Asks for 3♣.')
    relay = ('2H', 'X', 'Pass', '2NT', 'Pass')
    assert bid('AS QS 4S 2S 6H AD KD 5D 3D KC QC 6C 2C', *relay) == ('3C', 'Relay, forced. Artificial.')
    assert bid('JS 5S 4S 9H 10D 8D 7D 6D 3D 10C 8C 4C 3C', *relay, '3C', 'Pass') == (
        '3D', 'Weak. To play, ♦.')
    weak = '9S 8S QH 8H 7H 5H 2H KD JD 6D 5C 4C 2C'
    assert bid(weak, '2S', 'X', 'Pass')[0] == '2NT'
    assert bid(weak, '2S', 'X', 'Pass', '2NT', 'Pass', '3C', 'Pass')[0] == '3H'
    # A three-level suit at once: 8+ points (high cards and length).
    assert bid('9S 8S 7H 5H KD QD JD 8D 6D AC 5C 4C 2C', '2S', 'X', 'Pass') == (
        '3D', '8+ points, longest suit, ♦.')
    # Five of the unbid major and 9+ points: game, where three is its cheapest.
    assert bid('9S 8S KH QH 8H 7H 5H AD 6D 5D 5C 4C 2C', '2S', 'X', 'Pass') == (
        '4H', '5+ ♥, 9+ points. To play.')


def test_no_takeout_double_over_their_strong_2c():
    """The user's board, 2026-12-08: 2♣ P 2♦ P 2NT P 3♠ P 4♣, and West
    doubled the natural 4♣ "Takeout: 13+ HCP". Over their strong 2♣ a double
    is only lead-directing or a penalty double of their game."""
    west = 'QS 9S 8S KH QH JH 9H 6H AD 10D 6D 4D JC'
    calls = ('2C', 'Pass', '2D', 'Pass', '2NT', 'Pass', '3S', 'Pass', '4C')
    assert bid(west, *calls, dealer='South')[0] == 'Pass'
    gib.STRONG_2C_NO_TAKEOUT = False
    try:
        assert bid(west, *calls, dealer='South')[0] == 'X'
    finally:
        gib.STRONG_2C_NO_TAKEOUT = True


def test_our_strong_2c_stays_forcing_when_they_bid():
    """The user's board, 2026-12-08: 2♣ P 2♦ P 2♠ 3♥ P P P, sold out with
    3NT and 5♣ cold. North's pass is forcing; South bids a suit over 3♥
    (the user's pick, 2026-12-08: suit bids only, as measured)."""
    north = '6S 5S 10H KD 9D 8D 7D 2D QC 9C 6C 5C 4C'
    south = 'AS KS JS 7S 2S AH 8H QD JD AC KC 10C 8C'
    calls = ('2C', 'Pass', '2D', 'Pass', '2S', '3H')
    assert bid(north, *calls, dealer='South') == ('Pass', gib.GF_2C_FORCING_PASS)
    assert bid(south, *calls, 'Pass', 'Pass', dealer='South')[0] == '3S'
    # Measured worse and off: a penalty double with four of their suit, 3NT.
    four = 'AS KS JS 7S 2S AH 8H 6H 4H AC KC 10C 8C'
    assert bid(four, *calls, 'Pass', 'Pass', dealer='South')[0] == '3S'
    gib.GF_2C_PENALTY_LEN, gib.GF_2C_NT = 4, True
    try:
        assert bid(four, *calls, 'Pass', 'Pass', dealer='South')[0] == 'X'
        assert bid(south, *calls, 'Pass', 'Pass', dealer='South')[0] == '3NT'
    finally:
        gib.GF_2C_PENALTY_LEN, gib.GF_2C_NT = 0, False
    # 2♣ 2♦ 2NT is not forcing: no change there.
    assert not gib._strong_2c_forced(gib.Ctx('South', hand(south), after(
        '2C', 'Pass', '2D', 'Pass', '2NT', '3H', 'Pass', 'Pass', dealer='South')))


def test_converting_pass_states_its_length_for_declarer():
    # The user's idea (2026-12-08): a doubled declarer knows the defender who
    # left it in holds the trumps. 1♦ (2♣) P (P) X P: West passes for penalty
    # on ♣QT94; the alert says how many, so the count reads 4+ ♣ from trick 1.
    auction = after('Pass', '1D', '2C', 'Pass', 'Pass', 'X', 'Pass')
    call, alert = ai.ai_bid_explained('West', hand('7S 6S AH QH 7H 6H 3H 9D 3D QC 10C 9C 4C'),
                                      auction)
    assert call == 'Pass' and alert == "Penalty: converting partner's double, 4+ ♣.", alert
    calls = [(w, c) for w, c in auction.calls] + [('West', call)]
    shown = ai.shown_lengths(calls, {len(calls) - 1: alert})
    assert shown['West'].get('C') == 4
    old = gib.CONVERT_LENGTH_ALERT
    try:
        gib.CONVERT_LENGTH_ALERT = False
        call, alert = ai.ai_bid_explained('West', hand('7S 6S AH QH 7H 6H 3H 9D 3D QC 10C 9C 4C'),
                                          auction)
        assert alert == "Penalty: converting partner's double, length in ♣."
    finally:
        gib.CONVERT_LENGTH_ALERT = old


def test_doubled_transfer_not_completed_does_not_crash():
    # USBC vugraph deals 08280 and 08110 (2026-12-13): after 1NT P 2♦ X the
    # opener redoubled or passed, so opener's second call is not the major;
    # _nt_opener_third read strain_of(seq[2]) as a suit and raised KeyError.
    west = 'KS JS 10S 9S 3S QH 6H 2H QD 5D AC KC 8C'
    calls = ('1NT', 'Pass', '2D', 'X', 'XX', 'Pass', '3NT', 'Pass')
    call, _ = bid(west, *calls, dealer='West')
    assert call in after(*calls, dealer='West').legal_calls()
    east = 'QS JS 2S AH 7H 6H 5H 4H 8D 6D AC 10C 6C'
    calls = ('Pass', '1NT', 'Pass', '2D', 'X', 'Pass', 'Pass', '2NT', 'Pass', '3NT', 'Pass')
    call, _ = bid(east, *calls, dealer='South')
    assert call in after(*calls, dealer='South').legal_calls()


def test_preempt_floor_at_favourable_vulnerability():
    # USBC vugraph study (2026-12-13): experts pre-empt with 0-5 HCP at
    # favourable vulnerability. With PREEMPT_FAV_MIN the floor drops there only.
    weak = '9S 4S QH JH 10H 8H 7H 6H 3D 2D 8C 5C 3C'      # 3 HCP, six hearts
    saved = gib.PREEMPT_FAV_MIN
    try:
        gib.PREEMPT_FAV_MIN = 3
        for vul, expect in (('E/W', '2H'), ('None', 'Pass'), ('Both', 'Pass'), ('N/S', 'Pass')):
            a = AuctionState(dealer='North', vulnerability=vul)
            call, alert = ai.ai_bid_explained('North', hand(weak), a)
            assert call == expect, (vul, call)
            if call == '2H':
                assert alert == '6 ♥, 3-10 HCP. Weak two.'
        gib.PREEMPT_FAV_MIN = None
        a = AuctionState(dealer='North', vulnerability='E/W')
        assert ai.ai_bid_explained('North', hand(weak), a)[0] == 'Pass'
    finally:
        gib.PREEMPT_FAV_MIN = saved


def test_slam_bid_out_of_nowhere_is_doubled():
    """The user's board, 2026-12-15: South opened 6♠ and West (♠K42) and East
    (♠T96) passed it out, the penalty double needing four trumps. 6♠ takes six
    tricks double dummy. With SLAM_SHOT_X West doubles on points alone and East
    leaves it in; with it off, both pass. A slam reached through an auction is
    left to the trump rule."""
    west = 'KS 4S 2S KH 8H 5H AD JD 8D 7D 6D 9C 4C'
    east = '10S 9S 6S AH JH 10H KD QD 9D 3D JC 10C 5C'
    saved = ai.SLAM_SHOT_X
    try:
        for on in (True, False):
            ai.SLAM_SHOT_X = on
            assert bid(west, '6S', dealer='South') == (
                ('X', ai.SLAM_SHOT_ALERT) if on else ('Pass', 'No action.'))
            assert bid(east, '6S', 'Pass', 'Pass', dealer='South')[0] == ('X' if on else 'Pass')
        ai.SLAM_SHOT_X = True
        assert bid(east, '6S', 'X', 'Pass', dealer='South')[0] == 'Pass'
        # Their slam came after an auction: three trumps don't double it.
        assert bid(west, '1S', 'Pass', '4NT', 'Pass', '5H', 'Pass', '6S',
                   dealer='South')[0] == 'Pass'
        assert len(ai.SLAM_SHOT_ALERT) < 70
        # The doubler needs SLAM_SHOT_OWN_JP (8) of its own: a 6 JP hand,
        # which partner's unshown middle would have carried, passes.
        weak = 'KS 4S 2S 9H 8H 5H JD 8D 7D 6D 9C 4C 3C'
        assert bid(weak, '6S', dealer='South') == ('Pass', 'No action.')
    finally:
        ai.SLAM_SHOT_X = saved


def test_their_3nt_doubled_when_our_side_showed_the_values():
    """The user's board, 2026-12-15: 1NT (2♣) X (3NT), passed out; 3NT took
    six tricks double dummy. With NT_PENALTY_X East, who heard 15-17 from
    partner, doubles in the pass-out seat. A Blackwood 4NT is never doubled
    for penalty."""
    east = 'AS 5S 2S JH 9H 5H 4H AD 9D 3D 2D 9C 4C'
    saved = ai.NT_PENALTY_X
    try:
        for bar, want in ((None, 'Pass'), (20, 'X'), (24, 'Pass')):
            ai.NT_PENALTY_X = bar
            auction = AuctionState(dealer='West', vulnerability='None')
            alerts = {}
            for call in ('1NT', '2C', 'X', '3NT', 'Pass', 'Pass'):
                p = auction.current_player()
                if p != 'South':
                    alerts[len(auction.calls)] = ai.ai_bid_explained(
                        p, hand({'West': 'QS 10S 8S 3S AH 10H 8H QD 10D 4D AC KC 8C',
                                 'North': 'KS 7S 6S KH 3H 2H JD QC JC 7C 6C 5C 2C',
                                 'East': east}[p]), auction)[1]
                auction.apply_call(p, call)
            call, why = ai.ai_bid_explained('East', hand(east), auction, alerts)
            assert call == want, (bar, call, why)
            if call == 'X':
                assert why == ai.NT_PENALTY_ALERT
        ai.NT_PENALTY_X = 20
        auction = after('1NT', 'Pass', 'Pass', '2S', 'Pass', '4NT', dealer='West')
        alerts = {0: '15-17 HCP, balanced.', 5: 'Keycard Blackwood for ♠. Artificial.'}
        assert ai.ai_bid_explained('East', hand(east), auction, alerts)[1] != ai.NT_PENALTY_ALERT
        alerts[5] = 'To play.'
        assert ai.ai_bid_explained('East', hand(east), auction, alerts) == ('X', ai.NT_PENALTY_ALERT)
    finally:
        ai.NT_PENALTY_X = saved


def test_misfit_counts_toward_the_penalty_double():
    """The user's board (2026-12-22): P 1H 3D X P 3H P P, North K92 T8754 AK
    832 counted 9 JP + 4 for the fifth trump + 6 for partner's weak jump = 19
    and passed; 3H took four tricks double dummy. East bid hearts alone and
    West never supported them: PENALTY_MISFIT_JP adds 4."""
    hands = {'North': 'KS 9S 2S 10H 8H 7H 5H 4H AD KD 8C 3C 2C',
             'East': '7S 3S AH KH QH JH 6H 2H 6D 3D 2D QC 4C',
             'South': 'JS 10S 4S 9H 3H QD JD 10D 9D 7D 4D JC 9C',
             'West': 'AS QS 8S 6S 5S 8D 5D AC KC 10C 7C 6C 5C'}

    def robots():
        a = AuctionState(dealer='North', vulnerability='None')
        while not a.is_complete:
            seat = a.current_player()
            a.apply_call(seat, ai.ai_bid_explained(seat, hand(hands[seat]), a)[0])
        return [c for _, c in a.calls]

    assert ai.PENALTY_MISFIT_JP == 4
    calls = robots()
    assert calls[:8] == ['Pass', '1H', '3D', 'X', 'Pass', '3H', 'Pass', 'Pass'], calls
    assert calls[8] == 'X', calls
    old = ai.PENALTY_MISFIT_JP
    ai.PENALTY_MISFIT_JP = None
    try:
        assert robots()[8] == 'Pass'
    finally:
        ai.PENALTY_MISFIT_JP = old


def test_misfit_bonus_only_from_the_three_level():
    """PENALTY_MISFIT_LEVEL 3, the user's pick (2026-12-22): fresh seed 17,
    deal 296. 1D (2C) 2H P 2S P P: West bid spades alone, East never named
    them, but 2S is a two-level bid, so South passes as it did without the
    bonus. Counted at every level, South would double."""
    hands = {'North': '6S 4S AH 10H 9H 8H 7H KD QD 6D KC 6C 4C',
             'East': 'KS JS 8S 3S 2S JH 5H 2H 8D 7D 4D 2D 9C',
             'South': 'AS QS 10S 7S KH 4H AD 9D 5D 3D 8C 7C 2C',
             'West': '9S 5S QH 6H 3H JD 10D AC QC JC 10C 5C 3C'}

    def robots():
        a = AuctionState(dealer='South', vulnerability='E/W')
        alerts = {}
        while not a.is_complete:
            seat = a.current_player()
            call, alerts[len(a.calls)] = ai.ai_bid_explained(seat, hand(hands[seat]), a, alerts)
            a.apply_call(seat, call)
        return [c for _, c in a.calls]

    assert ai.PENALTY_MISFIT_LEVEL == 3
    calls = robots()
    assert calls == ['1D', '2C', '2H', 'Pass', '2S', 'Pass', 'Pass', 'Pass'], calls
    saved = ai.PENALTY_MISFIT_LEVEL, ai.PENALTY_MISFIT_JP
    try:
        ai.PENALTY_MISFIT_JP = None
        assert robots() == calls
        ai.PENALTY_MISFIT_JP, ai.PENALTY_MISFIT_LEVEL = 4, None
        assert robots()[7] == 'X'
    finally:
        ai.PENALTY_MISFIT_LEVEL, ai.PENALTY_MISFIT_JP = saved
