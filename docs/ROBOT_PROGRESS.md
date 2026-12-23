# Robot progress

Every measured improvement to the robots, oldest first, with what it was worth.
Each figure is copied from the measurement recorded in
[CHALLENGE.md](CHALLENGE.md) (card play) or [BIDDING.md](BIDDING.md)
(bidding), where the method and the deals behind it are written up.

**Read every number so that positive means the robots got better.** A defence
rule is measured as fewer declarer tricks, so its sign is flipped here. The
gains are not additive: each was measured against the robots of its day, and
rules overlap (a trick one rule saves, another may have saved already).

**Rows from October and November 2026 are in the archive**, unchanged:
[archive/robot-progress-2026-10.md](archive/robot-progress-2026-10.md) and
[archive/robot-progress-2026-11.md](archive/robot-progress-2026-11.md). This
file keeps December's rows, every combined release's card-play line and the
summary tables. Before proposing a change, search all three for it: a change
measured and left off has a row too.

## Where the robots stand

What the robots give away on the challenge library, measured by
`research/challenge_losses.py` (all 400 deals at all 16 board positions,
graded from N/S as the app grades):

| measured | robots | lost in the auction | lost in the card play |
|---|---|---|---|
| 2026-11-24 | v0.1.9-alpha (main after PR #76; run on 4 processes with the same loop and grading, Python 3.12; from the declaring side 206.3 / 5.4; 33 of 6,400 boards passed out). Robots sit in all four seats, so a bidding gain for one side is mostly given back by the other | **236.6** | **-3.7** |
| 2026-11-03 | v0.1.0-alpha (PR #62): the Nov 3 bidding fixes, the 6-5 Michaels invite, the opening-suit cuebid fix | **233.1** | **5.0** |
| 2026-11-03 | main before PR #62 (PR #61's robots, every bidding change through 11-02) | 233.6 | 5.3 |
| 2026-10-28 | fourth hand wins with a dead card first (`DEAD_WINNER_FIRST`; from the declaring side the play went from -11.8 to -21.0, see CHALLENGE.md; bidding before PR #40's jam rule) | **240.8** | **20.7** |
| 2026-10-28 | the same robots without it (PR #32's) | 240.8 | 12.1 |
| 2026-10-24 | the penalty double where X is free, a cuebid raise read as support (PR #30), with the defender's suit plan | **240.8** | **6.0** |
| 2026-10-24 | the defender plans the suit it leads (without it: 242.5 / 3.5; from the declaring side the play went from -36.6 to -24.4) | 242.5 | 5.2 |
| 2026-10-23 | shortness once a fit is agreed (PR #26) and game by points (PR #28) | 240.1 | 2.9 |
| 2026-10-23 | the same robots as 10-22, graded with the partner who declared (every declarer solved) | 244.0 | -5.0 |
| 2026-10-22 | the Law of Total Tricks and the fit count (bidding) | 235.4 | 6.1 |
| 2026-10-21 | every rule below, through the four-card endgame search | 234.9 | 6.9 |
| 2026-10-19 | every rule up to then | 233.9 | 7.1 |
| 2026-10-19 | before `SURE_LEAD_DECLARER`, `DEAD_CARD_LAST` | 233.9 | 12.5 |

Points a board against par, split by the identity par - actual = bidding loss +
play loss. From 2026-10-23 the grade uses the partner who actually declared
and par the better partner, so the rows above it measured something slightly
different: about 11 points of their card-play loss was the wrong declarer's
count. The card-play column is net, so it looks close to double dummy, but it
isn't: see "Card play, mistakes added up" below. The auction is where the
points are. The 2026-10-22 bidding changes moved the auction figure by
nothing (235.4 against 234.9) although each wins +4.66 a board head to head:
all four seats use them here, so what N/S gain E/W gain back; from the
declaring side the auction loss fell from 215.8 to 211.9. (An older figure, 143.7 / 31.8, was one auction per deal before any
card-play change below, so it isn't comparable.)

### Card play, mistakes added up

The figure to quote for card play. `research/robot_line_report.py` scores
every card the all-robot table plays against double dummy and adds each
side's costly cards: tricks given away a board, the share of real choices
(the legal cards don't all score the same) that cost a trick, and the share of
boards with at least one costly card. Lower is better. A fix is reported as
the change in these, before and after, on the same deals
(`robot_line_report.py --compare`), next to its head-to-head gain.

| measured | robots | deals | declaring side | opening lead | defence after the lead | boards with a costly card | net (cancels) |
|---|---|---|---|---|---|---|---|
| 2026-12-13 | **v0.1.14-alpha combined**: main (v0.1.13-alpha) plus `SAMPLED_PLACE_KNOWN` and `SAMPLED_DEFENCE_LEAD` from `SAMPLED_DEFENCE_CARDS = 8` (your pick in the PR #88 review: at 9 the table server's slowest card took 11.2 s and board p95 9.1 s, at 8 4.2 s and 4.5 s, the same as main); the other two branches are UI only, against main's v0.1.13-alpha lines (1.65 / 0.40 / 1.69) | 199 | **1.64** (11.4%, 73%) | **0.40** (36.5%, 34%) | **1.61** (15.4%, 74%) | 90% | -0.38 |
| 2026-12-13 | **v0.1.14-alpha combined, with `PREEMPT_FAV_MIN`**: the row above plus pre-empts from 3 HCP at favourable vulnerability (USBC vugraph study); 15 of 3,184 robot boards bid differently | 199 | **1.64** (11.5%, 73%) | **0.40** (36.3%, 34%) | **1.62** (15.4%, 74%) | 90% | -0.38 |
| 2026-12-15 | **v0.1.15-alpha combined**: main (v0.1.14-alpha) plus `SLAM_SHOT_X`, `NT_PENALTY_X` 22, `USBC_XX_RUN` and `USBC_OPENER_NEW_SUIT`, all bidding; no contract changed on the 199 deals, and deal 186's 3NT by South, its auction changed by a call, is played differently at 8 of its 16 positions for the same 10 tricks (`/mnt/project-files/dec15-combined/line_report.txt`, against main's v0.1.14-alpha lines: 1.64 / 0.40 / 1.62) | 199 | **1.64** (11.5%, 73%) | **0.40** (36.3%, 34%) | **1.62** (15.5%, 74%) | 90% | -0.38 |
| 2026-12-21 | `SAMPLED_DEFENCE_LEAD_NT` on main (v0.1.15-alpha): 40 notrump lines changed (`/mnt/project-files/unblock-nt/line_report.txt`) | 199 | 1.64 (11.5%, 73%) | 0.40 (36.3%, 34%) | **1.60** (15.1%, 74%) | 90% | -0.37 |
| 2026-12-22 | **v0.1.16-alpha combined**: main (v0.1.15-alpha) plus `TENACE_LEAD`, `SAMPLED_DEFENCE_LEAD_NT`, `PARTNER_PLAY_REPLAY` and `CAPPELLETTI_SIX_JP` 8; contracts changed on 37 of 3,184 boards (6 deals), and 1,026 more were played differently (`/mnt/project-files/dec21-combined/line_report.txt`). With `COVER_PARTNER_SIGHT` on as well it was 1.72 / 0.40 / 1.72: its first changed card was worse on 353 boards and better on 58 (`cover_on_by_rule.txt` there), so it went off | 199 | **1.62** (11.4%, 73%) | **0.40** (36.3%, 34%) | **1.56** (15.0%, 72%) | 90% | -0.34 |
| 2026-12-22 | **v0.1.17-alpha combined**: v0.1.16-alpha plus `RESPONDER_MINOR_RAISE_FOUR`, `PENALTY_MISFIT_JP` 4 and `BALANCED_AFTER_BALANCE` (bidding only; no card play rule changed); contracts changed on 93 of 3,184 boards (11 deals), and 48 more were played differently after a changed auction (`/mnt/project-files/dec22-combined/cardplay/line_report.txt`). Replayed on two machines; the 43 deals both played came out identical. `PENALTY_MISFIT_LEVEL` 3 then changed no auction on the 200 deals (`/mnt/project-files/dec22-combined/cardplay-l3/`), so the lines carry over to robot version 9a3ace5f3db2 unchanged | 199 | **1.59** (11.2%, 72%) | **0.41** (36.7%, 34%) | **1.54** (14.9%, 72%) | 90% | -0.35 |
| 2026-12-22 | `SAMPLED_DEFENCE_PLAY` on v0.1.17-alpha (with the faster replay): a defender's follow, ruff or discard from 8 cards (trick 6) picked by the sampled search, as its leads were; `_middle_play` and `_play_last` gave 0.35 a board there. Not inside the replay of partner's discards (with it the table's slowest card took 15.6 s; without, 2.2 s and board p95 4.1 s, as before). First changed card better on 379 boards, worse on 97 (+298 tricks there); declarer's tricks -0.009 a board (t -0.23), paired over the 200 deals (`research/rule_play_check.py`; `/mnt/project-files/k7-dec22/sampled-defence-play/`). On (your pick, 12-23) | 199 | **1.52** (10.7%, 72%) | 0.41 (36.7%, 34%) | **1.46** (13.8%, 71%) | 90% | -0.34 |
| 2026-12-22 | `GAP_PARTNER_CARDS` (K6) on v0.1.17-alpha: `_gap` no longer counts partner's cards in view (declarer's dummy) as a defender's. 173 boards changed; first changed card better on 16, worse on none (+36 tricks there); declarer +0.011 a board (t +1.12) (`/mnt/project-files/k7-dec22/k6/`). On (your pick, 12-23) | 199 | 1.59 (11.2%, 72%) | 0.41 (36.7%, 34%) | 1.55 (15.0%, 72%) | 90% | -0.36 |
| 2026-12-23 | `DRAW_LOOKAHEAD` from 10 cards a hand (tricks 4 and 5), on the v0.1.18-alpha robots with `SAMPLED_DEFENCE_PLAY` and `GAP_PARTNER_CARDS`: when `_draw_plan` leads a trump, the card led without it is compared over the sampled layouts, both solved double dummy, and the better one led. First changed card better on 38 boards, worse on 9 (+45 tricks there), but declarer's later cards in those hands gave away more (tricks 5 to 11), so declarer -0.030 tricks a board (t -1.73); off: 1.51 / 0.41 / 1.45. Deal 44 (16 boards) came out bid differently in the on run, a carry-over of an older plan; they aren't in the first-card count. On 4,000 fresh deals (3,966 played, the app's engine, paired with today's robots): declarer +0.017 tricks a board (t 2.5), +3.8 points (t 2.8), tricks given away -0.044 declaring side and -0.027 defence, first changed card 145 better / 25 worse; the 199 library deals were unlucky for it. Timing, today's solver: worst card 8 s on a desktop (`/mnt/project-files/draw-lookahead/`). Off | 199 | 1.55 (11.0%, 72%) | 0.41 | 1.47 (13.9%, 72%) | 90% | -0.32 |
| 2026-12-23 | `DRAW_LOOKAHEAD` from 9 cards (trick 5 alone): first changed card better on 6 boards, worse on none (+6), declarer -0.023 tricks a board (t -1.98) after it. On 4,000 fresh deals: declarer +0.010 tricks a board (t 2.3), +1.7 points (t 2.0), given away -0.018 / -0.007, first changed card 67 better / 12 worse. The sampled search from nine cards (+0.109 tricks, t 8.0) covers this one at trick 5. On the solver of 2026-12-23 at phone speed: p99 0.48 s, worst 1.1 s (from 10 cards: p99 0.67 s, worst 3.7 s). Off | 199 | 1.52 (10.8%, 71%) | 0.41 | 1.44 (13.6%, 71%) | 90% | -0.33 |
| 2026-12-23 | The look-ahead as a teacher (`research/draw_teacher.py`): on 3,778 trump draws from 3,000 fresh boards, tricks 2 to 5, it leads the other card on one in five, right on the real deal about three times for each time wrong (about +0.07 tricks a board before the rest of the hand). Too slow to run there: a decision's median 7 s at trick 2, 2.2 s at trick 3, 0.56 s at trick 4, 0.12 s at trick 5 (native). No quick rule copies it (`research/draw_rule_fit.py`): the best, `DRAW_LOSS_MAX` 2.0 (no trump lead when the draw is expected to lose two trump tricks or more), gained 16 tricks on the boards it was found on and lost 16 on the next 2,000. Off (99) | | | | | | |
| 2026-12-22 | **v0.1.18-alpha combined**: v0.1.17-alpha plus the faster robot search (icrq3w), Belt's own bidding and the Belt screens; no second highest bidding or card play rule changed. All 444 lines replayed afresh on robot version ab255f8857bf (77 minutes on 3 workers) and every card and board came out as before (`/mnt/project-files/dec22-v18/cardplay/line_report.txt`) | 199 | **1.59** (11.2%, 72%) | **0.41** (36.7%, 34%) | **1.54** (14.9%, 72%) | 90% | -0.35 |
| 2026-12-12 | `SAMPLED_DEFENCE_LEAD` from 9 cards, on top of `SAMPLED_PLACE_KNOWN`: a defender's lead after the opening lead in a suit contract picked by the sampled search, the fallback `_lead` never looked at dummy (a user's 4♠ doubled: West's J♥ gave a ruff-and-discard, now the 10♠). Not shipped at 9: too slow on the table server (above) (`/mnt/project-files/sampler-place-known/def9.jsonl`) | 199 | 1.61 (11.2%, 73%) | 0.40 (36.5%, 34%) | 1.61 (15.3%, 75%) | 90% | -0.40 |
| 2026-12-12 | `SAMPLED_PLACE_KNOWN` alone: the sampled search deals the cards the count places first (shown-out suits, the auction's floors), as rejection kept one layout in 640 tries on the user's 4♠ doubled board. Declarer +0.055 tricks a board (249 boards better, 138 worse), but the defence lost more to the new declarer lines, mostly through `_lead` (`/mnt/project-files/sampler-place-known/after.jsonl`) | 199 | 1.66 (11.4%, 74%) | 0.40 (36.5%, 34%) | 1.75 (16.9%, 78%) | 92% | -0.49 |
| 2026-12-08 | The v0.1.13-alpha branch plus `gib.CONVERT_LENGTH_ALERT`: a pass that leaves partner's takeout double in says "4+ ♣", not "length in ♣", so declarer and the defence count the passer's trumps from trick 1 (your idea: when I'm doubled the doubler has the trumps). Robot penalty doubles already said "Penalty: 4+ ♠". None of the 199 deals has a converted double, so none of their lines changed; measured instead on 248 converted doubles from 104,000 fresh deals (seeds 1000000-1104000, one board position each), 86 lines changed, solved from where they split (`/mnt/project-files/doubler-trumps/`): declaring side 0.605 → 0.528 tricks a board given away, defence 0.75 → 0.69 (those 248 boards, counted from the split; 38 boards better for declarer, 14 worse) | 199 | 1.65 | 0.40 | 1.69 | 91% | -0.44 |
| 2026-12-08 | **v0.1.13-alpha combined**: main (v0.1.12-alpha) plus `SAMPLED_SEARCH` from trick 6, `RUFF_TIE_DISCARD`, `LAST_TRUMP_CONTROL`, `EXPERT_ANSWER_NOT_THEIRS`, `NEG_X_NT_RAISE` (14-16) and `NT_OVERCALL_LEBENSOHL`; 6 deals' contracts changed by the bidding rules (`/mnt/project-files/dec8-combined/report.txt`, against main's v0.1.12-alpha lines: 2.06 / 0.40 / 1.75) | 199 | **1.65** (11.4%, 73%) | **0.40** (36.5%, 34%) | **1.69** (16.3%, 77%) | 91% | -0.44 |
| 2026-12-08 | The 12-07 row's branch plus `SAMPLED_SEARCH`: from eight cards a hand (trick 6) declarer and dummy solve up to 16 layouts of the unseen cards that fit the table count and the auction (`AUCTION_REPLAY`) double dummy and play the card with the most tricks summed, the rules' card on a tie. The page and the Cloudflare tables solve on the WebAssembly solver, the Python reference on its own bit search (the Rust binary in tests and the fixture export); same values. 199 deals, only each line's suffix after it leaves the 12-07 lines re-solved; `/mnt/project-files/k7-declarer/sampled/`, against the 12-07 row: 2.00 / 0.40 / 1.74 | 199 | **1.65** (11.4%, 73%) | **0.40** (36.5%, 34%) | **1.69** (16.3%, 77%) | 91% | -0.44 |
| 2026-12-07 | main (v0.1.12-alpha) plus `RUFF_TIE_DISCARD` (second hand discards rather than ruffs when partner, last, takes the trick either way; deal 52) and `LAST_TRUMP_CONTROL` (no draw of a lone defence trump that wins anyway with our last trumps while they stop a suit; deal 192). Alone: the ruff tie 2.00 / 0.40 / 1.74, the last-trump rule 2.06 / 0.40 / 1.76 (2 deals changed). `/mnt/project-files/k7-declarer/fixes/`, against main measured the same day: 2.06 / 0.40 / 1.75 | 199 | **2.00** (14.3%, 81%) | **0.40** (36.5%, 34%) | **1.74** (15.8%, 77%) | 92% | -0.14 |
| 2026-12-07 | **v0.1.12-alpha combined**: main (v0.1.11-alpha) plus the Suit play trainer, the claim button, MP12, the handoff rules `PREEMPT_DOUBLED_RAISE`, `PREEMPT_RAISE_FIVE` ('five') and `LEBENSOHL_WEAK_TWO`, the three expert-call rules (doubleton and three-level reopening doubles, responder's balancing double) and `DRAW_PARTNER_SEES`; 5 deals' contracts changed (`/mnt/project-files/dec7-combined/report_c.txt`, against main measured the same day: 2.11 / 0.41 / 1.77) | 199 | **2.06** (14.6%, 82%) | **0.40** (36.5%, 34%) | **1.75** (15.8%, 77%) | 92% | -0.10 |
| 2026-12-07 | main (v0.1.11-alpha) plus `DRAW_PARTNER_SEES`: dummy's card to the first round of a trump draw is chosen from what dummy sees, not the layout (your hearts board: 8♥ not 3♥ from AQJ83 opposite T2 with K6 out; 23 of 371 robot lines changed; `/mnt/project-files/draw-partner-sees/report.txt`, against main measured the same day: 2.11 / 0.41 / 1.77) | 199 | **2.07** (14.6%, 82%) | **0.41** (36.8%, 35%) | **1.76** (15.8%, 77%) | 92% | -0.10 |
| 2026-12-01 | **v0.1.11-alpha combined**: main (v0.1.10-alpha) plus `FALSE_PROMISE_DROPPED`, `DRAW_WIN_FIRST`, the opponent-aware bidding (`INTERFERENCE_READ`, `ADVANCE_FIRST_ONLY`, `MISFIT_RUN`, `FOURTH_SEAT_COMPETE`), `SIX_OVER_FIVE`, `CUE_MINOR_GAME` and `WJO_PLACE`; 7 deals' contracts changed (`/mnt/project-files/dec1-combined/report_vs_main_final.txt`, against main measured the same day: 2.12 / 0.41 / 1.80) | 199 | **2.11** (15.0%, 84%) | **0.41** (36.8%, 35%) | **1.77** (15.9%, 77%) | 93% | -0.06 |
| 2026-12-01 | main (v0.1.10-alpha) plus `FALSE_PROMISE_DROPPED` and `DRAW_WIN_FIRST` (the 6♣ doubled board; `/mnt/project-files/draw-false-promise/report.txt`, against main measured the same day: 2.12 / 0.41 / 1.80) | 199 | **2.12** (15.0%, 84%) | **0.41** (37.1%, 35%) | **1.77** (15.9%, 78%) | 93% | -0.07 |
| 2026-11-30 | **v0.1.10-alpha**: v0.1.9-alpha plus the Nov 24-30 bidding changes (`PREEMPT_RAISE_GAME_JUDGE`, `REOPENING_DOUBLE`, `OPENER_OVERCALL_REBID`, `FOURTH_SEAT_RAISE`, `PASSED_ADVANCER_STANDS`, `PENALTY_JUDGE_GAME`, `MICHAELS_DEFENSE`, `UNUSUAL_DEFENSE`, `STOOD_PASS`, `MINOR_RAISE_FOUR`, `MINOR_RAISE_GAME`, `GAME_MINOR_8`, `MINOR_REBID_READ_FIVE`, `ONE_LEVEL_FORCING`, `ONE_LEVEL_RESPONDER`, `HEART_FIT_RAISE`, the Michaels cuebid read); no card-play change, the bidding changes 9 of 199 deals' contracts (`/mnt/project-files/nov30-combined/report_vs_main_final.txt`, against main measured the same day: 2.12 / 0.41 / 1.78) | 199 | **2.12** (15.1%, 84%) | **0.41** (37.1%, 35%) | **1.80** (16.2%, 78%) | 93% | -0.09 |
| 2026-11-22 | **v0.1.9-alpha**: v0.1.8-alpha plus the Nov 22 bidding changes (`PREFER_OVER_2NT`, `SPADES_FIRST_55`, `GAME_PENALTY_X`, `PENALTY_FIT_JP`, `TRY_FOUR_ACCEPT`, `TRY_FOUR_ACCEPT_ALL`, `TRY_FIVE_PASS`, the shortness-ask answer, `TWO_SUITER_ALONE`, `TWO_SUITER_ALONE_FIT`, `ARTIFICIAL_READ`, `CAPPELLETTI_INVITE_HCP`, `REBID_ALONE_THREE`, `GF_NO_FIT_SUITS`, `CAPPELLETTI_SIX_FOUR`); no card-play change, the bidding changes 13 of 199 deals' contracts (14 new robot lines; `/mnt/project-files/nov22-combined/report_vs_main_final.txt`, with `CAPPELLETTI_SIX_FOUR` and `DOUBLE_SHOWN_NATURAL`, against main measured the same day: 2.13 / 0.41 / 1.82) | 199 | **2.12** (15.0%, 84%) | **0.41** (36.8%, 35%) | **1.78** (16.1%, 78%) | 94% | -0.08 |
| 2026-11-21 | **v0.1.8-alpha**: v0.1.7-alpha plus the Nov 19-21 bidding changes (`REBID_PROMISE_PREEMPT`, `CONTESTED_RAISE_GAME`, `PASSED_RESPONDER_RAISE`, `GF_NO_PASS`, `GF_2NT`, `BACK_TO_FIRST`, `FIVE_TWO_PREFERENCE`, `PENALTY_TRUMP_JP`, `RAISE_PREEMPT_STRONG`, `TAKEOUT_1NT_ADVANCE`, `TAKEOUT_NT_ADVANCE`, `ADVANCE_RAISE_HCP`, `NT_X_STAYMAN`, `TWO_SUITER_FIT_GAME`, `BALANCE_WEAK_TWO_X`); no card-play change, the bidding changes 11 of 199 deals' contracts and the play on 3 more (`/mnt/project-files/nov21-combined/report_vs_main.txt`, against v0.1.7-alpha: 2.11 / 0.40 / 1.80) | 199 | **2.13** (15.0%, 84%) | **0.41** (37.1%, 35%) | **1.82** (16.6%, 79%) | 94% | -0.10 |
| 2026-11-18 | **v0.1.7-alpha**: v0.1.6-alpha plus `AUCTION_REPLAY` and the Nov 17 bidding changes (`STAYMAN_3NT_OTHER_MAJOR`, `PREEMPT_MINOR_FIVE`, `LEAD_DOUBLE_MORE`, `LEAD_DOUBLE_SYSTEMS_ON`, `MINOR_PREF_FOUR`, `LOTT_BALANCE`); against `AUCTION_REPLAY` alone the bidding changes 10 of 199 deals' contracts and the play on one more (`/mnt/project-files/nov18-combined/report_vs_main.txt`, against main: 2.15 / 0.39 / 1.86) | 199 | **2.11** (15.1%, 83%) | **0.40** (36.4%, 34%) | **1.80** (16.3%, 79%) | 94% | -0.09 |
| 2026-11-13 | **v0.1.6-alpha**: v0.1.5-alpha plus the eight Nov 12-13 changes (`RAISE_TRY_GAME`, `MINOR_NO_3NT`, `TWO_SUITER_BLAST`, `OPENER_TWO_SUITS`, `OVERCALL_3_AFTER_1NT`, `NT_X_SHAPE = 'two'`, `LEBENSOHL_RELAYER_FIX`, `NT_2C_MINOR_TRANSFERS`; bidding only, one of 350 lines changes; `/mnt/project-files/nov13-combined/report_vs_main.txt`, against main measured the same day: 2.15 / 0.39 / 1.86) | 199 | **2.15** (15.4%, 84%) | **0.39** (36.0%, 34%) | **1.86** (17.5%, 79%) | 93% | -0.10 |
| 2026-11-12 | **v0.1.5-alpha**: v0.1.4-alpha plus `FIT_OVER_3NT`, `EXTRAS_DOUBLE = False`, the five GIB logic-bug fixes and `RUFF_RETURN_COUNTS_TRUMPS` (`/mnt/project-files/nov12-combined/report_vs_main.txt`, against main measured the same day: 2.15 / 0.40 / 1.87) | 199 | **2.15** (15.5%, 84%) | **0.39** (36.0%, 34%) | **1.86** (17.4%, 78%) | 93% | -0.10 |
| 2026-11-10 | **v0.1.4-alpha final**: v0.1.3-alpha plus `COUNT_LEAD`, `COUNT_DISCARD`, `FOURTH_HAND_PLAN`, `DECLARER_THIRD_PLAN`, `DISCARD_SUIT_PLAN`, `NO_FUTILE_DRAW`, `RUFF_NOT_DRAW` (asking `_lead` under the count) and the Nov 10 bidding fixes (`/mnt/project-files/nov10-combined/report_vs_main.txt`, against main measured the same day: 2.58 / 0.39 / 2.12) | 199 | **2.15** (15.5%, 84%) | **0.40** (35.5%, 34%) | **1.87** (17.5%, 79%) | 93% | -0.12 |
| 2026-11-09 | **v0.1.3-alpha final**: the Nov 6 set, the review fix, the Nov 9 bidding fixes and `ENTRY_TO_DRAW` + `RUFF_KEEPS_DRAW` (`/mnt/project-files/nov9-addition/line_report_vs_v012.txt`) | 199 | **2.58** (17.5%, 88%) | **0.39** (35%, 33%) | **2.12** (18%, 84%) | 94% | +0.07 |

Tricks given away a board (share of real choices that cost, share of boards
with one). Where it goes today: tricks 10-13, which the robots search over
every layout, 2% of cards cost a trick; tricks 5-9 about 15%, the largest
share for both sides; leads cost most (18% of declaring-side leads, 1.5 of
its 2.8 tricks). Double dummy sees all four hands, so part of each figure is a
guess no player could make, the opening lead most of all.

**Why not the net figure.** "Below double dummy" (the table next) is double
dummy minus declarer's tricks with robots defending: a trick the defence gives
away cancels one declarer gave away, so a board where each side drops two
tricks scores 0. In 2026-11-05's lines, 60% of the boards where declarer made
a costly card still finished at or above double dummy.

The robot declarer against double dummy, net, before the head-to-head metric
existed (397 library boards, GIB auctions, tricks below double dummy a board;
superseded by the table above):

| change | below double dummy |
|---|---|
| the robot table passes no visible hands | 0.471 |
| declarer sees its own two hands, defenders see dummy | 0.310 |
| the last three tricks searched single dummy | 0.199 |
| second hand covers to promote a visible partner | **0.025** |

## Card play

Head to head (`research/card_play_h2h.py`): the robot table on all 400 deals
at all 16 board positions with the switch off, then on, the boards paired.
**Tricks** a board for the side the rule plays for; **t** across deals (about 2
or more is a real effect); **points** a board.

| date | change | for | tricks | t | points | status |
|---|---|---|---|---|---|---|
| | *every row is from October or November: see the archive* | | | | | |
| 12-21 | No free entries in the defender's suit plan (`SUIT_PLAN_ENTRY` 0.5: a way back to the suit after declarer wins, or a hand-over to partner, worth half the tricks after it), seated, 400 deals: 418 boards changed, +1.7 points (t 1.33). Still led the 9♥ on your board | defence | +0.001 | 0.15 | +1.7 | noise; left at 1.0 |
| 12-21 | Don't lead into dummy's tenace: a defender doesn't lead a suit dummy plays last in with a choice above every unseen card (`TENACE_LEAD`; your 2♠ board, South's 5♦ into dummy's Q6). Run with `/mnt/project-files/tenace-lead/h2h_fast.py`, which replays only boards where the rule changes a card; 549 of 6,367 boards changed | defence | +0.018 | +0.95 | +2.2 | on (your call, 12-21; noise, the defence's way) |
| 12-21 | Cover so partner can see: second hand plays partner's best one-trick chance among the cards the suit plan scores within 15% of its best (`COVER_PARTNER_SIGHT`; the same board, North's 10♥ over declarer's 9♥). Same run; 1,631 boards changed | defence | +0.028 | +0.81 | -1.3 | off (your call, 12-22: in the v0.1.16 card play report the first card it changed was worse on 353 boards, better on 58, and both sides gave away more; on 12-21 it was on) |

The two 2026-10-19 rules together: **+0.183 tricks, +20.5 points a board**
(t = +3.37).

From 2026-10-20, seated (`research/card_play_seated.py`): the switch on for
one side only, against robots without it, sides swapped, scored from the
switched side over all 400 deals x 16 boards. `card_play_h2h.py` switches all
four seats, which nets out a change both declarer and defenders use.

| date | change | tricks | t | points | boards changed | status |
|---|---|---|---|---|---|---|
| 12-01 | A bidding promise the cards prove false is dropped from the count, and among equal trump draws the one that keeps the first round is led: J♣, not 5♣, under dummy's AKQ (your 6♣ doubled board: your double read as 4+ ♣ with three out left no layout, so East never drew trumps; `FALSE_PROMISE_DROPPED`, `DRAW_WIN_FIRST`, docs/CHALLENGE.md). `FALSE_PROMISE_DROPPED` never fires at a robot table (0 of 200 lines). `DRAW_WIN_FIRST`, library (`/mnt/project-files/draw-false-promise/seated.txt`) | -0.008 | -1.25 | -1.58 | 287 of 6,367 | on (your call, 12-01; first changed card 9 better, 1 worse) |
| 12-21 | A defender's lead in notrump after the opening lead picked by the sampled search too (`SAMPLED_DEFENCE_LEAD_NT`), from 8 cards: your NT board where North led the 9♥ from 9-6 and stranded South's K-10-8-5 (the suit plan hands the defence its entries for free); now the 6♥. Rust solver | +0.005 | +0.57 | +0.65 | 344 of 6,367 | kept (your pick) |
| 12-21 | The defender's endgame search keeps only the layouts in which partner's robot discards as partner did, as `AUCTION_REPLAY` does for the bidding (your 2♥ board: East threw the A♠, not the K♦, counting all six splits of 9762♦ alike; West's discard of the 3♣ ruled out a low pair; `PARTNER_PLAY_REPLAY` with `PARTNER_REPLAY_DISCARDS`, docs/CHALLENGE.md). Asking every play of partner's: +0.006 tricks (t +0.96), +1.7 points, but 2.7x the web app's play time; discards only cost about 20%. 398 deals | +0.002 | +0.48 | +1.1 (t +1.55) | 208 of 6,367 | on (your pick 12-21) |

The three information rules together: +0.55 points a board, t = +0.48, 556
boards changed. None is distinguishable from zero; they are kept because a
robot should play only on what it could know.

Tried and left off:

| date | change | tricks | why |
|---|---|---|---|
| | *every row is from October or November: see the archive* | | |

## Bidding

Head to head: the variant at N/S against the robots without it at E/W, then
swapped, each contract scored at its double dummy result (`research/gib_h2h.py`
since 2026-10-14: 400 deals x 4 dealers, 1,600 auctions). **Points** a board
from the variant's side; t as above.

| date | change | points | t | auctions changed | status |
|---|---|---|---|---|---|
| 12-01 | Deal 117 seed 7M, the combined check's biggest loss (the user's review): a fourth-seat two-bid shows exactly six, seven opens 1M (`FOURTH_SEAT_SIX`; P P P 2♥ on ♥AKT9754); after partner's jump to 4M over their bid, a one-level opener counts the fit by total tricks and competes to 5M on 11 trumps (`JAM_OPENER_LOTT`; 1♥ (2♥) 4♥ (4♠) P, 4♠+1 where 5♥ was one down). A fourth-seat raise counting the fit from 8 trumps was dropped (the general base of 8 lost in October). Seeds 7M, 8M, 9M, 2,000 fresh deals each (`/mnt/project-files/fourth-seat-six/`); six alone: 0.00, -0.02, -0.02 (10 auctions, 4 worse: a 1♥ opening lets them in, deal 1274 seed 9M -340) | lott: **+0.08, 0.00, +0.04**; both: +0.02 (seed 9M) | +1.68, 0, +1.00 | 3 (3 better), 0, 1 (1) | both on (your pick, 12-01) |
| 12-01 | No six of a suit over their five-level bid (`SIX_OVER_FIVE`; the user's board E 1♣ (1♥) 2♣ (4♠) 5♣ P P (5♠) 6♣ X, -800, one count bid 5♣ and 6♣). Seeds 7M, 8M, 9M, 3,000 fresh deals each (`/mnt/project-files/runaway-6c/REPORT.md`); with failing contested 5+ contracts scored as doubled +0.30, -0.06, +0.01. Dropped: no `_rebid` push at five -0.63 mean, sacrifice priced doubled -0.28, double their save over our game -0.38 | +0.24, -0.10, -0.10 | +2.40, -1.21, -1.31 | 20 (15 better, 5 worse), 14 (4, 10), 12 (4, 8) | on (your pick, 12-01) |
| 12-01 | The cuebidder bids five of partner's minor after the sign-off (`CUE_MINOR_GAME` 17 JP, `CUE_MINOR_GAME_SHORT`; the user's board 1♦ (2♣) P (2♦) P (3♣) P P, East 19 JP, 5♣ makes 12): the 3NT it chose met `MINOR_NO_3NT`, which passed 3♣. Only with a singleton or void (the hands that passed); seeds 7M, 8M, 9M, 2,000 fresh deals each (`/mnt/project-files/cue-minor-game/r2/`). 15 JP the same; 13 JP -0.06, +0.02, +0.01. On every game-going hand, no shortness needed (round 1): 13 JP +0.10, +0.04, -0.39, 15 +0.06, +0.01, -0.12 (it replaced making 3NTs) | **+0.01, 0.00, +0.01** | +1.00, 0.00, +0.44 | 1 (1 better), 0, 2 (1, 1) | on (your call, 12-01) |
| 12-01 | No limit raise over partner's weak jump overcall: the advancer places the contract (`WJO_PLACE`; the user's board (1♠) 3♥ (P) 3♠ cue-bid, 4♥ -100; now Pass). Game in a major on 2+ trumps and 14+ JP (`WJO_GAME_JUDGE`), 3NT balanced with a stopper, else a pre-emptive raise to three; no cuebid or 2NT. Seeds 7M, 8M, 9M, 3,000 fresh deals each (`/mnt/project-files/wjo-place/`); game on 16 JP: +0.03, +0.06, +0.27 | **+0.14, +0.22, +0.25** | +1.12, +1.76, +2.38 | 129 (51 better, 29 worse), 135 (55, 29), 116 (47, 23) | on, game on 14 (your pick, 12-01) |
| 12-01 | Read our bids with the opponents' in view (`INTERFERENCE_READ`; the user's "I don't get why we ever ignore the opponents"): a bid of their suit is a cuebid and shows no suit, after their bid over our opening the splinter, Jacoby 2NT and fourth-suit-forcing conventions are off, and a cuebid of their suit raises partner's last natural suit (seed 9M deal 935: 1♥ (2NT) 3♠ (X) was read as a splinter, North passed 3♠X on seven hearts, -1,100). Against all five switches off, seeds 7M, 8M, 9M, 1,000 fresh deals each (`/mnt/project-files/opp-aware-dec1/RESULTS.md`) | **+0.69**, +0.65, +0.19 | 2.95, 1.61, 0.45 | 27-28 a seed | on (your pick 12-01) |
| 12-01 | ...an advancer who passed partner's two-suiter stays passed (`ADVANCE_FIRST_ONLY`; seed 9M deal 16: 1♠ (2♠) 3♥ P 4♠ P P, South back in with 5♥ on 3 HCP). First version sent every later round on to the other rules and ran to 6♥ in a seeded game; narrowed to the two-suiter branch | +0.57, **+0.20**, +0.11 | 1.67, 2.63, 1.94 | 8, 9 (none worse), 6 (none worse) | on (your pick 12-01) |
| 12-01 | ...run from partner's doubled suit to my own seven-card suit when short in partner's, never past the four level (`MISFIT_RUN` 7; deal 935), and a passed partner with four trumps competes to three over their two-level bid (`FOURTH_SEAT_COMPETE`; seed 9M deal 894), 5,000 fresh deals each | -0.04, 0.00, 0.00; 0.00, 0.00, +0.01 | | 1, 0, 0; 0, 0, 1 | on (your pick 12-01) |
| 12-01 | ...double their five-level save over our constructive major game instead of bidding on (`ai.SAVE_DOUBLE`; deal 16), 5,000 fresh deals each | -0.09, +0.01, +0.03 | -1.19 | 17, 5, 4 | off: measured worse, and `ADVANCE_FIRST_ONLY` already fixes deal 16 |
| 12-01 | **v0.1.11-alpha**: `INTERFERENCE_READ`, `ADVANCE_FIRST_ONLY`, `MISFIT_RUN` and `FOURTH_SEAT_COMPETE` on together, against all off, 1,000 fresh deals each | **+0.25, +0.71, +0.56** | 1.05, 1.75, 1.22 | | on |
| 12-02 | PR #79 review fixes, each against the PR without it, seeds 7M, 8M, 9M, 2,000 fresh deals each (`/mnt/project-files/pr79-fixes/`): a cuebid raise counts the support its alert promises, 3+ (`_cue_support` for responder's raise of our opening), not 4 (`CUE_RAISE_SUPPORT`); a six over their five is the slam only after our keycard 4NT, not any 4NT or 5NT (`SIX_OVER_FIVE_ASK`) | 0.00, 0.00, 0.00 | | 0, 0, 0 | on: correct reading, no auction changed |
| 12-02 | ...the pre-emptive raise of partner's weak jump overcall on 6+ judgement points, not HCP (`WJO_RAISE_JP`) | +0.01, +0.07, +0.01 | +0.38, +1.95, +0.49 | 2, 7 (none worse), 5 | on |
| 12-02 | ...the six `SIX_OVER_FIVE` stops becomes a penalty double of their five, not a pass (`SIX_OVER_FIVE_X`) | -0.10, +0.07, -0.01 | -1.77, +1.92, -0.28 | 12, 9, 7 | off (your pick 12-02): no gain, and on your 6♣ board it doubled 5♠, which makes |
| 12-07 | The handoff survey's auctions, the user's rules (seeds 7M, 8M, 9M, 2,000 fresh deals each; `/mnt/project-files/handoff-dec7/`): responder raises partner's doubled pre-empt, 2x/3x (X), to the total trumps' level with 3+ (six by a weak two, seven by a three-level opening), otherwise passes (`PREEMPT_DOUBLED_RAISE`); the fallback passed every hand, three trumps included | +0.23, +0.04, +0.01 | +1.32, +0.62, +0.25 | 29 (13 better, 12 worse), 35 (17, 8), 25 (6, 6) | on (your pick) |
| 12-07 | ...opener over their four-level jump after our pre-emptive raise, 1M (1y/2y) 3M (4y), where only the five level is left: 5M on extra shape (six trumps, a second five-card suit or a void in theirs), otherwise pass (`PREEMPT_RAISE_FIVE` 'five'; the first version also took 1♥ (2♦) 3♥ (4♦), where the fallback's 4♥ was right: -0.01 on seed 7M; `leb3/`) | 0.00, +0.07, +0.05 | 0.00, +1.01, +1.15 | 0, 3 (2 better, 1 worse), 3 (2, 1) | on (your pick) |
| 12-07 | ...and doubling on extra strength (16+ judgement points) without the shape (`PREEMPT_RAISE_FIVE` 'x') | +0.03, -0.07, -0.34 | +1.13, -1.37, -2.36 | 6, 5, 8 | off |
| 12-07 | ...opener after its support double and responder's two-level minimum, 1x (P) 1y (2z) X (P) 2y (P): 2NT on 18+ judgement points with their suit stopped, responder 3NT on 10+ or 3y on five (`gib.SUPPORT_X_2NT` 18) / the same on 18+ HCP (`SUPPORT_X_2NT_HCP`) | 0.00, 0.00, -0.01 / -0.01, -0.07, 0.00 | 0.00, 0.00, -1.00 / -1.00, -2.22, 0.00 | 0, 0, 1 / 2, 5, 0 | off |
| 12-07 | ...Lebensohl over their weak two doubled, from bridgebum (`gib.LEBENSOHL_WEAK_TWO`): the 2NT relay (weak, or game forcing with a stopper), a three-level suit invitational, the cuebid and 3NT game forcing, slow shows, in judgement points (`leb2/`). Losses: notrump games ((2♠) X (P) 3NT down where 3♦ made), three-level jumps where two of the suit was there ((2♦) X (P) 3♠ doubled), the doubler's 3NT acceptances | -0.32, -0.08 | -2.75, -1.05 | 58 (11 better, 30 worse), 42 (10, 17) | off |
| 12-07 | ...counted in points (HCP and length) with the old advance's 4M on 9+ and five of the unbid major (`LEBENSOHL_COUNT` 'points', `LEBENSOHL_GAME_JUMP` 9) and no 3NT acceptance (`LEBENSOHL_NT_ACCEPT` False; `leb3/`) / and with the game-forcing branch only (no jump invite) | -0.08, -0.05, -0.16 / -0.04, +0.03, -0.13 | -1.44, -0.76, -1.54 / -0.80, +0.52, -2.33 | 37, 35, 58 / 21, 25, 29 | off |
| 12-07 | ...**core Lebensohl**: the 2NT relay only for a weak hand that must bid at three, then its suit (or pass 3♣); a three-level suit at once on 8+ points; two of a suit whenever it is there; 4M on 9+ points with five where three is its cheapest; no cuebid or notrump game (`LEBENSOHL_GF` None, `LEBENSOHL_JUMP_INVITE` False). Mostly the same contracts by another route | 0.00, 0.00, -0.01 | +1.41, 0.00, -0.86 | 14 (2 better, 0 worse), 17 (0, 0), 18 (2, 4) | on (your pick) |
| 12-07 | Rules from expert calls at the handoff gaps: 39,586 championship boards replayed through the robots, the expert's call against ours wherever GIB hands off (seeds 7M, 8M, 9M, 2,000 fresh deals each; `/mnt/project-files/expert-gaps/`). Opener reopens 1x (1y/2y) P (P) with a double on a doubleton in theirs and 3+ in both other suits (`EXPERT_REOPEN_TWO`) | +0.02, -0.05, +0.08 | +0.47, -1.57, +1.59 | 11 (7 better, 4 worse), 5 (1, 4), 9 (6, 3) | on (your pick) |
| 12-07 | ...opener reopens 1x (3y) P (P) with a double on 0-1 of theirs and 13+ judgement points, partner leaving it in with three of theirs (3m doubled made with overtricks) | -0.19, -0.01, -0.04 | -1.41, -0.11, -0.55 | 17 (8, 9), 14 (8, 6), 12 (8, 4) | off |
| 12-07 | ...the same, partner always taking it out: raise with three, a four-card suit (majors first), else its longest (`EXPERT_REOPEN_THREE`, `EXPERT_REOPEN_THREE_LEAVE` None; `r2/`) / leaving it in with four of theirs / taking it out, 15+ to reopen | -0.00, +0.31, +0.02 / -0.05, +0.09, -0.02 / +0.01, +0.11, -0.03 | -0.09, +2.48, +0.42 / -0.57, +0.71, -0.30 / +1.00, +1.70, -0.90 | 17 (8, 9), 14 (11, 3), 12 (8, 4) / 17, 14, 12 / 1, 5, 6 | on, taking it out (your pick) |
| 12-07 | ...responder balances 1x (P) 1y (2z) P (P) with a double on 0-2 of theirs and 8+ judgement points; opener leaves it in with three of theirs, else raises y with three, rebids five of x or bids a four-card suit (`EXPERT_BALANCE_X`) | +0.04, +0.03, -0.01 | +0.78, +0.59, -0.63 | 7 (5, 2), 6 (4, 2), 6 (2, 4) | on (your pick) |
| 12-07 | ...the takeout doubler with extras over (1x) X (P) 2y (P): raise with four (17+, 15+ over a jump advance), 2NT strong balanced with a stopper, or a five-card suit (`EXPERT_DOUBLER_EXTRAS`). The raises of a jump advance went down | -0.04, -0.00, 0.00 | -1.89, -1.00, 0.00 | 9 (0, 6), 7 (0, 1), 0 | off |
| 12-07 | ...the three kept rules together (the two reopening doubles, partner taking the three-level one out, and the balancing double; `r3/`) | +0.05, +0.29, +0.09 | +0.66, +2.12, +1.18 | 35 (20 better, 15 worse), 25 (16, 9), 27 (16, 11) | on (your pick) |
| 12-07 | ...at those answer spots, a fallback bid of THEIR suit (alerted natural, read by partner as a cue) is not kept; the rule answers the hand (`EXPERT_ANSWER_NOT_THEIRS`; `their-suit-answer/`, 3 x 1,000) | 0.00, 0.00, 0.00 | 0.00, 0.00, 0.00 | 0, 0, 0 | on (alert fix) |
| 12-07 | The gap map by IMPs lost (`/mnt/project-files/gap-cost-dec7/`): the negative doubler over opener's 1NT rebid, 1x (1y) X (P) 1NT (P), 2NT invites and 3NT on more, opener accepts on 14 (`NEG_X_NT_RAISE`; seeds 7M, 8M, 9M, 2,000 deals each; `/mnt/project-files/neg-x-nt/`) at 14-16 judgement points / 12-14 / 13-15 / 16-18 | 0.00, +0.04, 0.00 / -0.04, +0.01, 0.00 / 0.00, +0.01, 0.00 / 0.00, 0.00, 0.00 | 0.00, +1.36, 0.00 / -1.72, +0.35, 0.00 / 0.00, +0.35, 0.00 / 0 | 3 (0 better, 0 worse), 4 (2, 0), 0 / 3 (0, 3), 5 (2, 3), 0 / 3, 5, 0 / 0, 2, 0 | on at 14-16 (your pick) |
| 12-08 | Lebensohl after our 1NT overcall and their suit bid, (1x) 1NT (2y) ?, as over our 1NT opening (`gib.NT_OVERCALL_LEBENSOHL`; GIB's catch-all passed "No game."; seeds 7M, 8M, 9M, 2,000 deals each; `/mnt/project-files/nt-overcall-leb/`) | +0.02, +0.11, +0.14 | +0.45, +1.73, +2.17 | 10 (6 better, 4 worse), 18 (9, 3), 9 (7, 1) | on (your pick) |
| 12-08 | ...a bid of opener's suit there is Stayman, never natural (10+ HCP, four in a major neither of them bid; `gib.NT_OVERCALL_STAYMAN`; the user's call: the 1NT bidder already stops it). The spot came up about 14 times in 1,000 deals, mostly their raise of opener's suit, where the negative double already shows the other major; seeds 7M, 8M, 9M, 1,000 deals each (`/mnt/project-files/dec8-combined/stayman/`) | 0.00, 0.00, 0.00 | 0.00, 0.00, 0.00 | 0, 0, 0 | on (your call) |
| 12-08 | ...no natural game in opener's suit there either (3NT, not 4♥ with seven hearts: it splits badly), and Texas stays on, 4♦/4♥ for a six-card major neither of them bid (`gib.NT_OVERCALL_TEXAS`; the user's call; `/mnt/project-files/dec8-combined/texas/`, 3 x 1,000) | 0.00, 0.00, 0.00 | 0.00, 0.00, 0.00 | 0, 0, 0 | on (your call) |
| 12-08 | An eight-card minor opens at four, seven at three (the user's board: East's ♦KQJ98543 opened 3♦), 5-10 HCP like 4M (`gib.PREEMPT_FOUR_MINOR`), with responder's jam to 5m over it too (`JAM_OPENINGS` 1-4); seeds 7M, 8M, 9M, 2,000 deals each (`/mnt/project-files/preempt-four-minor/`). The opening alone: +0.02, -0.00, +0.05 | **+0.10, -0.00, +0.13** | +2.4, -0.0, +2.2 | 23 (19 better, 4 worse) | on (your pick) |
| 12-13 | Pre-empts down to 3 HCP at favourable vulnerability only (`gib.PREEMPT_FAV_MIN`), from the USBC vugraph study (experts pre-empt there with 0-5 HCP; the robots lost 45.5 IMPs over 15 of 768 deals, t -2.6, `research/usbc_robots.py`); seeds 7M, 8M, 9M, 2,000 deals each (`/mnt/project-files/preempt-fav-floor/`). A 2 HCP floor: +0.23, +0.15, +0.11 | **+0.23, +0.21, +0.07** | +1.8, +1.5, +0.9 | 89 (48 better, 23 worse) | on (your pick) |
| 12-15 | Three rules from expert calls at the gaps on the USBC vugraph deals (`/mnt/project-files/usbc-gap-rules/`): the doubler runs from their redouble (`USBC_XX_RUN`) / opener names a lower fourth suit over their overcall (`USBC_OPENER_NEW_SUIT`) / the overcaller's 1NT (`USBC_OVERCALL_NT` 10); seeds 7M, 8M, 9M, 2,000 deals each, then paired on the USBC deals (robots finish each auction) | 0, 0, 0 / 0, 0, +0.03 / 0, 0, -0.01; USBC: +8.0 IMPs a time (39) / -0.7 (15) / -5.0 (5) | 0 / +1.35 (seed 9) / -1.57 (seed 9); USBC +6.14 / -0.69 / -2.94 | 0, 0, 0 / 2, 1, 12 (4 better, 2 worse) / 0, 0, 3 (0, 3) | run and opener's suit on, 1NT off (your pick) |
| 12-08 | ...the advancer passes their 4m doubled instead of a five-level answer on fewer than six cards (`ai.ADVANCE_FIVE_PASS`, `ADVANCE_FIVE_LEN` 6; `/mnt/project-files/advance-five-pass/`) | +0.52, +0.01, +0.06 | +2.4, +0.2, +1.0 | 9 (8 better, 1 worse) | on (your pick) |
| 12-08 | No takeout double after their strong 2♣: only the lead double or the penalty double of their game (your board: 2♣ P 2♦ P 2NT P 3♠ P 4♣ X; `STRONG_2C_NO_TAKEOUT`). Fresh deals with a 22+ HCP hand, 3 x 2,000 (`/mnt/project-files/strong-2c-contested/`; plain deals changed nothing in 4,000) | +0.04, +0.00, +0.09 | +1.00, 0.00, +1.19 | 10 (1, 0), 3 (0, 0), 9 (2, 3) | on (your pick) |
| 12-08 | Our strong 2♣ stays forcing when they bid in: forcing pass, then the 2♣ side never passes below game (penalty X with four trumps, 3NT, else a suit or X; `GF_2C_CONTESTED`, `GF_2C_PENALTY_LEN` 4, `GF_2C_NT`, `GF_2C_X_LAST`; your board 2♣ P 2♦ P 2♠ 3♥ P P P) | -0.37, -0.05, -0.13 | -2.66, -0.42, -1.08 | 74 (37, 37), 39 (19, 20), 47 (18, 29) | off (sub-switches) |
| 12-08 | ...after the forcing pass a suit bid only (no penalty X, no 3NT; it may still pass with no suit) | +0.05, +0.14, +0.17 | +0.33, +1.16, +1.46 | 70 (45, 22), 54 (28, 24), 40 (28, 12) | on (your pick) |
| 12-08 | ...with 3NT as well | -0.16, +0.01, +0.01 | -0.98, +0.03, +0.11 | 72 (39, 33), 39 (21, 17), 40 (17, 23) | off |
| 12-08 | ...both kept together (no takeout X, suit bids only) | +0.09, +0.14, +0.27 | +0.67, +1.16, +1.88 | 80 (46, 22), 57 (28, 24), 49 (30, 15) | on (your pick) |
| 12-15 | Penalty double of their 3NT or higher when partner's alerts showed a range: my JP plus partner's middle reach `NT_PENALTY_X` (your board 1NT (2♣) X (3NT), down three; artificial notrump never doubled). Fresh deals, 3 x 2,000 | +0.42, +0.93, +0.32 | +2.90, +4.20, +2.69 | 11 (11, 0), 25 (25, 0), 19 (14, 5) | on at 22 (your pick; 18 +0.99 mean, 20 +0.80, 24 +0.17) |
| 12-15 | Their slam bid out of nowhere (6/7 level, their side's only call) doubled on points, any trump length, with 8+ JP of my own (`SLAM_SHOT_X`, `SLAM_SHOT_OWN_JP` 8 from the PR #89 review; your 6♠ opening, down six) | | | | on (robots never bid slam this way; plays against people) |
| 12-15 | **The v0.1.15-alpha bidding rules together**: `SLAM_SHOT_X`, `NT_PENALTY_X` 22, `USBC_XX_RUN` and `USBC_OPENER_NEW_SUIT` against all four off; seeds 7M, 8M, 9M, 1,000 fresh deals each (`/mnt/project-files/dec15-combined/h2h/`). Every change is the 3NT double but one deal's opener's 2♣ (5 boards, same score) | **+0.23, +0.36, +0.20** | +1.72, +2.04, +1.37 | 3 (3, 0), 6 (6, 0), 9 (4, 1) | on |
| 12-21 | A six-card major overcalls their 1NT (the one-suiter's 2♣, or 2M with a four-card minor) below the 10 HCP floor from 8 judgement points (`gib.CAPPELLETTI_SIX_JP` 8; the user's board P P 1NT P on ♠9 ♥KQT852 ♦A62 ♣942, 9 HCP and 10 JP, where 2♥ makes). Seeds 7, 8, 9 × 2,000 deals filtered for a 5-9 HCP six-card major, points per filtered board (`/mnt/project-files/six-card-overcall/`, `r2/`). Other floors: 10 JP +0.03, +0.13, +0.52; 9 JP +0.10, +0.17, +0.72; 7 JP +0.14, +0.42, +0.87; 6 JP +0.25, +0.57, +1.00; 8 HCP +0.07, +0.43, +0.36; 8 JP with any six-card suit +0.55, +0.54, +1.02 (minors only on these major-filtered deals). The biggest losses: a light 6-4 hand bids 2M, partner's 2NT asks for the minor, and 3m gets doubled | **+0.27, +0.46, +0.90** | +1.47, +1.97, +3.68 | 167 (75 better, 48 worse), 184 (94, 54), 200 (90, 61) | on, 8 JP majors (your pick, 12-21) |
| 12-21 | **The v0.1.16-alpha bidding rule on fresh deals**: `CAPPELLETTI_SIX_JP` 8 against off (the batch's only bidding change); seeds 7M, 8M, 9M, 1,000 fresh deals each, unfiltered (`/mnt/project-files/dec21-combined/h2h/`). Every change is a light six-card overcall of 1NT; the losses are 1NT passed out turned into 2♥ or 3♠ going down (deals 14 and 77, seed 7) | +0.10, -0.02, +0.03 | +1.21, -0.33, +0.28 | 10 (7, 3), 13 (5, 5), 7 (3, 2) | on (noise on unfiltered deals: about one board in 300 changes) |
| 12-22 | Opener's 1NT after their one-level balance, 1x P P 1y 1NT: 18-19 HCP, balanced, y stopped (`BALANCED_AFTER_BALANCE`; the user's board P 1♥ P P 1♠, 1NT had no meaning and 18 HCP passed). Seeds 7M, 8M, 9M, 2,000 fresh deals each (`/mnt/project-files/balanced-after-balance/`). Rare: 34 boards in 24,000; seed 8's loss is one deal, where South's 18-19 kept North out of 3♣ and South no longer doubled their 4♥ | +0.01, -0.13, +0.01 | +1.00, -2.08, +0.76 | 7, 20, 7 | on (the user's rule; kept on 12-22) |
| 12-22 | Responder's free raise of partner's 1♣/1♦ over their overcall needs four, or three with a side singleton or void (`gib.RESPONDER_MINOR_RAISE_FOUR`; your board 1♦ (2♣) 2♦ on ♠QT7653 ♥KT ♦432 ♣J4, "I only promise 4"); seeds 7M, 8M, 9M, 2,000 fresh deals each (`/mnt/project-files/responder-minor-raise-four/`) | +0.66, +0.05, +0.31 | +2.44, +0.36, +2.15 | 137 (58, 39), 112 (35, 19), 122 (45, 27) | on |
| 12-22 | ...the same for the 10+ HCP raise in that rule / for the raise over their takeout double, 1m (X) 2m (`/mnt/project-files/minor-raise-four-more/`) | -0.19, -0.02, +0.01 / -0.05, -0.20, 0.00 | -2.05, -1.41, +1.73 / -2.52, -1.54, +0.04 | 33, 5, 7 / 15, 23, 17 | off: measured worse, not kept in the code |
| 12-22 | Their misfit counts toward the penalty double: only one opponent bid the suit and their partner made a call without bidding or naming it (`ai.PENALTY_MISFIT_JP` 4; your board P 1♥ (3♦) X P 3♥, North 19 JP passed, 3♥ down five double dummy). An artificial call, a two-suiter or a cuebid of our suit by their partner is no misfit. Seeds 7M, 8M, 9M, 2,000 fresh deals each, on v0.1.16 (`/mnt/project-files/penalty-misfit/final/`) | **+0.31, -0.33, +0.91** | +1.33, -1.56, +4.28 | 87 (44, 25), 63 (27, 23), 66 (45, 9) | on, from the three level (below) |
| 12-22 | ...first version, on main, with no artificial-call or cuebid check | +0.35, -0.36, +0.99 | +1.51, -1.65, +4.59 | 103 (47, 25), 71 (31, 24), 75 (50, 9) | replaced |
| 12-22 | ...2 JP | +0.10, -0.12, +0.85 | +0.55, -0.84, +4.82 | 65, 45, 52 | off |
| 12-22 | ...the bidder must have bid the suit twice (2 / 4 JP) | -0.13, -0.14, +0.30 / -0.16, -0.31, +0.31 | | 23, 7, 18 / 30, 14, 22 | off |
| 12-22 | ...not after a takeout or responsive double by their partner (2 / 4 JP; `r2/`) | -0.03, -0.06, +0.61 / +0.06, -0.17, +0.62 | | 52, 33, 40 / 72, 47, 53 | off |
| 12-22 | ...their partner's calls all natural bids (2 / 4 JP): gains on every seed but misses your board, a negative double | +0.10, +0.04, +0.34 / +0.08, -0.00, +0.27 | +0.89, +0.43, +3.19 (2 JP) | 31, 17, 21 / 41, 25, 30 | off |
| 12-22 | ...re-measured on fresh seeds 17M, 18M, 19M (2,000 deals each, against no bonus; the PR #94 review, `/mnt/project-files/pr94-review/level-limit/`): the bonus at every level. The +0.30 average above didn't repeat | -0.15, -0.05, +0.19 | -0.49, -0.24, +0.71 | 85 deals (162 auctions: 102 better, 60 worse) | replaced |
| 12-22 | ...the bonus only against a bid at the three level or higher (`ai.PENALTY_MISFIT_LEVEL` 3), same seeds; the PR #94 review found the every-level gain on seeds 7M-9M came from doubles at the three level and up | **-0.13, -0.08, +0.29** | -0.51, -0.42, +1.32 | 68 deals (122 auctions: 83 better, 39 worse) | on (your pick; mean +0.03, noise) |
| 12-22 | ...the same with 6+ JP of the doubler's own (chosen before the run) | -0.21, -0.09, +0.24 | -0.87, -0.50, +1.28 | 58 deals (102 auctions: 68, 34) | off |
| 12-22 | **The v0.1.17-alpha bidding rules together**: `RESPONDER_MINOR_RAISE_FOUR`, `PENALTY_MISFIT_JP` 4 and `BALANCED_AFTER_BALANCE` against all three off; seeds 7M, 8M, 9M, 1,000 fresh deals each (`/mnt/project-files/dec22-combined/h2h/`). Without the 1NT: +0.90, -0.58, +0.94. Seed 8's biggest losses are misfit doubles of a part score that makes (deal 711, 3♦ doubled; deal 602, 3♣ doubled) and deal 742, where West no longer raises 1♦ to 2♦ on three cards, then doubles 3♣ in the pass-out seat and East leaves it in | **+0.92, -0.80, +0.94** | +2.13, -1.99, +2.73 | 133 (65, 29), 95 (31, 29), 111 (48, 22) | replaced (below) |
| 12-22 | ...the same with the misfit bonus only from the three level (`PENALTY_MISFIT_LEVEL` 3, your pick from the PR #94 review), same seeds (`/mnt/project-files/dec22-combined/h2h-l3/`) | **+1.17, -0.74, +1.00** | +2.95, -1.85, +3.12 | 114 (59, 23), 94 (31, 28), 99 (45, 20) | on |
| 12-22 | The overcaller's second call after partner's single raise, (1x) 1y (P/X) 2y (P) ? (B2, 1.4): a game try or game on 15-16+ HCP or 11-14+ JP, accepted on 7-9, against the pass. Study, not a head to head: 70 spots in 4,000 fresh deals (seed 5M) solved double dummy, opponents silent; game made 22% of the time (`/mnt/project-files/overcaller-second-call/`) | -0.02 to -0.23 | | 70 spots | not built: the pass is right |

### The previous system (`ai_bid`)

Still answers the contested auctions GIB's notes leave to judgement, and is the
whole system behind `ai.USE_GIB = False`. Measured head to head against the
version before each change, on 300 deals, points a board; all made before the
first commit (2026-10-03):

| change | points | t | deals moved |
|---|---|---|---|
| A simple raise is never vetoed by the level cap | **+4.0** | +2.19 | 42 of 300 |
| A free bid of a long suit in competition | **+3.6** | +2.36 | |
| A lone rebid is no longer clamped to the partscore | **+3.6** | +2.92 | 26 of 300 |
| A length bonus of 0.25 a trump past the fourth | **+5.8** | +2.40 | |
| The UMD system card, all of it, against the pre-card AI | **+13.3** | +3.92 | 153 of 300 |

## Buy it or belt it

The Belt robots (`belt.py`), measured under Belt's rules and scoring. Tricks
are gross mistakes a board: declaring side / opening lead / defence.
Each combined PR adds a "Belt card play, mistakes added up" row from
`research/belt_play_check.py` (200 fixed boards, paired with
`research/data/belt_lines.jsonl`).

| date | change | measured | result | status |
|---|---|---|---|---|
| 2026-12-22 | `BELT_REPLAY`: the sampled play asks the Belt bidder which hidden hands bid as they did. Asking GIB, which never makes the forced double, threw out the doubler's true hand (PR 93 review) | 237 fresh boards played both ways | 0.98 / 0.27 / 0.76 to **0.91 / 0.27 / 0.73**; declaring side -0.072 (se 0.029), defence -0.030 (se 0.022) | on |
| 2026-12-22 | `FORCED_AS_PASS`: once a person runs from a forced double, GIB reads it as a pass, not a takeout double partner must answer | the 800 solved Belt deals, bidding only: the declaring side runs to its longest other suit, the robots bid on, scored double dummy for the doubling side | opener runs: **+77.0** a board (se 14.0; 188 of 606 auctions changed); partner runs: **+20.4** (se 10.2; 160 of 677) | on |
| 2026-12-22 | Pass a redoubled forced double too, instead of GIB's rescue | the same deals, the declaring side redoubling | -56.6 (se 18.0) after opener's redouble, -80.2 (se 11.8) after partner's | not kept |
| 2026-12-22 | Belt card play, mistakes added up: the first baseline (v0.1.17-alpha), `research/data/belt_lines.jsonl` | 200 fixed fresh boards (198 played), `belt_play_check.py` | **0.92 / 0.27 / 0.74** | baseline |
| 2026-12-22 | `OWN_SYSTEM`: Belt's own bidding system (`belt_bidding.py`): Belt points (A5 K3 Q1.5 J1 T0.5), 1M-2M is game, Belt's law to compete, the forced double means no suit to buy, redouble, run or sit. No GIB | `research/belt_h2h.py`, 2,000 fresh deals, seed 1, both seatings, Belt-solved tricks (tuned on 400 deals of seed 98) | **+2.4 IMPs** a board (t 12.6), +144 points (t 11.6); better 1,076, worse 585. Contracts down 478 of 1,604 (old 892 of 2,339), above Belt game 275 (old 1,029), redoubled 382 (old 4) | on (owner, Dec 22) |
| 2026-12-22 | Belt card play, mistakes added up: v0.1.18-alpha (Belt's own bidding on, so every auction changed), `research/data/belt_lines.jsonl` | the same 200 boards (195 played), `belt_play_check.py`, paired on 195 | **0.97 / 0.34 / 0.77**; change +0.051 (se 0.079), +0.077 (se 0.040), +0.015 (se 0.073): every board reached another auction, so the pairs compare different contracts | baseline |
| 2026-12-23 | `OPENING_LEAD_NO_CASH`: the opening lead skips "cash a sure winner". Blind, the only sure winner is an ace, and the habit led it from AD 8D holding KQJ10 of spades; in the trace it cost 0.23 tricks a board, the costliest habit | `belt_play_check.py` 200 boards, then `research/belt_play_h2h.py` 1,000 fresh deals, seed 1, against today's Belt robots | 0.97 / 0.34 / 0.77 to 1.08 / **0.24** / 0.81 (lead -0.103, se 0.036; declarer +0.108, se 0.056, as a better lead leaves declarer harder positions); h2h **+0.81 IMPs** a board (t 5.9), +0.16 tricks, better 164, worse 72 | on (owner, Dec 23) |
| 2026-12-23 | `SAMPLED_LEAD_CARDS` 12: leads at tricks 2-3 (dummy down) go to the sampled search instead of the habit "cash a sure winner", which cost the leading side 0.30 tricks a board in the trace | `belt_play_check.py` 200 boards (with `OPENING_LEAD_NO_CASH` on), then `research/belt_play_h2h.py` 1,000 fresh deals, seed 1, against today's Belt robots | 1.08 / 0.24 / 0.81 to 0.97 / 0.24 / 0.78 (declarer -0.108, se 0.086); h2h **+1.19 IMPs** a board (t 5.9), +0.20 tricks; a board takes about twice as long (4.5 to 9.5 s, p95 32 s) | not kept (owner, Dec 23) |
| 2026-12-23 | Belt card play, mistakes added up: v0.1.19-alpha (`OPENING_LEAD_NO_CASH` on, the new double dummy solver), `research/data/belt_lines.jsonl` | the same 200 boards (195 played, 73 s on 4 cores), `belt_play_check.py`, robots 821fd68449df, paired on 195 (93 played differently) | **1.08 / 0.24 / 0.81**; change +0.108 (se 0.056), -0.103 (se 0.036), +0.041 (se 0.063), the lead fix's own figures | baseline |

Data: `/mnt/project-files/dec21-combined/review-fixes/`; the Dec 23 trace and head to heads `/mnt/project-files/belt-play-trace/`.

### Second highest, belted

Its robots under second highest's tricks with Belt's forced double, measured by `research/belt_h2h.py --game second_highest_belt` on second-highest-solved tricks.

| date | change | measured | result | status |
|---|---|---|---|---|
| 2026-12-23 | `BELTED_OWN_SYSTEM`: Belt's system counting judgement points (Belt-point thresholds through `BELTED_EQUIVALENT`, its own trick estimate), against GIB with the forced double | 2,000 fresh deals, seed 21, both seatings (an untuned 80-board trial on seed 98: +2.7 IMPs) | **+0.8 IMPs** a board (t 4.1), +41 points (t 3.1); better 902, worse 708. Contracts down 466 of 1,238 (old 914 of 1,974), above Belt game 234 (old 834), redoubled 97 (old 9) | on (owner, Dec 23) |

## Adding a row

1. Put the change behind a switch in `ai.py` or `gib.py`.
2. Measure it head to head: `python research/card_play_h2h.py SWITCH` for card
   play, `python research/gib_h2h.py SWITCH` for bidding (a defence rule, or
   one that plays for both sides, one side at a time if the net is unclear).
3. Write it up where it belongs (CHALLENGE.md or BIDDING.md), then add the row
   here with its date and status. A change that was measured and left off gets
   a row too.
4. After a change that's kept, rerun `python research/challenge_losses.py` and
   add a line to "Where the robots stand".
