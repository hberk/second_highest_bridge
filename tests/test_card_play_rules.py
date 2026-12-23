"""The card-play rules from the user's review of deals 10, 43, 92, 114, 156, 174, 276 and 356.

Each is a switch in ai.py (SURE_LEAD_DECLARER, RUFF_LEAD, FORCE_DUMMY,
DEAD_CARD_LAST, LIVE_LEAD, NT_SET_UP_SUIT, DEFENDER_SUIT_PLAN, DEAD_WINNER_FIRST, RUFF_IF_FOLLOWS,
PARTNER_HONOUR_LEAD, COVER_SUIT_PLAN, COVER_PLAN_LOW, LAST_SUIT_PLAN, SECOND_HAND_COVER,
SECOND_HAND_COVER_DUMMY_LED, PARTNER_WINS_NO_RUFF, LOCATED_SUIT_PLAN, THIRD_SEES_LAST,
THIRD_HAND_PLAN, SURE_LEAD_UNRUFFED, ENTRY_TO_DRAW, RUFF_KEEPS_DRAW, DECLARER_THIRD_PLAN,
DISCARD_SUIT_PLAN, COUNT_LEAD, COUNT_DISCARD, FOURTH_HAND_PLAN, NO_FUTILE_DRAW, RUFF_NOT_DRAW,
FALSE_PROMISE_DROPPED, DRAW_WIN_FIRST, DRAW_PARTNER_SEES, RUFF_TIE_DISCARD,
LAST_TRUMP_CONTROL, SAMPLED_SEARCH, SAMPLED_DEFENCE_LEAD_NT, TENACE_LEAD,
COVER_PARTNER_SIGHT, PARTNER_PLAY_REPLAY).
Every test sets the switches it needs and puts them back, so
the result doesn't depend on which rules are adopted.
"""
from __future__ import annotations

import sys
from contextlib import contextmanager
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import ai
import challenge
from card import Card

RULES = ('SURE_LEAD_DECLARER', 'RUFF_LEAD', 'FORCE_DUMMY', 'DEAD_CARD_LAST',
         'LIVE_LEAD', 'NT_SET_UP_SUIT', 'DEFENDER_SUIT_PLAN', 'RUFF_RETURN',
         'SHORT_LEAD_RETURN', 'DEAD_WINNER_FIRST', 'RUFF_IF_FOLLOWS',
         'NT_DEFENCE_SUIT', 'IDLE_TRUMP_FOR_RUFF', 'PARTNER_HONOUR_LEAD',
         'COVER_SUIT_PLAN', 'COVER_PLAN_LOW', 'LAST_SUIT_PLAN', 'COVER_KEEP_MASTER',
         'SECOND_HAND_COVER', 'SECOND_HAND_COVER_DUMMY_LED', 'PARTNER_WINS_NO_RUFF',
         'LOCATED_SUIT_PLAN', 'THIRD_SEES_LAST', 'THIRD_HAND_PLAN', 'SURE_LEAD_UNRUFFED',
         'ENTRY_TO_DRAW', 'RUFF_KEEPS_DRAW', 'DECLARER_THIRD_PLAN',
         'DISCARD_SUIT_PLAN', 'COUNT_LEAD', 'COUNT_DISCARD', 'FOURTH_HAND_PLAN',
         'NO_FUTILE_DRAW', 'RUFF_NOT_DRAW', 'FALSE_PROMISE_DROPPED', 'DRAW_WIN_FIRST',
         'DRAW_PARTNER_SEES', 'RUFF_TIE_DISCARD', 'LAST_TRUMP_CONTROL', 'SAMPLED_SEARCH',
         'TENACE_LEAD', 'COVER_PARTNER_SIGHT', 'GAP_PARTNER_CARDS', 'SAMPLED_DEFENCE_PLAY')


@contextmanager
def rules(**on):
    """Every rule off except those named True."""
    saved = {name: getattr(ai, name) for name in RULES}
    try:
        for name in RULES:
            setattr(ai, name, on.get(name, False))
        yield
    finally:
        for name, value in saved.items():
            setattr(ai, name, value)


def C(text: str) -> Card:
    return Card(text[-1], text[:-1])


def replay(deal_id: int, tricks: list[str]):
    """The deal's hands after these tricks ("SEAT:card ..." each), the cards
    played and the history."""
    hands = challenge.hands_for(deal_id)
    played, history = [], []
    for line in tricks:
        trick = []
        for token in line.split():
            seat, card = token.split(':')
            seat = {'N': 'North', 'E': 'East', 'S': 'South', 'W': 'West'}[seat]
            hands[seat].remove(C(card))
            played.append(C(card))
            trick.append((seat, C(card)))
        history.append(trick)
    return hands, played, history


# Deal 174, 4H by East, dummy West. After trick 4 the defence has no trumps
# and dummy (KH QH 9H 10C, spades) is void in diamonds.
DEAL_174 = ['S:JC W:KC N:3C E:AC', 'W:JH N:2S E:3H S:10H',
            'S:7D W:8D N:5D E:KD', 'W:2H N:3S E:4H S:AH']


def _east_174(trick=()):
    hands, played, history = replay(174, DEAL_174)
    contract = {'declarer': 'East', 'dummy': 'West'}
    view = ai.visible_hands('East', contract, hands)
    return ai.ai_play('East', hands['East'], list(trick), 'H', played, view, history)


def test_deal_174_led_trumps_into_a_trumpless_defence():
    with rules():
        assert _east_174() == C('7H')


def test_deal_174_ruff_lead_leads_the_dead_ace_for_dummy_to_ruff():
    with rules(RUFF_LEAD=True):
        assert _east_174() == C('AD')


def test_deal_174_sure_lead_plays_the_nine_to_dummys_ten():
    """Trick 8, after East drew the trumps it didn't need to: East leads clubs
    from 9C 2C with dummy's 10C. The 2C (what East led) loses to North's 8C;
    the 9C wins whatever the defence plays."""
    hands, played, history = replay(174, DEAL_174 + [
        'E:7H S:3D W:9H N:4S', 'E:6H S:4D W:QH N:5C', 'E:5H S:4C W:KH N:6D'])
    contract = {'declarer': 'East', 'dummy': 'West'}
    view = ai.visible_hands('East', contract, hands)
    with rules():
        assert ai.ai_play('East', hands['East'], [], 'H', played, view, history) == C('2C')
    with rules(SURE_LEAD_DECLARER=True):
        assert ai.ai_play('East', hands['East'], [], 'H', played, view, history) == C('9C')


def test_sure_lead_leaves_the_trump_suit_alone():
    """At trick 5 the lead rules choose trumps; the sure-lead rule doesn't
    touch a trump lead (deal 6: a "sure" trump trick spent two trumps)."""
    with rules(SURE_LEAD_DECLARER=True):
        assert _east_174() == C('7H')


def test_nine_to_partners_ten_is_sure_and_the_two_is_not():
    """The user's point on deal 174: 9C to dummy's 10C wins whatever the
    opponents hold, while 2C to the 10C loses when they play the 8 and 7."""
    east = [C('9C'), C('2C')]
    west = [C('10C'), C('9S')]
    unseen = {C('QC'), C('7C'), C('8C'), C('6C')}
    kept = set(east) | set(west) | unseen
    played = [c for c in ai._FULL_DECK if c not in kept]
    got = ai._sure_lead_declarer('East', east, None, played, {'West': west, 'East': east}, [], 'C')
    assert got == C('9C'), got


# Deal 92, 3C by North, dummy South (J10 3 of trumps left, void in hearts).
DEAL_92 = ['E:QC S:8C W:4C N:9C', 'N:AC E:KC S:2C W:3H']


def _east_92():
    hands, played, history = replay(92, DEAL_92)
    contract = {'declarer': 'North', 'dummy': 'South'}
    view = ai.visible_hands('East', contract, hands)
    return ai.ai_play('East', hands['East'], [], 'C', played, view, history)


def test_deal_92_led_a_trump_into_dummy():
    with rules():
        assert _east_92() == C('6C')


def test_deal_92_force_dummy_leads_hearts():
    with rules(FORCE_DUMMY=True):
        assert _east_92() == C('AH')


def test_force_dummy_leaves_a_side_suit_lead_alone():
    """The rule only replaces a trump lead: in notrump nothing changes."""
    hands, played, history = replay(92, DEAL_92)
    contract = {'declarer': 'North', 'dummy': 'South'}
    view = ai.visible_hands('East', contract, hands)
    with rules():
        before = ai.ai_play('East', hands['East'], [], None, played, view, history)
    with rules(FORCE_DUMMY=True):
        after = ai.ai_play('East', hands['East'], [], None, played, view, history)
    assert before == after


