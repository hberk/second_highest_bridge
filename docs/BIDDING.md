# Bidding and hand evaluation

The robots' bidding: GIB (the default), the previous fitted system that still answers contested auctions, and the research behind every constant. **Read the two-metrics warning and the noise floor before tuning anything.**

Moved verbatim from `CLAUDE.md` on 2026-10-13, so it is read when the work needs it instead of loading into every session. [CLAUDE.md](../CLAUDE.md) keeps the guardrails and links here.

## GIB 2/1 (`gib.py`), the default

**`gib.py`** — **the robots' bidding system: GIB 2/1 game force**, from BBO's
[GIB system notes](https://www.bridgebase.com/doc/gib_system_notes.php), adopted
in full at the user's request because it is the system players know. 5-card
majors, 15-17 1NT, 20-21 2NT, strong 2♣, weak twos, 2/1 game forcing, 1NT
forcing, Jacoby 2NT, splinters, inverted minors, Soloway jump shifts, two-way
game tries, Reverse Drury, new minor and fourth suit forcing; Stayman, Jacoby and
Texas transfers, Smolen, minor-suit Stayman, minor transfers, shortness bids, Gerber and
quantitative 4NT over notrump; RKCB 0314 with queen and king asks, DOPI;
negative (through 3♠), support (through 2♥), responsive and takeout (through
4♥) doubles, weak jump overcalls, 1NT overcall, Michaels, Unusual 2NT,
unusual-vs-unusual and the defense to Michaels (bridgebum, below), leaping minors over weak twos, Cappelletti, Lebensohl,
Jordan 2NT. `ai.ai_bid_explained` asks `gib.gib_bid` first; it returns None only
for contested auctions the notes leave to judgment, where `ai.py`'s previous
logic answers. `frontend/src/lib/engine/gib.ts` is its line-for-line port.
- **Defense to their two-suiter** (`MICHAELS_DEFENSE`, `UNUSUAL_DEFENSE`, from
  2026-11-28). Sources: bridgebum's
  [Defense to Michaels](https://www.bridgebum.com/defense_to_michaels.php) and
  [Unusual vs. Unusual](https://www.bridgebum.com/unusual_vs_unusual.php), at the
  user's request. Over 1x (2x Michaels) or 1x (2NT), straight over the opening:
  the **double shows values** (10+ judgement points) and interest in penalizing
  one of their suits, never a negative double (over a major it denies three-card
  support and needs four in a suit they may hold); the cuebid of their **higher**
  known suit (the only one after Michaels over a major) is a limit raise or
  better; of the **lower** one, five of the fourth suit (forcing over Michaels,
  game forcing over 2NT, 12+); raises and new suits at 6-9 HCP are natural and
  not forcing; four of our major is pre-emptive (4+ trumps, under 12 HCP). The
  pages say nothing about later rounds, so ours: after the double and their
  runout opener doubles it with four, rebids six of its own, else passes;
  responder, when that comes round, doubles with four (three and 12+ HCP) or
  bids a five-card suit; the double then stands. Before, `_negative_double`
  read the Michaels cuebid as natural, so P 1♠ (2♠) X was alerted "Negative: 4+
  ♥" -- the suit the cuebid showed -- and a good hand with no fit passed or bid
  3NT on a stopper in our own suit. Measured in ROBOT_PROGRESS (11-28).
  Opener answers the cuebids (`_unusual_cue_reply`); the two-level forcing rule
  (`_opener_over_forcing_response`) stands aside over their two-suiter, since it
  read 1♥ (2♥) 2♠ as spades and bid 4♠ doubled (the 2026-11-30 combined check).
  After the **lower** cuebid over Michaels of our minor (1♣ (2♣) 2♥: 5+ ♦),
  opener raises the fourth minor with three, forcing; responder with four of
  our minor bids four of it, the **double fit**, and opener bids five of the
  longer fit on 14+ judgement points, else passes 4♣ with five clubs or
  corrects to 4♦ (`DOUBLE_FIT_CUE`, `DOUBLE_FIT_GAME_JUDGE`; the user's design
  from the PR #77 review, 2026-11-30: double fits bid game more readily).
  Before, opener's 3NT became 3♦ "To play" (`_fit_over_notrump`) and responder
  raised it to 4♦ with the 9-card club fit unseen. After the **limit** cuebid
  and their bid below three of our suit, opener passes a minimum and competes
  from 12 judgement points (`CUE_RAISE_MIN_PASS`, `CUE_RAISE_COMPETE`);
  responder then doubles with four of their suit, else competes at the three
  level. Measured in ROBOT_PROGRESS (11-30).
- **Responder's one-level new suit is forcing over their overcall or double**
  (`ONE_LEVEL_FORCING`, `ONE_LEVEL_RESPONDER`, from 2026-11-30): 1x (y) 1r (P)
  or 1x (X) 1r (P) with an unpassed responder, opener must bid (a raise on four,
  a one-level major, notrump with their suit stopped, a minor raise, a six-card
  rebid, a lower new suit, else its own suit). If fourth hand bids over 1r it is
  not forcing. While they pass, our later calls are the uncontested ones. The
  user's board: 1♣ (1♦) 1♥ (P) P on ♠8732 ♥4 ♦AK6 ♣KJ952 missed the 4-4 spades.
- **Measured against the previous system and adopted anyway, by choice.** Over
  400 deals x 4 dealers, head to head: **-6.6 per board, t = -2.99**. Self-play
  declaring-side +33.3 against +65.5; contracts made 45% against 67%; 32%
  notrump, 38% game or higher and 8 slams, against 0%, 5% and 0; passed out 11
  boards in 1,600 against 126; auction loss against par 174.6 against 145.6.
  It loses for the reasons recorded below -- game and notrump are rarely right
  in this variant -- and the user chose familiarity over score. **Do not "fix"
  GIB toward the measured system.** The previous system is intact behind
  `ai.USE_GIB = False` (`settingsAi.useGib` in the port) for comparisons.
- `gib.ILLEGAL` records any call a branch produced that was not legal; the
  guard in `gib_bid` substitutes a legal one, and `tests/test_gib.py` asserts
  the list stays empty over 600 auctions.
- Alerts quote **HCP** ("15-17 HCP") where GIB does, and "points" (the guide
  count) only where the branch enforces it. An artificial call's alert says
  "Artificial" and is exempt from naming its own suit; `_name_the_suit`
  appends the suit to any other suit bid's alert, so the text still depends on
  the call alone.
- **Where GIB hands off** (surveyed 2026-10-14, rerun 2026-10-26 at 16.2% and
  2026-11-24 on v0.1.9-alpha at **14.5% of calls, on 49% of boards**; the
  first run below, 4,000 random boards, all four seats robots): **14.9% of
  calls, on 48% of boards**, are made by `ai.py`'s
  fallback. 97% of those are second-round-or-later calls in contested
  auctions -- opener's 2nd (22%), responder's 2nd (22%), opener's 3rd+ (17%),
  overcaller's 2nd (14%) -- where the fallback passes 63-96% of the time and
  **never doubles**. First calls are covered; the one deliberate exception is
  advancing a takeout double. Each fix below came from this survey; the
  open candidates are listed in [ROADMAP.md](ROADMAP.md). Tools:
  `research/gib_handoffs.py` (the survey) and `research/gib_h2h.py` (head to
  head for a new branch).
- **Passes with no meaning** (the gap analysis, 2026-11-04, on v0.1.0-alpha;
  [reports/2026-11-04-gap-analysis.md](../reports/2026-11-04-gap-analysis.md)).
  Every contested robot Pass was tagged with the line that returned it: 70%
  come from an explicit GIB rule, 26% from the fallback, 4% from
  `continuation`'s catch-all. On hands with values the natural alternatives
  (X, own suit, raise, NT) mostly lose on fresh deals, so most passes are
  right. Two had no meaning and are now answered:
  - **The doubler answers a responsive double** (`RESPONSIVE_ANSWER`,
    `_answer_responsive`): (1x) X (2x) X (P) bids the better of the two
    unbid suits partner showed, at its cheapest level; `doubler_guard` lets
    it through like an answer to a cuebid. +0.07 and +0.04 a board.
    That answer is not the 18+ double-then-suit (`DOUBLER_SUIT_NOT_ANSWER`,
    the user's deal, 2026-11-05: 1♦ P 1♥ X 2♥ X P 2♠ P 4♠ on an 8-count,
    read as 18+ opposite): flat, -0.01, +0.02, -0.02. Instead the responsive
    doubler bids 4M itself on four of the answered major and 11+ HCP
    (`RESPONSIVE_GAME_HCP`, `_responsive_game`), even over their bid: +0.06,
    +0.00, +0.01 (15 auctions in 30,000 deals; 12+ and 13+ fewer, also up).
    Only after a real responsive double (straight over their new suit) and
    never in their suit: the review of PR #66 found it bidding 4♥ over
    partner's 3♥ cuebid of 1♥ X 2♥ X P, and over partner's run from a
    penalty double of 1NT. Robots never bid those, so the measurement stands.
  - **Their artificial bid shows its shown suit** (`THEIR_SHOWN_SUITS` in
    `_their_suits`): over 1NT P 2♦, diamonds are not theirs, but only to a
    hand that can bid them at the three level, 6+ cards and 12+ HCP
    (`SHOWN_SUIT_LEN`, `SHOWN_SUIT_HCP`, the user's rule). Freed for every
    hand it lost -0.04 a board: 3♦ straight over the transfer went for 1,470.
    Partner reads it from the auction (`SHOWN_SUIT_PARTNER`, the PR #63
    review): when our side's first bid after their artificial bid is in its
    suit, that suit is ours for both of us, in `_their_suits` and in
    `ai._is_cuebid` (via `gib.our_suit_after_artificial`). Before, partner
    read our natural 3♦ as a cuebid and bid 4♠ "again over the cuebid" with
    no spades shown. No auction changed in 36,000 fresh boards.
- **Systems on over our 1NT overcall** (`Ctx.nt_overcall`): after (1x)-1NT,
  both partners play the 1NT opening's whole structure, every round, at the
  overcall's 15-18, while the opponents pass. Before, only advancer's first
  call was systems on: the overcaller then read a transfer as natural and
  passed it, in (1D)-1NT-(P)-2D in their own suit.
- **Smolen over 1NT and 2NT** (`_smolen_shape`, `_smolen`; the user,
  2026-11-01). With exactly 5-4 in the majors and game values, responder bids
  Stayman instead of transferring. Over 2♦ (3♦ over 2NT or 2♣-2♦-2NT), it jumps
  in the *four*-card major: 3♥ shows 5♠ and 4♥, 3♠ 5♥ and 4♠, game forcing.
  Opener bids four of the five-card major with three of it, so the notrump
  hand declares, else 3NT. `shown_suit` reads the jump as the five-card suit,
  so a later 4NT is keycard in it. Invitational 5-4 hands still transfer, 5-5
  transfers to spades, and a six-card major transfers or uses Texas. The same
  change fixed opener reading any 3♥/3♠ after Stayman as an invitation: only
  a raise of opener's major is one.
  Measured (`research/gib_h2h.py SMOLEN`, `gib_fresh_h2h.py` seed 14M): the
  library +0.02 a board, t = +0.82, 6 auctions changed; 10,000 fresh deals
  -0.01, t = -1.55, 22 of 80,000 auctions. The two big losses are Stayman
  auctions they overcall, 1NT-2♣-(2♦): opener passes with four hearts and
  responder passes out their 3♦ on a game force, where the old transfer drew
  a double instead. That gap is older than Smolen; the next entry fixes it.
- **Stayman when they overcall it** (`STAYMAN_CONTESTED`,
  `_stayman_contested`; the user, 2026-11-02). After 1NT-2♣ or 2NT-3♣ and
  their bid (over Stayman or over the answer), opener still shows a
  four-card major it can bid at Stayman's answer level, hearts first, else
  passes. Responder raises a shown major as uncontested (game on
  `GAME_MAJOR`, else an invitation), and with game values bids Smolen over a
  2♦ answer or a five-card major at the three level, game forcing; opener
  raises it with three, else 3NT. Otherwise responder passes: no 3NT and no
  2NT invitation over their bid. Before, `_nt_interference` passed every one
  of these hands. The championship archive (ContractBridge/pbn-files, 76
  such auctions) mostly agrees on opener: with a four-card major over 2♦ it
  bid it 7 times in 14, and with four spades over 2♥ it bid 2♠ 9 in 11. Fresh deals, seeds 14M and 15M, 10,000
  each: with responder's 3NT and 2NT too +0.00 (t = +0.10) and +0.04
  (t = +1.52); without 3NT +0.02 and +0.05; **without either, as kept,
  +0.02 (t = +1.58, 21 auctions) and +0.07 (t = +3.24, 31 auctions)**. The
  library's 1,600 auctions don't reach it.
  ...and game or a penalty over their bid (the user, 2026-11-02, after review
  found 2NT P 3♣ (3♦) passed out with 31 HCP; `_stayman_no_fit`). A 2NT
  opener with no major to show bids 3NT with a stopper in their suit
  (`STAYMAN_OPENER_3NT`), so its pass denies one. Opener with four of their
  suit and a stopper doubles for penalty, and so does an invitational
  responder (`STAYMAN_PENALTY_X`). Responder's game force with no major fit
  doubles with four of their suit, else bids 3NT with a stopper
  (`STAYMAN_RESPONDER_3NT`), else passes (`STAYMAN_NO_STOP = None`). A
  double stands unless they run from it. Fresh deals, seeds 14M and 15M,
  10,000 each, against all four off: **+0.04 (t = +2.09, 12 auctions) and
  +0.03 (t = +1.80, 17)**. The doubles carry it: 3NT without the penalty
  double -0.02, -0.01 (t = -2.40, -1.44); 3NT with no stopper anywhere
  (`'3NT'`) went down on every deal it changed, and the first version lost
  a 4♥ game by passing after they ran from opener's double. The 2NT
  opener's 3NT is too rare to measure (2 auctions in 20,000 deals: -250, 0).
- **Reopening double** (`_reopening`, `_answer_reopening`): after
  1x (y) P (P), with y a natural one- or two-level overcall, opener doubles on
  0-1 cards in their suit, or 2 with 15+ HCP (`REOPEN_DOUBLETON_HCP`); a
  six-card suit on less rebids instead, and 18+ doubles on any length. Before,
  opener with a singleton or void never doubled (36 of 116 reopening seats in
  the survey: 11 passes, 25 rebids). Responder passes for penalty with 4+ in
  their suit, two of the top five honours and 6+ HCP, else bids: a 4-card
  major, notrump with a stopper and 6+, partner's suit, the longest unbid suit.
  Head to head over the library: **+1.64 per board, t = +2.06, 28 of 1,600
  auctions changed** -- most of it responder answering at all, where the old
  18+ double was left in by accident (deal 7: 2S doubled made, now 3H scores).
  The penalty pass is kept **by choice**: without it measured +1.74
  (t = +2.36), a difference of one deal. That deal, 303, is worth knowing:
  South's QJ1065 of hearts behind declarer's suit is a textbook trap pass,
  yet E/W take 9 tricks in hearts -- under second-highest rules a trump stack
  of honours is not the penalty it is in ordinary bridge.
- **Back to opener's first suit** (`ai.OPENER_TWO_SUITS`,
  `_back_to_opening_suit`, `_new_suit_alert`; the user's board, 2026-11-12:
  P 1♦ (1♥) 1♠ (4♥) 5♣ passed out at -400 on ♠95 ♥5 ♦KQJT9 ♣AKQT8 opposite
  ♠AQJ432 ♥T7 ♦A85 ♣95). One of a suit is the longest suit
  (`gib.opening_suit`), so opener's new suit shows two suits, the first at
  least as long: alerted "Two suits: 5+ ♣, ♦ as long or longer." (it read
  "6+ ♣, rebidding the suit"). In `_rebid`, partner holding as many of the
  opened suit as of the new one bids the opened suit at the same level, when
  the new suit is the last bid and undoubled, unless its own six-card suit
  would be rebid anyway (1♥ 2♣ 2♠ P 3♦ P, seven spades: 4♠). Seeds 7M-9M,
  10,000 each: see ROBOT_PROGRESS. Over their double it cost 0.07 a board
  (the robots' takeout double runs into a penalty double; opener raised one
  preference to a doubled 4♥), so a doubled new suit is left alone.
- **Back to partner's first suit** (`gib.BACK_TO_FIRST`, `_back_to_first_suit`;
  the user's board, 2026-11-21: (2♠) 3♥ (4♠) P (P) 5♦ (X) passed out at -500
  on ♠9 ♥9873 ♦A ♣KQ98743). `_advance` read only partner's first call, so
  a second suit was never seen. Partner opened one of a suit or overcalled
  (3 level or lower), then bid a new suit, and I have not bid: the first
  suit at the same level when it is the bigger fit (`_prefers_first`), also
  over their double. Never a level higher. Robots never bid a second suit
  there, so it plays only opposite a human (0 changes in 40,000 boards).
- **5-2 over 4-3** (`gib.FIVE_TWO_PREFERENCE`, `_prefers_first`,
  `ai._prefers_opened`; the user's board, 2026-11-21: P 1♥ P 1♠ P 2♦ passed
  out on ♠QJ976 ♥K8 ♦AJT ♣542, 2♦ three tricks, 2♥ five). A first suit
  that promised five (a major opening, any overcall) against a second that
  promised four: a doubleton or more one short of the second goes back to
  the first. Seeds 7M-9M, 3,000 each: +0.08, +0.14, +0.10 (ROBOT_PROGRESS).
- **Preference to 2M over 2NT** (`gib.PREFER_OVER_2NT`, `PREFER_CONTINUE`;
  the user's board, 2026-11-22: 1♥ 1♠ 2♦ 2NT down one on ♠K9652 ♥Q4 ♦KT5
  ♣K42). After 1M 1y 2m, an invitational responder with a doubleton in
  opener's major, no six-card suit and no fit for the minor bids 2M, not
  2NT; opener passes it (`PREFER_CONTINUE = None`: an 18-point opener's try
  over the preference reached no game). Seeds 7M-9M, 30,000 each: +0.01,
  +0.02, +0.01 (ROBOT_PROGRESS).
- **Preference after a negative double** (`NEG_PREFERENCE`,
  `_negative_doubler_preference`, `_preference_stands`; the user's board,
  2026-11-09: P 1♦ (1♠) X (P) 2♣ passed out on ♠AQ875 ♥9432 ♦AK4 ♣J).
  After 1x (y) X (P) 2z (P), z a suit the double didn't ask for, the doubler
  with at least as many x as z (two or more, under four z, no six-card suit
  of its own) bids 2x, and opener passes it: the fallback read only
  partner's last suit, and read 2x as a raise (1♠ (2♣) X (P) 2♦ (P) 2♠ (P)
  4♠ doubled, -600). Seeds 7M-9M, 10,000 each: see ROBOT_PROGRESS.
  With values the doubler raises the longest fit instead (`NEG_FIT_INVITE_HCP
  = 11`, `_negative_doubler_fit`, `_answer_fit_invite`; the user's call after
  the review of PR #66): opener's 1x then 2z shows five of a major x (four of
  a minor) and four of z, so with 11+ and an eight-card fit the doubler bids
  3 of it (x on a tie), game on 15+ in a major (`NEG_FIT_GAME_HCP`). Opener
  accepts a major on 14+ (`NEG_FIT_ACCEPT_HCP`) and never bids five of a minor
  (`NEG_FIT_ACCEPT_MINOR_HCP = None`: 5 boards, all worse). An 18+ opener over
  a preference to a major bids 4 with six, else invites with 3x, which the
  doubler takes to game on 8+ (`NEG_OPENER_GAME_HCP`, `NEG_OPENER_ACCEPT_HCP`;
  in a minor it lost, 0 of 4). **+0.01, +0.02 (t 2.14), +0.01** a board.
  Notrump instead (3NT on 15+, 2NT on 11-14, with their suit stopped) lost
  -0.03, +0.02, -0.05: in this game notrump takes fewer tricks than the fit
  (deal 1953, seed 9M: 3NT 7 tricks, diamonds 10). `/mnt/project-files/neg-fit/`.
- **Opener after they bid over partner's negative double**
  (`_negative_double_competed`, `_answer_extras_double`): `1x (1y) X (2y) ?`.
  The fallback read partner as having **passed** ("Partner has passed; not
  enough to bid again alone") and bid the promised fit **0 times in 27**
  survey hands that held it. Now: four in a suit the double promised bids
  it, cheapest with a minimum, a jump with 15+ (`NEG_COMPETED_JUMP_HCP`),
  game in a major with 18+; else a six-card suit rebids; else 17+ doubles
  for extra values, **only over a two-level bid**; else pass. Responder
  passes opener's double for penalty with four of their suit and two of the
  top five honours, else bids. Head to head: **+0.40 per board, t = +1.58,
  18 of 1,600 auctions changed** -- positive, below detection, because the
  auction is rare. The first version doubled at any level and measured
  +0.09: on deal 334 opener doubled 3S, responder had no answer below the
  four level, and 3S doubled made.
- **A free bid over partner's pre-empt** (`PROMISE_PREEMPT`; the user's
  training deal 315, 2026-11-01: 3♣ (3♠) 4♥ with ♠KT ♥AK7653 ♦K853 ♣T, down
  two doubled opposite a void). The free bid placed the contract with
  partner's promise as an opening (`PROMISE_OPENED`), so 6.98 tricks of
  hearts plus 3.16 reached game. A pre-empt is 6-10 points, mostly in its own
  suit: it is now valued as a raise (2.06), so game on my own takes a good seventh
  heart or more. The hand's 12 judgement points were not inflated; the
  promise was. 10,000 fresh deals (`research/gib_fresh_h2h.py`, seed 7M):
  **+0.26 a board, t = +3.46, 247 auctions changed** (115 better, 84 worse);
  1.0 measured +0.26 (t = +3.12), 0.0 +0.23 (t = +2.61).
- **Rebidding my own suit opposite partner's pre-empt** (`REBID_PROMISE_PREEMPT
  = 1.0`; the user's board, 2026-11-21: P 2♦ (2♥) 2♠ (3♦) P (3♥) 4♠ on ♠KQJT743
  ♥Q ♦2 ♣8652, -400; double dummy spades take 6, their hearts 10). The free bid
  already valued the weak two at `PROMISE_PREEMPT`, but the rebid read it as a
  one-level response (2.89), lifting 7.62 to 10.51, game. Now 1.0: Pass here.
  Fresh deals, 3 x 10,000 (~35 auctions each): 1.0 -0.03/+0.04/+0.00 a board,
  2.06 -0.01/+0.01/+0.01, 0.0 as 1.0. Neutral, kept as the more conservative
  call (the user's pick); `/mnt/project-files/weak-two-rebid/`.
- **A 2♣ rebid shows six clubs** (2026-11-04, the user's board 53: 1♣ P 1NT
  P 2♣ alerted "4+ ♣"; "a rebid of 2♣ should show 6, only 5 in very unusual
  circumstances"). After 1♣-1y or 1♣-1NT, 2♣ was the fallback on four or five
  (51% of 165 such rebids in 12,000 robot auctions held five). Now
  (`CLUB_REBID_LEN`) five clubs rebid 2♣ only with a singleton or void, or on
  15-18 HCP with no other bid; other five-club hands rebid 1NT (11-14, its
  alert after 1♣ drops "balanced") or pass 1NT. The alert reads "5+ ♣,
  usually 6." Fresh deals, seeds 7M/8M/9M, 1,000 each: -0.04, +0.02, -0.07
  (6, 14, 6 auctions); keeping only 5-4 minors with shortness cost -0.04,
  -0.24, -0.07 (singleton hands went down in 1NT where 2♣ made nine)
  (`/mnt/project-files/club-rebid/REPORT.md`).
- **A raise beside the support double shows four** (2026-11-04, the user's
  board 1♦ P 1♥ (1♠) 2♥ on ♥KJT3, alerted "3+ ♥, competitive."). Opener
  doubles with exactly three of responder's suit when the overcall is 2♥ or
  lower, so opener's raise there shows 4+; `gib.support_x_raise` gives every
  branch that bids it, the fallback included, the alert "4+ ♥ support."
  (`SUPPORT_X_RAISE_ALERT`). Alert only: 0 of 3,000 fresh auctions changed
  (seed 14M), and 52 such raises in 6,000 robot auctions all held four.
- **Free bids after they bid again** (2026-10-31, the user's board
  P 1♣ P 1♦ (1♥) X (2♥) 3♦ on ♦K972, down in a seven-card fit). Two branches
  matched only our side's calls and bid as if RHO had passed:
  - `_after_support_double`: once RHO bids over the support double, responder
    rebids the suit only with `SUPPORT_X_FREE = 5` cards, an eight-card fit,
    else passes. In the championship records responders with exactly four
    never rebid it there (20 passed); the robots did 19 of 19. Fresh deals
    (seed 12M, 10,000): **+0.05 per board, t = +1.93**, 82 auctions changed;
    six cards measured -0.02. Unopposed, the invitational jump to three
    needs `SUPPORT_X_INVITE = 5` too (2026-11-09, the user's board P P 1♣ P
    1♠ (2♥) X P 3♠ on ♠QJ95 ♥98 ♦AKJ6 ♣T84, a seven-card fit): four bid
    two. Seed 23M, 10,000: **+0.08 per board, t = +2.52**, 44 changed.
    Unopposed, the two-level call is alerted "Minimum, or invitational with
    four" (the review of PR #66: "Minimum" was untrue of the 10-12 hands).
  - `_advance` after partner's two-suiter (Michaels, unusual 2NT): once RHO
    bids, advancer is not forced to choose; it bids a shown suit only to the
    level of the fit (five opposite), else passes (`TWO_SUITER_FREE`). Seed
    13M, 10,000: **+0.09 per board, t = +1.10**, 280 auctions changed.
  - Found by `/mnt/project-files/opp-blind/audit.py`: every robot call where
    RHO just bid is replayed with that bid turned into a pass, and a call
    whose alert and strain stay the same, only higher, is flagged. The other
    families held up: LoTT raises, six-card rebids and opener's sign-off
    after a cuebid raise (passing a minimum there measured -0.04, t = -0.36,
    and was dropped).
  - `after_my_ask`: the keycard asker placed the contract from partner's
    answer even after RHO bid over it (a human's 7♦ over 5♦, then 6♠, caught
    by the illegal-call guard). Now, when RHO bids over a keycard answer,
    the asker bids the small slam if at most one keycard is missing and six
    of the suit is still biddable, else doubles (the user's call, 2026-10-31:
    passing every such board to the general branches doubled 5♦ on
    1♥ 2NT 4♥ 4NT 5♣ (5♦) with all keycards held). Any other answer with
    their bid over it goes to the general branches.
- **Opener after they overcall the response** (`_rebid_over_their_overcall`):
  `1x (P) 1y (2z) ?`. The fallback raised every four-card fit to the two
  level, 12 HCP or 18, and passed 18-19 balanced. Now: four-card support
  raises cheapest with 12-14, jumps with 15+, bids game in a major with 18+;
  else 2NT on 18-19 balanced with their suit stopped (`REBID_2NT`); else a
  six-card suit rebids, jumping with 15+; else a new four-card suit at the
  two level with 16+ (`REBID_NEW_SUIT_HCP`); else pass. Exactly three is
  still the support double. Head to head: **-0.07 per board, t = -1.22, 4 of
  1,600 auctions changed** -- the library barely reaches this auction. The
  changed boards show the variant's usual cost of showing strength (deal
  234: 4S with 18 failed where 2S made; deal 228: 2NT went down where 2S
  made). **Kept by the user's choice**, as GIB-standard bidding.
  - **The splinter in their suit** (`COMPETED_SPLINTER`,
    `COMPETED_SPLINTER_MIN = 19`, `_answer_competed_splinter`; the user's call,
    2026-10-20): with four of partner's major and 0-1 of their suit, and HCP
    plus dummy points for the shortness (void 5, singleton 3) of 19+, opener
    jumps to 4z, game forcing; responder bids 4M. Only below game in the
    major (no 4♠ over 1♥ (2♠)). Deal 329, 1♣ (P) 1♥ (2♦) with ♠K752 ♥Q753
    ♦— ♣AKQ63, used to raise to 2♥ and defend 3♦ where 7♥ makes; now 4♦-4♥,
    13 tricks. Head to head (`research/gib_h2h.py COMPETED_SPLINTER`): **+0.19
    per board, t = +1.00, 2 of 1,600 auctions changed** (329 +610; 234 the
    same 4♠ via 4♥). No slam follow-up yet: responder always signs off.
- **Game over a three-level jump overcall** (`JUMP_OVERCALL_GAME`, in
  `_respond_over_interference`; the user's call, 2026-10-20): 1M (3x) with
  3+ support and 11+ HCP bids 4M. Before, the cuebid (4x) was above the
  three-level limit, 3M needed 6-9, and these hands passed or made a
  negative double. Deal 346: ♠AK96 ♥K ♦QJ10432 ♣J6 passed 1♠ (3♥); 4♠
  makes 13. Head to head: **+0.76 per board, t = +1.93, 9 of 1,600 auctions
  changed** (wins 346, 88, 386; loss 202). At 10+ it measured +0.53
  (t = +1.29, 14 changed): deals 1 and 381 went down in game with exactly
  10. 11 was chosen by the user knowing it drops those two -- a threshold
  read off a handful of deals, so treat it as below the noise floor.
- **After our two-suited overcall** (Unusual 2NT, Michaels; the user's call,
  2026-10-20). Two faults, two switches:
  - `TWO_SUITER_GAME` (`_advance`): advancer with 3+ in one of partner's
    suits and game values (`judge` + `TWO_SUITED_MIN` >= `GAME`) bids game
    in it. Before, advancer always took the cheapest preference: deal 163,
    (1♦) 2NT (P) with five clubs and a 10-card fit bid 3♣, and N/S defended
    4♦ where 7♣ makes; now 5♣, 13 tricks.
  - `TWO_SUITER_FIT_GAME` / `_MAJOR` (`_advance`, the user's call,
    2026-11-20): `TWO_SUITER_GAME` counts partner as a flat 8 and this hand
    by its high cards, so a 10-card fit and shortness counted for nothing:
    board 12, (1♦) 2NT (P) on ♠Q2 ♥2 ♦QT974 ♣KQJ96 (16 + 8 = 24) bid 3♣
    where 7♣ makes. With 4+ trumps advancer now counts judgement points + 3
    for each trump past three + 3 for a side singleton (5 for a void), and
    bids game at 21 in a minor, 15 in a major. Board 12 is 25. Filtered fresh
    deals, head to head: +1.7 to +3.6 a filtered board (`ROBOT_PROGRESS.md`).
  - `TWO_SUITER_ALONE` (`gib_bid`, the user's call, 2026-11-22): partner
    has only passed and they outbid us. With 6-5 or better in the two suits
    the two-suiter bids the longer (the higher on a tie) cheapest, at most
    3 of a major or 4 of a minor: (1♥) 2♥ (3♥) P (P) 4♣ on ♠AJ632 ♥T ♦-
    ♣AQT8653, "6+ ♣, extra shape". Before, `ai._rebid_alone` read 2♥ as
    hearts and passed. Advancer passes the rebid ("Partner's rebid
    stands"), or with `TWO_SUITER_ALONE_FIT` bids game in either suit on
    the `TWO_SUITER_FIT_GAME` count. +0.6 a filtered board (ROBOT_PROGRESS).
  - `TWO_SUITER_BLAST` (`_advance`, the user's call, 2026-11-13): with six
    or more of a major partner showed, advancer bids 4M at once, whatever
    the strength: (1♣) 2♣ (2♠) on ♠- ♥KQJ963 ♦AJT73 ♣65 bid 3♥ (no game
    values), and 4♥ made. Measured on deals filtered for the hand, +3.9 a
    filtered board on three seeds (`ROBOT_PROGRESS.md`). The 4M alert for
    both rules reads "game values or a long fit", since an alert depends only
    on the auction. Michaels on 7 HCP with both majors (`TWO_SUITED_MIN` is
    8) measured as noise and stays out.
  - `TWO_SUITER_READ` (`continuation`, `_our_two_suiter`,
    `_two_suiter_lengths`): the later rounds read the overcall as 8+ HCP and
    5-5 in its suits, and advancer's suit bids as a preference (3) or a suit
    of their own (5). Before, they read our 2NT as a 20-21 opening and the
    next bids as Stayman and transfers, so neither hand saw the fit.
  - Head to head: **+0.23 per board, t = +1.43, 3 of 1,600 auctions changed**
    (all deal 163). `TWO_SUITER_READ` alone scores +0.00: on 163 the minor-fit
    branch still prefers 3NT below 29 combined. 36 library auctions have a
    two-suited overcall at all.
- **Their contract is not our game reached** (`THEIR_CONTRACT_DOUBLE`,
  `_over_their_contract`, in `continuation`; the user's call, 2026-10-20).
  `continuation` passed "Game reached" whenever the bidding stood at 3NT or
  the four level, without asking whose bid it was: when they outbid our game
  or bid 3NT themselves, the robots passed it as if it were ours, and nobody
  ever doubled (24 library auctions, 8 deals). Now, when they hold the
  contract, double for penalty if our side has shown game values (bid game,
  a game-forcing auction, or `judge` + partner's minimum >= `GAME`); else
  pass, "Their contract; nothing more to show." Head to head: **+2.99 per
  board, t = +3.48, 20 of 1,600 auctions changed**, 18 better: deal 118 4♠
  doubled four down (+1100), 109, 125, 224, 110, 235. The loss is deal 328
  (-170 twice), where their 4♥ makes. Deal 67 still passes 3NT that goes
  down five: opener's 2NT rebid is not credited as 18-19, so E/W never see
  game values.
- **Our natural overcall is not an opening** (`OVERCALL_READ`,
  `_their_opening_suit`, `_our_two_level_overcall`; with `VALUES_AT_FOUR`;
  the user's call, 2026-10-20). `continuation` read our first call with an
  opening's meaning: (1♦) 2♣ as a strong 2♣ and game forcing, 2♦/2♥/2♠ as a
  weak two, and a one-level overcall's later bids with 2/1 game-force rules.
  Deal 67 (corrected: E/W's 2NT there answers the negative double, it is not
  18-19): South, 10 HCP, overcalled 2♣ and then bid 3NT over their 2NT, six
  down; now it passes. Now, after their one-level suit opening, the
  opening's forcing rules don't apply to us, and a natural non-jump
  two-level overcall reads as 5+ cards and 10+ HCP (`OVERCALL_2`), with
  advancer's suit bids as support (3) or a suit of their own (5) -- the
  two-suiter's reading with one suit. Over 1NT nothing changes (2♣ there is
  artificial).
  - **...in the pass-out seat too** (`BALANCE_READ`, `_overcall_over`,
    2026-10-30). The reader only knew an overcall straight over the opening,
    so after `BALANCE` arrived, 1♦ P P 2♣ read as a strong 2♣ again: on the
    user's deal North, a passed hand with 10 HCP, bid 3NT after 1♦ P P 2♣ X
    3♣ P P 3♦. A balancing overcall (and two-suiter) now reads like a direct
    one, its floor 4 HCP lower (`OVERCALL_2` less `BALANCE_DISCOUNT`, the 6
    the alert shows). Three sets of 3,000 fresh deals: +0.01, +0.22, +0.05 a
    board (t = +0.45, +2.89, +1.53), 27 auctions changed, 21 better.
    Requiring 8+ for the balancing two-level overcall lost -0.12, -0.27,
    -0.21 (t = -1.9 to -2.8); partner reading it as 8+ changed nothing.
  - **A natural 2♣ overcall is clubs everywhere** (`NATURAL_2C`, `Ctx.natural`,
    2026-10-30). `shown_suit` still read our first 2♣ as a strong 2♣ (no
    suit, 2♦ a waiting reply, 2♣-2♦-2NT a 22-24 notrump with Stayman after
    it), so partner's 2♣ overcall was forcing (`_forcing`) and its clubs
    never counted for `agreed_trump`, keycard asks or the LoTT. Over 1♦/1♥/1♠,
    direct or balancing, it is natural now; over 1♣ it stays Michaels, and
    our 2♣ opening is untouched. `_owns` still reads the overcall as GIB's,
    so `continuation` keeps those auctions. Three sets of 3,000 fresh deals:
    +0.11, +0.26, +0.14 a board (t = +1.50, +2.03, +2.05), 176 auctions
    changed, 80 better and 46 worse. Handing the auction to `ai_bid` as well
    (`_owns` natural too) measured -0.20, +0.06, +0.47, 484 changed: it
    competes far higher (up to 7♣).
  - **Fourth seat over 1x-P-1NT bids** (`OVER_NT_RESPONSE = 'x'`,
    `_over_nt_response`; the user's challenge deal 206, 2026-11-10: 1♠ P 1NT
    and East passed ♠T ♥AKJ83 ♦A6 ♣A8654). `_defend` passed with "No
    action." whenever their last bid was notrump, a rule meant for a 1NT
    opening that also caught a 1NT response. Now, with partner passed: a
    natural 5+ suit at the two level on 12-17 HCP, else a takeout double
    (short in theirs and three of every other suit, both majors over a
    minor, or 18+). Experts in the championship archive act here with
    natural bids and doubles (over 1♠-1NT: X 51, 2♣ 48, 2♥ 43, 2♦ 35 of
    1,293) and almost never with 2NT or the cuebid (1 and 3).
    And **with a stopper and no suit, the answer is 1NT**
    (`gib.TAKEOUT_1NT_ADVANCE`, the user's board 2026-11-21): 1♥ P P X P
    on ♠964 ♥J632 ♦K98 ♣A76 named the cheapest three-card suit, 1♠, and
    played 2♠ doubled for -300. Now (1x) X (P) 1NT is 6-10 HCP, a stopper
    and no four-card unbid suit (`TAKEOUT_1NT_ONLY_THREE`). The doubler
    counts judgement points against `NT_GAME`, as opposite our 1NT
    (`TAKEOUT_1NT_BY_JUDGE`): 3NT on 22+, 2NT on 18-21, and advancer
    accepts on 10+; by HCP (3NT 19+ or 20+) scored a hair lower. It is
    rare (90 auctions in 116,000 boards) and +0.01 a board overall; letting
    a four-card minor bid 1NT too measured -0.05 (ROBOT_PROGRESS, 11-21).
    **The jumps to 2NT and 3NT** (`gib.TAKEOUT_NT_ADVANCE`, 2026-11-21)
    had no meaning before. Over a direct double, a balanced hand with a
    stopper and no four-card unbid major bids 2NT on 11-15 HCP (invites)
    and 3NT on 16+, not the textbook 13+, because notrump games need
    `NT_GAME` between the hands here; the doubler raises 2NT on 15+ HCP
    and passes 3NT. It hardly ever comes up (about 1 board in 3,000) and
    is neutral: 6 seeds, 192,000 boards, -0.00 a board. Textbook ranges
    (2NT 11-12, 3NT 13+) scored the same; allowing it after a balancing
    double (`TAKEOUT_NT_BALANCING`) ten times as often and -0.01.
    And **the answer to a takeout double never names a suit they bid**
    (`ai.ADVANCE_NOT_THEIRS`, the user's rule): `_advance_double` left out
    only their last strain, so 1♠ P 1NT X P was answered 2♠ and doubled.
    Seeds 7M, 8M, 9M, 10,000 fresh deals each, against the old pass: natural
    only +0.07, +0.15, +0.13 (t = +2.33, +3.41, +3.55); natural, double and
    the answer rule **+0.02, +0.21, +0.22** (t = +0.30, +3.56, +3.07). The
    answer rule alone is noise (-0.08, +0.05, +0.08); its worst swing is
    1♦ P 1♥ P 2♥ X P, where long diamonds now answer 3♣ (-1470).
    `/mnt/project-files/east-over-1nt-response/REPORT.md`.
    The game answer follows the same rule (`ai.ADVANCE_GAME_NOT_THEIRS`, the
    review of PR #68, the user's call 2026-11-11): `_advance_game` left out
    only their last strain, so 2♥ P 3♦ X P with ♥AKQJ9 and 9+ points bid 4♥,
    opener's suit; it now answers 3♠. No robot auction changed on seeds 7M,
    8M, 9M (10,000 deals each): it only meets a human's double.
    `/mnt/project-files/advance-game-not-theirs/`.
  - **Opener no longer doubles for "extra values"** (`EXTRAS_DOUBLE = False`,
    finding 5 of the Fable review, the user's call 2026-11-12): 1♠ (2♣) P (3♣)
    with 18+ HCP doubled on points alone, and partner, answering as to an
    opening, left it in (deal 110, 3♣ doubled made, 670). Opener passes.
    Seeds 7M, 8M, 9M: +1.03, +1.03, +0.94 a board, t +8.99, +8.82, +7.91.
    `/mnt/project-files/extras-double/`.
  - **Bid the fit, not 3NT** (`FIT_OVER_3NT`, `_fit_over_notrump`, finding 4
    of the Fable review, the user's call 2026-11-12): where a rule is about to
    bid 3NT "To play" and the auction has shown an eight-card fit in a suit
    they haven't bid, bid the suit at the same level or one lower, never
    higher; the longest fit first, then a major. Seeds 7, 8, 9 (5,000 deals):
    -0.06, +0.25, +0.28 a board. The same for 2NT (`FIT_OVER_2NT`) was flat
    (-0.18, -0.05, +0.16) and stays off. `/mnt/project-files/fit-over-nt/`.
    Two guards from the Opus review of v0.1.5-alpha (`FIT_NT_GUARDS`): never
    inside our notrump system (1NT P 3NT became 2♣ "To play", answered as
    Stayman), and partner's New Minor Forcing shows no length (1♦ 1♥ 1NT 2♣
    3NT became 3♣, passed with seven hearts, -880). With them: +0.09, +0.29,
    +0.28 a board (t +1.0, +3.9, +4.1), 29, 16, 10 auctions worse instead of
    43, 21, 19. `/mnt/project-files/fit-over-nt-fix/`.
  - **The invitational minor raise promises four, and opener counts the
    shortness** (`MINOR_RAISE_FOUR`, `MINOR_RAISE_GAME` 21, the same deal
    again, 2026-11-28: 1♦ 1♥ 1♠ 3♦ now passed, 5♦ +420). Responder's 3m over
    1m 1y 1z/2z needs 4+ trumps ("4+ ♦, invitational."; with three, 2NT or
    preference) and is read as four, so a five-card opener knows of nine.
    Opener with a singleton or void outside partner's suit counts judgement
    points + 3 per trump past eight + 3 for a singleton / 5 for a void, and
    bids 5m on 21+, else passes; 3NT stays the accept with no shortness.
    Shortness counts only opposite four trumps: in a 5-3 fit the short hand
    is the long trump hand (the user). Seeds 7M-9M x 10,000: the raise alone
    +0.03, -0.01, +0.00 (62 better, 46 worse); with the 5m rule +0.03, +0.00,
    +0.00 (5m on one deal in 30,000, +450; at 18 also a -180). Bidding 5m
    instead of every MINOR_NO_3NT pass lost (-0.04, +0.02, -0.03; 28 better,
    56 worse). `/mnt/project-files/minor-game-accept/REPORT.md`.
  - **No 3NT on a minor fit with a short suit** (`MINOR_NO_3NT`,
    `_minor_not_notrump`, the user's deal 2026-11-12: 1♦ 1♥ 1♠ 3♦ 3NT on
    ♠KQJ9 ♥A94 ♦AQT85 ♣4 opposite ♠T ♥KQJ5 ♦KJ42 ♣Q972, -100). Where a rule
    is about to bid 3NT "To play", partner has shown a minor that makes eight,
    and I hold a singleton or void in a suit partner hasn't shown: pass
    partner's three of the minor when the auction isn't game forcing
    (`MINOR_NO_3NT_PASS`), else five of it. The 3NTs it replaces came from
    `continuation` (2♣ 2♦ 3♣, 2/1 auctions), `_cuebid_raise_reply`,
    `responder_rebid` and `opener_third` (none looked at stoppers). Seeds 7M,
    8M, 9M, 5,000 deals: five +0.15, +0.31, +0.37; four (partner then always
    passes) +0.22, +0.22, +0.28; pass +0.34, +0.27, +0.33 (but it passed 2♣
    2♦ 3♣ game forces); pass when not game forced +0.27, +0.29, +0.34 (t +3.8,
    +4.0, +4.2; 104 of 115 changed auctions better). A doubleton as short
    (`MINOR_SHORT = 2`): +0.27, +0.36, +0.23 with a third of 331 worse.
    `/mnt/project-files/minor-no-stopper/`.
  - **The cuebidder's five of partner's minor** (`CUE_MINOR_GAME` 17,
    `CUE_MINOR_GAME_SHORT`; the user's board 2026-12-01: 1♦ (2♣) P (2♦) P
    (3♣) P P with ♠Q ♥QT ♦KQJ874 ♣AKT6, 19 JP; 5♣ makes 12). After our
    minor overcall, my cuebid and partner's sign-off in the minor,
    `_cuebid_raise_reply` bid 3NT on 13+ and `_minor_not_notrump` turned it
    into a pass of 3m because of the singleton: the guard undid a game the
    hand had already judged opposite a minimum. Now 17+ JP with a singleton
    or void bids 5m; without one 3NT stays. Seeds 7M-9M x 2,000: +0.01, 0.00,
    +0.01, 3 auctions in 24,000 boards. 5m on every game-going hand lost
    (13 JP: -0.39 on seed 9M; it replaced making 3NTs).
    `/mnt/project-files/cue-minor-game/`.
  - **The minor-suit game bar by fit length** (study, 2026-11-28; the
    user asked how 5♣/5♦ came to need 32). It was never measured on its own:
    `GAME` 32 came from the 2026-10-23 sweep, driven by 3NT. In constructive
    auctions the rules bid 3NT, not 5m, at `GAME` and `_minor_not_notrump`
    moves some to 5m; in `continuation` the fit bonus (`FIT_BASE` 10) makes
    the bar 38, 35 and 32 on judgement points plus partner's minimum for a
    known 8-, 9- and 10-card fit. Double dummy (the 800 solved deals plus
    360 fresh sides with 24+ JP and a minor fit, `dd_study.txt`,
    `dd_extra_study.txt`): over 3m, 5m pays on a 9-card fit from about 27
    combined JP (24 with a side singleton or void), on 10+ from about 26, and
    on an 8-card fit not up to 33 (5m makes 33% at 30-33 JP). With a side
    singleton 5m beats 3NT on every fit length; without one 3NT beats 5m on
    8- and 9-card fits. Switches, all off: `GAME_MINOR_8/9/10` (raise a
    non-forcing stop in our minor to 5m at the bar), `GAME_MINOR_DOWN` (a 3NT
    or 5m "To play" below the bar becomes a partscore when not game forced),
    `GAME_MINOR_NT_FIT` (3NT becomes 5m on a long known fit). Seeds 7M-9M,
    5,000 deals: every lower bar loses (9-card 24/27/30: -0.53 to -0.28 a
    board; 10-card 22/25/28: -0.24 to -0.00; 8-card 24/27/30: -0.88 to
    -0.25), nearly all of it in contested auctions, half the 8-card losses
    doubled; 3NT to 5m on 8/9/10 known cards -0.89 to +0.09. Uncontested
    auctions barely move: the rules there already reach 3NT or stop on what
    partner's bids showed. Kept looking at: a higher bar on an 8-card fit
    (`GAME_MINOR_8` 38 with `GAME_MINOR_DOWN`, in effect "no 3NT or 5m on a
    known 8-card minor fit outside a game force"), 10,000 deals: +0.03,
    +0.11, +0.19 (t +0.7, +2.8, +4.0; 223 better, 86 worse); 35 +0.01,
    +0.09, +0.18. Its biggest gain, 1♦ (2♣) 2♦ 5♣ now 3♣; its losses, 3NT
    after our three-level overcall ((2♦) 3♣ (3♦) 3NT). `shown_suit` reads new
    minor forcing as natural, so the filter skips 1x 1y 1NT 2m.
    `/mnt/project-files/minor-game-bar/`.
  - **No game on a known 8-card minor fit outside a game force** (on, the
    user's call 2026-11-28): `GAME_MINOR_8` 38 with `GAME_MINOR_DOWN`, and
    `GAME_MINOR_DOWN_OVERCALL = False` keeps a 3NT where our side overcalled
    (its biggest loss above). A 3NT or 5m "To play" with a known 8-card minor
    fit, not game forced, becomes a pass of partner's bid of the minor or the
    cheapest bid of it. Seeds 7M-9M x 10,000: **+0.04, +0.11, +0.20** a board
    (t +1.2, +2.9, +4.3; 199 better, 67 worse); excluding every overcalled
    auction +0.00, +0.11, +0.08.
  - **The minor games the robots miss** (the user, 2026-11-28): of 101 fresh
    sides with 28+ JP, a 9+ card minor fit and a side singleton or void, bid
    from both dealer seats, 5m makes on 142 of 202 auctions and the robots bid
    it on 18 (`/mnt/project-files/minor-game-bar/missed_games.py`). The most
    common stop is 1m 1♠ 2m: responder judged on the 3NT bar with no credit
    for the fit (♠KJ72 ♥J76 ♦K4 ♣KQ74 passed 2♣ opposite ♠Q ♥AQ43 ♦QT9
    ♣J9862, 5♣ made 12), and opener's accept of 3m became a pass through
    `MINOR_NO_3NT_PASS` with two singletons (♠Q ♥QJ653 ♦KJT962 ♣A passed
    1♦ 1♠ 2♦ 3♦, 5♦ made 13). The 8-card stop also read 1m…2m as four cards
    and cancelled those games. `MINOR_REBID_READ_FIVE` (on) reads it as five:
    seeds 7M-9M x 10,000 against the stop as shipped, **+0.04, +0.08, +0.18**
    (t +1.3, +2.4, +4.3; 137 better, 71 worse). Off: `MINOR_REBID_BAR`
    (responder over 1m 1M 2m with four counts JP + 3 a trump past eight +
    shortness, 5m at the bar with opener's minimum, 3m with the maximum) at
    28 +0.00, +0.08, +0.15 and 26 -0.03, +0.01, +0.15, no better than the
    read alone: 3 points a trump lets a 6-JP responder with five or six
    diamonds invite or jump to 5m. `MINOR_ACCEPT_BAR` (opener with shortness
    accepts 3m to 5m on JP + 3 a trump past five + 3 a singleton, 5 a void)
    at 16 -0.04, +0.02, +0.01 and 18 -0.04, +0.03, +0.00.
  - **Opener shows the shortness over the 3m invitation** (`MINOR_SHOW_SHORT`,
    `MINOR_SHOW_MIN` 12, `MINOR_SHOW_ACCEPT` 9; the user's OK 2026-11-28,
    off): after 1m 1y (two-level rebid) 3m, uncontested and not game forcing,
    opener with a side singleton or void bids three of it below 3NT ("Short
    ♥: a singleton or void, game try."); responder counts judgement points
    less its honours there plus 3 a trump past three, 5m at the accept, else
    4m. Both user hands reach 5m (1♣ 1♠ 2♣ 3♣ 3♠ 5♣, 1♦ 1♠ 2♦ 3♦ 3♠ 5♦).
    First run -0.27 to -0.36: responder read natural three-level answers
    (1♣ 1♥ 2NT 3♣ 3♠, Stayman after 2♣ 2♦ 2NT) as the show; then 2/1 game
    forces (1♦ 2♣ 2♦ 3♦ 3♠ 4♠ X, -1,300). Closed: +0.01, +0.01, -0.02 (67
    auctions in 120,000 boards); `MINOR_SHOW_MIN` 14 -0.01, +0.01, +0.02.
    With responder inviting on the fit count and never jumping
    (`MINOR_REBID_JUMP = False`, `MINOR_REBID_MIN_JP` 10/12): -0.01, +0.02,
    -0.02 and -0.00, +0.02, -0.01. The target hands (28+ JP, a 9+ minor fit,
    a side singleton, no major fit) are 0.5% of deals, so even the whole gap
    is worth well under a point a board.
  - **Four of the minor as an invitation** (`MINOR_INVITE_9/10`,
    `MINOR_INVITE_EXTRA`, `MINOR_INVITE_CONTESTED`; the user's idea,
    2026-11-28, off): with a known 9- or 10-card minor fit and judgement points
    plus partner's minimum at the bar where a rule would stop, bid 4m
    "Invitational to five."; partner bids 5m with MINOR_INVITE_EXTRA points
    over the minimum its own bids showed, else passes. Measured and left off.
    In contested auctions (2 seeds x 10,000) every version lost 0.12 to 0.47 a
    board: partner cannot tell the invitation from the robots' competitive 4m,
    and accepting those was most of the loss (4♦ to 5♦, 199 auctions,
    -11,520). Uncontested only, partner reading 4m as the invitation only
    when they never bid (3 x 10,000, against the 8-card stop on): 9-card 24 /
    10-card 22 +0.01, -0.00, -0.00 (21 better, 56 worse); 27 / 25 -0.01,
    -0.00, -0.00 (5 to 11 auctions a seed). Uncontested, the rules have
    already reached 3NT or stopped on a known minimum; a declined 4m is a
    trick higher than 3m.
  - **Five logic bugs from the Fable review** (finding 7, 2026-11-12), each
    behind its own switch: a 2♥/2♠ after our Stayman or transfer is the
    natural overcall it was alerted as, Cappelletti only directly over 1NT
    (`CAPPELLETTI_DIRECT_ONLY`); six of the major after a transfer bids 4M
    with game values or 3M to invite, never "5" or notrump
    (`SIX_CARD_TRANSFER_REBID`); 1NT 2♦ 2♥ (X) P P, opener passes instead of
    running responder's rule (`OPENER_NOT_RESPONDER`); the Lebensohl 2NT
    relay after a runout is answered 3♣ (`LEBENSOHL_AFTER_RUNOUT`); after
    (1♥) 1NT (P) 2♥ (X), opener completes the transfer with three spades and
    otherwise the transfer bidder bids 2♠ (`NT_OVERCALL_INTERFERED`; a 3♣
    transfer over their club opening, the review's deal 1227, is still open).
    17 of the review's 3,000 fresh auctions end differently.
  - Measured and left off: **penalty doubles on four trumps only without a
    fit shown** (`PENALTY_FOUR_NO_FIT`, finding 6): at the three level and up
    four trumps double only if they haven't both named the suit. Seeds 7M-9M
    (10,000 deals): -0.10, +0.17, -0.22, a tie, more auctions worse than
    better on every seed. Branch `claude/project-thread-e0klhw`.
  - **Long trumps count toward the double** (`PENALTY_TRUMP_JP = 4`; the
    user's training deal 30, 2026-11-21): each trump past the length the
    double needs adds 4 judgement points. West ♠AJ752 passed P P 1♠ (2♥) 2♠
    (4♥) 4♠ on 6 JP + 13.5 for the 10-17 overcall, half a point short; 4♠
    took seven tricks. Seeds 7M-9M (5,000 deals): +0.83, +0.63, +1.09 a
    board (t 5.2-7.8). +2 measured +0.56, +6 +0.97; the user picked +4.
  - **A double of their constructive game is for penalty** (`gib.GAME_PENALTY_X`
    with `ai.PENALTY_FIT_JP = 4`, on: the user's pick, 2026-11-22; the user's
    training deal 374, 2026-11-22): 1♥ P 2♥ P 3♠ P 4♥ P P, North ♠K86 ♥Q974
    passed because X there was a takeout double (13+), and 4♥ went four down.
    Once both opponents bid to game (a one-level, 1NT, 2♣ or 2NT opening,
    the game bid not a jump: `game_values_shown`), there is no takeout
    double, and an agreed suit adds `PENALTY_FIT_JP` judgement points. Part
    scores keep the takeout double (1♥ P 2♥ P P X). Seeds 7M-9M (5,000
    deals), JP 4: +0.25, +0.29, +0.18 a board (t 2.6-3.2); JP 2 +0.12. The
    takeout ban alone over any game lost on pre-emptive raises (2♥ P 4♥ X,
    then 4♠), -0.05; the fit points in part scores too lost on seed 8
    (`/mnt/project-files/fit-penalty-x/REPORT.md`).
  - **A lower bar for doubling their game** (`PENALTY_JUDGE_GAME = 16`, on: the
    user's pick 2026-11-28; `PENALTY_JUDGE_PART` stays None = `PENALTY_JUDGE`;
    the user's study, 2026-11-28). Seeds 7M-9M (3,000 deals): a game bar of 16
    +0.80, +0.68, +0.63 a board (t 3.8-5.8), 14 +0.78 mean, 18 +0.44; almost all
    of it 4♥/4♠ doubled on exactly four trumps. Raising the part-score bar
    loses: 22 -0.08 mean, 24 -0.46, no part-score double -1.45. Every slice of
    the part-score doubles pays (`/mnt/project-files/penalty-part-vs-game/REPORT.md`).
  - **The penalty double of 1NT is for balanced hands** (`NT_X_SHAPE = 'two'`;
    the user's deal, 2026-11-13): 1NT P P X with ♠AT865 ♥J ♦AK5 ♣QJT4, partner
    transferred to hearts on 0-5-4-4 (systems on) and 2♥ played on a 5-1 fit.
    An unbalanced 15+ hand with a Cappelletti two-suiter (2♦, 2♥/2♠, 2NT) now
    bids it; a one-suiter still doubles, its long suit the lead against 1NT
    doubled. On deals with a 1NT opener and a strong unbalanced opponent (0.8%
    of deals), 3 x 1,000: +0.49, +3.67, +3.04 a board. Every unbalanced hand
    bidding (2♣ too) was -1.20/+0.65/+2.84, the 2♣ one-suiters losing on every
    seed. /mnt/project-files/nt-x-shape/REPORT.md.
  - **The Lebensohl relayer names his suit after the runout double**
    (`LEBENSOHL_RELAYER_FIX`): 1NT X P 2♥ P 2♠ 2NT P 3♣ P, and the relayer
    passed 3♣ on two clubs ("Nothing to add" in `_nt_runout`). Same deals:
    +6.11, +2.69, +4.71 a board.
  - **6-4 in the majors bids 2♣, not 2♦** (`CAPPELLETTI_SIX_FOUR`; the
    user's call, 2026-11-22, PR #76's biggest loss: deal 203, ♠AKQ873
    ♥AK42 bid 2♦, partner chose 2♥ on three and the invite to 3♥ went
    -1,400 doubled). 2♦ is kept for 5-4 and 5-5 (and 6-5); the 6-4 hand
    bids the one-suiter's 2♣ at any strength, then its six-card major over
    the relay. Fresh deals filtered for a 6-4 major hand with 10+ HCP, 3 x
    1,000: +1.73, +0.69, +0.97 a filtered board; doubling 1NT with 15+
    instead measured the same.
  - **The Cappelletti relay is answered** (`RELAY_ANSWER`, `_answer_relay`;
    challenge board 79, 2026-11-07): (1NT) 2♣ (P) 2♦ (P) asks which suit.
    No branch answered it, so `continuation` read 2♦ as forcing and a
    diamond one-suiter bid 3♦. Now the overcaller passes with diamonds and
    bids any other long suit, only while they have bid nothing but the 1NT.
    Seeds 7M and 8M, 10,000 each: +0.01 and **+0.03** a board.
  - **...over 1NT and after their response too** (`OVER_1NT_2C`,
    `OVERCALL_AFTER_RESPONSE`; review of PR #54). Our 2♣ over their 1NT,
    direct or after P P, is Cappelletti's one-suiter: `_game_forced` read
    2♣-2♦ as a strong 2♣ and `continuation` gave partner 22, so a 2 HCP
    advancer bid 4♥ after 2♣ P 2♦ P 2♥. It is now 10+ and not forcing to
    game. And (1♦) P (1♥) 2♣, a natural non-jump two-level bid of an unbid
    suit as our first call after their response, reads as an overcall like
    the direct one (a 9 HCP advancer had bid 4NT). Three sets of 3,000 fresh
    deals: over 1NT +0.18, +0.16, +0.14 (t = +1.27 to +1.63); after their
    response +0.03, -0.06, +0.01 (28 auctions, flat, kept as a bug fix);
    both +0.18, +0.19, +0.14 (t = +1.37, +1.82, +1.27), 269 auctions, 162
    better and 102 worse.
  - The old misreading had been feeding `THEIR_CONTRACT_DOUBLE`: the
    overcalling side "saw" game values and doubled. `VALUES_AT_FOUR` counts
    our side bidding to the four level as values instead (deal 118: we
    competed to 4♣, their 4♠ doubled is four down). It changes nothing on
    its own.
  - Head to head, both together: **+3.42 per board, t = +3.58, 81 of 1,600
    auctions changed** (62 better, 17 worse). `OVERCALL_READ` alone +2.05
    (t = +1.73). The worst losses -- 109, 125, 235 -- are boards where the
    misread side bid 3NT on values it didn't have and the opponents then ran
    into a doubled contract.
- **After a single raise, 1M-2M** (`_game_try`, `responder_rebid`; roadmap
  3.7 and 3.8, both the user's call, 2026-10-19).
  - **Opener's splinter** (`SELF_SPLINTER`, `SELF_SPLINTER_MIN = 18`):
    1♥-2♥-3♠/4♣/4♦ and 1♠-2♠-4♣/4♦/4♥ show a singleton or void there and
    18+ HCP, game forcing; responder bids 4M. Before, a human's 1♥-2♥-3♠ read
    as a help-suit game try, the decline (3♥) was illegal, and the guard bid
    4♥ for it. Head to head (`research/gib_h2h.py SELF_SPLINTER`): **1 of
    1,600 auctions changed** (deal 116, 1♥-2♥-3♠-4♥ where opener used to bid
    4♥ directly), the same contract, so +0.00.
  - **1M-2M-3NT is a choice of games**: responder passes with three trumps and
    no singleton or void, and bids 4M with a fourth trump or a short suit.
    Robots never bid 3NT here; it answers a human opener, who used to be
    passed out in 3NT every time.
- **Why the robots miss game and slam** (2026-10-22, all 400 library deals at
  all 16 board positions, auctions only). Boards where one side can make game
  are about 191 of the ~235 points a board lost in the auction. The largest
  share, 99, is the opponents buying the hand, mostly on deals where both
  sides have a fit; stopping in a partscore is 61. Tricks follow the combined
  fit, not high cards: a fit of 7, 8, 9 and 10+ cards takes 7.0, 8.3, 9.0 and
  9.9 tricks, almost whatever the HCP, and makes game 10%, 18%, 28% and 51% of
  the time. GIB judges game on judgement points alone, so it bid game on 92%
  of 7-card fits with 26+ HCP (15% make) and 14% of 10-card fits. A void
  multiplies the slam rate by nine (15.6% against 1.7%); the slam hands average
  22 HCP. Robot 3NT makes 23%. Two switches followed, both the user's call.
- **The Law of Total Tricks in competition** (`LOTT`, `_total_tricks`,
  `_partner_length`; the user's call, 2026-10-22). When they hold the
  contract and GIB would pass (or hand off), bid our fit to the level of the
  trumps we know we hold together: 8 the two level, 9 the three, 10 the four
  (`LOTT_MAX`). Partner's length is read from their natural bids: a raise 3,
  a one-level major opening or an overcall 5, a minor opening 3, a weak two
  or a jump overcall 6, a higher pre-empt 7, a new suit 4, a rebid one more.
  Not over a doubled contract. A raise of partner's suit needs 6-9 HCP
  (`LOTT_RAISE`), GIB's free raise, so it never shares a call with GIB's
  "3+, 6+ HCP" raise on a hand that branch would not make; that also keeps
  the alert test. Deal 354: 3♥ (X) P (4♣) P (P), North with ♠A985 ♥1073 ♦962
  ♣KQ4 now bids 4♥ on ten trumps, which makes. Head to head
  (`research/gib_h2h.py LOTT`): **+3.56 per board, t = +4.49, 71 of 1,600
  auctions changed**. `LOTT_MAX` 3 measured +3.50 (t = +5.60, 50 changed);
  5 the same as 4.
  - **A weak raise with distribution** (`LOTT_SHORT`, the user's call: weaker
    raises are fine with shape). Under 6 HCP, a raise needs 3+ trumps and a
    side singleton or void. GIB's free raises in the same auctions
    (`_respond_over_interference`'s 6+, advancer's 6-9) and every LoTT raise
    with 3+ trumps now alert "3+ ♥, competitive." (`_raise_alert`), so the one
    alert is true of both. Deal 333: (1♣) 1♠ (3♣) with ♠109875 ♥J74 ♦Q1093 ♣7
    raises to 3♠ on 3 HCP, and partner competes to 4♠ over 4♣. Head to head
    against LoTT without it: **+0.27 per board, t = +1.89, 7 auctions changed**.
    LoTT with it, against neither: +3.82 (t = +4.76, 78 changed).
  - **Three-level competition from the pass-out seat** (`LOTT_BALANCE`,
    `_balance_three`; the user's board 140, 2026-11-17). 1♦ P 2♦ (inverted)
    2♠ P P: East's ♦QT764 and partner's 3+ make eight trumps, which the LoTT
    allows only the two level, so East passed 2♠ out and 2♠ went down one
    (making 3♦ was the better contract). When both other players have passed,
    a hand that bid the suit, has five or more of it, makes eight with
    partner's shown length and holds `LOTT_BALANCE_HCP` (10, the strength an
    inverted raise already showed) bids one level higher. Alert: the plain
    "Competing to the level of our fit." Fresh deals, head to head, 3,000 x 4
    dealers: 10 HCP **-0.02 (t -0.31), +0.17 (t +2.29), +0.19 (t +2.44)**,
    42-69 auctions changed, 6-21 worse; 8 HCP +0.01 / +0.26 / +0.12 (t +0.18,
    +3.14, +1.13) but more auctions changed and more worse, so 10 stays.
    (`/mnt/project-files/balance-three/`.)
  - **A strong raise of partner's pre-empt** (`RAISE_PREEMPT_STRONG`; the
    user's board, 2026-11-21). 2♥ (2♠) P on ♠93 ♥AKJ ♦KJT98 ♣K73, 15 HCP;
    East/West make 12 tricks in hearts. Uncontested, `preempt` raises to 3♥,
    but over their overcall `we_opened_contested` has no responder branch for
    a two-level opening and the LoTT raise stopped at `LOTT_RAISE`'s 9 HCP,
    so the hand fell to `ai_bid`, which read the weak two as an opening and
    passed (the three level sat above `_place`'s ceiling). Now the LoTT raises
    partner's pre-empt (my first call, their suit bid over it, 3+ trumps) on
    any strength above `LOTT_RAISE`; the alert stays "3+ ♥, competitive.".
    Fresh deals, head to head, 20,000 x 4 dealers: **+0.08 (t +2.97), +0.15
    (t +5.12), +0.11 (t +4.18)**, about 355 auctions changed a seed, 74-92
    worse. Game in the major at 16+ judgement points (`WEAK_TWO_GAME_JUDGE`,
    as uncontested) added +0.01 to +0.03 on 9-20 boards; off (the user's
    call: no extra games). (`/mnt/project-files/weak-two-raise/`.)
- **Count the fit** (`FIT_COUNT`, `_fit_bonus`; the user's call, 2026-10-22).
  Where GIB judges game once a fit is known -- opener after 1M-2M and 1M-3M,
  responder after a game try and after opener's raise, and `continuation`'s
  fit branch -- judgement points gain `FIT_POINTS` (3) for each trump the two
  hands are known to hold past `FIT_BASE` (10), lose as many for each short of
  it, and gain `VOID_POINTS` (3) for a side void with three or more trumps.
  Never in a range a call shows, so no alert changes. Head to head: **+0.83
  per board, t = +2.93, 35 of 1,600 auctions changed**. It pays by stopping
  short on known 8- and 9-card fits (deal 248: 1♣-1♠-2♠ with ♠Q985 ♥KQ9
  ♦J10965 ♣10 passes instead of bidding a 4♠ that fails). The sweep, read as
  a direction, not a fit: a base of 8, which only adds, lost **-1.5 to -2.0
  (t = -3.4 to -4.3)** at 3-6 points a trump; a base of 9 scored -0.35 to
  +0.29; 10 scored +0.23 at 6 points and +0.83 at 2-3. Promoting game on a
  *known* 9-card fit loses here, as the table above predicts (9-card fits make
  game 28%). Known lengths are minimums, which is why the base sits above the
  trick fit's ~9.7.
  - All three switches together: **+4.66 per board, t = +5.48, 113 auctions
    changed** (`FIT_COUNT` and `LOTT` alone: +4.39, t = +5.23, 106).
  - **Except responder's game after a single raise** (`RAISE_TRY_GAME = 6`;
    the user's deal, 2026-11-13). In 1x-1M-2M a 4-4 fit counts −6, so
    responder needed 21 judgement points for game and 18 to invite: East
    passed 1♦-1♥-2♥ on ♠Q3 ♥A1095 ♦KQ975 ♣K10 (17) and E/W take 12 tricks
    in hearts. The direct game test now adds 6 back (game on 15+ with four
    trumps, 12+ with five); the invitation is unchanged, so in practice
    responder bids game or passes. Three seeds of 25,000 fresh deals:
    **+0.24, +0.27, +0.29 a board (t = +6.8 to +8.3, ~500 auctions changed
    a seed)**, games made 55%. Adding invitations lost: opener declines most
    of them, and 3M fails where 2M made (`/mnt/project-files/raise-try/`).
  - **...and when they have come in** (`CONTESTED_RAISE_GAME`, on with six trumps; the
    user's board, 2026-11-21: 1♣ (1♥) 1♠ (P) 2♠ (3♥) 3♠ on ♠KJ8762 ♥K94
    ♦A63 ♣3, E/W take 12 tricks in spades). No contested branch judged
    game: the LoTT bid 3♠ on nine trumps, and with them passing the
    fallback's count (9.24) passed. The same test now runs with partner's
    raise read as `CONTESTED_RAISE_GAME_PARTNER` trumps (4; contested, a
    raise shows 3+). 3 seeds × 10,000 fresh deals: +0.20, +0.03, +0.09 a
    board (t +4.1, +0.6, +2.0, ~130 auctions a seed), +1.15 IMPs a changed
    auction; read as three, +0.06, +0.02, +0.01. The user's pick (11-21):
    responder needs six trumps (`CONTESTED_RAISE_GAME_LEN = 6`), +0.09,
    +0.02, +0.05 a board (t +3.1, +0.9, +1.9, ~40 auctions a seed).
- **Slam bidding doesn't pay here** (2026-10-23, the 101 slam deals of
  `research/data/dd_slam.jsonl`; [SOLVER.md](SOLVER.md) for how they were
  found). The robots bid slam on 0 of their 404 auctions: the opponents buy
  the hand 40% of the time, the slam side stops in a partscore 27% and in game
  33%. Every slam convention GIB has (keycard, Gerber, splinters, quantitative
  4NT) waited for `SLAM` (33 then, 37 since 2026-10-31) HCP, and these hands hold 23 on a typical deal.
  But no slam rule can pay: on the 1,481 screened sides with a 9+ card fit,
  even the evaluator given BOTH hands finds no group that makes slam above
  24-38%, and a ridge model on the exact trump and side honours, the trump
  split and the shortness (fitted on half, tested on the other) has its top
  40 making 40% and its top 10 making 50%, under 1% of the sides. A small
  slam needs about 50% over game. Tricks here turn on where single cards sit
  (the trick estimate is off by 1.5-1.6 tricks), which no auction carries.
  Control cuebids would not help either: they count aces, and an ace here is
  worth about a ten. Don't reopen slam bidding without a new idea.
- **Shortness once a fit is agreed** (`SHORT_VOID_TRICKS`,
  `SHORT_SINGLETON_TRICKS`, `_with_shortness` in ai.py; the user's call,
  2026-10-23). The auctions that stop low on those deals end in the previous
  system's fallback ("No extra values."), whose count adds up cards and so
  cannot see a short suit. On the 1,481 screened sides, the best fit takes ten
  tricks this often:

  | major fit | no singleton or void | singleton | void |
  |---|---|---|---|
  | 9 cards | 21% | 46% | 73% |
  | 10 cards | 22% | 58% | 87% |

  Shortness, not fit length, makes game, which is why promoting game on a
  known 9-card fit lost (above). So where the fallback raises or rebids an
  agreed suit with three or more trumps (`_response`, `_rebid`), a void adds
  five tricks (always game) and a singleton one; only the hand's shortest side
  suit counts. Being added to the count, the void also lifts `_place`'s
  ceiling, so in competition the void hand bids on past game (deal 116: 5♥
  over their 4♠, +650 to +850). A raise of ours while they hold the
  undoubled contract now carries the LoTT alert (`_contest_alert`), since GIB's
  LoTT makes the same call in the same auctions. Deal 52: 2♥ X P 2♠ P P 3♥ P
  now 4♥, +450.
  - **Measured on 13x the library.** The 400 library deals were too few (t =
    1.7 at first). An auction can only score differently where the rule
    changes it, so 5,000 more random deals (seeds from 3,000,000) were bid
    without solving, which takes a minute, and only the 493 that any candidate
    changed were solved in full; every other board scores 0 by construction.
    One deal still solving was left out: 5,399 deals, 21,596 boards. **+2.62
    per board, t = +9.24, 1,404 auctions changed**; +22.4 on the slam deals.
  - Its bidding wars can reach slam on few high cards (seed 5, deal 33: West's
    diamond void competes to 5♥, North's singleton outbids to 6♦ on 22 HCP), so
    `test_slams_are_bid_only_on_slam_values` now allows a slam under 27 HCP
    only after an opponents' bid at the five level (the user's call).
  - Measured and left off: the void at exactly game, which leaves the ceiling
    alone, +1.72 (t = +7.15, 1,315 changed); the singleton alone +0.86
    (t = +5.05); singleton values 0.5-1.5 all
    positive on the library, 1.0 best; a singleton in GIB's own `_fit_bonus`
    changed 7-12 auctions and lost 0.2 (t = -2).
- **A game force is never passed below game** (`GF_NO_PASS`, `GF_2NT`,
  `GF_MINOR_STOP`; the user's board, 2026-11-21: P 1♥ P 2♣ P 2♥ P 2NT and
  North passed 2NT). `_forced_to_game` says when: our uncontested auction
  is game forcing by `_game_forced`, the first response was not a raise
  (1♥ 2♥ 3♣ is a game try), and our undoubled contract is below 3NT.
  Opener's third call then answers 2NT with 3M on six of the major, else
  `continuation`, and no longer reads a three-level new suit as an invitation
  (robots alone passed 1♠ 2♥ 2♠ 3♦). Any pass left there becomes
  `continuation`'s game-forced call. A minor both partners bid stays a stop:
  forcing 1♦ 2♣ 2♦ 3♦ on lost about 0.06 a board. Responder with no fit and
  nothing to show bids 2NT ("No fit yet. Game forcing.") instead of 3NT,
  unless `MAJOR_OVER_3NT` knows a major fit (1♥ 2♣ 2♥ on a doubleton is 4♥).
  Measured in ROBOT_PROGRESS.md, 11-21: neutral to slightly positive.
  Before that 2NT (`GF_NO_FIT_SUITS`, 2026-11-22) a hand with a six-card suit
  of its own rebids it (1♦ 2♣ 2♠ 3♣), and two cards in partner's twice-bid
  suit raise it, game in a major (not when `MAJOR_OVER_3NT` already knows
  a major game): the generic 2NT then 3NT reached notrump
  games on misfits below the 28 HCP they need here. +0.12 / +0.08 / +0.14 a
  board, 3 x 3,000 fresh deals.
- **Game by points** (`GAME`, `GAME_MAJOR`, `NT_GAME`, `MAJOR_OVER_3NT`,
  `RESPONSE_MIN`, `LOTT_MAX`; the user's calls, 2026-10-23). Measured with
  `research/gib_fresh_h2h.py` on 3,000 fresh random deals (12,000 boards),
  solving only the contracts a change moves. The library was too small and
  pointed the wrong way: a one-level overcall on 5-6 HCP scored +1.5 to +1.8
  there (t = +2.3) and -0.8 to -1.0 on fresh deals (t = -3.2 to -3.9), and
  responding on 5 HCP +1.2 there and -0.78 (t = -4.9) fresh.
  - **3NT here makes about 13% of the time at almost any HCP** (the library's
    800 sides with 20+ HCP, best declarer), against 26% for a major game on
    an 8-card fit. GIB bids game at 25 judgement points, and every step up
    paid: 26 +1.21, 28 +3.00, 30 +3.99, 32 +4.62, 35 +5.10 a board. The
    gain is in notrump and the "values" line, not the majors: a major-game
    line of its own at 26 changed 46 auctions, +0.10. So `GAME` (3NT, a
    minor, `continuation`'s values) is 32 and `GAME_MAJOR` 26.
  - Opposite our 1NT/2NT, 32 sat one point under `SLAM` (33 then), and since
    judgement points skip 15 the responder would never invite or use
    Stayman: pass on 14, quantitative 4NT on 16. `NT_GAME` keeps that
    structure at 28 and scores the same (+6.78 against +6.81).
  - **A major game, not 3NT** (`_major_over_notrump`): instead of bidding
    3NT, or passing partner's 3NT, bid 4M when this hand's length and what
    partner's bids have shown (`_partner_length`; a natural notrump bid two;
    a completed transfer nothing) make eight. A fit both have bid is left
    alone (1M-2M-3NT, roadmap 3.7). Mostly 1M-2x-2M-3NT, where the rebid
    shows six: fresh deal 1237, ♠AJ86543 ♥AQ98 ♦A ♣2 opposite ♠K7 ♥KJ74 ♦J8
    ♣AK763, 3NT took 2 tricks and 4♠ takes 10. **+1.72 a board, t = +11.6,
    410 of 23,828 boards** (5,957 deals); a 9-card line +0.46, not counting
    notrump +0.77. The library alone: 17 auctions, -0.05.
  - Responding at 7 HCP, not 6: +0.52 (t = +2.7). Law of Total Tricks to the
    five level with 11 trumps: +0.19 (t = +2.4).
  - Measured and left off: never bidding 3NT at all, +0.7 to +1.4 on the
    library (t < 1; the 3NTs that make pay too much); an overcall at 10+ HCP
    +0.12 (t = +0.5); a takeout double at 14+ +0.03.
  - All of it together, against the robots before: **+6.78 a board,
    t = +14.6, 2,220 of 12,000 boards changed**. Game-or-higher contracts
    fall from 36% of boards to 28% (500 fresh deals).
  - **The jack counts 1 judgement point** (`Hand.judge`, the user's call): it
    counted 0, rounded from a 100-deal fit that lumped it with the 8 down to
    the 5; the 400-deal fit below has J +0.23 tricks, level with the 10
    (+0.20) and 9 (+0.20) and above the ace (+0.08). With it K=Q=3,
    A=J=10=9=1 is 40 a deck, so no rescaling. Against the robots above:
    **+1.17 a board, t = +4.5, 516 auctions changed** (3,000 fresh deals).
    With it, 3NT at 34 +1.27 (inside the noise of the same line), at 30
    +0.45, majors at 27 +0.89; a jack worth 2 +0.79.
- **Lead-directing doubles** (`gib.LEAD_DOUBLE`, `LEAD_DOUBLE_JUDGE`; the
  user's call, 2026-10-28). A double of an opponents' artificial suit bid
  (Stayman, a transfer, the 2♣ opening, the 2♦ waiting response, a splinter or
  any other bid `shown_suit` reads as not showing its suit, while our side has
  only passed) shows 5+ cards there with 4+ judgement points in the suit, and
  asks for that lead. It is never takeout: partner passes, the doubler does not
  bid again, and the alert's "5+" makes partner's opening lead the suit
  (`ai._partner_suit_lead`). Trigger: the user's double of P P P 2♣ P 2♦ with
  ♦KJT97, read as takeout, partner bid 3♠ for -800. Scored after the robot's
  actual opening lead, double dummy from there, 10,000 fresh deals
  (`/mnt/project-files/lead-double/ld.py`): any five cards +0.13 a board
  (t = 2.2), 3+ judgement points +0.11, **4+ +0.13 (t = 3.0)**, 5+ +0.03
  (t = 1.4), 6+ -0.01. Scored with the best lead instead, the auctions alone
  are worth about nothing: the gain is the lead. The doubler never bids
  again, whatever partner does (`ai._lead_doubler_passes`, the user's rule,
  2026-10-28: the double is made because bidding is too dangerous); it had
  still bid when partner bid on, reading a cuebid or raise as support. Its
  penalty double is kept, as for the pre-emptor.
  - **More artificial bids** (`gib.LEAD_DOUBLE_MORE`, the user's call,
    2026-11-17, training board 414: P P 1♥ P 2♣ was Drury, and South's
    double was explained as takeout, 13+). `shown_suit` reads some of their
    artificial suit bids as natural, because it sees neither passes nor a
    convention's preconditions. A scan of 3,000 robot auctions for suit bids
    alerted "Artificial" that `_their_artificial` missed found five, now read
    by `_their_convention`: Drury (18) and opener's 2♦ over it (5), new minor
    forcing (23), checkback 3♣ (8), the short-suit game try 1♥ 2♥ 2♠ (9).
    The rescan finds none missed. A takeout hand now passes over them, as
    over Stayman. In 6,000 fresh robot deals 13 such doubles were made;
    each time the doubler's partner was on lead (6) it led the suit.
  - **Systems on over the double** (`gib.LEAD_DOUBLE_SYSTEMS_ON`): when
    every call of theirs is a lead-directing double of our artificial bid,
    we bid on as if they had passed (as over 1NT (X)). Without it the same
    deals had 1♥ P 1♠ P 1NT P 2♣ X passed out in 2♣ doubled, checkback 3♣
    doubled passed out, and opener bidding 2♠ as a new suit over Drury doubled.
  - The bidding box titles the alert "Lead-directing double" (it fell back
    to the natural-bid text before).
- **Penalty doubles** (`ai.PENALTY_DOUBLE`, `PENALTY_JUDGE`; the user's rule,
  2026-10-24). Against **two-sided par** (both sides bid perfectly, a failing
  contract is doubled, either side may sacrifice) the robots are 233 points a
  board off over the library's 6,400 boards, about the one-sided 242, and 60%
  of it is in auctions both sides bid. The robots almost never doubled for
  penalty: 2,960 of 6,356 contracts fail double dummy and 28 were doubled;
  1,600 went two or more down undoubled. Doubling every failing contract
  with perfect knowledge would be worth ~117 a board, so head to head had
  been paying for overbidding nobody punished.
  - The rule: where the robot would pass an opponents' natural suit bid
    (not one alerted "Artificial") and the system gives X no other meaning
    there, double with 5+ trumps, or 4+ at the three level or higher, when
    my judgement points plus the middle of the range partner's alerts show
    reach 20. An open range ("8+ HCP") counts
    as seven wide; no range as a third of the points I don't hold. The
    alert, "Penalty: 5+ ♥." (4+ at the three level), depends only on the
    auction. Partner passes it ("Partner's penalty double stands").
  - The bidder reads partner's alerts, so `ai_bid_explained` takes the
    robots' alerts by call index (`alerts`); left out, it uses what it said
    on the same auction object (`_robot_alerts`). A person's self-alert is
    not read; a person's call is read as the robots would mean it
    (`robotReadings` in `frontend/src/lib/alerts.ts`, the play's reading too),
    so the same auction bids the same at the user's table as at the robots'.
    Until 2026-11-02 the apps passed the robots' alerts only, so the user's
    calls showed no range and partner fell back to a third of the unseen
    points: on training deals 315 (3♣ 3♠ 4♥) and 149 (1♦ 1♠ P P X P P 2♠)
    robot North passed at the user's table and doubled at the robots'
    (items 10 and 18, 2026-11-01; `trainer.test.ts` bids the robots' calls
    for South and requires the robots' auction).
  - A side doubled for penalty never bids its own strain higher: the
    branches that raise a fit ran 4♦X up to 7♦X (`_penalty_or_base`).
  - **Only where X is free** (`_double_is_free`). Where X is takeout,
    negative, responsive or another penalty, a penalty double for some hands
    gives one call two meanings, which breaks the alert rule (REQUIREMENTS
    B4; `test_a_bid_alert_depends_only_on_the_auction_and_the_call` caught
    1D-X "Penalty: 5+ ♦" against "Takeout: 12+ HCP"). Whether X is free is
    asked the bidding box's way: up to `meanings.SAMPLE_HANDS` hands sampled
    from a generator seeded by the auction, with the penalty double off; one
    X is enough. No global RNG, so the guardrail on determinism holds; the
    answer is cached per auction. Of the +7.30 measured without it, +3.83
    came where X was free, +3.04 where it was takeout (mostly a one-level
    opening with five trumps behind it) and +0.29 negative. The trap pass
    and partner's reopening double passed for penalty would be the standard
    way to get some of the rest.
  - On the library's final contracts with exact points, first: 4+ trumps
    and 20+ +8.2 a board, 5+ +5.3 (112 failed, 4 made); trumps alone +0.4,
    points alone -40. Then in the auction, 3,000 fresh deals: **+4.09 a
    board, t = +7.4, 750 auctions changed** (504 better, 192 worse). Where X
    is also takeout or negative, +7.30 (off, above); before the doubled side
    stopped raising, +10.95: the incumbent's runouts were part of that. The
    robots don't run from a penalty double; a person might.
  - **Not below game after an opponent showed 20+** (`PENALTY_STRONG_STOP`,
    `PENALTY_STRONG`; the user's call, 2026-11-04, on 2NT P 3♣ P 3♠ X with
    ♠K984: they reach game anyway, and the double only shows the trumps).
    An opponent's alert with a range or minimum of 20+ (2NT, strong 2♣)
    stops the double of any part score. In the championship archive a
    defender sat over a Stayman answer with 4+ of the major 169 times and
    never doubled. Head to head it measured -0.13, -0.39, -0.05 a board
    (seeds 7M, 8M, 9M, 3,000 fresh deals each; t -3.1, -3.4, -2.0; 38
    auctions), kept by choice: no doubled part score ever stood. Every
    "gain" was the robots on the strong side running from the double into
    a game that was doubled and failed, which a person would not do
    (`/mnt/project-files/penalty-partscore/`).
- **A cuebid raise shows support to the LoTT** (`CUE_RAISE_FIT`, the user's
  deal 338): 1♦ 1♠ X 2♦ (3+ ♠, 10+) - 2♠ 3♥ was passed out with ten spades,
  because `_partner_length` and `_total_tricks` read only natural bids and
  South, at 10 HCP, was over the competitive raise's 6-9. Now a bid in their
  suit after partner's suit counts 3+ in it, both ways. 3,000 fresh deals:
  **+0.24, t = +2.9, 61 auctions changed** (47 better, 14 worse).
- **Ten trumps jam to game at once** (`JAM_GAME`, `_jam_spot`, `_jam_game`,
  `_after_jam`; the user's Challenge deal, 2026-10-28: 2♠ (X) with ♠A10652
  ♥853 ♦J8 ♣Q96 passed, bid 4♠ and 5♠ a round late, and E/W made 6♥).
  When partner's opening is our side's only bid, my first call is game in it
  if my length and partner's shown length make ten (`JAM_FIT`): over any
  call of theirs after a one-, two- or three-level opening, and over a pass
  too after a pre-empt (`JAM_OPENINGS`, `JAM_OVER_BIDS`, `JAM_UNCONTESTED`).
  Five of a minor too (`JAM_MINORS`); the no-runaway test lets a jammed
  five-level contract through. The pre-empter passes over their next bid
  (else 3♦ X 5♦ went on to 6♦ and 7♦); after that both partners compete as
  usual (the user's choice; `JAM_NEVER_AGAIN` makes both pass for good). A
  penalty double outranks the jam. Every game bid in the jam seat, whichever
  branch bids it, alerts "Game in ♥: to make or to jam the auction." 10,000
  fresh deals (`research/gib_fresh_h2h.py`), with the raise below: **+1.50 a
  board, t = +10.6, 1,156 auctions changed** (515 better, 345 worse). The
  user's exact case alone (weak two doubled) +0.04, t = +1.9, 26 auctions;
  over overcalls and three-level pre-empts too +0.26; with one-level majors
  +0.74; majors only +1.22; with `JAM_NEVER_AGAIN` +1.38 (majors only +1.11).
  A one-level major opener is not a pre-empter: after partner's jump to 4M and
  their bid over it, it still counts the fit by total tricks (partner's jump
  shows four or more), so seven of its own compete to 5M (`JAM_OPENER_LOTT`,
  2026-12-01; fresh deal 117 seed 7M: 1♥ (2♥) 4♥ (4♠) P on ♥AKT9754 ♠-, 4♠
  made with an overtrick, 5♥ one down). 3 x 2,000 fresh deals: +0.08, 0.00,
  +0.04 a board (4 auctions, all better).
- **2NT is advancer's limit raise when the cuebid would pass three of
  partner's suit** (`CUE_2NT`, `_cue_2nt_on`, `_two_nt_raise_reply`; the
  user's Challenge deal 276, 2026-10-28: 1♦ (2♣) 2♦ (3♦) was alerted 10+
  HCP, but it forces 3NT or 4♣). When their suit ranks above ours and our
  suit was bid at the one or two level, 2NT is 3+ support, 10+ HCP, limit
  raise or better (artificial; no natural 2NT then), and partner signs off
  at three without extras, as over any limit raise. The cuebid only asks for
  a stopper for 3NT: 13+ HCP (`CUE_ASK_HCP`) and none of my own. Partner
  bids 3NT with a stopper, else four (a major game; four of a minor is
  passed). With 13+ after partner's sign-off over 2NT, advancer bids 3NT
  with a stopper, game in a major, or the cuebid as the same ask. Deal 276
  now goes 2NT, 3♣, all pass. 10,000 fresh deals: **+0.07, t = +1.7, 173
  auctions changed** (73 better, 56 worse). Measured beside it, the same
  deals: a game-forcing cuebid (13+, limit hands raise to three) +0.12,
  t = +2.8, a tie with this (-0.05, t = -1.3), and the user chose this
  one; 2NT as a 10-12 limit raise with a game-forcing cuebid +0.02 (about
  half of its gap came from the opponents' extra turn after 2NT, and the
  rest from declined invitations); the same for responder (1♦ (2♥) 2NT)
  -0.19 and the game-forcing cuebid for responder about 0.
- **Responder's cuebid raise of a minor needs length** (`CUE_MINOR_SUPPORT`,
  `_cue_support`; the user's rule, 2026-10-30, a Challenge board: Pass 1♦ (1♥)
  2♥ on ♦832). A 1♦ opener often has four and a 1♣ opener three, where a
  major promises five, so the cuebid (and the limit raise over their
  unusual 2NT) needs 4+ diamonds or 5+ clubs. Short of that, responder bids
  as with no fit (negative double, new suit, notrump) and raises only with
  nothing else to bid; that board now goes 2NT. Advancer's cuebid after
  partner's minor overcall stays at 3+, since an overcall shows five.
  10,000 fresh deals: **+0.18, t = +1.9, 474 auctions changed** (211 better,
  175 worse). The same length for the pre-emptive jump raise over their
  bid (5+ ♦ / 6+ ♣, not 4+) measured -0.02, t = -0.1, and with 1♣-3♣ on 6+
  -0.03; left off (the user's call: weak raises stay where they were).
- **Pre-emptive jump raise of a minor needs five trumps** (`PREEMPT_MINOR_FIVE`,
  `_preempt_support`; the user's rule, 2026-11-17: P 1♣ (1♥) 3♣ on ♠A5 ♥94 ♦JT942
  ♣A642, where a 1♣ opener may hold three). Responder's jump raise over an overcall
  or a double needs 5+ in a minor, 4+ in a major; with four clubs it bids 2♣ or
  passes. Measured on fresh deals, 10,000 deals per seed: seed 7 -0.01 a board
  (t = -0.06), seed 8 -0.06 (t = -0.66). Not significant; kept because it is the
  user's rule.
- **A passed responder raises to the two level over a balancing action**
  (`PASSED_RESPONDER_RAISE`, `_passed_responder_raise`; the user's board,
  2026-11-21: P P 1♠ P P X P 2♥ 3♠ on ♠T964 ♥97 ♦7642 ♣AJ8). "Responder's first
  call over interference" counts only our side's bids, so it missed that
  responder had already passed and fired the pre-emptive jump raise. Now a
  responder who passed partner's 1x bids the cheapest two-level raise on 4+
  trumps (5+ in a minor), or 3+ with 6+ HCP; after a direct overcall nothing
  changes. Measured on fresh deals, 20,000 per seed: +0.01 (t = +0.96), 0.00
  (t = +0.19), -0.01 (t = -0.86), about 90 auctions a seed. Neutral; kept as the
  user's rule (/mnt/project-files/passed-raise/REPORT.md).
- **Answers to responder's cuebids over their Unusual 2NT**
  (`UNUSUAL_CUE_REPLY`, `_unusual_cue_reply`; the user's board, 2026-11-04:
  Pass 1♠ (2NT) 3♣ P, North passed the artificial limit raise on ♠AJ543
  ♥J42 ♦A74 ♣KT, -200 in 3♣). `_their_suits` reads suit bids only, so their
  2NT showed no suits, `_cuebid_raise_reply` never fired and the fallback
  passed. After the cheaper cuebid (limit raise or better) opener bids game
  with extras, as over any cuebid raise, else signs off in the suit; after
  the dearer one (5+ of the fourth suit, game forcing) opener bids four of
  the fourth suit with three, four of a six-card major, 3NT with both their
  suits stopped, else four of the major or 3NT. Responder bids game with
  13+ after opener's sign-off and passes opener's game. `_partner_length`
  reads the cuebids the same way, so the LoTT and 4M-over-3NT layers no
  longer take 3♥ for hearts. 20,000 fresh deals (seed 41M,
  `/mnt/project-files/unusual-cue/`): **+0.15, t = +5.0, 85 auctions
  changed** (63 better, 16 worse).
- **Advancer picks a minor after our minors over their weak two**
  (`WEAK_TWO_MINORS_ADVANCE`, `_two_suits_shown`; found by the same survey of
  passes of partner's artificial bids). Over (2♥)/(2♠) our 4M (16+) and 4NT
  (10-15) show both minors, but advancer passed both. Now advancer bids the
  longer minor at the five level. The same deals: **+0.21, t = +6.4, 97
  auctions changed** (73 better, 10 worse); with the cuebid answers **+0.36,
  t = +8.1**. The runaway test exempts this forced choice. Also measured on
  them: treating our calls over their 1NT as the defence only when they come
  straight over it (so no 2NT minor ask after a natural overcall of their
  Stayman or transfer) -0.09, t = -3.3; dropped, the fallback did worse than
  the unanswered 2NT.
- **Systems on over our penalty double of their 1NT** (`NT_X_SYSTEMS`,
  `_nt_x_systems`; the user's system, 2026-11-04). While they bid nothing
  more, the doubler's partner answers as over a 1NT opening but pulls only
  with a Jacoby or Texas transfer; every other hand leaves the double in. If
  they bid after the transfer, the doubler doubles notrump or completes with
  3+, and a weak transferer passes (`NT_X_INTERFERED`). Once the doubler has
  bid again, advancer stops passing automatically (`NT_X_ADVANCE_FIX`).
  0.00 a board on 60,000 fresh boards.
  Stayman stays available (`NT_X_STAYMAN = 'weak'`; the user, 2026-11-21:
  "that's what a user would expect"): the doubler answers anyone's 2♣ as
  over 1NT, and the robots bid it as garbage Stayman only, 7 or fewer HCP
  with 4+ in both majors (2♥ over 2♦ is pass or correct). Good hands still
  pass the double. It costs -0.03 a board on 60,000 fresh boards (17
  auctions changed, 5 better, 12 worse: pulling 1NT doubled that was going
  down 3 or 4); kept as the user's system. Invitational Stayman (`'all'`)
  measured -0.003 (2 auctions, both worse).
- **Systems on over their 2♣ overcall of our 1NT** (`NT_2C_SYSTEMS`,
  `_nt_2c_systems`; the user's system, 2026-11-04): X is Stayman, 2♦/2♥
  transfer, and the uncontested continuations run while they pass. +0.00 a board on 60,000 fresh boards.
  The double is the uncontested 2♣, which is also the invitation with no
  major (1NT 2♣ 2♦ 2NT), so its alert says "a 4-card major, or invitational
  values" (`STAYMAN_DOUBLE`; the user's deal 2026-11-13, ♠763 ♥KQJ ♦- ♣K976532).
  Making it promise a major (`NT_2C_X_MAJOR`) and answering it over their bid
  (`STAYMAN_X_CONTESTED`) both measured worse (ROBOT_PROGRESS, 11-13): off.
  The minor transfers (2NT clubs, 3♣ diamonds; `NT_2C_MINOR_TRANSFERS`)
  measured neutral, +0.06 a board over three seeds, and are on (the user's
  system, 2026-11-13). With them on, Lebensohl's 2NT relay is gone over 2♣
  (the PR #70 review: 1NT (2♣) 2NT was "Lebensohl", opener completed the club
  transfer, and 3♣ was passed with ♣52). A minor transfer wants six (the
  user, 2026-11-13), so the weak five-card diamond hand it relayed to 3♦ passes.
- **A doubled or overcalled systems-on transfer** (`TRANSFER_INTERFERED`,
  `_transfer_interfered`; the review of PR #65, 2026-11-05). Over their 2♣ and
  over our double of their 1NT, when they double our 2♦/2♥ transfer or bid
  over it, opener (or the doubler) completes with three, and if the transfer
  is left doubled the transfer bidder runs to the suit, as over 1NT P 2♥ (X).
  Before, 1NT (2♣) 2♥ (X) was passed out by both of us with ♥93. Over 2♣,
  opener without three keeps the old answers (a penalty double of their
  suit). Robots never doubled or bid over these transfers in 240,000 robot
  deals; it is a person at the table who does.
- **Runouts after our 1NT is penalty-doubled** (`NT_RUNOUTS`, `_nt_runout`,
  `_runout_choice`; the user's system, 2026-10-28, from training board 25,
  where 1NT (X) P (P) had the opener bid Stayman: systems on read the
  opener's turn as responder's). The notrump bidder never uses Stayman or
  transfers: with partner silent it passes (guard in `notrump`, swept by a
  test). Over the double, DONT-like, 4+ cards in each suit shown: Pass is
  willing to play (opener pulls to two of a five-card suit,
  `OPENER_PULLS`); XX is one long suit (5+, `RUNOUT_SINGLE`), opener bids
  2♣, pass or correct; 2♣ is clubs and a higher suit, 2♦ diamonds and a
  major, 2♥ both majors. Opener passes with four of the first suit (or three
  and no four-card suit that partner could hold), else bids the next suit
  up, which responder passes or corrects. Responder runs only with 4 HCP or
  less (`RUNOUT_MAX`); with 5+ we have half the deck. 20,000 fresh deals,
  against systems on: **+0.09, t = +2.2, 374 auctions changed**; running
  with 7 or less +0.07, with 10 +0.03, and without opener's pull +0.05
  (with 7).
- **New minor forcing, answered low** (`_after_nmf`, `NMF_ACCEPT`; the
  user's training deals, 2026-10-28: 1♦ 1♠ 1NT 2♣ 2♥ with ♠KT8654 ♥98
  passed 2♥, and opener jumped to 3♥ on 13-14). Opener answers at the two
  level whatever the strength: 2M with three, the other major with four,
  else 2NT (11-12) or 3NT. Responder then judges the fit: three-card
  support or four of the other major is game, an invitation (3M, opener
  accepts with 14+ judgement points) or pass; six of the major opposite
  1NT's two is an 8-card fit, bid at the cheapest level unless game or an
  invitation. 10,000 fresh deals: **+0.03, t = +1.6, 88 auctions changed**
  (25 better, 6 worse); responder's half alone +0.00.
- **3♣ checkback over opener's 2NT rebid** (the user's training deal,
  2026-10-28: 1♦ 1♥ 2NT 3NT with ♠5432 ♥T9874). With five of a one-level
  major, or 4♠ beside 1♥, 3♣ asks: opener bids 3M with three, the other
  major with four, else 3NT; responder places game. 10,000 fresh deals:
  **+0.08, t = +3.3, 126 auctions changed** (34 better, 13 worse).
- **A light response short in opener's minor** (`SHORT_RESPONSE_MIN`; the
  user's training deal, 2026-10-28: 1♦ passed out opposite ♠5432 ♥T9874 ♦9
  ♣KQ6). With 5-6 HCP and a singleton or void in partner's minor, a 4-card
  suit is bid at the one level; the alert says so. 10,000 fresh deals:
  **+0.19, t = +3.4, 241 auctions changed** (103 better, 67 worse).
- **1♠ first with 5-5 in the majors** (`gib.SPADES_FIRST_55`, `_five_five_rebid`,
  `_five_five_answer`; the user's board, 2026-11-22: 1♦ 1♥ 3♦ 3NT down one on
  ♠QT732 ♥KT832 ♦J ♣A6 opposite ♠A ♥A74 ♦AKQ974 ♣T97). Responder to 1♣/1♦
  with equal length 5+ in both majors bids 1♠ (the cause: 1♠ needed MORE
  spades). Next round, uncontested: 3♥ game forcing over a jump rebid in the
  minor, or with judge + opener's minimum >= `SPADES_FIRST_55_GF`
  (GAME_MAJOR) over 1NT, 2NT, 2m or a lower minor; opener bids 4♥/4♠ with
  three, else 3NT. Otherwise 2♥ to play over 1NT or 2m; opener passes or
  prefers 2♠ with more spades. Fresh deals filtered to a 5-5 major hand
  (2.5% of deals), 3 x 1,000: **+1.33, +1.05, +1.51 points a filtered board,
  t = +2.5, +1.9, +3.0**; the 3♥ at 3NT values, and opener raising 2♥ on four
  hearts, measured no better (`/mnt/project-files/spades-first-55/REPORT.md`).
  In competition responder's second call is unchanged.
- **A pre-emptor does not bid again unless partner asks** (`ai.PREEMPTOR_PASSES`,
  `_preemptor_passes`; the user's rule, 2026-10-28, training deal 270:
  P 2♦ (2♥) 2♠ (3♦) 3NT, then a double of 4♥). After a weak two or any
  opening at the three level or higher (not 2♣, not notrump, not a sound
  fourth-seat two-bid), opener passes unless partner's call is the last one
  made and asks for an answer: a bid below game (4NT and 5NT count as asks)
  that is not a raise of opener's suit, from a hand that has not passed, or
  a double that is not for penalty. The 3NT came from
  `_opener_over_forcing_response`, written for one-level openers: it took
  2♠ as forcing after West's 3♦ had released opener, and West's cuebid of
  our diamonds as their suit to stop. The 4♥ double then came from
  `_over_their_contract`, counting North's own 3NT as game values. The
  penalty double (`_penalty_double`) stays open to the pre-emptor, by the
  user's choice, so North still doubles 4♥ on that deal with four trumps
  behind declarer. 10,000 fresh deals: **-0.08, t = -1.5, 131 auctions
  changed**, a tie. Without the penalty double -0.20, t = -3.1, 143
  auctions: 12 of the pre-emptor's penalty doubles were worth about 690
  points each, and one deal (three dealers) was a rescue of partner's
  doubled 3♠. Only fixing the one branch that bid 3NT: +0.01, 4 auctions.
- **Partner's raise of my own suit is agreed, not partner's suit**
  (`ai.OWN_SUIT_RAISED`, `_own_suit_raised`; the user's boards, 2026-11-01:
  1♦ (2♠) X (3♠) P 4♠, 1♣ (2♦) X P 2♥ P P (3♦) P P 4♦, and
  P 1♦ (1♠) 2♣ (2♠) 3♣ P 4♣). `_rebid` tested "support partner's last suit"
  before "my suit raised", so partner's raise of the suit this hand bid
  first read as partner's suit, and every hand that bid it (three cards at
  least) raised again: "3+ support, agreeing the suit". Now, with the
  opponents silent since the raise, only game is bid; over their bid the
  hand competes by the count.
  **A weak jump overcaller is a pre-empter once partner has raised**
  (`ai.JUMP_OVERCALL_PASSES`, `JUMP_OVERCALL_RAISED_ONLY`,
  `gib.weak_jump_overcall`): `_preemptor_forced` treats it as it treats a
  pre-emptive opening. Expert archives (championships 1996-2002, 371
  auctions): after partner's raise the jump overcaller passes 91% of the
  time over their bid and 98% when they pass; the robots re-raised 71%.
  The broad version (never bid again, raised or not) lost -0.52 a board: it
  stopped rescues of partner's doubled new suit. **Their double of
  partner's asking call leaves it asking** (`PREEMPT_ASK_DOUBLED`): over
  1♠ (3♥) P (3♠) X the pre-empter passed and left the cuebid doubled.
  **Jam over partner's weak jump overcall** (`gib.JAM_WJO_VUL`, in
  `_jam_spot`): with a ten-card fit my first call is game when we are not
  vulnerable ('white', the user's pick; 'fav' for white against red only).
  Three sets of 3,000 fresh deals, all together: **-0.00, +0.49, -0.04 a
  board** (t -0.01, +3.39, -0.26); white vs red only -0.09, +0.40, -0.16;
  without the jump overcaller's pass +0.25, +0.52, +0.14. The pass costs
  about 0.17 a board, games the re-raise found; kept by the user's rule.
  Scripts and scores: the project's `agreed-suit/` folder.
- **No limit raise over partner's weak jump overcall** (`gib.WJO_PLACE`,
  `_place_over_wjo`; the user's rule, 2026-12-01: "limit raises shouldn't
  exist over a preempt", (1♠) 3♥ (P) 3♠ on ♠A54 ♥A84 ♦Q5 ♣QJ954 cue-bid a
  limit raise, 4♥ one down). `_advance` treated every suit overcall alike and
  cue-bid on 3+ support and 10+ HCP. Now the advancer places the contract as
  `preempt` answers a pre-empt opening: 4M on 2+ trumps and WJO_GAME_JUDGE
  (14, the user's pick) judgement points, 3NT balanced with their suit stopped
  on as many, else a pre-emptive raise to three on 3+ trumps and 6+ HCP; no
  cuebid, no 2NT and no 12-14 notrump invitation. 3,000 fresh deals x 3:
  **+0.14, +0.22, +0.25 a board** (t +1.1, +1.8, +2.4); game on 16 +0.03,
  +0.06, +0.27. Project folder `wjo-place/`.
- **Jam over partner's simple major overcall** (`gib.JAM_OVERCALL_VUL`, in
  `_jam_spot`; the user's training deal 30, 2026-11-04: P P 1♠ (2♥) 2♠ with
  ♠AJ752 ♥JT632 ♦J4 ♣J, "west should just jam 4H immediately"). With five
  cards in partner's one- or two-level major overcall my first call is game,
  at any vulnerability ('any', the user's pick). 2,000 fresh deals x 3:
  **+0.14, +0.33, +0.58 a board** (t +1.1, +1.7, +3.0); not vulnerable
  only +0.06, +0.20, +0.23; only after they bid again +0.05, +0.10.
- **No competing past the six level** (`ai.COMPETE_MAX = 6`,
  `_compete_cap`, the last word in `ai_bid_explained`). The same deal
  without the jam ran 2♠ 3♥ 3♠ 4♥ 4♠ 5♥ 5♠ 6♥ 6♠ 7♥: North and East each
  held a void in the other's suit, the fallback's `_place` counted it at
  `SHORT_VOID_TRICKS` (5) and has no ceiling over their bid (`LOTT_MAX`
  caps only GIB's LoTT). Over their bid no call now goes past six:
  -0.08, +0.15, +0.03 a board, ending seven-level runaways (about one
  board in 3,000). A ceiling at five measured -0.39, -0.41; at game -1.06,
  -0.70. A void worth less, to the user's question (3, 2, 1 tricks):
  -0.93, -1.46, -1.71 on seed 7, so it stays 5. Scripts: `runaway-7h/`.
- **No six over their five** (`ai.SIX_OVER_FIVE`, in `_compete_cap`; the
  user's board, 2026-12-01: E 1♣ (1♥) 2♣ (4♠) 5♣ P P (5♠) 6♣ X, -800
  with 5♠ making 11, "bidding 6 over 5 is rarely profitable"). East's 5♣
  and 6♣ both came from `_rebid` -> `_own_suit_raised` -> `_place` on one
  count (7.66 + 2.06 + 5 for the spade void): the second bid added
  nothing. Over their five-level bid no suit bid goes to six. 3,000 fresh
  deals x 3: +0.24, -0.10, -0.10 a board as bid; +0.30, -0.06, +0.01 with
  every failing contested 5+ contract scored as doubled (`rescore.py`;
  people double those, the robots mostly don't). Re-scored that way the
  Nov 13 cap's "6 over their 5" class turns from -2,030 to +4,920 points;
  6 over their 6 stays a loss (their slams make). Measured and dropped:
  no `_rebid` bid at five over theirs -0.73, -0.75, -0.40; a sacrifice
  priced as doubled -0.36, -0.48, -0.01; doubling their five-level bid
  over our game -0.56, -0.43, -0.15 (with a quick trick -0.39, -0.35,
  -0.15: their contract makes doubled, or the double replaces our winning
  push). Scripts: `runaway-6c/`.
- **Partner's choice after our Michaels stands** (`ai.TWO_SUITER_CHOICE`,
  `TWO_SUITER_RAISE_HCP = 17`, `_two_suiter_choice`; the user's deal,
  2026-11-03: 1♠ 2♠ X 3♥ P 4♥ on ♠9 ♥Q8742 ♦AJ ♣AKJT2 opposite ♥A3, -1,700
  doubled). `gib._owns` does not see the Michaels cuebid (`shown_suit` reads
  2♠ as spades), so the overcaller's second call fell to `_rebid`, which
  read partner's 3♥ as partner's own suit with 2/1 values and raised it. Now
  a choice between my two suits (Michaels or Unusual 2NT) promises only a
  preference: with the opponents silent since, pass unless 17+ HCP, which
  bids game; over their bid, compete by the count with partner read as an
  advancer (`PROMISE_ADVANCED`). Expert archives (1996-2002): the Michaels
  bidder passes partner's choice 64-72% of the time (Unusual 2NT 77-88%);
  with the opponents silent, 15-16 HCP 5-5 passed 8 of 9 and 17+ raised 9 of
  14. Three sets of 3,000 fresh deals: **-0.06, +0.10, +0.21 a board**
  (t -0.38, +0.51, +1.33), about 55 auctions each; 16 HCP +0.07, 19 HCP
  +0.10 mean, passing only when they are silent +0.07, all noise. Handing
  the auction to `continuation` instead (`gib.MICHAELS_OWNS`, off): +0.01.
  Scripts and scores: the project's `michaels-raise/` folder.
- **Double, then a new suit, shows 18+ HCP** (`DOUBLE_THEN_SUIT`,
  `_doubler_new_suit`, `_raise_doubler_suit`, `doubler_guard`; the user's
  Bidding training deal, 2026-10-28: 1♥ P P X 2♥ P P 2♠ with 22 HCP was
  alerted as a plain overcall, because after the double the old system's
  overcall code chose it). After a takeout double (our first call, partner
  silent, of a suit bid through 4♥), the doubler's new suit shows 5+ cards
  and 18+ HCP, too strong to overcall, and always reads that alert; a
  doubler without them passes instead (`doubler_guard`, from any branch).
  GIB bids it at the cheapest level, through the two level only
  (`DOUBLER_SUIT_LEVEL`). Advancer raises it on 3+ cards and 6+ HCP, or bids
  game when its judgement points plus 14 (`DOUBLER_SUIT_JUDGE`, an
  18-count's mean) reach it. 20,000 fresh deals: **+0.04, t = +2.4, 123
  auctions changed** (52 better, 27 worse). Through the three level -0.01,
  t = -0.2 (388 changed: the extra three-level suits get doubled); the
  meaning and the pass alone +0.01, t = +1.9. Game at judge 12 instead of
  14 changed nothing.
  At the three level the suit needs 6+ cards (`DOUBLER_SUIT_LEN3`, the
  user's deal, 2026-11-06: 2♦ X P 2♠ passed out with ♠K64 ♥AKJT742 ♦KQ ♣A),
  and the alert says 6+; `doubler_guard` passes a shorter three-level suit.
  3 x 10,000 fresh deals: +0.01/+0.03/0.00 (t +0.18/+1.41/-0.12, 159
  auctions), noise; 7+ cards 0.00, 5+ +0.03/+0.11/-0.15. The losses are
  doublers who used to jump to 4♥ and now stop in 3♥. On the user's own
  deal the pass was double dummy best: ♥AKJT742 opposite a singleton takes
  7 tricks under the second-highest rule.
- **The doubler raises the advance only with extras** (`ADVANCE_RAISE_HCP`,
  `advance_raise_guard`; the user's Bidding training deal 136, 2026-11-21:
  P P P 1♦ P P X P 1♠ P 2♠ on ♠Q32 ♥AQ63 ♦82 ♣J874, alerted "3+ ♠ support, 6+
  points. Limited."). No GIB branch answers (1x) X (P) 1y (P), so the old
  system's `_response` read the advance as an opening and raised on three
  trumps. The double already promised the support: uncontested, the raise
  needs 4+ trumps and 16+ HCP, or three with 19+, and says "Extras after the
  double."; a minimum passes. 3 x 10,000 fresh deals: +0.02/+0.02/+0.08 (t
  +2.45/+1.20/+2.50, 147 auctions, 69 better, 6 worse); 18 HCP measured about
  the same. In competition (a redouble, or they bid after the double) the
  same rule lost (-0.09/-0.04/+0.01), so there the raise stays and its alert
  reads "Competing after the double." The doubler's cuebid of their suit
  after the advance (1♣ X P 1♠ P 2♣) was alerted as a free bid, "5+ ♣, 8+
  points"; it now reads "Cuebid: 18+ HCP, a strong hand." and needs 18+.
- **A five-card major is bid, not doubled** (`NEG_BIDS_FIVE`, the user's
  Bidding training deal, 2026-10-28: 1♦ (1♥) X on ♠AKJT53 ♥8 ♦J83 ♣T62,
  and the spade fit was lost). Over a minor opening the negative double was
  tried before any suit; now an unbid five-card major is bid first, 1M on
  6+ HCP, 2M on 10+, and the double shows exactly four. 10,000 fresh deals:
  **+0.71, t = +6.5, 1,044 auctions changed** (379 better, 198 worse).
  Measured beside it, and left off: opener answering partner's negative
  double only once (`NEG_ANSWER_ONCE`; on that deal opener, having passed
  over 2♦, came back with 3♣ over 2♥): **-0.09, t = -3.7** (10 better, 41
  worse).
- **A major raise counts trump length** (`RAISE_TRUMP_POINTS`, the user's
  deal: 1♥ with ♠K5 ♥K9864 ♦K84 ♣832 raised to 2♥). With four or more
  trumps and under 13 HCP, 2M, 3M or 4M is chosen on HCP plus one point a
  trump past three; that hand is now a 3♥ limit raise, declined. The raise
  alerts drop their HCP ranges ("3+ ♥. Single raise.", "4+ ♥. Limit
  raise."), which a hand counting length would not keep. Alone: **+0.13,
  t = +2.9, 215 auctions changed**. 4M on any five trumps instead: 0.00.
- **Weak twos: the suit by judgement points, by seat and vulnerability**
  (`WEAK_TWO_SUIT_JP`, `WEAK_TWO_SECOND_SEAT`, `_weak_two_suit`; the user's
  training deal, 2026-10-28: ♠J2 ♥QT9865 ♦KT87 ♣6 passed in second seat).
  GIB's "two of the top three honours, or three of the top five" means little
  when the second-highest card wins, so the suit is counted in judgement
  points instead: no minimum at favourable or equal vulnerability, 2 at
  unfavourable, one more in second seat (the user's scheme: favourable
  lightest, unfavourable strictest, first and third lighter than second).
  The alert drops "good suit". 10,000 fresh deals: **+1.31, t = +7.5, 2,081
  auctions changed**. Every bar measured lost to a lower one: no suit test
  +1.41 (beat this by +0.10, t = +2.45, the user kept the scheme), 2+
  points flat +1.15, one of A K Q +0.93, 3+/4+/5+ points +0.84/+0.49/+0.04;
  spreads 0/1/3, 0/2/4 and 0/3/5 +1.18, +1.11, +0.94. With no suit test the
  extra weak twos gained in every seat and vulnerability.
- **Partner's game stands** (`ai.PARTNERS_GAME_STANDS`; the user's training
  deal, 2026-10-28: 1♠ 3♦ P P 3♠ P 4♠ P 5♠ with ♠AJ8432 ♥Q862 ♦— ♣AKQ, -50).
  GIB had no call for opener there, and the previous system read 4♠ as a
  raise, counted 14.7 tricks and, with 4♠ gone, bid the cheapest spade bid its
  count allowed. That system has no slam bidding, so it now passes while
  partner's game is the highest bid (GIB's own calls are untouched). 10,000
  fresh deals: **+0.36 a board, t = +6.0, 184 auctions changed** (88 better,
  10 worse). Never bidding past game at all, over their bids too, cost
  -0.47, t = -3.5: it stopped the robots competing over the opponents' 5-level
  bids.
- **A three-level lone rebid shows six** (`ai.REBID_ALONE_SIX_FROM = 3`; the
  user's rule: no 3♠ on five after a jump overcall). From the three level up,
  repeating the suit with partner silent needs the sixth card whatever the
  points, and alerts "6+ ♠"; below it, five cards and 12+ points still
  rebid ("5+"). **+0.27 a board, t = +3.8, 237 auctions**. Partner raising it
  on two cards as well: +0.28, so left out.
- **A three-level lone rebid needs a seventh card or 16+ HCP**
  (`ai.REBID_ALONE_THREE = (7, 16)`, 2026-11-22, from the survey of calls no
  rule defines, `/mnt/project-files/undefined-followups/`): the six-card
  rebid at the three level with partner silent lost the most of the old
  system's own-suit rebids against par (1♠ (2♣) P (2♠) 3♠ on six spades and
  10 HCP, 4♠ doubled). Fresh deals, 3 x 3,000: **+0.48 / +0.29 / +0.39 a
  board**. Adding a takeout double on shortness instead measured -0.28.
  The same survey's other suggestions are in ROBOT_PROGRESS (11-22); a game
  force with no fit now rebids a six-card suit or raises partner's twice-bid
  suit before the generic 2NT (`gib.GF_NO_FIT_SUITS`, +0.12).
- **Opener bids game over a pre-emptive raise on judgement points**
  (`ai.PREEMPT_RAISE_GAME_JUDGE = 16`, 2026-11-24, from the handoff survey
  rerun; ROADMAP 1.3). In 1x (1y/2y) 3x (P) GIB hands off, and the fallback
  passed every hand as "No extra values.", a 19-count included. Opener now
  bids 4M, or 3NT over a minor with their suit stopped and no shortness, on
  16+ judgement points ("To play, ♠."); the fallback's own 4M there alerts the same.
  Six sets of 3,000 fresh deals: **+0.11 a board**, ahead on five (judge 18:
  +0.03). Opener's rebid over a one-level overcall (NT with a stopper, strong
  rebids) lost -0.05, the overcaller's second five-card suit almost never
  fires; both are in ROBOT_PROGRESS (11-24).
- **Opener reopens, and the passed responder answers** (`ai.REOPENING_DOUBLE`,
  2026-11-24, the handoff survey's biggest family). In 1x (P) P (1y/2y) the
  fallback always passed. Opener now doubles for takeout on a singleton or
  void in their suit and 14+ HCP (`REOPENING_X_HCP`), or bids a second
  five-card suit (14+, a reverse 16+). Partner never leaves the double in:
  the fallback had passed weak hands ("Fewer than 6 points."), reading only
  opener's 1x, and that lost -0.04 a board. It raises opener's suit with 3+
  (a major) or 4+ (a minor), else bids its longest suit, four-card suits up
  the line (the user's rules). Six sets of 3,000 fresh deals: **+0.05 a
  board**, no set negative; leaving it in with 5+ of theirs scored +0.03.
- **Opener's rebid over a one-level overcall** (`ai.OPENER_OVERCALL_REBID`,
  2026-11-24). In 1x (P) 1y (1z) GIB hands off and the fallback passed every
  hand. Opener now bids 1NT on 12-14 balanced with their suit stopped, and on
  16+ unbalanced jumps in a six-card suit or names a new four-card suit (a
  reverse only on 18+, or 16+ with 5-5; a 16-count's 2♦ reverse over 1♣ was
  doubled for 2,110). Responder rebids a six-card suit over the 1NT, or shows
  a second four-card suit below a five-card one, and gives preference to
  opener's first suit (the user's rules; responder's call is otherwise GIB's
  "No game." pass, so the rule also runs after that). Break-even: +0.004 a
  board over nine sets of 3,000 fresh deals; the 18-19 2NT lost (2NT P 3♦ a
  level too high) and is left out. Kept for the bridge, at the user's pick.
- **Three more handoffs, and Lebensohl over their doubled weak two**
  (2026-12-07, the user's rules from the rerun survey; rows in ROBOT_PROGRESS
  12-07). Responder raises partner's doubled pre-empt, 2x/3x (X), to the
  total trumps' level with three or more and otherwise passes
  (`ai.PREEMPT_DOUBLED_RAISE`, +0.09 a board over three sets of 2,000). Over
  1M (1y/2y) 3M (4y), where only the five level is left, opener bids 5M on
  extra shape and otherwise passes (`ai.PREEMPT_RAISE_FIVE = 'five'`, +0.04);
  doubling on extra strength lost (-0.13). Lebensohl, from
  [bridgebum](https://www.bridgebum.com/lebensohl_over_weak_two.php), runs as
  its core only (`gib.LEBENSOHL_WEAK_TWO` with `LEBENSOHL_GF = None`): over
  (2x) X (P) a weak hand that would have to bid at three relays with 2NT,
  partner bids 3♣, and it passes or names its suit; a three-level suit at
  once shows 8+ points (HCP plus length); two of a suit is bid whenever it is
  there; four of a five-card unbid major on 9+ where three is its cheapest.
  Break-even (0.00, 0.00, -0.01). The full convention lost on every version
  tried (-0.05 to -0.32 a board): notrump games, three-level jumps where two
  was there, and the doubler's 3NT acceptances all cost; the game-forcing
  cuebid and 3NT stay behind `LEBENSOHL_GF`. Opener's 2NT after its support
  double and responder's 2y minimum (`gib.SUPPORT_X_2NT`, the user's 18+)
  fired once in 6,000 deals and lost; off. The survey now tags the `ai.py`
  rule behind every handoff (`gib_handoffs.py sites`), and `gaps` leaves out
  the ones a defined rule answers, advancing a takeout double among them: on
  4,000 boards 4,547 of 5,092 handoffs remain real gaps, most of them the
  fallback's generic rebids (`_place`, `_rebid_alone`, `_response`).
- **Three rules from expert calls at the gaps** (2026-12-07, ROBOT_PROGRESS
  12-07). 39,586 championship boards (1996-2002) replayed through the robots:
  of 64,147 expert calls where GIB hands off and no defined rule answers,
  19,459 differ from ours (`/mnt/project-files/expert-gaps/`). Most of the
  families where experts differ most never come up at our tables or GIB
  already covers them, so four rules were built where ours do reach them
  (`ai._expert_gap_rules`). Kept, the user's pick of the positive or neutral
  ones: opener reopens 1x (1y/2y) P (P) with a double on a doubleton in theirs
  and 3+ in both other suits (`EXPERT_REOPEN_TWO`, +0.02); opener reopens
  1x (3y) P (P) with a double on 0-1 of theirs and 13+ judgement points, and
  partner never leaves it in: it raises with three, bids a four-card suit
  (majors first) or its longest suit (`EXPERT_REOPEN_THREE`, +0.11; left in
  with three of theirs it lost -0.08, because 3m doubled made with
  overtricks: a trump stack behind declarer is worth much less here than in
  bridge); responder balances 1x (P) 1y (2z) P (P) with a double on 0-2 of
  theirs and 8+, and opener leaves it in with three of theirs, else raises y
  with three, rebids five of x, or bids a four-card suit (`EXPERT_BALANCE_X`,
  +0.02). Each changes 5 to 17 auctions in 8,000 boards; the three together
  +0.14 a board (+0.05, +0.29, +0.09). The doubler's extras
  over (1x) X (P) 2y (P), a raise, 2NT or a five-card suit, lost (-0.01) and
  stays off (`EXPERT_DOUBLER_EXTRAS`).
- **Every lone rebid shows six; a suit doubled and left in is passed**
  (2026-11-04, the user's board 1♦ P P 1♠ X P P 2♠ on ♠AQT82, and the user's
  rules). `REBID_ALONE_SIX_FROM = 2`: with partner silent, repeating my own
  suit needs the sixth card at the two level too. `ai.LEFT_IN`: when my suit is
  doubled and the doubler's partner passes, the double is for penalty whatever
  its alert said, so I pass rather than bid the suit higher (the guard before
  it fired only on doubles alerted "Penalty"; this one was "18+ HCP, extra
  values"). Championship auctions agree: a natural 5+ card suit at the one or
  two level doubled and passed round, experts passed 150 times, ran 12,
  redoubled 7 and rebid the suit 0; the robots rebid it 8 of 79. 20,000 fresh
  deals (seed 14M, `/mnt/project-files/left-in/`): the pass alone **+0.14 a
  board, t = +5.6** (85 auctions, 68 better, 13 worse); running to another 5+
  card suit +0.13; six alone **+0.50, t = +5.1** (3,436 auctions); both
  **+0.62, t = +6.2**. Split: after their bid +0.32, after their pass +0.25,
  the doubled suit +0.12, and over their takeout double (1♠ P P X 2♠) five
  cards were worth keeping, -0.09 (not refined). An SOS redouble was not
  tried: no robot answers one.
- **Lessons from championship auctions** (2026-10-29; the user's study). The
  robots bid the 14,016 deals of 39,586 championship auctions from
  [ContractBridge/pbn-files](https://github.com/ContractBridge/pbn-files)
  (Bermuda Bowl, Venice Cup, Olympiads, Cap Gemini, Cavendish, Spingold,
  Vanderbilt, 1996-2002), and their calls were compared with the experts' in
  the same spots by shape, fit, level, seat and vulnerability only. The Law of
  Total Tricks holds here, a little more strongly than in bridge: on the 400
  library deals the two sides' tricks in their best fits sum to the trumps
  plus 0.3-0.6. Two rules came out of it, both on:
  - **Reopening after 1x P P** (`BALANCE`, `BALANCE_DISCOUNT = 4`). The
    robots passed 85% of hands without a five-card suit there, experts 30%.
    Every overcall and takeout floor in `_defend` drops 4 HCP in the pass-out
    seat ("Balancing." / "Balancing takeout: 8+ HCP."), the ceilings stay, and
    there is no weak jump. 3,000 fresh deals at three seeds: +0.85, +0.19,
    +0.10 a board (t = +4.2, +0.9, +0.4). A 3 HCP discount was weaker. Those
    runs dropped the overcall ceiling too, so 14-17 HCP passed (found in
    review); keeping it added +0.27 a board (t = +2.9, seed 8M).
  - **Balancing over a weak two** (`BALANCE_WEAK_TWO = 3`, 2026-11-03). In
    the pass-out seat after 2♦/2♥/2♠ P P, a six-card suit balances at the two
    level on 7-17 HCP ("5+ ♠ (6+ under 10 HCP), 7-17 HCP. Balancing."), and a three-level suit
    balance needs six cards: a poor five-card suit plays badly in Second
    Highest (the user's deal: 3♣ on AKQJ K4 42 96432 went -300 doubled). The
    takeout double is unchanged. Experts acted on 7 of 13 hands with a six-card
    suit and 7-10 HCP there, never with 6 or fewer. +0.04, +0.08, +0.07 a
    board on three sets of 3,000 fresh deals, within noise.
  - **The balancing takeout double over a weak two** (`BALANCE_WEAK_TWO_X = 8`,
    `WEAK_TWO_X_PENALTY = 5`, 2026-11-21; the user's deal: West A976 - Q9842
    QJ87 passed 2♥ P P, East's KJ632 trap-passed, 2♥ made). After 2♦/2♥/2♠
    P P, a singleton or void in their suit with 3+ in each other suit doubles
    on 8+ HCP (7 with a void), "Balancing takeout: 7+ HCP. Partner may pass for
    penalty."; partner, who passed the weak two directly, leaves it in with
    five of their suit and two of AKQJT. Six sets of 6,000 fresh deals: -0.05,
    +0.13, +0.07, +0.13, +0.14, +0.16 a board. The double alone was flat; the
    pass on four trumps lost (-0.19 on seed 7). Bids more: the user's call.
  - **A three-level overcall after their 1NT needs six cards**
    (`OVERCALL_3_AFTER_1NT = 6`, 2026-11-13). Once they have bid more than
    the 1NT opening (1NT P 2NT P 3♣ P P), the Cappelletti branch no longer
    applies and the plain overcall took any five cards with 12+ HCP: the
    user's 3♦ on ♠AK ♥Q64 ♦K9842 ♣965 went -500 doubled against -130. Now a
    five-card hand passes there (not a takeout double instead), and six cards
    say "6+ ♦, 12-17 HCP. Overcall." Experts bid a five-card suit there once
    in 118 hands. Three sets of 10,000 fresh deals: +0.06, -0.01, +0.09 a
    board (t = +1.7, -0.3, +2.1; 62-85 auctions changed). Measured and left
    off: six cards for every three-level overcall +0.07, +0.05, +0.34 (about
    730 auctions); six or a good five +0.13, -0.04, +0.09; letting the
    stopped hand double instead lost about 0.05 a board in each case. The user
    chose the narrow rule. Data: /mnt/project-files/overcall-3level/.
  - **One level past the LoTT over their three level** (`LOTT_TOTAL = 18`).
    When they bid and raised their suit to three, and our known fit plus 8 plus
    one for my singleton (two for a void) in it reaches 18, `_total_tricks`
    allows one level more ("Competing: both sides have a fit."). Rare (12-27
    auctions in each set of 3,000 deals) but 35 better and 3 worse: +0.06,
    +0.17, +0.18, t = +2.4 to +2.7 at each seed. Not below `LOTT_TOTAL_HCP = 6`
    (the user's call after review: 3 HCP bid 4♥ over 1♠ 2♥ 3♠), which gives
    back 0.09 a board; staying out when vulnerable cost the same.
  - **The takeout doubler answers partner's cuebid** (`CUE_ANSWER`): 1♥ X P
    2♥ P is forcing, and a 19 HCP doubler used to pass it. An unbid four-card
    major, then notrump with their suit stopped (3NT with 15+), else a minor.
    The robots never cuebid there, so it is for a human partner.
  Measured and left off: balancing over their raise (1x P 2x P P; the robots
  pass 98%, experts act 25-48%) lost 0.14-0.26 a board because the robots'
  penalty doubles punish a light balance; weak jump overcalls by vulnerability
  (experts jump 7% unfavourable, the robots 47%) lost 0.29-0.69, so aggressive
  jumps pay here. Two expert habits failed the double dummy check outright:
  doubling their five-level save instead of bidding on (the robots' 5-over-5
  beat it on all 36 library boards) and fewer trump-stack penalty doubles
  (they break even). Six more expert habits, all more conservative than the
  robots, lost head to head on 3,000 fresh deals: sounder two-level overcalls
  on five cards (-1.15 to -1.43 a board), a takeout double instead of
  overcalling a five-card suit (-0.32), suit quality for three-level pre-empts
  (-0.23 to -0.27), weak jumps only to the two level (-0.53), and sounder
  three-level overcalls of a weak two or five-card minor jump raises (-0.04
  each). A suit-quality gate on the five-card two-level overcall
  (2026-11-04: judgement points, two of AKQ, or six cards) lost too, -0.10 to
  -0.43 a board on 9,000 fresh deals, though experts overcall a poor five-card
  suit on 10-12 HCP only 3% of the time (`/mnt/project-files/overcall-suit/`). Where the robots compete more than experts, the stronger Law of
  Total Tricks here rewards it; what transferred were the spots where the
  robots competed less. The study, scripts and data are in
  `/mnt/project-files/championship-study/`.
- **Uncontested auctions against the championships** (2026-10-31; the user's
  study). The same 14,016 deals, re-bid by the robots of the day: 45% of both
  the robots' and the experts' auctions are uncontested, and on 12,195 pairs
  where both were, by the same side, the contracts differ 68% of the time.
  The robots stop lower: the experts bid game where the robots stay in a
  partscore on 4,588 pairs, the other way round on 153. On about 1,000 of the
  differing deals, solved double dummy under these rules, **the robots beat
  the experts by about 1.3 IMPs a pair**, almost all of it the experts' extra
  games and slams. The one place the experts clearly won was slam: the robots
  jumped to 6NT on points alone (2NT-6NT, 2♣-2♦-3NT-6NT) and went down.
  - **Slam on points at 37** (`SLAM = 37`, was GIB's 33): 6NT, the quantitative
    4NT and the keycard ask all wait for 37 judgement points. Fresh deals,
    head to head, at three seeds (4,000, 6,000 and 6,000 deals): **+0.93,
    +1.07, +0.91 a board, t = +7.0, +9.0, +8.6**, 12 of 418 changed auctions
    worse. The notrump part is most of it (+0.53 to +0.94); 37 and anything
    higher score the same, since the robots' judgement points rarely add up
    that far. This fits "Slam bidding doesn't pay here" above.
  - Measured and left off: opener passing when responder declines a game try
    (1M 2M try 3M) instead of bidding game anyway, -0.01 and -0.08 a board;
    responder passing opener's decline after 1NT, a transfer and 2NT lost
    1,620 points over 42 auctions. Bidding the game after a decline is right
    here more often than it looks.
  - **Count the trumps after a game try** (2026-11-22, the user's board
    1♠ 2♠ 2NT 4♠ -50 and the question "do we need to account for trump length
    more?"). On ~850 short-suit tries, 4M made 34% with 3 trumps opposite 5,
    58% with 4 opposite 5, 64% with 3 opposite 6; where responder's honours
    sat opposite the shortness barely mattered (51% none, 43% with 4+ JP).
    So responder accepts any game try with four trumps (`TRY_FOUR_ACCEPT`,
    `TRY_FOUR_ACCEPT_ALL` for help-suit tries) and opener passes the 3M
    sign-off with five trumps, bidding on with six (`TRY_FIVE_PASS`). Fresh
    deals filtered for a 5-card major opposite 3+, 3 × 40,000: **+0.03,
    -0.01, +0.06 a board** (t +2.6, -0.7, +4.2); either half alone is flat
    or worse. About twice as many auctions stop in 3M as reach game.
  - **The shortness ask** (same day): after 1♠ 2♠ 2NT or 1♥ 2♥ 2♠, 3♣ / 2NT
    asks where the shortness is and opener names it (3♣/3♦/3♥, three of the
    major for the suit with no call of its own). Robot opener answers it; no
    robot asks: asking and stopping when honours sit opposite the shortness
    measured -0.02 to -0.05 a board. `understood_alert` gives the ask its
    meaning for the bidding box (`meanings.gib_alert` / `callMeaning` fall
    back to it). `/mnt/project-files/short-ask/REPORT.md`.
- **Takeout double with both majors** (2026-11-03, the user's board: 1♦ by
  West, North passed ♠AKQ7 ♥QJ92 ♦T98 ♣J4): over a 1♣/1♦ opening, four cards
  in each major and three or fewer of their suit is takeout shape even with a
  doubleton in the other minor (`MAJORS_TAKEOUT`), in the balancing seat too
  on `BALANCE_DISCOUNT` fewer HCP (`MAJORS_TAKEOUT_BALANCE`). Championship
  archive (`/mnt/project-files/double-majors/archive.py`), 4-4 majors, three
  of theirs, 12-14 HCP: experts doubled 24 of 29 over 1♦ and 13 of 21 over
  1♣; with four of theirs, 0 of 20 over 1♦, so that still passes. Measured
  neutral on three sets of 3,000 fresh deals (ROBOT_PROGRESS); kept on the
  user's call, both seats.
- **Four meanings from training deals** (2026-11-02, the user's calls; not
  measured head to head, they are system fixes):
  - `NT_TAKEOUT_TRANSFER_ONLY`: after their notrump opening, a takeout double
    is made only over a plain two-level transfer completion (1NT 2♦ 2♥,
    1NT 2♥ 2♠); never over a super accept (3♥ was doubled, 4♥ made) or
    anything else they bid.
  - `MINOR_RAISE`: 1M 1NT 2m 3m is natural and invitational, 10-11 HCP, four
    diamonds or five clubs (2♣ is often three cards). Before, 3♦ had no
    meaning and 10-11 balanced bid 2NT; opener answers it like any
    three-level invitation (3NT on 13+).
  - `HEART_FIT_RAISE` (2026-11-28, on by the user's pick 11-30): 1♠ 1NT 2♥
    with four or more hearts raises to 3♥ (invitational) from
    `HEART_FIT_INVITE` (10) judgement points, bids 4♥ when its points and
    opener's minimum reach `GAME_MAJOR`, and otherwise passes, never 2NT.
    Before, the 10-11 HCP hand with fewer than three spades bid 2NT whatever
    its hearts (the user's board: down two in 2NT on ♠J6 ♥AK74 ♦K94 ♣9653
    opposite ♠K8754 ♥QJT5 ♦A ♣Q42). 30,000 fresh deals on each of seeds 7M,
    8M, 9M: +0.01, +0.05, +0.04 a board, t 0.8, 3.6, 4.6.
  - `MINOR_PREF_FOUR`: after 1m 1y 1z, responder's minimum 2m preference needs
    four cards, or three with a side singleton or void; a flatter hand bids 1NT
    (the user's board, 1♦ 1♥ 1♠ 2♦ on ♠T4 ♥AQJT5 ♦543 ♣K75). 3,000 fresh deals
    on each of seeds 7M, 8M, 9M: +0.11, +0.13, +0.05 a board, t 1.4-2.5.
  - `THEIR_NT_OVERCALL`: when they overcall our one-level opening with 1NT and
    we pass, they play systems on, so their 2♣ is Stayman and their 2♦/2♥
    transfers are artificial (`_their_artificial`). Opener's double of one
    is lead-directing (`LEAD_DOUBLE`'s terms) and no longer shows 18+.
  - `DELAYED_MINOR`: (1m) P (1x) P (1y) 2m, by the hand that passed over 1m,
    is natural, 6+ cards, a good suit, 10-17 HCP; partner reads it as one
    suit (`_overcall_after_response`), not Michaels. Michaels is the
    immediate cue bid only.
- **Long suits and 2NT in competition** (2026-11-02; the user's items 6 and 20).
  - *A weak advancer with a long suit.* (1♣) 1♦ (1♠) with ♠KT95 ♥QT975432
    ♦7 ♣—: East passed twice, because advancing named a new suit only with
    8+ HCP. In the championship archives, an advancer holding 7+ cards in an
    unbid suit and at most 9 HCP named it at the first turn 51% of the time
    (8+ cards: 79%, often in game); the robots of the day 3%, and 0 of 8 with
    eight. `LONG_ADVANCE`: with 4-9 HCP and 7+ cards, jump one level (to the
    three level at most); with eight in a major, bid game. Alert "7+ ♥, under
    10 HCP. Pre-emptive." Fresh deals: **+0.06, +0.08, +0.06 a board** (t =
    +1.6, +2.3, +1.9). From 0 HCP scored about the same (+0.09, +0.07); 4 is
    kept as the more conservative. The same jump by responder over their
    overcall lost (-0.20, t = -2.2): opener pulls to its own suit.
  - *1M (overcall) 2NT is natural.* Responder's 2NT there shows 11-12 and a
    stopper, but every reader (`shown_suit`, `_partner_min`, `_game_forced`)
    saw only our calls, 1♥ 2NT, and took it for Jacoby: four trumps and a
    game force, so the opener with ♠9 ♥AJ653 ♦AQ86 ♣A93 jumped to 4♥ on a 5-2
    fit (one down; 3NT made). `NATURAL_2NT` reads it naturally (Jacoby still
    after their double, where 2NT is Jordan, and after their cuebid of our
    major). Reading it right and passing every time lost (-0.03, -0.08): the
    old game force reached makeable games by accident. With an accept rule
    (`NATURAL_2NT_ACCEPT = 14`: 4M with six, else 3NT; a minimum passes, or
    3M with six) it is neutral: +0.02, -0.02 a board on about 16 changed
    auctions in 40,000 boards. Accepting at 13 or 15 measured the same or
    worse. Kept as a bug fix: the alerts promised 11-12, so the robot now
    plays the system it explains.
- **Game over a three-level takeout double** (2026-11-04; the user's deal).
  3♥ P P X P with ♠KJT94 ♥AQ7 ♦8 ♣8542: West bid 3♠ and 4♠ made. GIB has no
  note here, so `_advance_double` answers, and its 8+ jump is moot when the
  cheapest answer is already at the three level: 0 HCP and 12 bid the same
  3♠. In the championship archives an advancer over a doubled three-level
  pre-empt, with a five-card unbid major and 8-10 HCP, bid 4M 16 times in 19
  and 3M never (four cards: 3M 11, 4M 6, a cuebid 5). `ADVANCE_GAME_POINTS =
  9` (HCP + length, so 8 HCP and the fifth card) and `ADVANCE_GAME_LEN = 5`:
  bid four of the major wherever its cheapest answer is the three level
  (after 2♠ X P too). Alert "9+ points, 5+ ♠. Game over the double." Fresh
  deals, seeds 7M/8M/9M, 10,000 each: 9 points **+0.06, +0.04, +0.06** (t =
  +2.6, +1.6, +2.5, about 38 auctions a set); 10 points +0.04, +0.02, +0.05;
  11 points +0.05, +0.01, +0.05. The user's request, an exception to staying
  low; 9 picked (`/mnt/project-files/advance-3level-x/`).

**Eight-card overcalls and contested reverses (2026-11-03).** The user's board: 1♣ (1♠) 1NT (P)
with South ♠— ♥AKQT2 ♦43 ♣AKQT95 passed, West's ♠AKJ86542 ♥4 ♦K95 ♣6 bid 1♠, 2♠, 3♠ and 4♠, and
North's four clubs were never shown (5♣ makes). Experts (1996-2002 championships, 39.6k boards) bid
game directly with eight of a major and 9-13 HCP 82% of the time (n=59), so `BLAST_GAME`: over
their one-level suit opening, an eight-card major and 9-15 HCP bids 4M at once. It is rare (+0.05 a
board on fresh deals) but large where it applies: +9.8 to +14.2 a board on deals filtered for such
a hand, t ≈ 9-10. Contested reverses (`REVERSE_CONTESTED`: 2z above x after 1x (y) 1NT or a
one-level new suit, 16+ HCP, 5+ x; responder raises a major, raises a minor with four on 8+ JP
(`REVERSE_MINOR_RAISE`), 3NT only on 12+ JP; opener bids 5m over the raise with 10 cards in the two
suits) are what experts play (median 18 HCP), but they lost on 3 × 4,000 filtered deals at every
setting tried (16+, 18+, five-card reverse suit): opener passing partner's free 1NT or one-level
suit scores better here. On by the user's choice, so the bidding box explains the reverse and the robots answer it.


**Long suits bid game (2026-11-09).** Two of the user's boards. Challenge deal 160: (1♠) 2♥ (P) with
West ♠Q8 ♥A9 ♦— ♣AJ9875432 passed three times (`_advance`: `LONG_ADVANCE` stops at 9 HCP and a
plain new suit needs the two level, so 11 HCP and a three-level suit had no rule); 5♣ makes.
Challenge deal 51: North ♠5 ♥AKQJT9764 ♦J4 ♣3 opened 1♥ (the opening test runs before the 4♥
pre-empt) and rebid 2♥. The user's rule, `LONG_GAME`: an eight-card major or a nine-card minor bids
game, with at least `LONG_GAME_HCP` (4), on the opening (`LONG_GAME_OPEN`, ahead of the pre-empts),
the first call over their opening (ahead of `BLAST_GAME`) and advancer's first call (ahead of
`LONG_ADVANCE`). Alert "8+ ♥. To play." `LONG_ADVANCE_STRONG`: with 10+ HCP and seven or eight
cards, advancer names the suit at the cheapest level, three at most. Fresh deals, seeds 7M/8M/9M,
10,000 each (`/mnt/project-files/long-advance-strong/`): `LONG_GAME` **+0.49, +0.34, +0.19** (t =
+5.7, +5.0, +2.8); without the opening +0.23, +0.21, +0.22; `LONG_ADVANCE_STRONG` alone +0.04,
-0.00, +0.04 (noise); both **+0.53, +0.35, +0.22** (t = +5.6, +4.6, +3.0). On deal 51 itself
hearts by North take 9 tricks double dummy, so 4♥ is down one where 2♥ made an overtrick: the rule wins on
average, not on that board.

- **Artificial calls are read for what they show** (`gib.ARTIFICIAL_READ`,
  the user, 2026-11-22: "I don't want to see artificial bids read as natural
  anymore"). `ai._reads_as` reads each bid from the auction alone: the
  system's uncontested `shown_suit`, `ai._call_shows` (Cappelletti,
  Michaels, the unusual 2NT, Drury, the negative X), Cappelletti's 2♣ and
  its 2♦ relay, transfers over our X of 1NT, and a cue of their suit as
  partner's suit (not of their 1♣/1♦ opening, often short). `ai._bids_by`
  and `_first_namer` use it; the flow in `_previous_system` stays on raw
  calls. Fixed with it: opener raising Drury 2♣ as clubs
  (`_opener_over_forcing_response`), the Cappelletti bidder raising
  partner's choice as partner's own suit (now `_two_suiter_choice`: pass, or
  invite with 15+ HCP or 6-5, `ai.CAPPELLETTI_INVITE_HCP`; never game
  alone, 4♥ X was -1,300; advancer accepts with 10+, 8+ with four trumps),
  a transfer after (1NT) X raised as hearts, a cue over the unusual 2NT
  raised as clubs, and passing partner's cue (`_not_partners_artificial`).
  Fresh deals: -0.05 a board, in the noise; kept as a correctness fix.
  A bid of a suit they showed only by a **double** stays natural
  (`gib.DOUBLE_SHOWN_NATURAL`, the PR #76 review): 1♦ 1♥ X (4+ ♠) 2♠ is the
  pre-emptive spade bid it was alerted as, not a cue showing hearts. Fresh
  deals 3 x 3,000: -0.03, +0.01, +0.03 a board (t -1.85, +0.29, +1.87), 23
  auctions changed (8 better, 14 worse), noise; on so the alerts stay true.
- **Our bids are read with the opponents' in view** (`gib.INTERFERENCE_READ`,
  2026-12-01; the user: "I don't get why we ever ignore the opponents").
  `Ctx.seq` holds our side's bids only, so the readers of what partner showed
  (`shown_suit`, `_shown_lengths`, `agreed_trump`) took 1♥ (2NT) 3♠ (X) for
  "1♥ 3♠", a splinter (seed 9M deal 935, 3♠X -1,100 on seven hearts). Now a
  bid of a suit they showed first is a cuebid, raising partner's last natural
  suit (1♥ (2♣) 3♣ is heart support); once they bid over our opening, the
  splinter, Jacoby 2NT and fourth-suit-forcing conventions are off and those
  calls are natural; their cuebid of our suit isn't their suit. Fresh deals
  3 x 1,000: +0.69, +0.65, +0.19 a board. With it: a short hand runs from
  partner's doubled suit to its own seven-card suit, never past four
  (`MISFIT_RUN` 7); an advancer who passed partner's two-suiter stays passed
  (`ADVANCE_FIRST_ONLY`, deal 16, +0.57, +0.20, +0.11); a passed partner
  with four trumps competes to three over their two-level bid
  (`FOURTH_SEAT_COMPETE`, deal 894). All four on: +0.25, +0.71, +0.56
  (`/mnt/project-files/opp-aware-dec1/RESULTS.md`). Doubling their five-level
  save over our game (`ai.SAVE_DOUBLE`) measured -0.09, +0.01, +0.03 and is off.

## The previous system (`ai.USE_GIB = False`)

- **Everything in this section about `ai_bid` describes the
  PREVIOUS system** (`ai.USE_GIB = False`), which still answers the contested
  situations GIB's notes do not cover. Its rules -- never bid notrump, never
  cuebid, 2/1 forcing one round, game only in a major -- are NOT the robots'
  default any more; GIB's are (see `gib.py` above). The measurements below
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
  evaluation (see below).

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
  (was 76% before `LENGTH_BONUS`; see below for the discipline that bought).
  `tests/test_bidding_rebids.py` pins the level discipline and the 7-level
  regression; the older re-raise cascade it was written for is pinned there too.

## Hand evaluation and bidding research

Fitted from `research/data/dd_pilot.jsonl`, now **complete at 400 deals / 2000 solve
pairs / 4000 declarer-solves**, every deal carrying all five strains (deals 301-400
were added with `--extra-fits 3 --engine rust` in 46 minutes, which also filled the
11 older deals that had been missing strains). Regenerate with
`python research/hand_value.py`. Figures were first taken at 100 deals x 3 strains;
where the larger sample moved them, both are given, because the movement is the lesson.

**Read this before tuning any constant.** Paired across identical deals, the per-deal
score difference has SD 45, so the smallest detectable effect is about 5.2 points per
board at 300 deals, 4.5 at 400, 4.1 at 500, 2.9 at 1000. A power calculation made at 153 deals
predicted `GAME_TRICKS` would need ~306 deals to resolve and the coefficient choice
~492; at 300 deals both predictions held exactly. Current state:

- **`GAME_TRICKS = 10.0`, raised from 9.5 when `LENGTH_BONUS` was added.** The
  older sweep (+77.4 at 9.5 against +75.4 at 9.0, +73.0 at 10.0, +72.2 at 10.5)
  was run when a trump card was worth a flat 1.025. The length bonus adds up to
  ~1.5 tricks to a long-suit partnership's combined count, so 9.5 began firing on
  hands with no game values at all — a seven-card suit with **six points** bid 4S
  and went three down. At 10.0 the head-to-head difference against 9.5 is
  **-0.0 (t = -0.04)**, while game contracts fall 27 → 20, the make rate rises
  65% → 66%, and the declaring-side score recovers +56.3 → +57.2, just above the
  +57.1 it had before the bonus. Turning game off entirely cost **-5.3,
  t = -1.98** in the original sweep. **Do not restore 9.5 without also removing
  the length bonus** — the two constants are on the same scale and move together.
- **The coefficient choice is genuinely immaterial, not merely unresolved.** A refit on
  the full 300 deals scores -0.6 against the shipped set (t = -0.25) while changing the
  contract on 24 deals; the gap *shrank* from -2.1 at 153 deals. Leave them alone.

Do not "improve" these constants against an unpaired mean; that is fitting noise.

- **`eval_hand_sh` has no predictive power.** Against real double dummy tricks it
  scores r = -0.035 (R^2 = 0.001), and r = -0.138 in notrump — slightly *negative*.
  Standard HCP is barely better (R^2 = 0.020). It ranks A+K (+4.0) and A-K-Q (+5.5)
  highest, which are close to the worst holdings in this variant. This needs
  replacing outright, not retuning.
- **Trump length is the dominant term**: +1.029 tricks per combined trump card
  (t = 33) in the full rank model, +1.025 in the reduced point count below. Fit
  length alone gives R^2 = 0.700 — worth about 3x a queen, per card.
- **The honour hierarchy is inverted at the top** (suit contracts, n=400): Q +0.352,
  K +0.343, A +0.186 — the ace is not significant (se 0.111, t = 1.69) and sits
  *below* the ten's +0.194. The ace belongs with the tens: it can never win a
  contested trick, so it only scores as the sole card of the winning suit.
- **The fitted point count** (per card, summed over the partnership's 26 cards;
  additive per hand, so each player counts their own and partner adds):
  trump card +1.025, K or Q +0.281, A/10/9 +0.117, J/8/7/6/5 -0.094, 4/3/2 -0.199,
  intercept ~0. In-sample R^2 0.746, out-of-sample 0.740 at 100 deals. **That R^2 is
  population-dependent and was flattering.** It was measured over a set mixing each
  side's best fit with contracts the AI never bids, and the extra spread in trump
  length inflates it. Refit on the population the AI actually bids — its own best fit,
  declaring — the same model explains only **R^2 0.362 (out-of-sample 0.348)**. The
  count is well calibrated there (bias -0.06 tricks, r = +0.704, MAE 1.07 with both
  hands known); it just explains less of a narrower range. Quote R^2 with its
  population attached.
- **Notrump is almost never right — but "never" was a small-sample artifact.** At 100
  deals the suit won 91%, tied 9% and lost **0 of 172**. At 300 deals it wins 89%, ties
  10% and **loses 7 of 600 (1%)**, and at 400 deals 9 of 800 (1%) — so 1% is the stable rate, and the original zero was
  an artifact. The conclusion (do not bid it) is untouched; the
  absolute claim was wrong, and is just the kind of zero a larger sample kills. Mean gap -2.65
  tricks, widening to -3.62 on 9+ card fits. NT tricks are also near-unpredictable
  (R^2 = 0.169 with all 13 rank counts; best single correlate is queens, r = +0.243).
  Don't "improve" the notrump evaluation — the fix is to stop bidding notrump.
  A viable niche was searched for and does not exist. Tried: balanced hands, 24+ and
  26+ HCP, 7-card (the worst possible) fits, minor-only fits, and notrump at the 1-
  and 2-levels as a cheap partscore. Compared at the SAME level the suit wins every
  subset; on 7-card fits the suit beat notrump in tricks 4/9, tied 5/9, lost 0/9.
  Beware the trap that caught a first pass here: 1NT appeared to beat "2 of our fit"
  on 7-card fits, but that compares different levels — the real finding was "don't bid
  2 on a 4-3 fit". Notrump's scoring premium (40 for the first trick against 30/20)
  is worth 10-20 points; its trick deficit averages 2.65, worth far more.
  Prediction fails too: notrump tricks reach only R^2 = 0.229 using all 13 rank
  counts plus shape and mechanism features. A "bid 3NT when the model predicts it"
  policy loses at every threshold, and where the model is most confident 0% of those
  contracts made — worse than the 10% base rate. Mechanism features (cards an
  opponent holds a higher card in; cards that top their suit outright) explained
  R^2 = 0.003. That hypothesis is dead; don't revive it without new evidence.
- **Undoubled overtricks score the same as contracted tricks**, so underbidding is
  nearly free and the only prize for a higher contract is the game bonus. Game is
  rare: 4M makeable 28%, 5m 11%, 3NT 10%. Mean score per board: always-2-of-our-fit
  +81.6 (made 75%), the recommended policy (2 of our fit, 4M when the count reaches
  9.5) +86.0 (made 71%), fit-6 capped at 3 +65.8, always 3NT -114.8, oracle +175.1.
- **Scores, old against new `ai_bid`.** The pre-rewrite version scored **-1.5 per
  board**: 40% notrump contracts, 74% at the 3-level or higher, 48% in the side's own
  longest fit. The rewrite scores **+79.6 per board over the full 300 deals**, with 291
  of 292 contracts scorable: 0% notrump, 8% at the 3-level or higher, 80% in the side's
  own longest fit, 74% made. Two earlier figures are superseded: **+88.9** (100 deals,
  only 80 of 96 scorable) and **+66.3** (153 deals). Coverage is what moved them — the
  extra strains exposed contracts that could not previously be scored.
- **Fit-finding is not the hard part.** If each partner shows only their longest
  suit, a natural auction reaches the true best combined fit 94% of the time (mean
  loss 0.08 cards); showing every 4+ suit reaches it 100%.
- **Bid game only in a major**, when the count predicts >= 9.5 tricks: 4M scores
  +202 there against +157 for 2M. Never 5-of-a-minor.
- Deals are genuinely competitive: both sides' tricks in their own best fits sum to
  17.23 on average (not 13), and both sides can take 7+ tricks in 81% of deals. A
  flat 1-level policy scores best in isolation (+105) but is not actually available.

- **Where the remaining points are, and why most are out of reach.** The gap to an
  oracle bidding exactly what makes is 121 points per board: 68% level error, 32%
  strain error. The level error is dominated by missed slams — 26 contracts wanted a
  level 2+ higher, the worst being 2D taking 11 tricks where 6H scores +980 against
  +150. **This is not a fixable bidding-logic gap.** On every deal where 12 tricks were
  available, even the TRUE combined count with both hands known justified only level
  3-5, because the count's MAE is 1.07 tricks and slams need precision at the very top
  of the range. Bidding at the ceiling instead of the cheapest raise was tried and
  measured: 5 deals changed, 4 got worse (paired t = -1.41).
- **The level policy is already near its ceiling given this evaluation.** The AI bids a
  mean level of 1.90; the true combined count justifies 1.87. What it cannot see is the
  2.49 that actual tricks justify — that needs a better evaluation, not better rules.
- **The evaluator is at the information ceiling of card counting. This avenue is
  closed — do not reopen it without a new idea, not just new features.** Searched with
  `research/evaluator_search.py` and follow-ups over 2378 suit solves, 5-fold
  cross-validated and grouped by deal:
  - shipped 5-term model: **OOS MAE 1.144**
  - splitting honours by trump/side, adding voids, singletons, doubletons, longest
    side suit — every combination: **1.138 to 1.154**, i.e. nothing
  - all 13 ranks x trump/side (26 terms): **1.146**, no better than five
  - squares and all pairwise interactions: **1.145**, no better
  - non-additive joint partnership structure (top-k trumps held, trump split between
    the hands, combined side shape): **1.219, worse alone**, and 39 terms combining
    everything reach only **1.143**. So the per-hand additivity constraint that makes
    the count usable in an auction costs essentially nothing.
  - The one real gain is that **trump length is not linear**: free dummies per length
    give MAE **1.110**. The linear term over-credits long fits badly — at 11 trumps it
    predicts 11.49 tricks against an actual 9.94, because with 11 of 13 trumps the
    opponents hold two and extra trumps stop converting under the second-highest rule.
    Implemented as a correction inside the auction it changed 7 deals of 299, was worse
    on 4, **t = -0.83**. Real in MAE, invisible in score. Not shipped.
  - **Why it cannot go further:** feature vectors that occur more than once differ by
    **0.754 tricks** on average, because the other 26 cards decide the rest and a
    bidder never sees them. Double dummy tricks come from a search over play, not a
    formula, and no count of one partnership's cards can cross that floor.
- **What the remaining ~80 points/board would actually need.** Simulating an evaluator
  with error sigma and bidding `level = round(estimate) - 6` scores +158 per board at
  sigma 0 against ~+68 at today's accuracy — so accuracy is worth 10-20x any rule
  change (all of which measured within +/-5 and none significant). But a perfect
  evaluator with that trivial policy reaches +157.6 against the oracle's +159.3, which
  says the *policy* is finished and only the *evaluation* is short. Since the
  evaluation is at its informational ceiling, the only avenue left is **search at bid
  time** (single-dummy sampling through `bridge/solver`), which is not bound by the
  0.754 floor. Cost is the obstacle: a full-deal solve is 9s even in Rust, so ~100
  samples is ~15 minutes per bid. Viable only for a few mid-play decisions, not an
  auction.
- **A partner who has PASSED is still modelled as one who bid.** `_rebid_alone`
  values a silent partner at `PROMISE_RESPONDED_1` (2.89), which is what a partner
  who actually responded promises; a pass denies values, so the true figure is
  lower. The effect is masked rather than harmful — the level cap fires first, so
  the AI passes anyway where it matters (deal 4: 15 points and five spades,
  combined 7.97, ceiling 1) — and correcting it downward would only make the AI
  more conservative. Worth a measurement if the partner model is revisited.
- The AI's combined estimate (own hand + the `PROMISE_*` constants (`PROMISE_SHIFT`, `PROMISE_OPENED`, ...)) runs **+1.8 tricks high**
  and correlates only r = +0.20 with actual tricks, against r = +0.70 for the true
  count. A better partner model is the most promising open lead, but nothing at n=153
  can be validated against the noise floor.

Known-thin evidence, worst first — treat these as provisional:
- Most tuning is now **below the noise floor** (see the warning at the top of this
  section). Further constant-fiddling needs a much larger dataset, not more cleverness.
- The **game trigger still fires rarely in live auctions** (it changes only 7 deals in
  300 against never bidding game), which is why proving it needs so many boards. The
  policy analysis, which sees the true combined count rather than the auction's
  estimate, puts game clearly ahead at count >= 9.5 (n=55, +182.5 against +157.8) and
  clearly behind at >= 9.0 (+142.4 against +150.4). 9.5 is the right edge.
  **At 400 deals the 9.0 row flipped**: +154.1 against +150.8 (n=131), a 3.3-point
  game lead, while 9.5 kept its lead but narrowed to +170.4 against +154.7 (n=81).
  A 3-point swing on ~130 boards is well inside the noise floor, so this is "the
  edge sits somewhere in 9.0-9.5", not evidence to move it — and `GAME_TRICKS`
  is 10.0 in the live auction anyway because of `LENGTH_BONUS`.
- The **ace's estimate has wandered with sample size** — +0.186 (t=1.69, not
  significant) at 100 deals, +0.221 (t=3.51) at 153, +0.097 (t=2.47) at 300, **+0.080 (t=2.32) at 400**.
  At 300 deals it is significantly positive but the *smallest* of the top six ranks,
  sitting below the ten (+0.210), the jack (+0.184) and the nine (+0.172) — a stronger
  form of the original finding, not a weaker one. K (+0.418) and Q (+0.398) carry the
  hand. At 400 the ordering holds: K +0.438, Q +0.365, J +0.225, 10 +0.203,
  9 +0.202, and the 8 (+0.123, t=3.37) has now also overtaken the ace. This wandering is why `hand_value.py` prints live t-statistics rather than a
  hard-coded verdict.
- Deals with 12+ tricks remain rare (4 of 153).
