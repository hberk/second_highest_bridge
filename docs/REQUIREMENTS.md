# Requirements

What the web app must do, ranked, and whether it does it yet. Drafted
2026-10-23 from the code, the docs and the user's asks so far; re-ranked
2026-10-26 after PRs #26-#32; brought up to date 2026-11-24 with what shipped
through PR #76 (v0.1.9-alpha): multiplayer on Cloudflare, the one site,
two-sided par, the card-play rules and the bidding changes from played boards;
brought up to date again 2026-12-07 with PRs #77-#80 (v0.1.10 and
v0.1.11-alpha): shared boards, the Worker's limits, the MP10 test, the handoff
survey rerun, and rows for the suit play trainer and the user's bidding rules;
and once more after PR #83 (v0.1.12-alpha): the suit play trainer, the claim
button, the running score and rematch, and the handoff rules all on main;
and on 2026-12-19 with PRs #86 and #88 (v0.1.13 and v0.1.14-alpha): the
sampled search for declarer and the defence, passed-out boards in History,
the board in play kept across a reload (**P11**) and the Hint in Bidding
training (**T8**); and on 2026-12-22 from the v0.1.17-alpha branch: Buy it
or belt it's rows (**BT1-BT12**, the open ones approved the same day), every open row checked against the code;
and on 2026-12-24 after PRs #94-#96 (v0.1.17 to v0.1.19-alpha): the third
game, Second highest, belted (**SB1-SB4**), the robots' slowest cards
(**K4**), tricks 1-2 solved in the background (**A3**), the app's faster
search (**K9**) and the CI split (**E5**).
**The priorities are a proposal until the user confirms them.**

How this file relates to the others:

- **REQUIREMENTS.md (this file)** says *what must be true* of the game, and
  how we know it is. A requirement stays here once met, so a change that
  breaks it is caught.
- "The order to build" below says *what to work on next*. It replaced
  ROADMAP.md, retired on 2026-12-08 (kept as
  [archive/2026-10-26-roadmap.md](archive/2026-10-26-roadmap.md)); work that
  serves no requirement here needs a reason.
- The area docs ([FRONTEND](FRONTEND.md), [BIDDING](BIDDING.md),
  [CHALLENGE](CHALLENGE.md), [SOLVER](SOLVER.md)) say *how* it is done, with
  the measurements.

**Priorities.** **P0**: the game is wrong or unusable without it; never
regress. **P1**: the next things to build, in the order listed in "The
order to build" below. **P2**: wanted, after P1. **Later**: designed or
asked about, not planned. **Declined**: settled, don't re-propose.

**Status.** **Met** (with the check that holds it), **Partial**, **Open**.

## The order to build

The open requirements, highest first (a proposal, 2026-11-24). Since
2026-11-04 most robot work has come from boards the user played and flagged,
fixed and measured head to head, then shipped in one combined PR per batch
(v0.1.1 to v0.1.19-alpha). This list is what stays open around that loop.

1. **K7** Card play gives away tricks on both sides: 1.59 a board for the
   declaring side, 0.41 on the opening lead and 1.54 for the defence after it
   (v0.1.17-alpha, 199 library deals); 1.49 / 0.41 / 1.41 in v0.1.19-alpha,
   whose robots search from trick 5 on both sides, except a lead in notrump
   (`SAMPLED_SEARCH_CARDS`, `SAMPLED_DEFENCE_CARDS`). On 4,000 fresh deals that
   gives away 0.128 tricks a board less for the declaring side and 0.081 for
   the defence than the search from trick 6; the library shows less of it,
   since the play rules it replaces were tuned there. What is left is mostly
   before trick 5: declarer's trump draw, where a look-ahead
   (`DRAW_LOOKAHEAD`, off) gains a little at trick 4 but keeps a phone waiting
   3.8 s, takes seconds to minutes before that, and a rule learned from it
   didn't hold on new boards; and the defence's fallback lead (ROBOT_PROGRESS,
   2026-12-23).