# Deal 156, 1H by North, dummy South. Trick 4: 10C 3C 9C to North (AC KC 8C 5C).
DEAL_156 = ['E:KD S:2D W:9D N:QD', 'N:8H E:6H S:9H W:4H', 'N:2H E:7H S:5H W:JH']


def _north_156():
    hands, played, history = replay(156, DEAL_156)
    trick = [('East', C('10C')), ('South', C('3C')), ('West', C('9C'))]
    for seat, card in trick:
        hands[seat].remove(card)
    contract = {'declarer': 'North', 'dummy': 'South'}
    view = ai.visible_hands('North', contract, hands)
    return ai.ai_play('North', hands['North'], trick, 'H', played, view, history)


def test_deal_156_dumped_the_five():
    with rules():
        assert _north_156() == C('5C')


def test_deal_156_dead_card_last_plays_the_king():
    with rules(DEAD_CARD_LAST=True):
        assert _north_156() == C('KC')


def test_dead_card_last_still_takes_a_trick_it_can_win():
    """A card that keeps the trick for the side always comes before a dead one."""
    trick = [('East', C('7C')), ('South', C('3C')), ('West', C('9C'))]
    hand = [C('AC'), C('8C')]
    with rules(DEAD_CARD_LAST=True):
        # 8C under the 9C makes the 8 second-highest: North's own trick.
        assert ai._play_last(hand, trick, None, hand, []) == C('8C')


# Deal 43, 3NT by West, dummy East. North led the 10H, won by East's 7H.
DEAL_43 = ['N:10H E:7H S:4H W:3H']


def _lead_43(seat: str, tricks: list[str]):
    hands, played, history = replay(43, tricks)
    view = ai.visible_hands(seat, {'declarer': 'West', 'dummy': 'East'}, hands)
    return ai.ai_play(seat, hands[seat], [], None, played, view, history)


def test_deal_43_dummy_led_spades_from_ace_king():
    with rules():
        assert _lead_43('East', DEAL_43) == C('KS')


def test_deal_43_declarer_sets_up_the_club_suit():
    """The user's point: set up the long suit. Q65 opposite K10982; the QC is
    double dummy's best card (E/W keep 7 tricks; the KS left them 4)."""
    with rules(NT_SET_UP_SUIT=True):
        assert _lead_43('East', DEAL_43) == C('QC')


def test_deal_43_no_lead_from_ace_king_queen():
    """Trick 3: West led the KH from AKQ3 and North's 9H won. Every heart
    above the king is West's own, so it can never be second-highest."""
    tricks = DEAL_43 + ['E:KS S:JS W:QS N:3S']
    with rules():
        assert _lead_43('West', tricks) == C('KH')
    with rules(LIVE_LEAD=True):
        got = _lead_43('West', tricks)
        assert got.suit != 'H', got


def test_a_live_lead_still_leads_a_dead_card_when_every_suit_is_dead():
    """With nothing live to lead, the rule changes nothing."""
    hand = [C('AS'), C('KS'), C('AH'), C('KH')]
    with rules():
        before = ai._lead(hand, None, [])
    with rules(LIVE_LEAD=True):
        assert ai._lead(hand, None, []) == before


# Deal 356, 3S by East, dummy West. North won trick 2 with the 10C and leads
# from 10-9-6 of hearts: the A K Q J are gone and dummy's 8H is its last heart.
DEAL_356 = ['S:KH W:JH N:QH E:AH', 'S:JC W:5C N:10C E:3C']


def _lead_356():
    hands, played, history = replay(356, DEAL_356)
    view = ai.visible_hands('North', {'declarer': 'East', 'dummy': 'West'}, hands)
    return ai.ai_play('North', hands['North'], [], 'S', played, view, history)


def test_deal_356_led_the_nine_sure_to_be_highest():
    with rules():
        assert _lead_356() == C('9H')


def test_deal_356_suit_plan_leads_the_six():
    """The 9H can only be highest, so dummy's 8H wins and dummy can then ruff;
    the 6H lets South's 7H be second-highest (double dummy: 3S+1 after the
    nine, one down after the six)."""
    with rules(DEFENDER_SUIT_PLAN=True):
        assert _lead_356() == C('6H')


def test_suit_plan_on_deal_356s_real_layout():
    """With South's 7-3-2 and East's 5-4: after the 9H dummy wins and ruffs
    every heart after, so the defence takes none; after the 6H, South's 7H wins."""
    v = lambda *ranks: tuple(sorted(C(r + 'H').value() for r in ranks))
    # Seats from North: North, East (declarer), South, West (dummy, can ruff).
    hands = (v('10', '9', '6'), v('5', '4'), v('7', '3', '2'), v('8'))
    ruffs = (False, True, False, True)
    order = [0, 1, 2, 3]
    assert ai._plan_trick(hands, ruffs, [(0, C('9H').value())], order, {}) == 0
    assert ai._plan_trick(hands, ruffs, [(0, C('6H').value())], order, {}) == 1


# Deal 10, spades by East, dummy West. A line that reaches the user's trick 5:
# South leads the 8C, East is void in clubs and holds AS JS 6S, with the KS and
# QS gone. Any lone trump wins the trick.
DEAL_10 = ['S:JH W:6H N:4H E:AH', 'S:9H W:KH N:8H E:QH', 'E:KS S:AD W:QS N:2S',
           'W:5C N:3C E:7C S:6C']


def _ruff_10() -> Card:
    hands, played, history = replay(10, DEAL_10)
    trick = [('South', C('8C')), ('West', C('10C')), ('North', C('4C'))]
    for seat, card in trick:
        hands[seat].remove(card)
    visible = ai.visible_hands('East', {'declarer': 'East', 'dummy': 'West'}, hands)
    return ai.ai_play('East', hands['East'], trick, 'S', played, visible, history)


def test_deal_10_ruffed_with_the_six():
    with rules():
        assert _ruff_10() == C('6S')


def test_deal_10_dead_winner_first_ruffs_with_the_jack():
    """The JS and AS can't be beaten, so they win later only alone in spades;
    the 6S can still be second-highest (double dummy: the six goes one down,
    the jack or ace makes)."""
    with rules(DEAD_WINNER_FIRST=True):
        assert _ruff_10() == C('JS')


def test_dead_winner_first_only_chooses_among_winning_cards():
    """West leads the 10C, North plays the 4C, East the 8C. South's AC can't be
    beaten but would make West's 10C second-highest, so it isn't a winner; the
    9C wins and is still the card."""
    trick = [('West', C('10C')), ('North', C('4C')), ('East', C('8C'))]
    hand = [C('AC'), C('9C'), C('2C')]
    with rules(DEAD_WINNER_FIRST=True):
        assert ai._play_last(hand, trick, 'S', hand, []) == C('9C')


# A user's 4H by East, trick 2: South led the 3C, dummy's 5C is second-highest
# of 7 5 3, and East, out of clubs, ruffed with the QH.
EAST_4H = ['AS', '8S', '5S', 'AH', 'KH', 'QH', '9H', '6H', '3H', 'QD', '6D', '5D']
WEST_4H = ['KS', '10S', '3S', '10D', '9D', '8D', '7D', '4D', 'AC', '6C', '2C']


def _last_4h() -> Card:
    east, west = [C(t) for t in EAST_4H], [C(t) for t in WEST_4H]
    trick = [('South', C('3C')), ('West', C('5C')), ('North', C('7C'))]
    return ai.ai_play('East', east, trick, 'H', [], {'East': east, 'West': west})


def test_4h_board_ruffed_dummys_winning_club():
    with rules(DEAD_WINNER_FIRST=True, LAST_SUIT_PLAN=True):
        assert _last_4h() == C('QH')


def test_4h_board_partner_wins_no_ruff_discards():
    with rules(DEAD_WINNER_FIRST=True, LAST_SUIT_PLAN=True, PARTNER_WINS_NO_RUFF=True):
        assert _last_4h().suit != 'H'


def test_partner_wins_no_ruff_still_ruffs_when_partner_is_losing():
    """North's 7C would be second-highest under a 9C: East must ruff."""
    trick = [('South', C('3C')), ('West', C('5C')), ('North', C('7C'))]
    hand = [C('QH'), C('3H'), C('5D')]
    trick[0] = ('South', C('9C'))
    with rules(PARTNER_WINS_NO_RUFF=True):
        assert ai._play_last(hand, trick, 'H', hand, []) == C('3H')


