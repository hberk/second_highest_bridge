# Challenge mode and robot card play

Head-to-head boards against an all-robot table, graded against double dummy,
and how the robots play the cards. This file says what each part does now.
Every rule's full write-up (the board it came from, what was tried and
dropped, each measurement) is in
[archive/2026-12-19-challenge.md](archive/2026-12-19-challenge.md), and the
measurements are rows in [ROBOT_PROGRESS.md](ROBOT_PROGRESS.md) and its monthly
archives. Search those before re-proposing a play rule: many were measured and
left off.

## Challenge mode

**`challenge.py`**: the same deal played by the human and by an all-robot
table, then graded. Pure domain logic, no UI. It runs on
`data/solved_deals.json` (written by `research/export_challenge_deals.py`): the
**400 deals, every one solved in all five strains for all four declarers**, so
whatever contract an auction reaches, its double dummy trick count is a lookup
and nothing is solved at run time. From that comes the split the mode exists
for:

    par - actual = bidding_loss + play_loss

- `bidding_loss` is par minus the double dummy value of the contract reached;
  `play_loss` is that value minus what was scored. The identity is exact, and
  `tests/test_challenge.py` asserts it on every deal.
- **Par is duplicate par** (2026-11-06): both sides bid perfectly, each seeing
  every card (`challenge.par_from_tricks`, searched over the whole auction, a
  failing contract doubled). The one-sided figure, the grading side's best
  contract alone, stays as `challenge.ceiling`, used only by
  `research/challenge_losses.py` so its history stays comparable.
- **Every declarer is solved** (2026-10-23). The opening lead comes from
  declarer's left, so two partners can take different numbers of tricks in the
  same strain (they differ on 400 of the 4,000 strain-and-side pairs). `tricks`
  is keyed `"<strain>:<declarer>"`; `dd_tricks` without a declarer gives the
  better partner's count, since a side chooses who declares.
