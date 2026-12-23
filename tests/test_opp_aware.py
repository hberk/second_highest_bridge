"""The opponents' bids are read with ours (gib.INTERFERENCE_READ, the user,
2026-12-01: "I don't get why we ever ignore the opponents"), and the fixes
picked with it: MISFIT_RUN, ADVANCE_FIRST_ONLY, ai.SAVE_DOUBLE and
FOURTH_SEAT_COMPETE. Boards from the PR #77 comparison
(/mnt/project-files/big-losses-dec1/REPORT.md)."""
from __future__ import annotations
import sys
from pathlib import Path

root_dir = Path(__file__).resolve().parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

import ai
import gib
from card import Card
from game import AuctionState


def hand(text: str) -> list:
    return [Card(token[-1], token[:-1]) for token in text.split()]


def after(calls: str, dealer: str, vul: str = 'None') -> AuctionState:
    auction = AuctionState(dealer=dealer, vulnerability=vul)
    for call in calls.split():
        auction.apply_call(auction.current_player(), call)
    return auction


def bid(cards: str, calls: str, dealer: str, vul: str = 'None') -> tuple:
    a = after(calls, dealer, vul)
    return ai.ai_bid_explained(a.current_player(), hand(cards), a)


NORTH_935 = 'KS 3S AH QH JH 10H 9H 4H 2H KD QD 6D 6C'


def test_contested_jump_is_natural_not_a_splinter():
    # 1♥ (2NT) 3♠: over their bid 3♠ is natural, not a heart splinter.
    a = after('Pass Pass 1H 2NT 3S X', 'South', 'N/S')
    ctx = gib.Ctx('North', hand(NORTH_935), a)
    assert gib._shown_lengths(ctx.seq, 1, ctx.natural, ctx.contest) == {'C': 0, 'D': 0, 'H': 0, 'S': 4}
    gib.INTERFERENCE_READ = False
    try:
        ctx = gib.Ctx('North', hand(NORTH_935), a)
        assert gib._shown_lengths(ctx.seq, 1, ctx.natural, ctx.contest)['H'] == 4
    finally:
        gib.INTERFERENCE_READ = True


def test_seven_card_suit_runs_from_partners_doubled_misfit():
    # Seed 9M deal 935: North passed 3♠ doubled (-1,100); 3♥ makes.
    assert bid(NORTH_935, 'Pass Pass 1H 2NT 3S X', 'South', 'N/S') == (
        '4H', '7+ ♥, misfit: running from the double.')
    saved = gib.MISFIT_RUN
    try:
        gib.MISFIT_RUN = None
        assert bid(NORTH_935, 'Pass Pass 1H 2NT 3S X', 'South', 'N/S')[0] == 'Pass'
    finally:
        gib.MISFIT_RUN = saved


def test_michaels_bidder_is_not_asked_for_a_stopper():
    # Seed 8M deal 24: 1♥ (2♥) 2♠ (P) 3♥ (P) P (3♠): West's own 2♥ was read as
    # hearts and North's 2♠ cuebid as their spades, so 3♠ "asked for a stopper"
    # and West bid 3NT on ♠KQJT7, partner's choice of West's major.
    west = 'KS QS JS 10S 7S 9H QD JD 7D 6D 3D 9C 8C'
    calls = '1H 2H 2S Pass 3H Pass Pass 3S Pass'
    assert bid(west, calls, 'South', 'E/W')[0] != '3NT'
    gib.INTERFERENCE_READ = False
    try:
        assert bid(west, calls, 'South', 'E/W') == ('3NT', '♠ stopper.')
    finally:
        gib.INTERFERENCE_READ = True


def test_their_cuebid_of_our_suit_is_not_theirs():
    a = after('1H 2H 2S Pass 3H Pass Pass 3S Pass', 'South', 'E/W')
    ctx = gib.Ctx('West', hand('KS QS JS 10S 7S 9H QD JD 7D 6D 3D 9C 8C'), a)
    assert 'S' not in gib._their_suits(ctx) and 'H' in gib._their_suits(ctx)


def test_advancer_who_passed_is_not_sent_back_to_the_first_call():
    # Seed 9M deal 16: South passed 3♥ "No fit to compete", then bid 5♥ on ♥98.
    south = 'JS 9S 8S 9H 8H 7D 5D 4D JC 10C 6C 5C 2C'
    calls = '1S 2S 3H Pass 4S Pass Pass'
    assert bid(south, calls, 'West', 'Both')[0] == 'Pass'
    gib.ADVANCE_FIRST_ONLY = False
    try:
        assert bid(south, calls, 'West', 'Both')[0] == '5H'
    finally:
        gib.ADVANCE_FIRST_ONLY = True