def test_5d_board_partner_wins_no_ruff_keeps_the_ace_of_trumps():
    """A user's 5D by West, trick 7: North led the 6C and dummy's 5C is
    second-highest of 6 5 4. West, out of clubs, ruffed with the dead AD."""
    west = [C(t) for t in ['JS', '6H', '4H', 'AD', '4D', '3D', '2D']]
    east = [C(t) for t in ['AS', 'AH', 'KH', 'QH', '9H', '10C']]
    trick = [('North', C('6C')), ('East', C('5C')), ('South', C('4C'))]
    with rules(DEAD_WINNER_FIRST=True, LAST_SUIT_PLAN=True):
        assert ai.ai_play('West', west, trick, 'D', [], {'West': west, 'East': east}) == C('AD')
    with rules(DEAD_WINNER_FIRST=True, LAST_SUIT_PLAN=True, PARTNER_WINS_NO_RUFF=True):
        assert ai.ai_play('West', west, trick, 'D', [], {'West': west, 'East': east}) == C('4H')


# Deal 276, 4C by West, dummy East. Tricks 1-3 rebuilt to fit the user's
# board (the cards left in each hand, N/S 1 trick, E/W 2). At trick 4 dummy
# leads the JS, South plays the KS, and West is void in spades.
DEAL_276 = ['N:2D E:6D S:KD W:5D', 'E:3C S:7C W:5C N:JC', 'S:7D W:9D N:3D E:8D']


def _third_276() -> Card:
    hands, played, history = replay(276, DEAL_276)
    trick = [('East', C('JS')), ('South', C('KS'))]
    for seat, card in trick:
        hands[seat].remove(card)
    visible = ai.visible_hands('West', {'declarer': 'West', 'dummy': 'East'}, hands)
    return ai.ai_play('West', hands['West'], trick, 'C', played, visible, history)


def test_deal_276_threw_a_heart():
    """Both unseen clubs counted as overruffs, two threats to the discard's
    one (North's QS), so West threw the 3H under dummy's jack."""
    with rules():
        assert _third_276() == C('3H')


def test_deal_276_ruff_if_follows_ruffs():
    """North can only overruff when out of spades, with eight unseen: West
    ruffs (double dummy the 3H costs two tricks)."""
    with rules(RUFF_IF_FOLLOWS=True):
        assert _third_276() == C('8C')


def test_void_chance_counts_the_unseen_cards():
    """Eight spades unseen across North's ten cards and South's nine: North
    is void in C(9,8)/C(19,8) of the layouts."""
    hands, played, history = replay(276, DEAL_276)
    trick = [('East', C('JS')), ('South', C('KS'))]
    for seat, card in trick:
        hands[seat].remove(card)
    visible = ai.visible_hands('West', {'declarer': 'West', 'dummy': 'East'}, hands)
    chance = ai._void_chance('West', hands['West'], trick, played, visible, history,
                             ai._shown_out(history, trick))
    assert chance == 9 / 75582


# The user's board, 2026-10-29: 4S by North, dummy South. Two rounds drew the
# defence's trumps; at trick 6 South led the 9S, North had to follow with
# the K, and two trumps took one trick that a heart, ruffed in North, takes
# with one.
BOARD_4S = {'North': 'AS KS QS 7S 6S AD JD 10D 5D 3D AC 6C 2C',
            'South': 'JS 9S 8S 4S JH 5H 2H KD 7D 4D 2D 10C 7C',
            'West': '3S 2S 9H 8H 7H 6H 4H QD 8D 6D KC 8C 5C',
            'East': '10S 5S AH KH QH 10H 3H 9D QC JC 9C 4C 3C'}
BOARD_4S_TRICKS = ['E:KH S:2H W:4H N:QS', 'N:6S E:5S S:8S W:2S', 'N:7S E:10S S:4S W:3S',
                   'N:AD E:9D S:KD W:QD', 'S:7D W:6D N:10D E:3C']


def _south_4s() -> Card:
    hands = {seat: [C(t) for t in text.split()] for seat, text in BOARD_4S.items()}
    played, history = [], []
    for line in BOARD_4S_TRICKS:
        trick = []
        for token in line.split():
            seat, card = token.split(':')
            seat = {'N': 'North', 'E': 'East', 'S': 'South', 'W': 'West'}[seat]
            hands[seat].remove(C(card))
            played.append(C(card))
            trick.append((seat, C(card)))
        history.append(trick)
    contract = {'declarer': 'North', 'dummy': 'South'}
    return ai.ai_play('South', hands['South'], [], 'S', played,
                      visible=ai.visible_hands('South', contract, hands), history=history)


def test_4s_board_led_an_idle_trump():
    with rules():
        assert _south_4s().suit == 'S'


def test_4s_board_idle_trump_for_ruff_leads_a_heart():
    with rules(IDLE_TRUMP_FOR_RUFF=True):
        assert _south_4s().suit == 'H'


def test_idle_trump_for_ruff_waits_while_the_defence_has_trumps():
    """Before trick 2 the defence holds four trumps: no swap."""
    hands = {seat: [C(t) for t in text.split()] for seat, text in BOARD_4S.items()}
    visible = ai.visible_hands('South', {'declarer': 'North', 'dummy': 'South'}, hands)
    assert ai._ruff_for_idle_trump('South', hands['South'], 'S', [], visible) is None


def test_nt_defence_suit_returns_partners_opening_lead():
    """3NT by South: West led a heart; East, on lead later, returns one."""
    hand = [C(t) for t in 'AS QS 9S 4S 2S 8H 3H KD 5D'.split()]
    history = [[('West', C('JH')), ('North', C('2H')), ('East', C('QH')), ('South', C('AH'))],
               [('South', C('3C')), ('West', C('4C')), ('North', C('KC')), ('East', C('AC'))]]
    with rules(NT_DEFENCE_SUIT=True):
        assert ai._nt_defence_suit('East', hand, 'NT', history, {'North': []}) == C('3H')
    out = history + [[('North', C('5H')), ('East', C('7H')), ('South', C('6H')), ('West', C('2C'))]]
    assert ai._nt_defence_suit('East', hand, 'NT', out, {'North': []}) is None   # West is out
    assert ai._nt_defence_suit('East', hand, 'S', history, {'North': []}) is None


# Board 26 (challenge deal 114), 2S by East after 1NT P 2H(transfer) X P...:
# North's double is lead-directing, "5+ ♥, 4+ judgement points there", with
# ♥A K J 8 3. South holds ♥Q 2.
AUCTION_114 = [('East', '1NT'), ('South', 'Pass'), ('West', '2H'), ('North', 'X'),
               ('East', '2S'), ('South', 'Pass'), ('West', 'Pass'), ('North', 'Pass')]
ALERTS_114 = {2: "Transfer: 5+ \u2660. Artificial.",
              3: "Lead-directing: 5+ \u2665, 4+ judgement points there."}


def test_shown_lengths_reads_judgement_points():
    shown = ai.shown_lengths(AUCTION_114, ALERTS_114)
    assert shown['North']['H'] == 5 and shown['West']['S'] == 5
    assert shown['judge']['North'] == {'H': 4} and shown['judge']['West'] == {}


def test_deal_114_leads_the_queen_of_partners_suit():
    """South led the 2 from Q-2; the queen, under North's jack, makes a trick."""
    hands = challenge.hands_for(114)
    shown = ai.shown_lengths(AUCTION_114, ALERTS_114)
    with rules():
        assert ai.ai_play('South', hands['South'], [], 'S', [], shown=shown) == C('2H')
    with rules(PARTNER_HONOUR_LEAD=True):
        assert ai.ai_play('South', hands['South'], [], 'S', [], shown=shown) == C('QH')
        # Without the judgement points (an ordinary 5-card overcall), the old lead.
        bare = {**shown, 'judge': {p: {} for p in ai.PLAYERS}}
        assert ai.ai_play('South', hands['South'], [], 'S', [], shown=bare) == C('2H')
        # No honour to lead: the second-highest card as before.
        low = [c for c in hands['South'] if c != C('QH')] + [C('3H')]
        low.remove(C('7D'))
        assert ai.ai_play('South', low, [], 'S', [], shown=shown) == C('2H')


