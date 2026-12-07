# The previous bidding system (`ai.USE_GIB = False`)

Split out of [BIDDING.md](BIDDING.md) on 2026-12-07, unchanged. [CLAUDE.md](../CLAUDE.md)'s bidding guardrails apply here too.

- **Everything in this section about `ai_bid` describes the
  PREVIOUS system** (`ai.USE_GIB = False`), which still answers the contested
  situations GIB's notes do not cover. Its rules -- never bid notrump, never
  cuebid, 2/1 forcing one round, game only in a major -- are NOT the robots'
  default any more; GIB's are (see [BIDDING.md](BIDDING.md)). The measurements below
  remain true, and are why GIB scores worse here.
- `ai.py`'s hand evaluation and bidding thresholds are **fitted, not hand-written**.
  `eval_hand_sh` returns EXPECTED TRICKS (trump card +1.025, K or Q +0.281, A/10/9
  +0.117, J/8/7/6/5 -0.094, 4/3/2 -0.199, plus `LENGTH_BONUS` 0.25 for each trump
  past the fourth in one hand) and every threshold in `ai_bid` is in
  that same unit, so each can be compared directly against solved results. See
  "Hand evaluation and bidding" below for the fits. `OPEN_TRICKS` is the one
  constant not fitted from double dummy results -- the dataset holds no auctions --
  so it was calibrated by simulation instead: auctions over the 100 solved deals,
  contracts scored, thresholds swept. 4.5 won at **+88.9 per board against the old
  `ai_bid`'s -1.5**. `tests/test_bidding_calibration.py` guards the findings the
  calibration rests on, not exact frequencies a bigger dataset will move.
- `ai_bid` runs a **2/1-shaped auction**: a new suit at the two level shows real
  values and asks partner to describe again, a jump raise shows support with extra,
  a simple raise is limited. Two things are deliberately NOT borrowed from real 2/1,
  both measured:
  - **It is forcing for one round, not to game.** Standard 2/1 is game-forcing
    because in real bridge game is usually right. Here 4M is makeable 21% and twelve
    tricks 1.3%, so committing to game loses: driving to game measured **-14 to -20
    points per board**.
  - **Promises are differentiated but CONSERVATIVE.** What each action really holds
    was measured (opened 4.66, 2/1 5.66, simple raise 3.56, jump raise 4.67 at the
    10th percentile), and feeding those true values in scored **-16.0, t = -2.55**
    against a flat promise. Accurate promises bid *worse*, because the loss function
    is asymmetric: with +/-1.14 tricks of estimate error, bidding at true capability
    overshoots half the time, and overtricks score the same as contracted tricks so
    undershooting is nearly free. Every promise is therefore shifted down by
    `PROMISE_SHIFT = 1.5`, which keeps the ordering (partner's bid still means
    something) while restoring the conservatism. Net cost of the whole structure:
    **-0.5 points per board, t = -0.09, not distinguishable.** Do not "correct" the
    promises upward to their measured values.
  - A first attempt that let the contract floor follow partner's level upward
    escalated badly — 2-level contracts collapsed from 211 to 125 and the score fell
    14 points. `_place` therefore always floors at `PARTSCORE_LEVEL`, never at
    partner's level, and every describing call goes through it.
  - **A SIMPLE RAISE at the partscore level is never vetoed by the level cap**
    (`max(ceiling, PARTSCORE_LEVEL)` in `_place`). Because the ceiling is
    computed from a deliberately conservative partner promise, it was
    suppressing the most routine bid in bridge: on board 146 South held
    four-card support and 10 points opposite an opening, scored the partnership
    at 7.63 against a true 10.57, and **passed**. Head to head this is
    **+4.0 per board, t = +2.19, 42 of 300 deals moved** — the largest single
    gain in the file. It does not reopen the escalation above: only level 2 is
    admitted, so a 3-level call still has to clear the ceiling on its own. This
    also flipped the whole card incorporation from -3.3 to **+1.7** head to head
    against the pre-card AI.