def test_their_save_over_our_game_is_doubled():
    west = 'KS 10S 7S 6S 4S 2S KH 7H 9D AC QC 7C 4C'
    calls = '1S 2S 3H Pass 4S Pass Pass 5H'
    assert bid(west, calls, 'West', 'Both')[0] == '5S'      # off: measured worse
    ai.SAVE_DOUBLE = True
    try:
        assert bid(west, calls, 'West', 'Both') == ('X', 'Penalty: their save over our game.')
    finally:
        ai.SAVE_DOUBLE = False


def test_four_trumps_compete_over_a_fourth_seat_minor():
    # Seed 9M deal 894: P P P 2♦ P P (X) P (2♥), South passed with four trumps.
    south = '4S 3S QH 6H 3H AD 6D 4D 2D AC 9C 8C 6C'
    calls = 'Pass Pass Pass 2D Pass Pass X Pass 2H'
    assert bid(south, calls, 'East', 'Both') == ('3D', '4+ ♦, competing.')
    # Three trumps: still a pass.
    assert bid('4S 3S QH 6H 3H 2H AD 6D 4D AC 9C 8C 6C', calls, 'East', 'Both')[0] == 'Pass'
    gib.FOURTH_SEAT_COMPETE = False
    try:
        assert bid(south, calls, 'East', 'Both')[0] == 'Pass'
    finally:
        gib.FOURTH_SEAT_COMPETE = True


def test_cuebid_raise_counts_the_support_it_promises():
    # PR #79 review: 1♥ (2♣) 3♣ is "3+ ♥"; opener counted four.
    a = after('1H 2C 3C Pass', 'South')
    ctx = gib.Ctx('South', hand('AS 4S KH QH 9H 8H 7H KD 6D 5D JC 9C 3C'), a)
    assert gib._shown_lengths(ctx.seq, 1, ctx.natural, ctx.contest)['H'] == 3
    a = after('1D 2C 3C Pass', 'South')       # 1♦'s cuebid raise needs four
    ctx = gib.Ctx('South', hand('AS 4S KH QH 9H 8D 7D KD 6D 5D JC 9C 3C'), a)
    assert gib._shown_lengths(ctx.seq, 1, ctx.natural, ctx.contest)['D'] == 4
    gib.CUE_RAISE_SUPPORT = False
    try:
        a = after('1H 2C 3C Pass', 'South')
        ctx = gib.Ctx('South', hand('AS 4S KH QH 9H 8H 7H KD 6D 5D JC 9C 3C'), a)
        assert gib._shown_lengths(ctx.seq, 1, ctx.natural, ctx.contest)['H'] == 4
    finally:
        gib.CUE_RAISE_SUPPORT = True


def test_raise_of_a_weak_jump_overcall_counts_judgement_points():
    # 5 HCP, 7 judgement points (six spades): the pre-emptive raise.
    north = 'QS 9S 8S 7S 6S 4S KH 7H 3H 8D 5D 4D 2C'
    assert bid(north, '1C 2H Pass', 'North') == ('3H', '3+ ♥, pre-emptive raise.')
    gib.WJO_RAISE_JP = False
    try:
        assert bid(north, '1C 2H Pass', 'North')[0] == 'Pass'
    finally:
        gib.WJO_RAISE_JP = True


def test_only_a_keycard_ask_makes_six_the_slam():
    assert ai._our_keycard_ask('South', after('1H Pass 2NT Pass 4H Pass 4NT 5D', 'South'))
    assert not ai._our_keycard_ask('South', after('1S 4H 4NT 5H', 'South'))   # two places
    ai.SIX_OVER_FIVE_ASK = False
    try:
        assert ai._our_keycard_ask('South', after('1S 4H 4NT 5H', 'South'))
    finally:
        ai.SIX_OVER_FIVE_ASK = True


def test_first_suit_over_partners_cuebid_is_not_again():
    # The 2026-12-22 survey: (1NT) P (2♦) 2♥ (P) 2♠ on six spades was alerted
    # "♠ again over the cuebid", by a hand that had bid nothing.
    call, why = bid('KS 10S 8S 7S 6S 3S 9H 10D 6D 4D 2D 10C 4C',
                    'Pass 1NT Pass 2D 2H Pass', 'South')
    assert (call, why) == ('2S', ai.CUEBID_NO_SUIT_ALERT)
    assert 'again' not in why