def _east_114() -> tuple:
    """Trick 2: North leads the KH (A 8 3 left); East holds T 6, dummy 9 7.
    North's double showed five, so South has one heart at most."""
    hands, played, history = replay(114, ['S:QH W:5H N:JH E:4H'])
    trick = [('North', C('KH'))]
    hands['North'].remove(C('KH'))
    visible = ai.visible_hands('East', {'declarer': 'East', 'dummy': 'West'}, hands)
    shown = ai.shown_lengths(AUCTION_114, ALERTS_114)
    return hands, trick, played, visible, history, shown


def test_deal_114_east_played_the_ten():
    hands, trick, played, visible, history, shown = _east_114()
    with rules():
        assert ai.ai_play('East', hands['East'], trick, 'S', played, visible,
                          history, shown) == C('10H')


def test_deal_114_east_plays_the_six_and_keeps_the_ten():
    """The 6 and dummy's 7 win the trick, and the T and 9 win another heart."""
    hands, trick, played, visible, history, shown = _east_114()
    with rules(COVER_SUIT_PLAN=True, COVER_PLAN_LOW=True):
        assert ai.ai_play('East', hands['East'], trick, 'S', played, visible,
                          history, shown) == C('6H')
        planned = ai._cover_suit_plan('East', hands['East'], [C('10H'), C('6H')], trick, 'S',
                                      played, visible, history, shown)
        assert planned[C('10H')] == planned[C('6H')]      # both win twice, played right


def test_deal_114_dummy_keeps_the_seven_after_the_ten():
    """After K T 2, dummy's 9 and 7 both keep the trick; only the 9 leaves
    dummy's 7 beside East's 6 to win a later heart."""
    hands, trick, played, visible, history, shown = _east_114()
    trick = trick + [('East', C('10H')), ('South', C('2H'))]
    for seat, card in trick[1:]:
        hands[seat].remove(card)
    visible = ai.visible_hands('West', {'declarer': 'East', 'dummy': 'West'}, hands)
    with rules():
        assert ai.ai_play('West', hands['West'], trick, 'S', played, visible,
                          history, shown) == C('7H')
    with rules(LAST_SUIT_PLAN=True):
        assert ai.ai_play('West', hands['West'], trick, 'S', played, visible,
                          history, shown) == C('9H')


def test_deal_114_robot_table_wins_two_hearts_for_east_west():
    """The whole board as shipped: E/W win trick 2 and a later heart (with
    COUNT_LEAD, two later hearts: North is left to open them)."""
    table = challenge.robot_table(114, 'East', 'Both')
    log = table['tricks_log']
    assert log[0]['plays'][0] == ('South', C('QH'))
    assert dict(log[1]['plays'])['East'] == C('6H')
    assert log[1]['winner'] in ('East', 'West')
    hearts_ew = [t for t in log if t['plays'][0][1].suit == 'H'
                 and t['winner'] in ('East', 'West')]
    assert len(hearts_ew) >= 2


# The user's board (Oct 30): trick 7, West declaring leads the TS; North holds
# A-J-8-3, dummy East 9-6 with nothing above the nine. The tricks before are
# made up to fit the hands left (East and South out of clubs, North too).
def _ten_led():
    hands = {seat: [C(t) for t in text.split()] for seat, text in {
        'North': 'AS JS 8S 3S JH 3H 7D', 'East': '9S 6S AH 5H QD JD 3D',
        'South': 'KS 7S 5S 4S KH 8H 4D', 'West': 'QS 10S QH 6H 2H 6D AC'}.items()}
    tricks = ['W:2C N:3C E:4C S:5C', 'W:6C N:7C E:8C S:9C', 'W:10C N:JC E:2S S:QC',
              'W:4H N:7H E:9H S:10H', 'W:2D N:5D E:8D S:9D', 'W:KC N:10D E:KD S:AD']
    history = [[({'N': 'North', 'E': 'East', 'S': 'South', 'W': 'West'}[t[0]], C(t[2:]))
                for t in line.split()] for line in tricks]
    played = [c for trick in history for _, c in trick]
    return hands, played, history


def test_ten_led_second_hand_covers_with_the_ace():
    hands, played, history = _ten_led()
    trick = [('West', C('10S'))]
    with rules():
        low = ai.ai_play('North', hands['North'], trick, None, played,
                         visible={'East': hands['East']}, history=history)
    with rules(SECOND_HAND_COVER=True):
        cover = ai.ai_play('North', hands['North'], trick, None, played,
                           visible={'East': hands['East']}, history=history)
    assert low == C('8S'), low
    assert cover == C('AS'), cover


def test_ten_led_one_trick_chance_covers_with_the_jack():
    # Without the suit plan (history unknown), this trick's chance alone: the
    # jack and the ace both let partner's king or queen win; the lower is played.
    hands, played, _ = _ten_led()
    with rules(SECOND_HAND_COVER=True):
        card = ai.ai_play('North', hands['North'], [('West', C('10S'))], None, played,
                          visible={'East': hands['East']})
    assert card == C('JS'), card


# A user's board, trick 3: dummy (North, void in clubs after it) led the 9C;
# East holds K T 7 4 3 over declarer's unseen A Q 8 5 2 and partner's J 6. The
# T saves two tricks double dummy; `_middle_play` played the 3.
def _dummy_led_club():
    def hand(text):
        return [C(t) for t in text.split()]
    north = hand('AS KS JS 9S 8S 7H 5H 4H AD 9D')
    east = hand('6S 5S 3S JH 10H 10D KC 10C 7C 4C 3C')
    names = {'N': 'North', 'E': 'East', 'S': 'South', 'W': 'West'}
    tricks = ['W:7D N:QD E:4D S:JD', 'S:8H W:3H N:9H E:AH']
    history = [[(names[t[0]], C(t[2:])) for t in line.split()] for line in tricks]
    played = [c for trick in history for _, c in trick]
    return north, east, played, history


def test_dummy_led_second_hand_covers_with_the_ten():
    north, east, played, history = _dummy_led_club()
    trick = [('North', C('9C'))]
    for trump in (None, 'S'):
        with rules(SECOND_HAND_COVER=True):
            low = ai.ai_play('East', east, trick, trump, played,
                             visible={'North': north}, history=history)
        with rules(SECOND_HAND_COVER=True, SECOND_HAND_COVER_DUMMY_LED=True):
            cover = ai.ai_play('East', east, trick, trump, played,
                               visible={'North': north}, history=history)
        assert low == C('3C'), low
        assert cover == C('10C'), cover


# A user's 4H, trick 5: South led the 8H, West showed out and dummy's 9H wins
# whatever East plays. Every heart is placed: East T5, dummy 42, South AQ6.
def _hearts_located():
    def hand(text):
        return [C(t) for t in text.split()]
    tricks = ['W:KC N:7C E:4C S:5C', 'W:QC N:6C E:3C S:8C',
              'S:3H W:7H N:KH E:JH', 'N:2D E:3D S:4D W:8D']
    seats = {'N': 'North', 'E': 'East', 'S': 'South', 'W': 'West'}
    history = [[(seats[t[0]], C(t[2:])) for t in line.split()] for line in tricks]
    played = [c for trick in history for _, c in trick]
    east = hand('8S 7S 5S 3S 10H 5H 6D 10C 2C')
    dummy = hand('AS 9S 4H 2H AD JD 10D 9D')
    trick = [('South', C('8H')), ('West', C('2S')), ('North', C('9H'))]
    return east, dummy, trick, played, history


def test_hearts_located_east_played_the_five():
    east, dummy, trick, played, history = _hearts_located()
    with rules():
        card = ai.ai_play('East', east, trick, 'H', played, visible={'North': dummy},
                          history=history)
    assert card == C('5H'), card


def test_hearts_located_east_keeps_the_five_and_a_trump_trick():
    # The five, between South's honour and dummy's small heart, is always
    # second-highest later; the ten can be beaten by South's six.
    east, dummy, trick, played, history = _hearts_located()
    with rules(LOCATED_SUIT_PLAN=1):
        card = ai.ai_play('East', east, trick, 'H', played, visible={'North': dummy},
                          history=history)
    assert card == C('10H'), card


def test_located_suit_plan_needs_every_card_placed():
    # West follows with the 3H instead: South's AQ6 could be West's, the hearts
    # are not all located, and the rule stays out.
    east, dummy, trick, played, history = _hearts_located()
    history[2] = [('South', C('4S')), ('West', C('7H')), ('North', C('KH')), ('East', C('JH'))]
    played = [c for t in history for _, c in t]
    trick = [('South', C('8H')), ('West', C('3H')), ('North', C('9H'))]
    with rules(LOCATED_SUIT_PLAN=1):
        card = ai.ai_play('East', east, trick, 'H', played, visible={'North': dummy},
                          history=history)
    assert card == C('5H'), card