2. **B2** GIB's handoff gaps: the survey lists only real gaps since
   2026-12-07 and nine rules shipped from the surveys, each changing few auctions;
   next is ranking the gaps by points lost rather than by count. 1.5 (systems after
   our 1NT overcall) remains; 1.4 (the overcaller's second call) was checked
   2026-12-22 and needs no rule.
3. **K5** (P2) The six-card endgame search, once a move can stay under 0.5 s.
4. **E8** (P2) Robot fixes picked from shared boards: first the script that
   finds and traces where the robots lost on them (paused: the user asked for
   no new big-loss hunt on 2026-12-17, and 169 boards are still few).

Proposed 2026-12-24, from a systems check of this file (every row's check re-verified against the code; nothing here is approved yet): **E2** is not met any more (318 KB gzipped, not 105), and new rows for what the file didn't cover: version skew across a deploy (**E9**), a post-deploy check and rollback (**E10**), a robot error in solo (**E11**), one version everywhere (**E12**), tests for the review-only guardrails (**E13**), a size budget (**E14**), dependencies (**E15**), the Cloudflare allowance (**E16**), the test list (**E17**), the three games under every P0 row (**R7**), accessibility beyond colour (**U11**), supported browsers (**U12**), first-load time (**U13**) and an idle human at a table (**MP13**).

Approved 2026-12-22: Belt's open rows (**BT8**, Belt's own bidding system,
first; then **BT9**
the training recap, **BT10** Friends, **BT11** Suit play, **BT12** the play
report), all five built in v0.1.18-alpha. Still proposed: folding **K5** into **K7** (the sampled search from 9 cards
already covers the six-card endgame it asked for).

Done since the 2026-10-26 ranking: **E5** (the flaky test seeded), **B7**
(penalty doubles, the trap pass and converting partner's double; see the
row), **B8** (artificial calls read for what they show), two-sided par in
grading (**C2**), History's tricks table and par (**A6**), Bidding training
(**T1-T4**), the Next trick button (**P7a**), and the multiplayer beta, moved
to Cloudflare on 2026-11-18 and the only site since 2026-11-22 (**MP1-MP11**,
**E1**). Since 2026-11-24: the handoff survey rerun and its fixes (**B2**,
partly), shared boards (**S5**) with the Worker's limits (**E7**), and the
test that solo play sends nothing during a board (**MP10**). In v0.1.12-alpha
(PR #83): the suit play trainer (**T5-T7**), the claim button (**P10**), the
running score and rematch (**MP12**) and the handoff rules (**B2**, partly).
In v0.1.13-alpha (PR #86): declarer's sampled search from trick 6 (**K7**,
partly), Lebensohl after our 1NT overcall (**B2**, partly) and passed-out
boards in History (**P8**). In v0.1.14-alpha (PR #88): the defence's sampled
leads (**K7**, partly), the board in play kept across a reload (**P11**), the
Hint (**T8**) and the picks from the 2026-12-12 UI review. In v0.1.15-alpha
(PR #89): penalty doubles of a slam out of nowhere and of their 3NT. In
v0.1.16-alpha: Buy it or belt it, a second game on ordinary bridge rules
where every contract ends doubled (solo, Belt Challenge and Belt Bidding
training), and the training history. In v0.1.17-alpha (PR #94): try
another line in History (**A7**), the tricks counted in Suit play and the
1NT rebid, 1♦ raise and misfit-double bidding rules. In v0.1.18-alpha (PR
#95): Belt's own bidding system, recap, Friends tables, Suit play and play
report (**BT8-BT12**), the bid pad off the main thread (**U8**) and the
slow tests fixed (**E5**, partly). In v0.1.19-alpha (PR #96): Second
highest, belted (**SB1-SB4**), the slowest cards (**K4**) and the search
from trick 5 (**K7**, partly), the app's faster search (**K9**), tricks 1-2
in the background (**A3**), How to play on the table's felt (**U7**) and
the Python tests split over three CI jobs (**E5**, partly).

## 1. Rules and scoring

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| R1 | The second-highest card of the winning suit wins the trick; the winning suit is trump if any was played, else the suit led (also in notrump); a lone card of the winning suit wins outright | P0 | Met | `tests/test_rules.py`; `bridge/trick.py` is the oracle |
| R2 | Follow suit when able; revokes are impossible | P0 | Met | `test_rules.py`, `legalPlays` fixtures |
| R3 | A full auction, 1♣ to 7NT, Pass, X, XX, with only legal calls offered | P0 | Met | `test_bidding.py`, legal-call fixtures |
| R4 | Dealer and vulnerability rotate by board number as in duplicate | P0 | Met | `test_bidding.py` |
| R5 | Complete duplicate scoring: partscores, games, slams, doubled and redoubled, overtricks, undertricks, vulnerability | P0 | Met | `test_scoring.py`, scoring fixtures |
| R6 | The web app's engine gives exactly the Python engine's results: calls, alerts, cards, scores, floats included | P0 | Met | `engine.test.ts` against fixtures CI regenerates |
| R7 | Each board's game is fixed at the deal and every rule, score, robot and analysis of it follows that game: a board stored without one is second highest. The P0 rows above hold in each of the three games, each with its own test | P0 | Met (re-checked 2026-12-24): tricks `test_belt.py`, `test_belted.py`; scores and par `test_belt_challenge.py`, `test_belted.py`; engine parity covers all three (`export_ts_fixtures.py` writes Belt and belted fixtures); tables `core.test.ts` | as listed |

## 2. Playing a board

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| P1 | Solo: the human sits South; robots bid and play North, East and West (at a table, any seat: MP1) | P0 | Met | `game.test.ts` |
| P2 | When N/S declare, dummy goes face up and the human plays both hands, whichever of them is declarer | P0 | Met | `game.test.ts` |
| P3 | Only legal cards can be played; legal cards stand out, the rest are greyed | P0 | Met | `Fan`, `game.test.ts` |
| P4 | The table says who is winning the current trick, and why | P1 | Met | `trickText.ts`, `trickText.test.ts` |
| P5 | The last trick can be looked at again from trick 2 on | P1 | Met | `qol.test.ts` |
| P6 | Forced cards (only one legal) are **not** played for you unless you turn it on; off by default | P1 | Met (2026-10-15) | `settings.autoPlay`, `qol.test.ts` |
| P7 | Fast play: next trick after a short pause, opt-in | P2 | Met | `settings.fastPlay`, `qol.test.ts` |
| P7a | Next trick button after every trick, also one you won (a setting, on by default) | P2 | Met (2026-11-22) | `settings.alwaysNext`, `game.test.ts` |
| P8 | A passed-out board is recorded and counted | P1 | Met | `Game.passedOutCount` |
| P9 | A session scoreboard: N/S total, made and set, running total, margin against the robots on challenge boards | P2 | Met | `SessionScore.svelte` |
| P10 | Declarer claims any number of the tricks left, on lead; it stands only if it holds however the defenders' cards lie, else play goes on | P2 | Met | `claim.ts`, `claim.test.ts` (against an explicit-layout search), `ClaimSheet.svelte`; a table re-checks each claim (`core.ts`). Claims start with 8 tricks left: earlier ones are refused without a search (`CLAIM_MAX_LEFT`) |
| P11 | A board in play survives a reload or a phone closing the app: saved after every call and card, picked up where it was | P1 | Met (v0.1.14-alpha) | `LIVE_KEY` in `game.svelte.ts`, `saves.test.ts` |

## 3. Bidding at the table

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| B1 | Every call is explained before you make it (two taps), from what the robots mean by it | P1 | Met | `BidPad`, `meanings.test.ts` |
| B2 | When GIB has no rule, the fallback doesn't misread the auction; close the measured handoff gaps | P1 | Partial: 1.1, 1.2 done; the 2026-11-04 gap analysis answered the passes with no meaning (`RESPONSIVE_ANSWER`); survey rerun 2026-11-24 (14.5% of calls, 49% of boards), and from it 1.3 (`PREEMPT_RAISE_GAME_JUDGE`), the reopening double's answer (`REOPENING_DOUBLE`) and opener's rebid over their overcall (`OPENER_OVERCALL_REBID`); 2026-12-07: the survey lists only real gaps (`gib_handoffs.py gaps`: 4,547 of 5,092 handoffs), and the doubled pre-empt raise, 5M over their four-level jump and core Lebensohl over their doubled weak two shipped; three rules from expert calls at the gaps (championship replay) shipped: the doubleton and three-level reopening doubles and responder's balancing double; 2026-12-08: Lebensohl after our 1NT overcall and their suit bid shipped (`gib.NT_OVERCALL_LEBENSOHL`); 2026-12-15: from expert calls at the gaps on the USBC vugraph deals, the doubler runs from their redouble and opener names a lower fourth suit over their overcall; 2026-12-22: the overcaller's second call (1.4) checked: after partner's single raise the robot's pass is right (every game try tried lost, 70 solved spots), and the partner-passed spots are the measured rebid-alone rule; one false alert found and fixed (`ai.CUEBID_NO_SUIT_ALERT`); still open: 1.5, systems after our 1NT overcall | `research/gib_handoffs.py`, BIDDING.md |
| B3 | Robots reach makeable games: bid game on a known fit, with shortness counted. Measured head to head, never from one side | P1 | Met (2026-10-24). LoTT and fit count (+4.66 a board, PR #22); shortness +2.62 (PR #26); game by points (3NT at 32, majors 26, 4M over 3NT) +6.78, the jack at 1 +1.17 (PR #28). Slam: settled as not paying here, see Declined | `research/gib_h2h.py`, BIDDING.md |
| B4 | Alerts state what a call shows, true of the hand, from the auction and call only, under 70 characters; pass reasons hidden while the board is live. In all three games | P0 | Met | length and truth: `test_bidding_calibration.py`, `test_belt_bidding.py`, `test_belt_robots.py`, `test_belted.py`; `cleanAlert` caps a typed alert (`lin.test.ts`); ARCHITECTURE.md |
| B5 | You can alert your own calls; the text is cleaned and escaped | P1 | Met | `cleanAlert`, `lin.test.ts` bans `{@html}` |
| B6 | GIB stays the system; the old one only as fallback (`ai.USE_GIB`) | P0 | Met | the GIB guardrail in CLAUDE.md |
| B7 | Robots compete and double correctly in contested auctions: of 6,356 library contracts 2,960 fail double dummy and 28 were doubled; a perfect-knowledge doubling ceiling is ~117 a board. Measured head to head on fresh deals | P1 | Met (2026-11-22): the penalty double where X is free (+4.34, PR #30); converting partner's reopening, negative and balancing doubles with length and honours in their suit (the trap pass, `WEAK_TWO_X_PENALTY`); the penalty double counts long trumps and the fit (`PENALTY_TRUMP_JP`, `PENALTY_FIT_JP`); a double of their constructive game is for penalty (`GAME_PENALTY_X`). Each a row in ROBOT_PROGRESS | `research/gib_fresh_h2h.py`, ROBOT_PROGRESS |
| B8 | Our artificial calls (Drury, Michaels, Cappelletti and its relay, transfers, cuebids) are read for what they show, never as the suit they name, and partner's artificial bid is never passed (the user's rule, 2026-11-22) | P1 | Met (v0.1.9-alpha) | `gib.ARTIFICIAL_READ`, `ai._reads_as`, `test_gib.py` |
| B9 | Every robot call reads the whole auction (its own earlier calls, partner's and the opponents'), never only the last call; hands are valued in judgement points, not HCP; and a change that makes the robots bid game or accept invitations more often needs the user's ask (the user's rules, 2026-10-28, 2026-11-22, 2026-11-28) | P0 (process) | Met | each rule's row in ROBOT_PROGRESS and BIDDING.md; reviewed in every combined PR |

## 4. Robot card play

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| K1 | Robots see only what a player at the table would: their hand, dummy once down, the auction, cards played. In all three games | P0 | Met | `test_play_information.py` (the opening leader never sees dummy, show-outs, lengths from alerts); CHALLENGE.md |
| K2 | Robot calls and cards are deterministic for a deal: no RNG in `ai.py`, `gib.py`, `belt.py` or `belt_bidding.py`, so the robot table, the bench's hash and the fixtures cannot drift | P0 | Met (re-checked 2026-12-24: none of the four imports `random`), held by `test_determinism.py` and `engine/determinism.test.ts` since 2026-12-24 (E13) | the determinism guardrail in CLAUDE.md; E13's tests |
| K3 | Robots search the endgame single dummy from 5 cards | P1 | Met (PR #23, +22.8 a board) | `DEEP_ENDGAME_CARDS`, ROBOT_PROGRESS |
| K4 | The robots' slowest cards are fast enough not to notice, playing the same cards. On the phone profile (`npm run bench:phone` in `server/`: Chromium, CPU 4x slower, 100 boards), the robots' cards between two of yours take under 0.5 s at p95, under 1 s at p99, and never over 3 s; at a table (`npm run bench`, 200 boards), a robot card fits the 600 ms pacing at p99. A speed-up never changes a call or a card (the bench's hash) | P1 | Met (v0.1.19-alpha), in all three games. Phone profile: wait p95 0.17 s, p99 0.67 s, worst 1.7 s (from 1.2 / 3.7 / 15.6 s), with the robots searching from trick 5 since (K7; from trick 6 as before it was 0.11 / 0.59 / 1.7); Belt 0.13 / 0.66 / 1.6 s (from 2.2 / 9.7 / 50 s); Second highest, belted 0.17 / 0.79 / 2.1 s. Tables: card p99 52 ms, worst 0.36 s (belted 43 ms, 0.68 s). A new double dummy solver, and the engine's repeated work around it | MULTIPLAYER_PLAN "What a robot costs", SOLVER.md "The Rust engine" |
| K5 | Search from 6 cards (+26.8 a board measured) | P2 | Open; proposed 2026-12-22 to fold into K7: since v0.1.13-alpha the sampled search (`ai.SAMPLED_SEARCH`, WASM in the app) solves up to 16 layouts for declarer and the defence, from 9 cards since 2026-12-23, which covers the six-card endgame. What was written before: 4.6 s a board, worst move 17.5 s on a desktop (the TS search, every layout of the unseen cards, ~900 at six cards). A worker alone stops the stutter, not the wait. Since 2026-12-23 the app's five-card endgame runs on the WASM solver, every layout in one call: six cards take a board from 133 to 207 ms at the median there, the slowest card 1.4 s (Node). What they add over the sampled search isn't measured | ROBOT_PROGRESS, CHALLENGE.md |
| K6 | Defenders lead and return on what they can know: partner's bid suit, a planned suit, a return for partner's ruff, partner's short lead read by counting | P1 | Met (PRs #31, #32: +12.2 and +1.52 a board); `_gap` no longer counts declarer's dummy as a defender's hand (`GAP_PARTNER_CARDS`, 2026-12-23: 16 first changed cards better, none worse) | ROBOT_PROGRESS, `card_play_seated.py` |
| K7 | Card play close to double dummy for both sides, reported as tricks given away a board per side (never a net figure, where the sides cancel), in every combined PR | P1 | Partial: declaring side 1.49, opening lead 0.41, defence 1.41 (v0.1.19-alpha), from 2.81 / 0.40 / 2.48 at v0.1.1-alpha; 90% of boards have a costly card | `research/robot_line_report.py`, ROBOT_PROGRESS "Card play, mistakes added up" |
| K8 | Every card-play rule reads one count of what its seat has seen (the table count), and that count is true of the deal | P1 | Met (v0.1.4-alpha) | `test_table_count.py` |
| K9 | The web app's robots use the faster search the Python robots got on 2026-12-22: the position memory drops its older half when full instead of being wiped, holds more, and tries trick-keeping cards first (identical cards, 3x faster replay, slow deals 5-20x) | P2 | Met (v0.1.19-alpha): ported, same cards (301 web tests); the position memory stays 600,000 for phones and drops its older half. At the table (benchw, 100 boards, WASM solver) a board's median 1,281 -> 1,160 ms, worst card 2.2 s either way, retained heap 85 MB either way: the slow cards are not the endgame search | CHALLENGE.md "Measuring card play" |

## 5. Challenge mode

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| C1 | Play a library deal and compare with an all-robot table on the same deal | P1 | Met | `challenge.py`, `test_challenge.py` |
| C2 | Grade both against par, split exactly into what the auction lost and what the play lost; par is duplicate par, both sides bidding (since 2026-11-06), with its contract named | P1 | Met | `test_challenge.py` asserts the identity on every deal |
| C3 | The review shows double dummy for every card, and lists where tricks were lost, for you and the robots | P1 | Met (PR #24) | `dd.test.ts` |
| C4 | Grading uses the declarer who actually played, not one per strain and side | P1 | Met (2026-10-23): every deal solved for all four declarers; par takes the better partner | `test_challenge.py`, `engine.test.ts` |
| C5 | Dealing a challenge board mid-board asks first | P2 | Met (2026-10-23) | `Game.inProgress`, `qol.test.ts` |

## 5b. Bidding training

The user's idea (2026-10-27): a tab to learn judgement points and how to bid
in this game. Approved from the phone mockups the same day.

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| T1 | A Bidding training tab: you bid South with a robot partner, robot opponents bid too, and the board ends with the auction (no play) | P1 | Met (2026-10-27) | `trainer.test.ts` |
| T2 | Its deals are its own, never the challenge library's, so a hand seen in training isn't met again in Challenge; each solved in every strain for every declarer | P1 | Met: `data/training_deals.json` (`research/solve_training_deals.py`, seeds from 11,000,000) | `trainer.test.ts` checks no deal is a challenge deal |
| T3 | Scored against par only: the contract's double dummy score minus duplicate par, both sides bidding (no IMPs), with the session average kept in the browser | P1 | Met | `trainer.test.ts` |
| T4 | The recap is one screen the moment the auction ends: score against par, partner's hand beside yours (East-West a tap away), your JP and partner's against the game and slam lines, your calls against the robot's with where your hand fell outside what a call showed, the robots' whole auction on the same deal with where the two part (2026-10-28), and what each strain makes | P1 | Met | `trainer.test.ts` renders it on every board |
| T8 | A Hint shows the call the robot would make in your seat, with its meaning; the board counts as usual | P2 | Met (v0.1.14-alpha) | `trainer.test.ts` |

T5-T7 are the suit play trainer (approved from phone screenshots 2026-12-06),
on main since v0.1.12-alpha.

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| T5 | Training has a Bidding / Suit play switch. A suit play puzzle is one suit in notrump with a goal ("make N tricks"): you play both hands, the defenders hold one layout and play their best | P1 | Met (v0.1.12-alpha) | `suitPlay.test.ts` |
| T6 | The result grades your line by the share of layouts it makes on, against the best line, step by step, with the best line and how it fares on each split. The solver is exact for second-highest rules, the TS port equal to the Python | P1 | Met (v0.1.12-alpha) | `tests/test_suit_combos.py`; `suitCombos.test.ts` (fixture parity, node counts included) |
| T7 | Puzzles come easy, medium and hard, ranked by how much each wrong card costs; finished puzzles go to shared boards (S5) | P2 | Met (v0.1.12-alpha) | `data/suit_puzzles.json` (`research/make_suit_puzzles.py`); `suitPlays.test.ts` (D1 `suit_plays`) |

## 5c. Buy it or belt it

The user's second game (2026-12-21): ordinary bridge, the highest card wins,
and every contract ends doubled. The pass-out seat may not pass an undoubled
bid (it doubles, "belt it", or bids), but may pass a redoubled one; duplicate
scoring. Rulesets `second_highest` and `belt` (`bridge/rulesets.py`).
BT8-BT12 were approved by the user on 2026-12-22.

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| BT1 | The highest card of the winning suit wins; the forced seat can't pass an undoubled bid; a redoubled contract may be passed out | P0 | Met (v0.1.16-alpha) | `tests/test_belt.py`; `trick.resolve_trick(ruleset)`, `AuctionState.must_belt()` |
| BT2 | Belt's double dummy is exact for the highest-card rule, in Python, Rust and the WASM build, held by its own frozen endings | P0 | Met (v0.1.16-alpha) | `tests/fixtures/endings_belt.json`, the Rust-vs-Python cross-check in `test_belt.py`, `dd.test.ts` |
| BT3 | Belt par: every contract doubled, so the side that can make one redoubles and the other side's best is to belt it | P1 | Met (v0.1.16-alpha) | `test_belt.py`, `test_belt_challenge.py` |
| BT4 | Solo Belt: Home's two tiles pick the game (remembered), the board carries its ruleset in the live save and History, a BELT chip, and the felt says why Pass is out | P1 | Met (v0.1.16-alpha) | `beltGame.test.ts` |
| BT5 | Belt Challenge and Belt Bidding training on their own solved deals (400 each, sharing no hand with each other or with second highest), with their own logs and totals | P1 | Met (v0.1.16-alpha) | `test_belt_challenge.py`, `belt.test.ts` |
| BT6 | The Belt robots (until BT8 replaces their bidding) bid with GIB, make the forced double (it shows nothing), and read a run from it as a pass; they play by habits to trick 3 and by the sampled solver from 10 cards, asking the Belt bidder which hidden hands bid as they did | P1 | Met: 0.91 / 0.27 / 0.73 tricks given away a board (declaring side / lead / defence, 2026-12-22) | `test_belt_robots.py`, ROBOT_PROGRESS "Buy it or belt it" |
| BT7 | History, LIN (`gm|belt|`), claims, try another line, shared boards (`ruleset: 'belt'`, graded by the Worker under Belt) and the daily report (each game apart) follow the board's game; How to play explains Belt | P1 | Met (v0.1.16 and v0.1.17-alpha) | `lin.test.ts`, `line.test.ts`, `boards.test.ts`, `howto.test.ts`, STATS.md |
| BT8 | Belt has its own bidding system, written for ordinary bridge with every contract doubled: it never calls GIB (`gib.py`), the second-highest hand evaluation or any second-highest bidding rule (the user's rule, 2026-12-22). Hands are valued for ordinary bridge (high cards and length, as its own judgement points); calls are chosen for doubled scores: stop low (2♠ doubled and made is a game), redouble a contract it expects to make, run from a forced double that costs more than the next contract. Alerts follow B4; measured head to head under Belt's rules and scores, conservative | P1 | Met (v0.1.18-alpha): `belt_bidding.py` / `beltBidding.ts`, `belt.OWN_SYSTEM` on; +2.4 IMPs a board on 2,000 fresh deals (docs/BELT_BIDDING.md) | `test_belt_bidding.py`, `beltBidding.test.ts`, ROBOT_PROGRESS |
| BT9 | Belt Bidding training's recap reads Belt's targets: what makes doubled and what that scores, not the second-highest "Was there a game?" JP lines it shows today | P2 | Met (v0.1.18-alpha): the recap lists each strain's doubled and redoubled score, no JP | `trainer.test.ts` |
| BT10 | Friends tables can play Belt: the host picks the game, robots and table checks follow it, finished boards keep their ruleset | P2 | Met (v0.1.18-alpha): the host picks the game before board 1, or changes it with a rematch | `core.test.ts`, `worker.test.ts`, `table/remote.test.ts` |
| BT11 | Suit play puzzles for Belt, solved exactly for the highest-card rule, on their own puzzle set | P2 | Met (v0.1.18-alpha): 150 puzzles of its own, `data/belt_suit_puzzles.json` | `test_suit_combos.py`, `suitCombos.test.ts` |
| BT12 | Every combined PR reports Belt's card play as tricks given away per side (`research/belt_play_check.py`, CLAUDE.md "How changes ship"), like K7's | P1 (process) | Met (v0.1.18-alpha): 0.97 / 0.34 / 0.77 | ROBOT_PROGRESS "Buy it or belt it" |

## 5d. Second highest, belted

The third game (approved 2026-12-23): second highest's trick rule with Buy it
or belt it's auction (the pass-out seat may not pass an undoubled bid) and
duplicate scoring. Ruleset `second_highest_belt` (`rulesets.BELTED`). The
user picked the robots' bidding: Belt's system with second highest's
judgement points. Design: Claude Doc "Second highest, belted: design".

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| SB1 | Tricks by the second-highest card, auctions by Belt's forced double, duplicate scoring; par as Belt's (failing contracts doubled, making ones redoubled) on second highest's double dummy | P1 | Met (v0.1.19-alpha) | `tests/test_belted.py` |
| SB2 | Home's third tile picks it; the board carries its ruleset (live save, History, LIN `gm`, shares), a "Belted" chip, the felt's forced-call note; How to play explains it | P1 | Met (v0.1.19-alpha), from the approved mockups | `beltGame.test.ts`, `howto.test.ts` |
| SB3 | Its robots bid Belt's system counting judgement points (`belt.BELTED_OWN_SYSTEM`), measured head to head against GIB with the forced double before it goes on; they play second highest's cards, the forced double read as nothing | P1 | Met (v0.1.19-alpha), on (+0.8 IMPs a board on 2,000 fresh deals, owner 2026-12-23) | `test_belted.py`, `beltBidding.test.ts` |
| SB4 | Challenge and Bidding training on solved deals, with their own logs; Suit play is second highest's | P1 | Met (v0.1.19-alpha); 200 solved deals each (`solve_belt_deals.py --game second_highest_belt`, resumable to extend) | `test_belted.py` |
| SB5 | Friends tables play it | P2 | Met (v0.1.20-alpha): Home's Play with friends, the host's Change game and Rematch offer all three games | `core.test.ts`, `worker.test.ts` |

## 6. History and analysis

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| A1 | Every finished board is kept and can be replayed card by card, with all four hands | P1 | Met | `saves.ts`, HistoryView |
| A2 | Double dummy in the replayer: each legal card's outcome, signed and coloured; tricks 3-13 at once | P1 | Met | `dd.test.ts` against the Python solver |
| A3 | Tricks 1-2 of the analysis without waiting at the replayer: solved in a background worker when the board ends, saved with the board, resumed on reopen (the user's choice, 2026-10-24) | P1 | Met (v0.1.19-alpha): a worker solves them from the moment the board ends, kept in localStorage, resumed on reopen | `early.test.ts` |
| A4 | Export and import boards as BBO LIN; hostile or non-variant input refused, as Python refuses it | P1 | Met | `lin.test.ts`, `lin_hostile.json` |
| A5 | The analysis never shows a wrong value: no fallback, a smaller table only costs time | P0 | Met | `dd.test.ts` runs with 7 entries |
| A6 | History shows each board's double dummy tricks per strain, a row per declarer with the contract's cell boxed, and par (challenge deals at once, others solved on a tap and kept on the device) | P1 | Met (v0.1.7-alpha, per declarer v0.1.8-alpha) | `dd.test.ts`, `game.test.ts` |
| A7 | Try another line in the replayer: tap any card to leave the board's play, play on for all four hands or let double dummy play, and compare the two lines trick by trick | P1 | Met (v0.1.17-alpha), Belt boards under Belt's rules | `line.test.ts` |

## 7. Layout and look

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| U1 | Phone first: the bidding screen and your hand fit 390x844 without scrolling | P0 | Met (home-screen app); Partial in Safari with toolbars (~660-750px of height; the bidding screen needs ~770) | FRONTEND.md |
| U2 | Every card of your hand visible at once; a suit never splits or clips | P0 | Met | `Fan` |
| U3 | Play, Training, Challenge and History one tap apart, in a compact row | P1 | Met (PR #25; Bidding training added 2026-10-27) | `TabStrip` |
| U4 | A desktop layout from 1200px, from the same table model | P2 | Met | `game.test.ts` renders both |
| U5 | Browser back and the phone's back swipe move between screens | P1 | Met | URL hash routing |
| U6 | History and Challenge in the Felt style, not the old busy layout | P1 | Met (2026-10-23, approved from phone screenshots) | `HistoryView`, `ChallengeView`, `game.test.ts` |
| U7 | How to play draws its examples like the table (`TrickFelt`) | P2 | Met (v0.1.19-alpha; approved from phone screenshots): every game's tricks on `TrickFelt`, the winner ringed and tagged Wins; `FeltTable` removed | `howto.test.ts` |
| U8 | No stutter when the bid pad opens (bid meanings off the main thread if needed) | P2 | Met 2026-12-22: measured 0.9 s typical, 4.3 s worst at 4x CPU, so the sample now runs in a Web Worker (`meaningsWorker.ts`); no long task left | FRONTEND.md |
| U9 | Colours readable for colour-blind players: four-colour deck, WCAG AA inks, double dummy values signed as well as coloured | P1 | Met | `settings.svelte.ts` |
| U10 | UI changes are approved from a phone screenshot before they're built | P0 (process) | Met since 2026-10-22 | the user's rule |
| U11 | Usable without perfect sight or aim, beyond colour (U9): every button and card has an accessible name a screen reader can say, tap targets at least 44 px, and the table still fits with the phone's text size one step larger | P2 | Open, proposed 2026-12-24: 127 `aria-` attributes in the components, never audited; no check | proposed: an audit, then a rule in `game.test.ts` for names |
| U12 | It runs on the phones and browsers people have: iOS Safari and Chrome on Android from the last three years, desktop Chrome, Edge, Firefox and Safari; where something it needs is missing (WebAssembly, Web Workers, storage), it says what, rather than breaking | P1 | Partial: the workers fall back to the main thread (`typeof Worker`), storage failures are survived (S1), and a solver that fails to load is asked for again; nothing says which browsers are supported, and nothing tests one without WebAssembly | proposed: a supported-browsers line in FRONTEND.md and a no-WebAssembly test |
| U13 | The first board starts fast on a mid-range phone: from tapping the link to a hand on the screen under 3 s on a 4x slower CPU and a fast 3G connection | P2 | Met (v0.1.21-alpha, 2026-12-28): 2.8 s (Home 2.55 s, Play to hand 0.25 s; 3.2 s before E2's split), median of 5 cold runs in Chromium. Training or Challenge opened the instant Home appears is ready in under 1 s, with no loading message (the owner's wish) | `npm run load` in `frontend/` (DevTools' Fast 3G, CPU 4x slower, after `npm run build`) |

## 7b. Multiplayer

Two to four people at one table, robots in the empty seats, by invite link
and a name, no accounts ([MULTIPLAYER_PLAN](MULTIPLAYER_PLAN.md)). Built on
the homelab (M1-M6, 2026-10-27), moved to Cloudflare Workers and a Durable
Object per table (M7, 2026-11-18), which is now its only host. These rows are
the ones the plan proposed for this file, with what holds them today.

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| MP1 | Two to four humans play one board live, robots in the other seats; every view turns so you sit at the bottom | P0 | Met | `server.test.ts` and `worker.test.ts` play whole boards; `remote.test.ts` from any seat |
| MP2 | A client never receives a card it couldn't see at a real table | P0 | Met | `core.test.ts` scans every view at every step (no Playwright scan yet) |
| MP3 | Partner never sees a human's alert while the board is live | P0 | Met | `core.test.ts` |
| MP4 | Every call and card is validated on the server | P0 | Met | `core.test.ts` refusals |
| MP5 | Robots at a table bid and play exactly as in solo | P1 | Met | `core.test.ts` parity; `build.mjs` refuses `engine/challenge.ts` |
| MP6 | A dropped connection, or a server restart, resumes the board exactly | P0 | Met | reconnect and restart tests in `server.test.ts`, `worker.test.ts`, `remote.test.ts` |
| MP7 | A departed player's seat goes to a robot and comes back; the host role passes on | P1 | Met | `core.test.ts` |
| MP8 | Finished table boards appear in each player's History and LIN export | P1 | Met | `core.test.ts` LIN round trip, `remote.test.ts` |
| MP9 | Joining needs only a link and a name | P1 | Met | the join flow in `remote.test.ts` |
| MP10 | Solo, Challenge, Training and History send nothing while a board is played. The live site sends only an anonymous visit beacon at page load and, once a board is over and only with Share finished boards on, that board's record (S5) | P0 | Met (2026-11-28) | `offline.test.ts` traps every way out of the page while whole boards are played, and lists every place in `src/` that can reach the network; the CSP (`server/cf/_headers`) allows only the site and the table socket |
| MP11 | When Cloudflare's free daily allowance runs out, a table rests and says when it is back, in the reader's time; idle tables close and expire | P1 | Met | `worker.test.ts`, `remote.test.ts` |
| MP12 | A running score across a table's boards, and a rematch | P2 | Met (2026-12-07) | The result screen shows each side's points this match, board by board; the host's Rematch deals board 1 again with the score at 0. `core.test.ts` ("the running score and the rematch"), `remote.test.ts` |
| MP13 | A human who stops playing doesn't hold the table: after a set time with the table waiting on them, the others can hand the seat to a robot (MP7 covers a player who leaves, not one who stays connected and idle) | P2 | Open, proposed 2026-12-24: not asked for yet | |

## 8. Saved games and privacy

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| S1 | Saves never stop play: full or blocked storage is survived, an unreadable save is backed up, not overwritten | P0 | Met | `saves.test.ts` |
| S2 | Two open tabs don't overwrite each other's boards | P1 | Met | `mergeGames`, `saves.test.ts` |
| S3 | One malformed saved board can't break History | P1 | Met (2026-10-23): checked board by board on load, a bad one left out and the save backed up | `isRecord`, `saves.test.ts` |
| S4 | No accounts, and nothing that identifies a player leaves the browser. Solo boards, training and History are kept in the browser. The site sends an anonymous visit count (no cookie, no address stored) and anonymous finished boards (S5); a multiplayer table keeps that table's boards, game log and any problem report (stored, never shown) | P0 | Met | `offline.test.ts`; the CSP (`server/cf/_headers`); `visits.test.ts`, `boards.test.ts` |
| S5 | Shared boards: each finished solo, challenge and training board goes anonymously to the site's database (D1 `bridge_boards`) so the robots can be studied on everyone's play. On by default, a one-line notice on the home screen until closed, a switch in Settings; never during play, never table or LIN boards; no name, typed text, address or device id stored; the server works out the scores itself from the deal and refuses a robot score that can't happen (the user's decisions, 2026-11-28) | P1 | Met (v0.1.10-alpha; server-side scores v0.1.11-alpha) | `boards.test.ts` (a row has no field for who sent it; refusals), `offline.test.ts`; [SHARED_BOARDS](SHARED_BOARDS.md) |

## 9. Engineering

| id | requirement | pri | status | how we know |
|---|---|---|---|---|
| E1 | One site, https://bridge.second-highest.workers.dev, deployed from main: solo play is static files in the page, tables a Worker beside them. GitHub Pages and the homelab retired 2026-11-22 | P0 | Met | `pages.yml`, `cloudflare` job |
| E2 | Small: the page a phone loads first stays light. Was "~105 KB gzipped plus 32 KB of solver" (2026-10-27) | P1 | Met (v0.1.21-alpha, 2026-12-28): the first script is 187 KB gzipped (600 KB raw), CSS 16 KB, the solver 32 KB. The six deal libraries (Challenge and Training for three games, about 54 KB) are chunks of their own, loaded for the game picked on Home once it is up, or when another game's screen opens (`dealLibraries.svelte.ts`); Training builds a game's board only once its deals arrive. Before: 237 KB with every library in it (318 KB until they were packed, `dealCodec.ts`). No check catches growth (E14) | `npm run build`'s size report; `npm run load` (U13); `dealCodec.test.ts` (every library rebuilds exactly) |
| E3 | The solver's memory capped for phones (69 MB; 102 MB until 2026-12-23) | P0 | Met | `TABLE_LIMIT` |
| E4 | Every string the app shows is escaped; no `{@html}` | P0 | Met | `lin.test.ts` |
| E5 | The Python, TS, server and Cloudflare suites pass, CI under 30 minutes, no flaky tests | P1 | Partial: no known flaky test since v0.1.18-alpha (the limits of `game.test.ts` "plays free boards" sized by boards played, the cf `boards.test` timing check taken on its fastest run); since v0.1.19-alpha the Python suite runs as three parallel jobs (`run_all.py` takes file names; about 20 min, was 29-50), but a cold build job (fixtures 22-37 min, `npm test` 17-24) is still over 30 min. Before that, no known flaky test (2026-10-26: `test_the_evaluation_is_on_the_trick_scale` seeded); since PR #80 (2026-12-02) CI skips the fixture export and the Python suite when no Python-side file changed: about 12 min then, about 40 min cold, which every merge that changes Python still is | `tests/run_all.py`, `npm test` in `frontend/`, `server/`, `server/cf/` |
| E6 | A robot change is measured head to head and recorded in ROBOT_PROGRESS, kept or not | P0 (process) | Met | ROBOT_PROGRESS.md |
| E7 | No one can spend the site's free Cloudflare allowance for everyone: 60 requests a minute an address on every Worker path, at most 50 new tables a day, shared boards at most 120 an hour an address and 20,000 a day; the address is used only for the limits, never stored (the security scan, 2026-12-02) | P0 | Met (v0.1.11-alpha) | `worker.test.ts`, `boards.test.ts`; `server/cf/src/limiter.ts` |
| E8 | Robot fixes are also picked from shared boards (S5), not only from boards the user flags: a script pulls them from D1, finds where the robots lost (the call where their auction parts from the player's, the card where their double dummy result drops; solo boards replayed and solved offline), groups the losses by auction pattern or play situation and ranks the groups by points lost times frequency. Each top group then goes through the usual loop: traced to its rule, the user approves the bridge, measured head to head (the user's OK, 2026-12-07) | P2 | Open: 24 boards so far (STATS, 2026-12-07), too few to rank; until a few hundred, the script lists each new losing board, traced, once a week | `npm run boards` in `server/cf`, the `stats` branch's STATS.md |
| E9 | A page left open across a deploy keeps working or says to reload, and nothing older is lost: saves from every earlier release load (the save carries a version, and a change to it comes with a migration and a test that loads an older save); a table refuses an older client by `PROTOCOL_VERSION` with "reload the page"; a shared board from an older build is graded under its own ruleset or refused, never graded wrongly | P1 | Partial: the save's `version: 1` and the table's version check exist (`server/src/tables.ts`), but no test loads a save written by an earlier release, and a save version change has no migration path yet | proposed: frozen saves from past releases in `saves.test.ts` |
| E10 | Every deploy of main is checked on the live site, and a bad one can be undone in minutes: after the `cloudflare` job, a check loads the page and its security headers, every script and worker, the solver's `.wasm`, and the table server's health, at the commit just deployed, read-only (no board played, no visit sent, so players' counts stay theirs); the way back is written down | P1 | Met (v0.1.20-alpha): `server/cf/smoke.mjs` runs after the deploy, retrying for a minute; rollback with `wrangler rollback`, then fix forward (MULTIPLAYER_PLAN "When a deploy goes wrong") | the `Check the live site` step in `pages.yml`; checked against `wrangler dev` |
| E11 | A robot that throws never leaves a player stuck. At a table the error is logged (`robot_error`) and the table says to start a new one; solo, the board stops with a message, the next board can be dealt, and the last five errors are kept on the device with the board's cards and calls, to copy into a problem report | P1 | Met (v0.1.20-alpha, screen approved from a phone screenshot): covers a robot's call, card and the Challenge grading run, in both layouts. Bidding training and Suit play have no guard | `robotError.test.ts` (robots mocked to throw); `server/src/tables.ts` for tables |
| E12 | One version everywhere: `frontend/`, `server/` and `server/cf/` `package.json`, the CHANGELOG's top entry and the version line in Settings agree | P2 | Met by hand in each combined PR; no test compares them | proposed: a test in `offline.test.ts`, which already reads `package.json` |
| E13 | The guardrails that only review held get a test: no RNG or clock in the robot modules (K2), like the one that holds `hands_for` (`test_challenge.py`, "does not disturb the global random state") | P1 | Met (v0.1.20-alpha) | `tests/test_determinism.py` (`ai.py`, `gib.py`, `belt.py`, `belt_bidding.py`, `meanings.py`: no `random`, `time`, `secrets`, `uuid`, no sampling on a deadline); `engine/determinism.test.ts` for the TS robots |
| E14 | The size of what a phone loads is checked in CI against a budget, so growth is seen when it happens (E2) | P2 | Open | proposed: a budget check after `npm run build` in `pages.yml` |
| E15 | Dependencies stay current and safe: a Dependabot alert is triaged within a week (fixed or dismissed with a reason), and a dependency PR that fails CI is fixed or closed rather than left open | P2 | Partial: the frontend dependency PR failed CI on 2026-12-23 and is open; alert #7 (deepmerge) is waiting on the owner's dismissal | Dependabot on GitHub |
| E16 | The free Cloudflare allowance is watched before it runs out: the daily report shows D1's size and rows written against the Free plan (5 GB, 100,000 rows a day) and the Worker's requests a day | P2 | Open: STATS.md counts boards, not use against the limits | proposed: `boards.yml` adds the figures from Cloudflare's GraphQL analytics |
| E17 | Every Python test file runs in CI and is listed where its area is documented | P2 | Met for CI (`run_all.py` finds every `tests/test_*.py`); re-checked 2026-12-24: every file is listed in CLAUDE.md or SOLVER.md | `tests/run_all.py` |

## Later

- **Accounts, friends and server-saved history** (ONLINE_PLAN Phases 1-2):
  designed, not built. Tables were built first, on invite links, so accounts
  can attach later without reworking them; the backend (Workers + D1 or
  Supabase Auth) is still undecided.
- **Async duplicate** (friends play the same deals at their own tables),
  chat presets and kibitzers (MULTIPLAYER_PLAN).
- **A third game** with both changes (second highest and every contract
  doubled): the user's "maybe later", 2026-12-21.
- **Undo a misclick** at the table: not asked for; would need a rule for
  challenge boards.

## Declined

Don't re-propose these. A coloured board dropdown in History (native
dropdowns can't be coloured; the Contract line under it is coloured instead);
reviewing past challenge boards beyond the latest (the user found the review
sufficient); dropping responder's penalty pass of a reopening double
(measured as indistinguishable, +1.74 against +1.64; kept by the user's
choice); an X-ray view of the
robots' hands at the table (removed 2026-10-21; History shows them); a slam
bidding rule (2026-10-23: even seeing both hands, the best slam cells make
24-50%, under the ~50% a small slam needs; BIDDING.md); a singleton opening
lead (2026-10-25: +0.43 tricks double dummy, -0.42 points seated).