- **TWO METRICS, AND THE DIFFERENCE MATTERS. Read this before quoting any
  competitive number.** `research/hand_value.py` scores a board
  from the **declaring side**: "given that somebody bought this contract, how did
  they do". That is the right question for *is this contract any good* and it is
  the metric every figure elsewhere in this section uses. It is the **wrong**
  question for any decision made while competing or defending, for two reasons:
  - a board where the opponents blunder into a doubled contract and make it
    counts as a large *positive*, because the metric grades whoever declared;
  - a passed-out board scores 0, so a tighter opening floor looks like a loss
    simply for passing more boards out.

  The fair test seats the variant against the incumbent — variant at N/S,
  incumbent at E/W, then the seats swapped — and scores from the **variant's own
  side**, so the baseline is 0 by construction and the number is a head-to-head
  margin. Four claims were re-measured this way and every magnitude shrank by
  roughly 4x, with two changing **sign**:

  | change | declaring-side | head-to-head |
  |---|---|---|
  | takeout double, alone | +9.8 (t = +2.13) | **+2.2 (t = +1.75)** |
  | cuebid turned on | -16.4 (t = -3.34) | **-4.1 (t = -2.66)** |
  | opening at the card's 12+ | -11.6 (t = -3.34) | **-0.2 (t = -0.14)** |
  | always answer a takeout double | -3.3 (t = -1.68) | **+2.1 (t = +1.65)** |

  Do not quote a declaring-side figure for a competitive decision.

- **The UMD Duplicate Bridge Club system card is the reference for structure and
  vocabulary**, and after the re-measurement above it is followed *exactly* on
  every point this variant can use — there is no longer a house deviation on the
  opening. Net effect of the whole incorporation, head to head against the
  pre-card AI: **+13.3, t = +3.92, 153 of 300 deals moved** — significant, so
  the card is not merely free here, it is better. THREE competitive fixes
  carried it there, all three found by a user reading auctions rather than by
  any sweep: the simple raise no longer vetoed by the level cap (+4.0), the
  free bid in competition (+3.6), and the lone rebid no longer clamped to the
  partscore (+3.6). Before them the same comparison read -3.3. The lesson is
  worth keeping: every one of those was a hand that **could not make a bid at
  all**, and none showed up as a tuning problem — constant sweeps had been
  exhausted while three whole branches were missing. A fourth change,
  `LENGTH_BONUS`, added +3.7 on top; it is the only one of the four that is a
  constant rather than a branch, and the only one that does NOT improve the
  evaluation (see below, and [BIDDING_RESEARCH.md](BIDDING_RESEARCH.md)).