def _deal_319_trick_7():
    # 4H by South, trumps drawn. East leads the 5D, South plays his last
    # diamond, the 9D; West holds AQ42 with dummy's lone KD still to come.
    hands, played, history = replay(319, [
        'W:6D N:JD E:10D S:8D', 'E:3C S:10C W:8C N:JC', 'S:KS W:4S N:QS E:2S',
        'S:QH W:3H N:AH E:6H', 'N:7H E:5S S:9H W:JH', 'E:10S S:JS W:9S N:AS'])
    for seat, card in (('East', '5D'), ('South', '9D')):
        hands[seat].remove(C(card))
    trick = [('East', C('5D')), ('South', C('9D'))]
    return hands['West'], hands['North'], trick, played, history


def test_deal_319_west_plays_the_queen_under_dummys_king():
    # The king makes the queen second-highest: the queen wins whatever dummy
    # does, the two lets the king make the nine win.
    west, dummy, trick, played, history = _deal_319_trick_7()
    with rules(THIRD_SEES_LAST=True):
        card = ai.ai_play('West', west, trick, 'H', played, visible={'North': dummy},
                          history=history)
    assert card == C('QD'), card


def test_deal_319_the_suit_plan_finds_the_queen_too():
    west, dummy, trick, played, history = _deal_319_trick_7()
    with rules(THIRD_HAND_PLAN=2):
        card = ai.ai_play('West', west, trick, 'H', played, visible={'North': dummy},
                          history=history)
    assert card == C('QD'), card


def test_deal_58_the_suit_plan_finds_the_jack():
    hands, played, history = replay(58, ['W:8C N:AC E:JC S:2C'])
    for seat, card in (('East', '6D'), ('South', '10D')):
        hands[seat].remove(C(card))
    trick = [('East', C('6D')), ('South', C('10D'))]
    with rules(THIRD_HAND_PLAN=2):
        card = ai.ai_play('West', hands['West'], trick, 'S', played,
                          visible={'North': hands['North']}, history=history)
    assert card == C('JD'), card


def test_deal_319_without_the_rule_west_plays_low():
    west, dummy, trick, played, history = _deal_319_trick_7()
    with rules():
        card = ai.ai_play('West', west, trick, 'H', played, visible={'North': dummy},
                          history=history)
    assert card == C('2D'), card



def test_deal_58_west_wins_under_dummys_king_queen():
    # 2S by South, trick 2: East leads the 6D, South plays the 10D, West holds
    # AJ9732 with dummy's KQ to come. The jack wins whichever honour dummy
    # plays (it is then second-highest); the two lets the ten win. Double dummy
    # the jack holds declarer to 8 tricks, every other card gives 9.
    hands, played, history = replay(58, ['W:8C N:AC E:JC S:2C'])
    for seat, card in (('East', '6D'), ('South', '10D')):
        hands[seat].remove(C(card))
    trick = [('East', C('6D')), ('South', C('10D'))]
    with rules(THIRD_SEES_LAST=True):
        card = ai.ai_play('West', hands['West'], trick, 'S', played,
                          visible={'North': hands['North']}, history=history)
    assert card == C('JD'), card


# Deal 157, spades by North, dummy South. After trick 4 dummy holds K♥4♥2♥,
# North the bare A♥, and East has shown out of hearts (but not of spades).
DEAL_157 = ['E:QD S:5D W:9D N:JD', 'N:3C E:7C S:3S W:AC',
            'S:8H W:3H N:10H E:5H', 'S:7H W:6H N:JH E:3D']


def _south_157():
    hands, played, history = replay(157, DEAL_157)
    view = {'North': hands['North'], 'South': hands['South']}
    return ai.ai_play('South', hands['South'], [], 'S', played, view, history)


def test_deal_157_led_the_four_into_the_bare_ace():
    with rules(SURE_LEAD_DECLARER=True):
        assert _south_157() == C('4H')


def test_deal_157_sure_lead_unruffed_leads_the_king():
    # East might ruff whichever heart goes; unruffed, only the K wins (K under
    # the A is second-highest), the 4 loses to West's 9 or Q.
    with rules(SURE_LEAD_DECLARER=True, SURE_LEAD_UNRUFFED=True):
        assert _south_157() == C('KH')


def test_sure_lead_unruffed_needs_sure_lead_declarer():
    with rules(SURE_LEAD_UNRUFFED=True):
        assert _south_157() == C('4H')


# Deal 80, 2H by East, dummy West, a user's board. After trick 7 dummy is on
# lead with S 2, D J9, C K86 and no trumps; East holds H AJ42, D 8, C 9.
# South still has the 7 5 of hearts and both defenders are out of clubs.
DEAL_80 = ['S:10S W:8S N:9S E:AS', 'S:7S W:5S N:6S E:3S', 'N:QD E:6D S:AD W:3D',
           'N:10C E:3C S:4C W:5C', 'W:9H N:6H E:8H S:3H', 'E:10H S:KH W:QH N:2C',
           'W:QC N:JC E:7C S:AC']


def _west_80():
    hands, played, history = replay(80, DEAL_80)
    view = {'West': hands['West'], 'East': hands['East']}
    return ai.ai_play('West', hands['West'], [], 'H', played, view, history)


def test_deal_80_dummy_led_a_club_the_defence_can_ruff():
    with rules():
        assert _west_80().suit == 'C'


def test_deal_80_entry_to_draw_leads_the_spade_to_ruff():
    with rules(ENTRY_TO_DRAW=True):
        assert _west_80() == C('2S')


def _east_ruffs_80():
    hands, played, history = replay(80, DEAL_80)
    view = {'West': hands['West'], 'East': hands['East']}
    trick = [('West', C('2S')), ('North', C('JS'))]
    return ai.ai_play('East', hands['East'], trick, 'H', played, view, history)


def test_deal_80_ruff_keeps_draw_ruffs_high():
    # The 2 and 4 draw South's 7 5 (each the lower of two hearts); ruffing
    # with the 2 leaves A J 4, and South's 7 then beats the J or A.
    with rules(RUFF_KEEPS_DRAW=True):
        assert _east_ruffs_80() in (C('JH'), C('AH'))
    with rules():
        assert _east_ruffs_80() == C('2H')


# Deal 13, 4S by South. Trick 2: dummy led the 9S and East covered with the TS.
# South holds AKQJ86, dummy has the 5S left and West's 732 are unseen.
DEAL_13 = ['W:10H N:JH E:2H S:AH']


def _south_13() -> Card:
    hands, played, history = replay(13, DEAL_13)
    hands['North'].remove(C('9S'))
    hands['East'].remove(C('10S'))
    view = {'North': hands['North'], 'South': hands['South']}
    trick = [('North', C('9S')), ('East', C('10S'))]
    return ai.ai_play('South', hands['South'], trick, 'S', played, view, history)


def test_deal_13_played_the_six():
    with rules():
        assert _south_13() == C('6S')


def test_deal_13_declarer_third_plan_keeps_the_six():
    # The 8 and the 6 both leave the nine second-highest; the 8 keeps the 6
    # to sandwich West's 7 between dummy's 5 and South's 6 next round.
    with rules(DECLARER_THIRD_PLAN=1):
        assert _south_13() == C('8S')


# Deal 206, 3H by East (the user's board, 2026-11-10). Trick 5: East leads the
# KH and South, out of trumps, holds AJ752 with dummy's 43 the only other
# spades left. The lower card wins a trick only two hands follow to, so the 2
# beats dummy's spades and the ace beats nothing: throw the ace.

def _south_discards_206():
    t = challenge.robot_table(206, 'South', 'None')
    contract = t['contract']
    shown = ai.shown_lengths(t['calls'], t['alerts'])
    tricks = ['S:KS W:8S N:9S E:10S', 'E:JH S:4H W:10H N:2H',
              'W:5H N:QH E:8H S:9H', 'S:QS W:6S N:7H E:3H']
    hands, played, history = replay(206, tricks)
    return ai.ai_play('South', hands['South'], [('East', C('KH'))], 'H', played,
                      visible=ai.visible_hands('South', contract, hands),
                      history=history, shown=shown)


def test_deal_206_threw_the_two_of_spades():
    with rules():
        assert _south_discards_206() == C('2S')


def test_deal_206_discard_suit_plan_throws_the_ace():
    with rules(DISCARD_SUIT_PLAN=True):
        assert _south_discards_206() == C('AS')


