# Belt's own bidding system

The Belt robots' bidding (`belt_bidding.py`, ported line for line to
`frontend/src/lib/engine/beltBidding.ts`). It is its own system: it imports
nothing from `gib.py` or `ai.py` and uses no second-highest valuation or
principle (the owner's rule, 2026-12-22). On since 2026-12-22
(`belt.OWN_SYSTEM`; off falls back to GIB with the forced double).

## Why it looks like this

From 800 Belt-solved deals (`research/belt_bidding_study.py`):

- **Belt points**: A 5, K 3, Q 1.5, J 1, 10 0.5 (fitted A 4.92, Q 1.55,
  J 0.93, T 0.56 with K = 3). With a fit add 2 a trump past 8 and 1/2/3 for a
  side doubleton/singleton/void. Tricks are about total / 3 (error 0.94
  tricks, against 1.01 for HCP). Notrump: 7 tricks at about 23, 8 at 25.
- **Game is low**: doubled, 2M and 2NT are game, and 3m; redoubled, 1M and 1NT.
  Anything above game scores less than the overtricks would.
- **Competing**: with both sides holding 8 trumps, outbidding their 2-level
  beats defending 85% of the time not vulnerable, 67% vulnerable (9 trumps:
  96 / 92%). So Belt competes more than the conservative rule allows
  (approved for Belt only).

## How it is built

Each auction situation is a table of options: call, `Meaning`, test. The
same table both decides the call and reads it, so partner, the opponents and
the bid pad (`call_meanings`, `beltCallMeanings`) read every call as it was
meant, the forced double included. `_generic` is the captain's fallback for
auctions no table covers; its meanings depend only on the auction.

## Measured

`research/belt_h2h.py`, 2,000 fresh deals (seed 1) against GIB with the
forced double: +2.4 IMPs a board (t 12.6), +144 points. ROBOT_PROGRESS has the row.

## Tests

`tests/test_belt_bidding.py`; the TS port is held to the Python by
`belt_system.json` (`beltBidding.test.ts`), exact.

## In the app

How to play, Buy it or belt it, "Robots' bidding" (`BeltSystemNotes.svelte`,
approved from mockups 2026-12-22): Belt points, game being low, competing,
then the meanings of every call in eight common auctions. The tables are read
from `beltCallMeanings`, so they always say what the robots mean.

## Second highest, belted

The third game (`rulesets.BELTED`, 2026-12-23) bids this system too, the
owner's pick: Belt's structure, with second highest's judgement points (JP:
K = Q = 3, A = J = 10 = 9 = 1) in place of Belt points. Behind
`belt.BELTED_OWN_SYSTEM`, on since 2026-12-23: +0.8 IMPs a board (t 4.1)
against GIB with the forced double on 2,000 fresh deals (ROBOT_PROGRESS).

- **The facts** (`research/belted_bidding_study.py`, the 800 second highest
  solved deals): in an eight-card fit tricks are 0.127 a JP, 0.582 a trump past
  eight and 0.224 a shortness point, plus 5.16 (error 1.32 tricks); one trick
  is about 8 JP. Notrump is 0.167 a JP plus 2.68, and eight tricks are rare
  (a quarter of the time at 19-21 JP). Outbidding their two-level contract with
  an eight-card fit beats defending it 90% of the time or more.
- **The tables keep their numbers.** A JP count is turned into the Belt points
  that are as rare (`BELTED_EQUIVALENT`, 200,000 random hands), so a hand opens
  as often as in Belt; each range a call shows is turned back into JP
  (`Unit.low`, `Unit.high`), so the alert quotes JP and stays true of the hand
  (`test_belted.py` checks it on every call). Support points add 2 a shortness
  point and 5 a trump past eight, in JP.
- **`tricks`** uses the fitted second highest formulas above, so game, slam,
  competing and redoubling are judged on this game's tricks.
- **Measure:** `python research/belt_h2h.py --game second_highest_belt --deals 2000 --seed 21 --out ...`,
  scored at second highest's double dummy tricks. A board where both tables
  reach the same contract is not solved (it nets 0).
