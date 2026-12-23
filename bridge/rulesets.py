"""The game's rulesets: which card wins a trick, and how an auction may end.

Two games share the app. ``SECOND_HIGHEST`` is the variant this project was
built for: the second-highest card of the winning suit takes the trick.
``BELT`` ("buy it or belt it") is ordinary bridge -- the highest card wins --
with one auction rule added: every contract ends doubled. The seat that would
pass the auction out may not pass an undoubled bid; it must double it ("belt
it") or bid on ("buy it"). A redoubled bid may be passed, and a deal may be
passed out. Scoring is normal duplicate scoring in both.

``BELTED`` ("second highest, belted") joins the two: second highest's trick
rule with Belt's auction rule.

A board carries its ruleset; anything stored without one is SECOND_HIGHEST.
"""
from __future__ import annotations

SECOND_HIGHEST = 'second_highest'
BELT = 'belt'
BELTED = 'second_highest_belt'
RULESETS = (SECOND_HIGHEST, BELT, BELTED)
DEFAULT = SECOND_HIGHEST


def check(ruleset: str | None) -> str:
    """The ruleset, defaulted and validated."""
    if ruleset is None:
        return DEFAULT
    if ruleset not in RULESETS:
        raise ValueError(f"unknown ruleset {ruleset!r}")
    return ruleset


def highest_wins(ruleset: str | None) -> bool:
    """True when the highest card of the winning suit takes the trick."""
    return check(ruleset) == BELT


def forced_double(ruleset: str | None) -> bool:
    """True when the auction may not end on an undoubled bid."""
    return check(ruleset) in (BELT, BELTED)