# Deal 215, 2H by West, dummy East, a user's board. After trick 4 dummy is on
# lead with S 7, H AK, D Q7, C QT84; West holds S 985, H 84, D AJ2, C J.
# South has shown out of hearts, so North's 10 5 are the defence's trumps.
DEAL_215 = ['N:QS E:JS S:KS W:3S', 'N:KD E:4D S:8D W:10D',
            'W:7H N:2H E:9H S:6H', 'W:QH N:3H E:JH S:5C']


def _east_215():
    hands, played, history = replay(215, DEAL_215)
    view = {'West': hands['West'], 'East': hands['East']}
    return ai.ai_play('East', hands['East'], [], 'H', played, view, history)


def test_deal_215_dummy_cashed_a_high_trump():
    with rules():
        assert _east_215() in (C('KH'), C('AH'))


def test_deal_215_futile_draw_plays_a_side_suit():
    # Whichever pair leads, North's 10 and 5 each take a round: drawing loses
    # a trick to every trump the defence holds and gains nothing. Double
    # dummy the K or A gives N/S 9 tricks, the best side-suit leads 6.
    with rules(NO_FUTILE_DRAW=True):
        assert _east_215().suit != 'H'


def test_deal_215_draw_plan_is_futile_only_with_the_switch():
    hands, played, history = replay(215, DEAL_215)
    view = {'West': hands['West'], 'East': hands['East']}
    with rules(NO_FUTILE_DRAW=True):
        assert ai._draw_plan('East', hands['East'], 'H', played, view, history) is ai._FUTILE_DRAW
        assert ai._draw_trump('East', hands['East'], 'H', played, view, history) is None
    with rules():
        assert ai._draw_trump('East', hands['East'], 'H', played, view, history) in (C('KH'), C('AH'))


# Deal 102, hearts by East, dummy West, a user's board. After trick 4 East is
# on lead with S K, H JT3, D 82, C Q73; dummy has S void, H 6, D Q964,
# C AJ42. The defence holds four trumps (North 7 4, South K 8).
DEAL_102 = ['S:QH W:5H N:2H E:9H', 'E:3S S:JS W:2S N:7S',
            'N:10S E:8S S:AS W:AH', 'W:JD N:5D E:KD S:AD']


def _east_102():
    hands, played, history = replay(102, DEAL_102)
    view = {'West': hands['West'], 'East': hands['East']}
    return ai.ai_play('East', hands['East'], [], 'H', played, view, history)


def test_deal_102_declarer_led_a_trump_that_draws_nothing():
    # Four trumps each way: `_draw_trump` declines, and `_lead` picks the 10H.
    with rules():
        assert _east_102() == C('10H')


def test_deal_102_ruff_not_draw_leads_the_king_for_dummy_to_ruff():
    # Dummy's lone 6H wins the K♠ alone in the trick. Double dummy the K♠
    # holds N/S to 4 tricks, the 10H gives them 5.
    with rules(RUFF_NOT_DRAW=True):
        assert _east_102() == C('KS')



# ── Hand 145: the endgame asks the bidding (AUCTION_REPLAY) ─────────────────
# 2D by South after 1D P 1H P 2D (alerted "5+ ♦"). Trick 10: South leads the
# 8D, West holds 9D 5D 3D 8C. The floor left ten layouts, nine with East
# holding a diamond, and the 9D won the count; but each of those South hands
# (2-3-5-3) rebids 1NT, not 2D. Only six diamonds bid it: East is void, so
# West ducks and its low diamond wins under the 8.

def _hand(text):
    out = []
    for part, suit in zip(text.split(), 'SHDC'):
        out += [Card(suit, '10' if r == 'T' else r) for r in part if r != '-']
    return out


def _west_145(vulnerability='None'):
    dealt = {'West': _hand('AQ2 J94 K953 K84'), 'North': _hand('KJ97 T8532 4 A95'),
             'East': _hand('6543 A7 62 QJT63'), 'South': _hand('T8 KQ6 AQJT87 72')}
    hands = {p: list(h) for p, h in dealt.items()}
    plays = ['W QS N JS E 3S S 10S', 'N 9S E 4S S 8S W AS', 'N 4D E 2D S AD W KD',
             'W 9H N 10H E 7H S QH', 'N 7S E 5S S 7D W 2S', 'S KH W JH N 8H E AH',
             'S 6H W 4H N 5H E 6D', 'E JC S 2C W KC N AC', 'W 4C N 9C E 3C S 7C']
    seat = {'W': 'West', 'N': 'North', 'E': 'East', 'S': 'South'}
    history = []
    for line in plays:
        t = line.split()
        history.append([(seat[t[i]], C(t[i + 1])) for i in range(0, 8, 2)])
    played = []
    for trick in history:
        for p, c in trick:
            hands[p].remove(c)
            played.append(c)
    trick = [('South', C('8D'))]
    hands['South'].remove(C('8D'))
    auction = ai.AuctionState('South', vulnerability)
    alerts = {}
    for call in ['1D', 'Pass', '1H', 'Pass', '2D', 'Pass', 'Pass', 'Pass']:
        who = auction.current_player()
        alerts[len(auction.calls)] = ai.ai_bid_explained(who, dealt[who], auction,
                                                         dict(alerts))[1]
        auction.apply_call(who, call)
    shown = ai.shown_lengths(auction.calls, alerts, vulnerability)
    assert shown['South']['D'] == 5
    return ai.ai_play('West', hands['West'], trick, 'D', played,
                      {'North': hands['North']}, history, shown)


def test_hand_145_auction_replay_ducks_the_diamond():
    # East's plays find the duck too, but only with every play asked; the
    # shipped replay asks East's discards alone, which leave it to the auction.
    saved = ai.AUCTION_REPLAY, ai.PARTNER_PLAY_REPLAY, ai.PARTNER_REPLAY_DISCARDS
    cover = ai.COVER_PARTNER_SIGHT
    try:
        ai.PARTNER_PLAY_REPLAY = False
        ai.AUCTION_REPLAY = False
        assert _west_145() == C('9D')       # the floor alone: nine layouts to one
        ai.AUCTION_REPLAY = True
        assert _west_145() == C('3D')       # only six diamonds rebid 2D
        ai.AUCTION_REPLAY, ai.PARTNER_PLAY_REPLAY = False, True
        ai.PARTNER_REPLAY_DISCARDS = False
        # East's plays as East's robot made them before COVER_PARTNER_SIGHT:
        # with it on, the replayed East plays differently and the duck is lost.
        ai.COVER_PARTNER_SIGHT = False
        assert _west_145() == C('3D')       # or every one of East's plays
        ai.COVER_PARTNER_SIGHT = cover
        ai.PARTNER_REPLAY_DISCARDS = True
        assert _west_145() == C('9D')       # East's discards alone don't tell
    finally:
        ai.AUCTION_REPLAY, ai.PARTNER_PLAY_REPLAY, ai.PARTNER_REPLAY_DISCARDS = saved
        ai.COVER_PARTNER_SIGHT = cover


def test_shipped_rules_together_on_the_users_deals():
    # The rules as shipped, all at once (the Nov 10 combined branch): COUNT_LEAD
    # and COUNT_DISCARD sit in front of DISCARD_SUIT_PLAN, NO_FUTILE_DRAW and
    # RUFF_NOT_DRAW, and each user's board keeps its fix.
    assert _south_discards_206() == C('AS')   # keeps the 2S over dummy's spades
    assert _east_215().suit != 'H'            # no futile trump draw
    assert _east_102() == C('KS')             # dummy ruffs with its lone trump
    assert _south_13() == C('8S')             # keeps the 6S


# The 6♣ doubled board (Dec 1): East declarer with J876532 of clubs to dummy's
# AKQ, North T4, South the lone 9. The user, South, doubled 6♣; the robots read
# a double as "Penalty: 4+ ♣", which three clubs out can't meet. After the
# spade ruff at trick 1 East led the Q♦ and North and South made three ruffs.
def _hand(text: str) -> list:
    out = []
    for suit, cards in zip('SHDC', text.split()):
        out += [Card(suit, '10' if r == 'T' else r) for r in cards if r != '-']
    return out