- **Where the robots stand**: `python research/challenge_losses.py` over all
  400 deals at all 16 board positions, graded from N/S as the app grades. The
  last run (v0.1.9-alpha, 2026-11-24) is 236.6 points a board lost in the
  auction and -3.7 in the card play; the history is ROBOT_PROGRESS's "Where the
  robots stand". With robots in all four seats what one side gains the other
  gives back, so a bidding change is judged head to head, never by this figure,
  and the card play figure is net (the sides' mistakes cancel): quote the
  per-side figures below instead.

**Determinism.** `hands_for` rebuilds deals from stored text rather than calling
`research.dd_dataset.deal_for`, which seeds the global RNG; seeding inside the
app would make every later `deal()` reproducible. `ai.py` imports no RNG at all
(the sampled search seeds its own xorshift from the position), so the robot
table is deterministic and the benchmark cannot drift. A test pins it.

**Buy it or belt it (2026-12-21).** Belt has its own Challenge library,
`data/belt_challenge_deals.json` (400 deals, seed base 13,000,000), and its own
Bidding training deals, `data/belt_training_deals.json` (seed base 12,000,000),
both from `research/solve_belt_deals.py` under the highest-card rule: no hand
is shared between them or with a second highest set (`tests/test_belt_challenge.py`
checks). Every function in `challenge.py` / `challenge.ts` takes `ruleset`;
left out, it is second highest and `solved_deals.json`. Under Belt the robot
table bids with `belt.bid_explained` and plays with `belt.play`, tricks go to
the highest card, and par doubles a failing contract and redoubles a making
one. A Belt log entry and record carry `ruleset: 'belt'`; second highest ones
carry nothing, so older saves read as before. The TS port's parity is
`belt_challenge.json` (every tenth Belt deal) in `belt.test.ts`. The forced
double shows nothing, in the bidding and in the play, and the sampled play asks
the Belt bidder, not GIB, which hidden hands bid as they did
(`belt.BELT_REPLAY`, through `ai._calls_alike`). The opening lead, blind,
never cashes a lone ace: its only "sure winner" (`belt.OPENING_LEAD_NO_CASH`,
+0.81 IMPs a board, `research/belt_play_h2h.py`); AK still goes out as a
sequence.

**Second highest, belted (2026-12-23).** Second highest's tricks with Belt's
auction. Its own deals too, 200 for Challenge (`data/belted_challenge_deals.json`)
and 200 for Bidding training (`data/belted_training_deals.json`), solved under
second highest's rule by `research/solve_belt_deals.py --game second_highest_belt`,
which can add more. Par doubles and redoubles as Belt's does. The robots play
second highest's cards (`belt.belted_play`, which is `ai.ai_play` asking this
game's bidder what the hidden hands would have called) and bid Belt's system
counting judgement points (`belt.BELTED_OWN_SYSTEM`,
[BELT_BIDDING.md](BELT_BIDDING.md)).
Tests: `tests/test_belted.py`.

`robot_table` / `robotTable` hands every seat to `belt.robot_play` /
`robotPlay`, which pick the robot from the ruleset, so a new game is added
there and nowhere else. (Python still calls second highest's `ai_play` by name:
the research scripts swap it for a traced one.)

## Measuring card play

- **Head to head**: `research/card_play_h2h.py SWITCH` runs the robot table on
  every library deal at all 16 board positions with the switch off and on, the
  boards paired, t across deals. It switches all four seats, which nets out a
  rule both sides use; `research/card_play_seated.py` turns it on for one side
  only, sides swapped. Fresh deals (`--deals`, seeds) for rules too rare for
  the library; 3 × 1,000 fresh deals is the usual check.
- **Head to head on fresh deals, in minutes**: `npm run card-play` in `server/`
  plays them in the app's own engine on the WebAssembly solver, held to the
  Python card for card by the fixtures and about 20 times faster: 2,000 deals
  with two variants take four minutes on four cores. A variant is switches of
  `engine/ai.ts` at other values. It bids each board once, and reports the
  declaring side's tricks and points, the change in tricks given away by each
  side (only where a line changed, from the first changed card on, so it is
  exact without solving whole hands), and the first changed card, better or
  worse. `--library` plays the challenge deals at all 16 positions, `--belted`
  the third game's auctions.
  `npm run card-play -- 2000 --seed=1 now: --base=SAMPLED_SEARCH_CARDS=8,SAMPLED_DEFENCE_CARDS=8`
- **Every robot card, scored double dummy**: `research/presolve_robot_lines.py`
  runs the robot table on each deal at all 16 board positions; identical lines
  are solved once by the Rust `line_values` binary, which scores every legal
  card at every decision (BBO's per-card display). Records go to
  `research/data/robot_lines.jsonl`, stamped with a hash of the robot code
  (`robot_version`), so a robot change makes them stale. 200 deals take about
  45 minutes on four workers from scratch, half of it playing the boards
  (about 40 s of robot play a deal). Each deal's played boards are saved as
  soon as they're played (`<out>.plan.jsonl`, not committed), so a stopped run
  replays only the deals it hadn't reached, and a rerun of the same robots
  replays nothing. `--set ai.NAME=VALUE` runs with a switch changed, without
  editing the file.
  Across machines: `--shard K/N --plan-only` on each helper plays every Nth
  deal, and the main run takes them with `--plans-from FILE...` (copy a plan
  file to /mnt/project-files only once it is closed: that folder is an
  rclone mount that uploads on close). Each played deal records the code it
  ran, line by line (`research/play_fingerprint.py`, Python 3.12+): a later
  robot version, or the "on" run of a rule check, keeps a deal none of whose
  executed functions or read names changed. Most of a deal's time is the
  robots' own double dummy search (`ai._bit_search`); until 2026-12-22 its
  position memory was wiped whenever it filled, which made a few deals take
  10 to 60 minutes (130, 143, 151, 100). Now: 20 sample deals 2,847 s of play
  before, 874 s after, every line identical. `research/data/robot_lines.jsonl` holds the last combined
  PR's lines (the first 200 deals): the "before" for the next change.
  `tests/test_presolve_cache.py` reads a frozen line from
  `tests/fixtures/presolve_line.json` instead, so the file can move on.
- **The value cache** (`research/data/robot_line_values.jsonl`, committed): a
  line's values depend only on the deal and its cards, so every solved line is
  kept and a line found there, from any robot version, is copied instead of
  solved. It is tied to a hash of the Rust solver's source (`solver_version`).
  When that source changes, the run first re-solves 16 fixed cached lines (1
  to 30 s each, notrump and suit): the same values and node counts on all 16
  and the new version is recorded as the same as the old
  (`robot_line_values_solvers.json`, committed), and the cache carries over.
  An edit to Belt's part of the solver passes, since the highest-card code
  never runs on a second-highest line; a change to the second-highest search
  fails (a reordered lead list: 16 of 16 differ) and nothing is reused.
  `--no-carry` skips the check. After a rewrite of that search
  `--refresh-cache` solves every cached line again (all 1,703 in an hour on
  4 cores, 2026-12-23), and the cache goes over to the new solver only if
  every card has the value it had. Stopped, it resumes.
  Lines still to solve start slowest first. `--no-cache` solves afresh;
  `--adopt FILE...` adds a presolve output to the cache. For a combined PR, run
  main's lines first and the branch's second (not side by side), then commit
  the cache with the PR.
- **One card play rule, before it's approved**: `research/rule_play_check.py
  SWITCH [--off V --on V] [--set ai.OTHER=V]` runs the presolve with the switch
  off and on on the combined PR's 200 deals and reports tricks given away a
  board per side for both, the first card each changed board plays
  differently (the rule's card against the one it replaced, double dummy from
  the same position, better or worse for the side that played it), and the
  declaring side's tricks paired by deal. Its files go to
  `research/data/rule_checks/SWITCH/` and the lines it solves to
  `research/data/rule_checks/values.jsonl`, never the committed cache, so a
  rule's branch carries no cache changes. COVER_PARTNER_SIGHT, noise head to
  head, was worse at its first changed card on 353 boards and better on 58:
  this finds that in the rule's own thread.
- **The report**: `research/robot_line_report.py --in <lines> [--compare
  <before>]` adds each side's costly cards up: tricks given away a board by the
  declaring side, on the opening lead and by the defence after it, the share of
  real choices that cost a trick, and the share of boards with one. That, not
  the net figure, is what to quote. Double dummy sees all four hands, so a
  "mistake" may have been right on what the robot could see: the report says
  where to look, and a fix is still measured head to head.
- **Which rule chose it**: `research/play_rule_trace.py` names the rule in
  `ai.py` behind each costly card.

v0.1.19-alpha on 199 deals: declaring side **1.49** tricks a board, opening
lead **0.41**, defence after the lead **1.41**; 90% of boards have a costly
card (from 2.81 / 0.40 / 2.48 at v0.1.1-alpha).

## What the robots know

- **Declarer sees its own two hands, defenders see dummy** (`ai.visible_hands`);
  nobody sees a defender's cards. The opening leader doesn't see dummy before it
  goes down (`NO_PEEK_OPENING_LEAD`).
- **The table count** (below): what the seat may legally know, built once per
  card and read by every rule.
- **Show-outs**: second and third hand drop the suits the next opponent has
  shown out of from the cards it might play (`SHOWOUT_MIDDLE`).
- **The auction** (`AUCTION_IN_PLAY`): `shown_lengths` reads each seat's suit
  floors off its alerts ("5+ ♠", "exactly 3 ♥"; every number an alert quotes is
  true of the hand, machine-checked) and "N+ judgement points" in a suit. A
  person's call is read by what GIB would mean by it, never by their free-text
  self-alert (`meanings.gib_alert`, the twin of `frontend/src/lib/meanings.ts`).
  A promise the cards prove false is dropped (`FALSE_PROMISE_DROPPED`,
  `TableCount._credible`): it never fires at a robot table, only against a
  person.
- **The auction filters layouts** (`AUCTION_REPLAY`): the endgame and sampled
  searches keep only layouts whose hidden hands the robots' bidder would have
  bid the same (`_calls_alike`).
- **Partner's discards filter layouts** (`PARTNER_PLAY_REPLAY`,
  `PARTNER_REPLAY_DISCARDS`): when the layouts disagree on the best card, a
  defender's endgame search keeps only layouts in which partner's robot
  makes the most of partner's discards, from the first (`_plays_alike`).
  Leads and cards that follow suit aren't asked: they run the suit plans, and
  asking them cost 2.7x the play time. A person's discards are read as a
  robot's, as their calls are.

These information rules measured within noise; they are kept because a robot
should play only on what it could know (the user's call, 2026-10-20).

## The table count

`ai.TableCount` (2026-11-10) is the picture of the table, built once per card by
`ai_play` from what the seat may legally know and passed to every rule as
`count`: `seen`, `unseen`, `gone`, `out` (who has shown out), `size`, `floor`,
`played_in`, `master`, `dead`, `splits` (`_splits`: every split of the unseen
cards, weighted by how many ways it can be dealt), `fits_auction`. A rule called
on its own builds one from the same arguments. `tests/test_table_count.py` keeps
the derivations in the count (no rule reads `_FULL_DECK`, `_shown_out` or
`_played_in`, or builds `set(played)`) and checks the count against the real
deal at every card of 12 robot games. The web engine's `TableCount` follows line
for line.

Before it, an audit (`research/play_rule_trace.py`, 199 deals) found 2.82 of
the 5.09 tricks a board given away on cards chosen by rules that read only their
own hand and the cards played. Phase 2 rebuilt those on the count:
`COUNT_LEAD` (the fallback lead's suit), `COUNT_DISCARD` (the declaring side's
discards) and `FOURTH_HAND_PLAN` (the defence's fourth hand), each below.

## The searches

- **The endgame search** (`ai.DEEP_ENDGAME`, `DEEP_ENDGAME_CARDS = 5`): from
  five cards a hand, every layout of the unseen cards consistent with the count
  is solved exactly and the card with the most tricks summed over them is
  played. Enumerated, not sampled; never the real layout (that would be double
  dummy). `_bit_search` (alpha-beta on 52-bit hands, rank equivalence) gives
  the plain search's exact answers (`tests/test_play_information.py`). The
  largest card-play gain measured here: +0.19 tricks a board at four cards, as
  much again at five.
- **One memory for every search** (`ai.SHARED_POSITIONS`, `_position_memo`):
  positions kept in N/S tricks, one table per trump suit, across every layout,
  robot and board, keyed relative to the cards still out (`_relative`,
  `relativeKey`). A position's value doesn't depend on who looks or which
  layout led there. `clear_position_memo()` (TS `clearPositionMemo()`) frees it
  between boards on the table server; it changes no card.
- **Six cards is measured and left off** (+26.8 points a board before the
  sampled search existed, but 4.6 s a board and up to 17.5 s a move in the TS
  engine of then). The app's endgame runs on the WASM solver since 2026-12-23,
  where six cards take a board from 133 to 207 ms at the median and the
  slowest card to 1.4 s (Node, 100 boards). What they add over the sampled
  search isn't measured: REQUIREMENTS K5.
- **The sampled search from trick 5** (`ai.SAMPLED_SEARCH`, 2026-12-08; from
  trick 6 until 2026-12-23): when declarer or dummy is to play with partner's
  hand in view, a choice to make, at most `SAMPLED_SEARCH_CARDS = 9` cards a
  hand, and no endgame answer, the
  unseen cards are dealt to the hidden hands by a xorshift32 shuffle seeded from
  the position (`_position_seed`), so the same position always gets the same
  layouts. Up to `SAMPLED_TRIES = 40` deals, repeats dropped, each kept when it
  fits the count and the auction (`AUCTION_REPLAY`); about 9 survive, at most
  `SAMPLED_LAYOUTS = 16`. Each is solved double dummy for every legal card; the
  most tricks summed wins, and on a tie the rules' own card stays.
  - `SAMPLED_PLACE_KNOWN` (2026-12-13): the cards the count already places (a
    suit a hand has shown out of, the auction's floors) are dealt first, then
    the rest shuffled; rejection alone kept one layout in 640 tries on a
    pre-empter's board.
  - `SAMPLED_DEFENCE_LEAD` (2026-12-13): a defender's lead after the opening
    lead in a suit contract is chosen the same way, from
    `SAMPLED_DEFENCE_CARDS` cards: 8 at first, since at 9 its slowest card took
    11.2 s on the table server of the day, 9 since 2026-12-23.
  - `SAMPLED_DEFENCE_LEAD_NT` (2026-12-21): the same in notrump. The suit
    plan (`_defender_suit_plan`) gives the defence its entries for free, so
    it never sees a blocked suit: North led the 9♥ from 9-6 into South's
    K-10-8-5 and had no heart left to put South in. Seated +0.005 tricks
    (t 0.57); defence after the lead 1.62 → 1.60 a board; table-server
    timing unchanged (slowest card 5.3 s, 5.7 s without it).
  - `SAMPLED_DEFENCE_PLAY` (2026-12-23): a defender's follow, ruff or discard
    too, from `SAMPLED_DEFENCE_CARDS`. `_middle_play` and `_play_last` judge
    only this trick: on deal 186 (3NT by South, trick 8) West ducked the 6♦
    with the 3♦ from K-5-3, counting East's unseen A♦ as a card that takes
    the king back, when the ace over the king makes the king win. Not while
    the endgame replays partner's discards (`_plays_alike`): partner's robot
    would run its own search on every layout (939 solves for one card, 15.6 s
    at the table). Defence 1.54 → 1.46, declaring side 1.59 → 1.52 (199
    deals); first changed card better on 379 boards, worse on 97.
  - The solver is injected (`ai.SAMPLED_SOLVER`, TS `setSampledSolver`); every
    exact solver gives the same values, so it changes the speed, never the
    card. The page (`main.ts`) and the Cloudflare tables (`table-object.ts`)
    use the WebAssembly solver (`dd/sampled.ts`), and so does vitest
    (`src/test-setup.ts`). Python's own is `_bit_solver`; `tests/run_all.py`
    and the fixture export plug in the Rust binary (`research/sampled_solver.py`)
    when it is built.
  - **Where it starts** (`_sampled_from`). Nine cards a hand (trick 5) for both
    sides since 2026-12-23, when the new solver made it affordable. On 4,000
    fresh deals, against the same robots from eight cards: tricks given away
    -0.128 a board for the declaring side (t -8.9) and -0.081 for the defence
    (t -5.9); the first changed card better on 677 boards, worse on 207;
    declarer's tricks +0.047 net. Declarer alone gained 0.109 tricks a board
    (t 8.0), the defence alone 0.039 (t 3.2). The 200 library deals hardly
    show it (1.51 to 1.49 and 1.45 to 1.41): the rules it replaces were tuned
    on them. From trick 5 on, those rules gave away 0.64 tricks a board for
    the declaring side and 0.77 for the defence on the library, 0.83 and 0.80
    on 1,000 fresh deals; the search 0.63 and 0.73, and 0.66 and 0.69.
    **Judge a play change on fresh deals too.**
  - `SAMPLED_NT_LEAD_CARDS = 8`: a lead in notrump, either side's, still waits
    for eight cards. With nine to choose from and no trump to cut a line short
    it was the slowest card by far (1.3 s in Node, five or more on a phone) and
    won next to nothing: the changed leads were better 74 times, worse 50.
  - From ten cards the wait for the robots reaches 925 ms at p99 in Node,
    about five times that on a phone: too slow. Even a check of the trump draw
    alone was (`DRAW_LOOKAHEAD`, below).

## The play rules

Each is a switch in `ai.py`, on unless it says off, mirrored line for line in
`frontend/src/lib/engine/ai.ts`. `tests/test_card_play_rules.py` holds the
user's boards behind most of them; the deal numbers are challenge deals.

**Declaring side: leads and trumps**

- `DRAW_TRUMPS` (`_draw_trump`, `_draw_plan`): on lead with more trumps than the
  defence, lead the trump that loses fewest trump tricks averaged over the
  splits (`_trump_losers`). Drawing at a cost still draws. Exception: when the
  short trump hand is needed to ruff the long hand's extra cards, lead that suit
  for the ruff first.
- `DRAW_LOOKAHEAD` (`ai_play`, off): with ten cards a hand
  (`DRAW_LOOKAHEAD_CARDS`, trick 4) a trump `_draw_plan` would lead is checked
  against the card led without the plan, both solved over the sampled layouts;
  the other card goes when it takes more tricks. From trick 5 the sampled
  search weighs every lead. On top of that search, on 4,000 fresh deals:
  tricks given away -0.019 a board for the declaring side (t -3.6), -0.012 for
  the defence, +1.8 points (t 2.0). Off because the longest wait at phone speed
  went from 2.0 to 3.8 s (belted; 1.7 to 2.7 s in second highest), over K4's 3.
  From 11 cards it takes seconds to minutes.
- `DRAW_WIN_FIRST` (`_first_round_lost`): among trump leads within
  `DRAW_WIN_MARGIN` (0.25) losers of the best, lead the one least likely to lose
  the first round.
- `DRAW_PARTNER_SEES` (`_after_lead_seen`): partner's card to the first round
  of a draw is chosen from what partner sees, not layout by layout.
- `NO_FUTILE_DRAW`: no trump lead when the best one loses a trick to every
  outstanding trump on every layout and two or more are out.
  `LAST_TRUMP_CONTROL`: nor when one defence trump wins its round on every
  layout, we have no second trump, and the defence holds two or more of a suit
  we are both void in (`_FUTILE_DRAW`).
- `RUFF_NOT_DRAW` and `IDLE_TRUMP_FOR_RUFF` (`_ruff_for_idle_trump`): when the
  fallback picks a trump the draw didn't choose (or one partner must follow
  with once the defence is out), lead a suit partner is void in while partner
  holds a trump.
- `ENTRY_TO_DRAW` (`_entry_to_draw`): a hand with no trumps whose partner would
  draw leads a side suit partner is void in, when both defenders follow on at
  least `ENTRY_FOLLOW` (85%) of layouts. `RUFF_KEEPS_DRAW` (`_ruff_for_draw`):
  ruff with the trump that leaves the fewest trump losers.
- `RUN_LONG_SUIT` (`_run_long_suit`): in notrump, or once the defence has no
  trumps, run the seven-card-plus suit with the most expected tricks among those
  under half a loser (`RUN_MAX_LOSERS`), from the top on ties. Under these rules
  even AKQJT opposite 9752 can lose to 4-0. `NT_SET_UP_SUIT` (set one up with no
  loser limit) is **off**.
- `SURE_LEAD_DECLARER`: in the side suit the lead rules chose, lead the lowest
  card that wins for sure. `SURE_LEAD_UNRUFFED`: with no sure card, the lowest
  that wins whenever nobody ruffs. Choosing the suit this way cost tricks and
  is not done.
- `COUNT_LEAD` (`_count_lead`): when no lead rule fires and the seat sees a
  second hand, each suit is played out over the count's layouts; U is our
  tricks leading it now, V if they open it, and the suit with the most
  U + (U − V) is led. Declarer never picks trumps this way, and the defence in a
  suit contract keeps `_lead` (every version measured worse there).
  `GAP_PARTNER_CARDS` (K6, 2026-12-23): `_lead`'s `_gap` leaves out partner's
  cards in view, so declarer's dummy no longer counts as a defender's hand
  (deal 92: declarer's 8♦ between dummy's 10♦ and 7♦ sent dummy to lead the
  5♠, four tricks worse than the 7♠). A defender's view is dummy, an
  opponent, so the defence's count is unchanged.
  `LIVE_LEAD` (skip a suit whose lead card is dead) is **off**: a dead lead
  spends a loser and keeps the live cards.

**Declaring side: following and discarding**

- `DECLARER_THIRD_PLAN` (`_declarer_third_plan`): third hand, in trumps or
  notrump, plays the led suit out over the layouts and plays the card that takes
  most. `LAST_SUIT_PLAN`: fourth hand breaks a tie between cards that keep the
  trick the same way.
- `DEAD_CARD_LAST`: fourth hand that can't keep the trick follows with a dead
  card (one that can never be second-highest). `DEAD_WINNER_FIRST`: of the cards
  that keep the trick, fourth hand plays the lowest dead one. Both play for
  both sides.
- `RUFF_TIE_DISCARD`: when a ruff and a discard win the trick equally (partner,
  last, takes it either way), discard and keep the trump.
- `COUNT_DISCARD`: void and not ruffing, price each possible discard by playing
  its suit out with and without it; throw the cheapest when `_shed`'s card costs
  `COUNT_DISCARD_MARGIN` (half a trick) more. The defence keeps `_shed`.
- `DISCARD_SUIT_PLAN` (`_discard_suit_plan`): after any rule picks a discard, if
  every card of its suit is located, keep the card that wins there (a trick only
  two hands follow to goes to the lower card).
- `KEEP_TRUMPS` (`_shed`): a void robot throws a side card, not a trump, on a
  trick it is losing.

**Defence: leads**

- `SURE_LEAD` (`_sure_lead`): a defender on lead cashes a card that wins the
  trick on every split and every legal play, partner's included.
- `NT_LONG_LEAD` (`_nt_long_lead`): in notrump, lead second-highest from a suit
  of four or more (low gives the trick away here).
- `NT_DEFENCE_SUIT` (`_nt_defence_suit`): in notrump, go back to the
  opening-lead suit while it holds one and the opening leader hasn't shown out
  (from the championship play records).
- `PARTNER_LEAD_MIN` / `FIT_LEAD_MIN` (`_partner_suit_lead`, `_fit_lead`):
  the opening lead goes to partner's shown 5+ suit; failing that, and on later
  leads, to a suit partner bid naturally where I hold 3+. `PARTNER_HONOUR_LEAD`
  (`PARTNER_HONOUR_JUDGE = 4`): my top honour in partner's suit when partner's
  bidding showed judgement points there.
- `RUFF_RETURN` (`_ruff_return`, `RUFF_RETURN_COUNTS_TRUMPS`): return a suit
  partner has shown out of while partner may still hold a trump.
  `SHORT_LEAD_RETURN` (`_short_lead`, `SHORT_LEAD_PCT = 20`,
  `SHORT_LEAD_HONOUR`): return partner's opening-lead suit when it reads as a
  singleton by counting.
- `DEFENDER_SUIT_PLAN` (`_defender_suit_plan`): a defender who sees dummy plays
  its lead suit out over every layout of the suit's unseen cards (at most
  `SUIT_PLAN_MAX_UNSEEN` = 9) and leads the card that takes most in it. A dead
  card isn't useless: under partner's lead it pushes partner's card into second
  place.
- `SAMPLED_DEFENCE_LEAD`, above.
- `TENACE_LEAD` (2026-12-21, `_away_from_tenace`, `_dummy_choice_last`): after
  the opening lead, a defender doesn't lead a suit dummy plays last in holding
  a choice: two cards with an unseen card between them, its best above every
  unseen card (`TENACE_LEAD_ABOVE = 0`), and my best above dummy's lowest
  (`TENACE_LEAD_MINE`). Dummy waits for the other three and picks the card
  that makes its side's second-highest. It leads a safe suit instead (not
  trumps, not one dummy can ruff), by `_fallback_lead`. The user's 2♠: South's
  5♦ from K543 into dummy's Q6. It is this game's "don't lead Kx into AQ".
- **Off**: `RUFF_LEAD`, `FORCE_DUMMY`, `SINGLETON_LEAD`; measured and dropped
  with no code kept: a trump switch against dummy's short suit, not leading into
  dummy's void.

**Defence: following and discarding**

- `SECOND_HAND_COVER` (`_cover_unseen_partner`): second hand, dummy third and
  partner unseen, plays the suit out over the layouts between partner and
  declarer (`_unseen_partner_plan`), falling back to `_partner_chances`.
  `SECOND_HAND_COVER_DUMMY_LED`: the same with dummy leading, declarer third.
  `COVER_PARTNER_SIGHT` (2026-12-21, off since 12-22: it gave away tricks card
  by card; `COVER_PARTNER_SIGHT_SHARE = 0.15`): the
  plan lets partner see every card of the suit, so of the cards within 15% of
  its best, second hand plays the one with partner's best `_partner_chances`,
  the lowest of those. The user's 2♠: West's 9♥ through Q♥ 10♥ 4♥, where the
  10 lets South's A♥ or K♥ win and the 4 left South to guess. At 0.10 it
  covers with the Q.
- `_cover_for_partner`: second hand with partner last and in view covers to
  promote partner's card. `COVER_SUIT_PLAN` (`_cover_suit_plan`,
  `COVER_PLAN_LOW`, `COVER_KEEP_MASTER`): ties broken by playing the suit out,
  never spending the suit's top card on a tie.
- `THIRD_SEES_LAST` (`_third_sees_last`): third hand with the last hand in view
  plays the cheapest card that wins whatever that hand plays.
  `THIRD_HAND_PLAN = 2` (`_third_hand_plan`): third hand on defence plays the
  led suit out over the layouts, ruffs in a side suit counted.
- `FOURTH_HAND_PLAN`: fourth hand on defence follows suit with the same plan.
- `LOCATED_SUIT_PLAN = 1` (`_located_suit_plan`): second, third and fourth hand,
  with every card of the led suit located, play it out exactly (trumps or
  notrump only).
- `RUFF_IF_FOLLOWS`: third hand ruffs when the next opponent is unlikely to be
  void and overruff (`_void_chance`).
- `_play_last` plays for the partnership: fourth hand takes the trick by
  promoting partner's card, not only by winning it itself.

## Not done yet

- Six-card search (K5), once a move can stay under 0.5 s, likely by moving the
  endgame search into the WASM solver.
- The sampled search from trick 4, once ten cards a hand are cheap enough for
  a phone.
- With no ruffs to take, experts lead something other than trumps first 36% of
  the time and the robots 13%; no rule for that yet.