- **`LENGTH_BONUS = 0.25` per trump past the fourth, and what it is honestly
  worth.** A user proposed that 7- and 8-card suits were under-valued. Tested
  directly over 2378 solved cases, that claim is **false**: per-hand residuals
  are +0.06 tricks at six cards (t = +0.59) and -0.04 at seven (t = -0.23),
  i.e. flat. The real prediction bias is on **combined partnership** length —
  7 trumps too low by 0.33 (t = +5.56), 8 by 0.45 (t = +6.33), 11 too HIGH by
  1.06 (t = -2.69) — which a bidder cannot observe at the table. Board 106
  settles it: both sides hold an eleven-card fit there and the model is 1.60
  too LOW for N/S in clubs and 2.53 too HIGH for E/W in diamonds, same deal,
  same length, opposite errors.
  A per-card length bonus nevertheless scores well, and the direction survives
  a split-half check (positive on both halves at every floor of 3, 4 or 5).
  **But it does not work by predicting better — it works by outbidding**, and
  the self-play column falls the whole way up the plateau:

  | bonus | head-to-head | 3-level+ | 5-level+ | made | self-play |
  |---|---|---|---|---|---|
  | 0.00 | — | 63 | 1 | 67% | +57.1 |
  | **0.25 (shipped)** | **+5.8 (t = +2.40)** | 91 | 4 | 65% | +56.3 |
  | 0.25 + `GAME_TRICKS` 10.0 | (same, -0.0) | — | — | 66% | **+57.2** |
  | 0.50 | +12.9 (t = +4.01) | 117 | 10 | 63% | +55.9 |
  | 0.75 | +14.3 (t = +3.75) | — | — | — | — |

  Shipped at the conservative end **deliberately**: it is an edge against a
  timid opponent bought with accuracy, not a better evaluation, and the larger
  settings break the level discipline that the rest of this section rests on.
  Raising it needs new evidence, not a bigger sweep.
  It also forced `GAME_TRICKS` up from 9.5 to 10.0 (see above). That is the
  general hazard with this constant: it shifts the whole trick scale, so every
  threshold expressed in tricks has to be re-checked against it, not just the
  score.
  - **Points are counted the card's way: high cards + length points (one per card
    past the fourth in a suit), minus one for a flat 4-3-3-3.** `_points` returns
    this, not raw HCP, and every threshold and alert is denominated in it. This
    was mostly a language fix: the system looked far lighter than it was, because
    its median opening is 11 raw HCP but **exactly 12 guide points**. Shortness
    points (void 5, singleton 3, doubleton 1) are in `_dist_points`, valid only
    opposite a known fit as the card requires.
  - **Opening is the card's 12+.** This was briefly shipped at 10+ on a
    declaring-side reading of -11.6 (t = -3.34); head to head the card's own
    floor costs **-0.2 (t = -0.14)**, i.e. nothing. The earlier figure was almost
    entirely the pass-out artifact described above (35 boards passed out against
    10, each scoring 0 for that metric). The gate is enforced, so the alert
    quotes 12+ truthfully.
  - **Adopted and free** (each measured, none detectable): the card's better-minor
    rule (longer minor; 1♣ when both are three, 1♦ when both are four); pre-empts
    at its lengths (six cards at the two level, seven at the three, 6-10 points);
    level-differentiated overcalls (8+ at the one level, 10+ at the two); a 6+
    floor for a one-level response and for a simple raise (both **0 of 299 deals
    changed** — no-ops that make the alerts true); and a 10+ floor on the jump
    raise (also **0 of 299**, because the trick threshold beside it already
    implied 10+).
  - **No pre-empt in fourth seat** (a user caught a weak 2♠ after three
    passes). There a two-level opening shows 11-15 points and six cards, as in
    standard bridge; exactly six, a seven-card suit opens 1M (`FOURTH_SEAT_SIX`,
    the user, 2026-12-01: P P P 2♥ on ♥AKT9754, fresh deal 117 seed 7M; 3 x
    2,000 fresh deals 0.00, -0.02, -0.02 on 10 auctions). Head to head over 289 deals x 4 dealers: +0.22 per board,
    t = +1.07, 13 contracts moved — rare, so not detectable, but never worse.
  - **The takeout double is the biggest single win in the file: +2.2 per board
    head to head, t = +1.75** (+9.8 on the inflated declaring-side metric).
    The card's conditions exactly — 12+ points (14+ over a two-level
    opening), two or fewer cards in their suit, three or more in every other. It
    pays for every other change here. Before it, a 15-point hand with no
    five-card suit simply passed: there was no call for "values but no suit", so
    the whole class went unbid. Advancing it is compulsory — leaving a takeout
    double in converts it to a *penalty* double, a different call — so
    `_advance_double` answers **at any level**, including above the usual
    ceiling when partner's double of a weak two leaves only a three-level reply.
    An earlier version passed when too weak to reply cheaply; on deal 212 that
    left a takeout double in as penalty and handed the opponents 2S doubled and
    making, worth 570. Always answering is **+2.1 head to head (t = +1.65)**,
    where the declaring-side metric scored it -3.3 — precisely because that
    metric counts the opponents' 570 as a success.
  - **`ai_bid` does NOT cuebid, and this was measured, not assumed:
    -4.1 per board head to head, t = -2.66** (-16.4 on the declaring-side
    metric), pushing contracts at the 3-level or higher from 17 to 25. Advancer bidding the opponents' suit on 11+ with support loses for
    the same reason game-forcing 2/1 loses here — showing extra values buys
    height, and an undoubled overtrick scores what a contracted trick scores. The
    **reading** is kept (`_is_cuebid`, and both rebid branches), so a human South
    who cuebids is understood by robot North rather than being raised in the
    opponents' suit. Do not re-enable the call without new evidence.
  - **Declined as inapplicable, not as unfinished work:** every notrump
    convention on the card (1NT and 2NT openings, Stayman, Jacoby transfers, 1NT
    forcing, Gerber) is moot because notrump is never bid, and the slam machinery
    (1430 RKCB, strong 2♣) is moot because twelve tricks occur on 1.3% of deals —
    the card itself marks most of those rows "Ask for help!".
  - **A two-over-one is ONLY a suit ranking below opener's** (`_is_two_over_one`).
    That is what forces it to the two level; a higher-ranking suit is available
    at the one level, so bidding it at the two is a **jump shift** — a different
    call, and a level of room thrown away. The AI bid `1D - 2S` alerted as
    "Forcing" until a user caught it, because the old code tried the two level
    first and never compared ranks. So `1S-2H`, `1S-2D`, `1S-2C`, `1H-2D`,
    `1H-2C` and `1D-2C` are two-over-ones; `1D-2S`, `1D-2H` and `1C-2D` are not,
    and **over 1C there is no two-over-one at all**, since every other suit can
    be bid at the one level. `tests/test_bidding_rebids.py` pins both the rank
    table and a whole-auction guard that nothing alerted "Forcing" is a jump
    shift.
  - **A FREE BID of a long suit in competition** (`FREE_BID_LENGTH = 6`,
    `FREE_BID_POINTS = 8`). Partner opens, an opponent overcalls, and the
    one-level response is gone; the only two-level route was the two-over-one,
    which wants 12 points and — over 1C, by the rank rule — does not exist at
    all. So the hand **passed**, and the pass alerted "no five-card suit". A
    user found it on two boards: board 2's North passed holding **eight**
    diamonds, board 109's East holding six; across 300 deals that alert was
    false **141 times**, the worst being a nine-card suit with 16 points.
    A two-level call here is NOT a two-over-one — the overcall removed the cheap
    response, so it shows a suit, not game values; the card's 2/1 rows are for
    uncontested auctions. Head to head **+3.6 per board, t = +2.36** at 6+/8+.
    Swept: 5+/6+ gave +3.5 (t = +1.94), 6+/6+ +3.4 (t = +2.23), 7+/6+ only +0.3.
    Board 109 now reaches 4S for +420, the best contract on the deal, where it
    used to creep to 2S for +170 — but board 106 shows the cost, where East's
    2D steals the board from a North hand that takes all thirteen tricks.
  - **No alert may deny a suit the hand is holding.** The two bugs above were
    both *reported as alert bugs* and turned out to be missing branches. The
    overcall pass now says "no five-card suit **outside theirs**", which is a
    different and true claim (`best_suit` there excludes suits the opponents
    bid, so a hand whose only long suit is theirs reaches it).
    `test_no_alert_denies_a_suit_the_hand_is_holding` checks both forms against
    the hand, and is the prose counterpart to the numeric alert test.
  - **Two more bugs the card's own structure exposed, both fixed.** A hand that had
    opened and whose partner then passed fell through every branch into the
    *overcall* code: it re-bid its own suit alerted as "Overcall", and where the
    opponents had only doubled (a double is not a bid, so `opponents_bid` was
    False) it reached the *opening* branch and passed with "No suit worth opening"
    having opened that suit two calls earlier. `_rebid_alone` now handles it, on
    the card's minimum-rebid tier (12-15 points with five cards, or six cards on
    any strength) — which measured best of five bars tried, at +1.2 against
    never rebidding alone's -3.3. **Its level is decided by the ceiling, not by
    a clamp to the partscore.** The original clamp (`min(ceiling,
    PARTSCORE_LEVEL)`) meant a lone rebid could never go above the two level,
    so once the opponents competed to 2-something the hand was silenced no
    matter what it held: on board 106 North sat on eight clubs to the KQJ and a
    void — N/S take all thirteen tricks in clubs and E/W none — with its own
    estimate reading 11.37 tricks, and passed. Removing the clamp is
    **+3.6 per board, t = +2.92, 26 of 300 deals**; capping at 3 instead
    measured identically, because the ceiling never exceeds 3 in practice.
    Separately, the overcall branch could name a
    suit **the opponents had bid** (over 1♥, a hand with five hearts and 18 points
    "overcalled" 2♥); excluding their suits gained ~3 points and removed a call
    partner could not distinguish from a cuebid.
- `ai_bid` **never bids notrump**, and caps every raise at `int(combined estimate)
  - 6`, the highest level the fit is expected to make. Without that cap `_cheapest`
  climbs to whatever is legal: in a contested auction "raise to the 2-level" finds
  no legal 2-bid and walks up to the SEVEN level, which put 14 of 40 smoke-test
  contracts there before it was caught. Game is four of a major and nothing else --
  `_game_call` returns None for a minor, because 5m needs eleven tricks (makeable
  11%) and 3NT nine (10%), both worse than simply playing the partscore. The
  resulting contracts: 0% notrump, 0% above the 5-level, 67% at the 1- or 2-level
  (was 76% before `LENGTH_BONUS`; see [BIDDING_RESEARCH.md](BIDDING_RESEARCH.md) for the discipline that bought).
  `tests/test_bidding_rebids.py` pins the level discipline and the 7-level
  regression; the older re-raise cascade it was written for is pinned there too.