def _east_6c():
    hands = {'North': _hand('AQJT8632 T7 3 T4'), 'West': _hand('K5 8543 T652 AKQ'),
             'East': _hand('- AQ AQ87 J876532'), 'South': _hand('974 KJ962 KJ94 9')}
    calls = [('East', '1C'), ('South', '1H'), ('West', '2C'), ('North', '4S'),
             ('East', '5C'), ('South', 'Pass'), ('West', 'Pass'), ('North', '5S'),
             ('East', '6C'), ('South', 'X'), ('West', 'Pass'), ('North', 'Pass'),
             ('East', 'Pass')]
    alerts = {0: '3+ ♣, 11-21 HCP.', 1: '5+ ♥, 8-17 HCP. Overcall.', 3: '8+ ♠. To play.',
              7: '6+ ♠, rebidding the suit.', 9: 'Penalty: 4+ ♣.'}
    shown = ai.shown_lengths(calls, alerts)
    first = [('South', C('9S')), ('West', C('5S')), ('North', C('8S')), ('East', C('2C'))]
    for seat, card in first:
        hands[seat].remove(card)
    contract = {'declarer': 'East', 'dummy': 'West'}
    view = ai.visible_hands('East', contract, hands)
    played = [c for _, c in first]
    return hands, played, [first], view, shown


def test_6c_board_no_layout_fits_souths_promise():
    hands, played, history, view, shown = _east_6c()
    with rules():
        count = ai.TableCount('East', hands['East'], [], 'C', played, view, history, shown)
        assert count.splits('C', count.outstanding('C')) == []
        assert ai._draw_trump('East', hands['East'], 'C', played, view, history, shown) is None


def test_6c_board_false_promise_dropped_draws_trumps():
    hands, played, history, view, shown = _east_6c()
    with rules(FALSE_PROMISE_DROPPED=True):
        count = ai.TableCount('East', hands['East'], [], 'C', played, view, history, shown)
        assert count.floor('South', 'C') == 0          # the 4+ ♣ is gone
        assert count.floor('North', 'S') == 7          # true promises stay
        assert ai.ai_play('East', hands['East'], [], 'C', played, view, history, shown).suit == 'C'


def test_6c_board_draw_win_first_leads_the_jack():
    hands, played, history, view, shown = _east_6c()
    with rules(FALSE_PROMISE_DROPPED=True):
        assert ai.ai_play('East', hands['East'], [], 'C', played, view, history, shown) == C('5C')
    with rules(FALSE_PROMISE_DROPPED=True, DRAW_WIN_FIRST=True):
        # J 9 Q 4: the J is second-highest, and the 9 is drawn
        assert ai.ai_play('East', hands['East'], [], 'C', played, view, history, shown) == C('JC')


def test_false_promise_dropped_when_the_seat_shows_out():
    hands, played, history, view, _ = _east_6c()
    shown = {p: {} for p in ('North', 'East', 'South', 'West')}
    shown['North'] = {'D': 3}                          # North showed out at trick 2
    trick2 = [('East', C('QD')), ('South', C('JD')), ('West', C('2D')), ('North', C('3S'))]
    hands['North'].remove(C('3S')); hands['South'].remove(C('JD'))
    hands['East'].remove(C('QD')); hands['West'].remove(C('2D'))
    history = history + [trick2]
    played = played + [c for _, c in trick2]
    view = ai.visible_hands('East', {'declarer': 'East', 'dummy': 'West'}, hands)
    with rules(FALSE_PROMISE_DROPPED=True):
        count = ai.TableCount('East', hands['East'], [], 'C', played, view, history, shown)
        assert count.floor('North', 'D') == 0
        assert count.splits('D', count.outstanding('D'))


# A user's board, hearts by South: after 9♥ to the 7♥ at trick 2 South holds
# AQJ83 to dummy's T2, and the K♥ 6♥ are out (both with West, as it happens).
# Led, the 3 needs dummy to guess between the T and the 2 over West's king;
# the 8 needs no guess, and the 2 and 3 are kept to play under the last trump.
def _south_hearts():
    hands = {'North': _hand('A42 T92 K982 Q63'), 'East': _hand('8765 5 A654 9752'),
             'South': _hand('KQJT AQJ873 Q3 T'), 'West': _hand('93 K64 JT7 AKJ84')}
    history = [[('West', C('KC')), ('North', C('QC')), ('East', C('2C')), ('South', C('10C'))],
               [('North', C('9H')), ('East', C('5H')), ('South', C('7H')), ('West', C('4H'))]]
    played = []
    for trick in history:
        for seat, card in trick:
            hands[seat].remove(card)
            played.append(card)
    view = ai.visible_hands('South', {'declarer': 'South', 'dummy': 'North'}, hands)
    return hands, played, history, view


def test_draw_partner_sees_leads_the_eight():
    hands, played, history, view = _south_hearts()
    with rules(DRAW_WIN_FIRST=True):
        # Dummy "knows" the layout: the 3 loses nothing on any of them
        assert ai.ai_play('South', hands['South'], [], 'H', played, view, history) == C('3H')
    with rules(DRAW_WIN_FIRST=True, DRAW_PARTNER_SEES=True):
        assert ai.ai_play('South', hands['South'], [], 'H', played, view, history) == C('8H')


def test_draw_partner_sees_loses_no_heart():
    """Played out by the robots from trick 3, wherever the K♥ and 6♥ lie,
    the defence takes no heart trick."""
    from bridge.trick import resolve_trick
    order = ['North', 'East', 'South', 'West']
    base, played0, history0, _ = _south_hearts()
    layouts = [base]
    swapped = {k: list(v) for k, v in base.items()}     # the 6♥ with East
    swapped['West'].remove(C('6H')); swapped['East'].remove(C('4D'))
    swapped['West'].append(C('4D')); swapped['East'].append(C('6H'))
    layouts.append(swapped)
    contract = {'declarer': 'South', 'dummy': 'North'}
    for start in layouts:
        hands = {k: list(v) for k, v in start.items()}
        played, history, leader = list(played0), [list(t) for t in history0], 'South'
        while hands[leader]:
            trick, seat = [], leader
            for _ in range(4):
                view = ai.visible_hands(seat, contract, hands)
                card = ai.ai_play(seat, hands[seat], trick, 'H', played, view, history)
                trick.append((seat, card))
                hands[seat].remove(card)
                seat = order[(order.index(seat) + 1) % 4]
            leader = resolve_trick(trick, 'H')
            history.append(trick)
            played += [c for _, c in trick]
            hearts = [c for _, c in trick if c.suit == 'H']
            if hearts and len(hearts) > 1:
                assert leader in ('North', 'South'), trick


# Deal 52, 4S by East, dummy West. At trick 5 North leads the JH; East holds
# S AJ, D AKJ95, C KQ and dummy, last, holds S 643 and no hearts. North still
# has the QS. Ruffing with the J wins the trick, but so does a discard (dummy
# ruffs small and a lone trump wins), and the J is what holds North's queen:
# double dummy 3 tricks for N/S on a club discard, 6 after the ruff.
DEAL_52 = ['S:10H W:3H N:9H E:2H', 'N:QH E:7S S:4H W:2D',
           'E:10S S:3D W:9S N:5S', 'W:2S N:8S E:KS S:AC']


def _east_52():
    hands, played, history = replay(52, DEAL_52)
    view = {'West': hands['West']}
    return ai.ai_play('East', hands['East'], [('North', C('JH'))], 'S', played, view, history)


def test_deal_52_east_ruffed_a_heart_dummy_would_ruff():
    with rules():
        assert _east_52() == C('JS')


def test_deal_52_ruff_tie_discard_keeps_the_trump():
    with rules(RUFF_TIE_DISCARD=True):
        assert _east_52().suit != 'S'


# Deal 192, 3S doubled by North, dummy South. At trick 7 North leads with
# S K, D AK32, C 74 opposite dummy's S 5, D J8, C AK85; West has the last
# defence trump, the JS, and four hearts both our hands are void in. The K
# draws dummy's 5 and West's J wins (second-highest of K 5 J), and West runs
# the hearts: 5 tricks for N/S double dummy, 8 by cashing clubs first.
DEAL_192 = ['E:3H S:9H W:7H N:8H', 'N:QS E:2C S:AS W:4S', 'N:7S E:3C S:2S W:6S',
            'W:QH N:2H E:6H S:AH', 'W:JH N:8S E:4D S:5D', 'N:9S E:6D S:3S W:10S']


def _north_192():
    hands, played, history = replay(192, DEAL_192)
    view = {'South': hands['South']}
    return hands, played, history, view


def test_deal_192_drew_the_last_trump_with_our_last_trumps():
    hands, played, history, view = _north_192()
    with rules(NO_FUTILE_DRAW=True):
        assert ai.ai_play('North', hands['North'], [], 'S', played, view, history) == C('KS')


def test_deal_192_last_trump_control_leads_a_side_suit():
    hands, played, history, view = _north_192()
    with rules(NO_FUTILE_DRAW=True, LAST_TRUMP_CONTROL=True):
        assert ai._draw_plan('North', hands['North'], 'S', played, view, history) is ai._FUTILE_DRAW
        assert ai.ai_play('North', hands['North'], [], 'S', played, view, history).suit != 'S'


# The sampled search (SAMPLED_SEARCH): the layouts it hands the solver fit the
# count and come out the same every time. The solver here is a stand-in that
# records what it is given; the real one is supplied from research/.
def _sampled_52(record):
    hands, played, history = replay(52, DEAL_52 + ['N:JH E:QC S:6H W:3S'])
    view = {'East': hands['East']}
    saved = ai.SAMPLED_SEARCH, ai.SAMPLED_SOLVER
    def solver(held, trick, leader, trump, legal):
        record.append({seat: sorted(map(str, cards)) for seat, cards in held.items()})
        _sampled_52.layouts.append({seat: list(cards) for seat, cards in held.items()})
        return {c: 0 for c in legal}
    try:
        ai.SAMPLED_SEARCH, ai.SAMPLED_SOLVER = True, solver
        legal = ai.legal_plays(hands['West'], None)
        return ai._sampled_totals('West', hands['West'], [], 'S', played, view, history,
                                  legal), hands
    finally:
        ai.SAMPLED_SEARCH, ai.SAMPLED_SOLVER = saved


_sampled_52.layouts = []


def test_sampled_search_starts_at_trick_five_and_a_notrump_lead_at_six():
    dummy = {'North': []}
    lead, follow = [], [('East', Card('H', '9'))]
    for trump in ('S', 'NT'):
        # South declares: the partner in view is dummy. West defends.
        assert ai._sampled_from('South', follow, trump, dummy) == 9
        assert ai._sampled_from('West', follow, trump, dummy) == 9
    assert ai._sampled_from('South', lead, 'S', dummy) == 9
    assert ai._sampled_from('West', lead, 'S', dummy) == 9
    assert ai._sampled_from('South', lead, 'NT', dummy) == 8
    assert ai._sampled_from('West', lead, 'NT', dummy) == 8


def test_sampled_layouts_fit_the_count_and_repeat():
    first, second = [], []
    totals, hands = _sampled_52(first)
    _sampled_52(second)
    assert totals is not None and first and first == second
    assert len(first) <= ai.SAMPLED_LAYOUTS
    hidden = sorted(map(str, hands['North'] + hands['South']))
    for held in first:
        assert sorted(held['North'] + held['South']) == hidden
        assert len(held['North']) == len(hands['North'])
        assert held['West'] == sorted(map(str, hands['West']))
        assert held['East'] == sorted(map(str, hands['East']))
        # South showed out of spades at trick 3.
        assert not any(c.endswith('\u2660') or c.endswith('S') for c in held['South']), held


def test_sampled_bit_solver_matches_the_rust_solver():
    # Every solver must give the same values, or the robots would play
    # differently in Python, in the browser and in measurements.
    from unittest import SkipTest
    from research import sampled_solver
    if not sampled_solver.EXE.exists():
        raise SkipTest('the Rust solver is not built')
    _sampled_52.layouts = []
    _sampled_52([])
    for held in _sampled_52.layouts[:6]:
        legal = list(held['West'])
        assert (ai._bit_solver(held, [], 'West', 'S', legal)
                == sampled_solver.solve(held, [], 'West', 'S', legal)), held


# A user's board (2026-12-21), notrump by East, West dummy. South led the Q♥
# from K Q 10 8 5 2. At trick 6 North, with 9♥ 6♥, led the 9♥ and won the
# next heart with the 6♥, so no heart was left to put South in: the suit
# plan gives the defence its entries for free. Leading the 6♥ keeps the 9♥
# to go under East's A♥ later for South's 10♥ to win.
def _pbn_hand(text: str) -> list[Card]:
    return [Card(suit, '10' if r == 'T' else r)
            for part, suit in zip(text.split('.'), 'SHDC') for r in part]


def test_sampled_defence_lead_in_notrump_keeps_partner_s_entry():
    hands = {'North': _pbn_hand('7542.963.J83.KJ8'), 'East': _pbn_hand('AKQJ3.A74.KT4.T5'),
             'South': _pbn_hand('9.KQT852.A62.942'), 'West': _pbn_hand('T86.J.Q975.AQ763')}
    tricks = ['S:QH W:JH N:3H E:4H', 'W:10S N:4S E:JS S:9S', 'W:8S N:2S E:QS S:2H',
              'W:QD N:3D E:KD S:2D', 'W:9D N:JD E:10D S:AD']
    played, history = [], []
    for line in tricks:
        trick = []
        for token in line.split():
            seat, card = token.split(':')
            seat = {'N': 'North', 'E': 'East', 'S': 'South', 'W': 'West'}[seat]
            hands[seat].remove(C(card))
            played.append(C(card))
            trick.append((seat, C(card)))
        history.append(trick)
    saved = ai.SAMPLED_DEFENCE_LEAD, ai.SAMPLED_DEFENCE_LEAD_NT
    try:
        for nt, card in ((False, '9H'), (True, '6H')):
            ai.SAMPLED_DEFENCE_LEAD, ai.SAMPLED_DEFENCE_LEAD_NT = True, nt
            with rules(SAMPLED_SEARCH=True, NT_DEFENCE_SUIT=True, DEFENDER_SUIT_PLAN=True):
                got = ai.ai_play('North', hands['North'], [], 'NT', played,
                                 visible={'West': hands['West']}, history=history)
            assert got == C(card), (nt, str(got))
    finally:
        ai.SAMPLED_DEFENCE_LEAD, ai.SAMPLED_DEFENCE_LEAD_NT = saved


# A user's board, 2H by South (E 1NT, S 2C one suit, N 2D relay, S 2H). At
# trick 10 West leads the AC, dummy throws the 5S and East holds AS 3S KD TD;
# 9D 7D 6D 2D are unseen between West and South.
BOARD_2H = {'West': '10S 8S 6S JH QD 9D 7D 5D AC QC 7C 6C 3C',
            'North': '7S 5S 4S 2S 9H 6H 3H JD 8D 3D KC JC 8C',
            'East': 'AS KS QS JS 3S AH 7H 4H KD 10D 4D 10C 5C',
            'South': '9S KH QH 10H 8H 5H 2H AD 6D 2D 9C 4C 2C'}
BOARD_2H_PLAY = ['W:QC N:JC E:5C S:2C', 'N:9H E:AH S:QH W:JH', 'S:5H W:3C N:6H E:4H',
                 'S:2H W:5D N:3H E:7H', 'N:2S E:JS S:9S W:10S', 'W:6C N:8C E:10C S:9C',
                 'S:4C W:7C N:KC E:QS', 'W:8S N:4S E:KS S:8H', 'S:AD W:QD N:3D E:4D']


def _east_trick_10():
    hands = {seat: [C(c) for c in cards.split()] for seat, cards in BOARD_2H.items()}
    seats = {'N': 'North', 'E': 'East', 'S': 'South', 'W': 'West'}
    played, history = [], []
    for line in BOARD_2H_PLAY + ['W:AC N:5S']:
        trick = []
        for token in line.split():
            seat, card = token.split(':')
            hands[seats[seat]].remove(C(card))
            trick.append((seats[seat], C(card)))
        if len(trick) == 4:
            history.append(trick)
            played += [c for _, c in trick]
    return ai.ai_play('East', hands['East'], trick, 'H', played,
                      {'North': hands['North']}, history)


def test_partner_play_replay_reads_wests_discards():
    # Over all six diamond splits the AS discard takes more tricks. But West's
    # robot, given a low diamond pair, throws the 2D at trick 3 (not the 3C):
    # only West 9D 7D, 9D 6D or 7D 6D discards as West did, and over those the
    # KD is the discard (3 tricks to 2).
    saved = ai.PARTNER_PLAY_REPLAY
    try:
        ai.PARTNER_PLAY_REPLAY = False
        assert _east_trick_10() == C('AS')
        ai.PARTNER_PLAY_REPLAY = True
        assert _east_trick_10() == C('KD')
    finally:
        ai.PARTNER_PLAY_REPLAY = saved

if __name__ == '__main__':
    failed = 0
    for name, fn in list(globals().items()):
        if name.startswith('test_') and callable(fn):
            try:
                fn()
                print(f"PASS {name}")
            except AssertionError as exc:
                failed += 1
                print(f"FAIL {name}: {exc}")
    sys.exit(1 if failed else 0)
