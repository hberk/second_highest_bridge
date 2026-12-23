# Bidding and hand evaluation

The robots' bidding: GIB (the default), the previous fitted system that still
answers contested auctions, and the research behind every constant. **Read the
two-metrics warning ([BIDDING_PREVIOUS.md](BIDDING_PREVIOUS.md), "TWO
METRICS") and the noise floor ([BIDDING_RESEARCH.md](BIDDING_RESEARCH.md))
before tuning anything.**

| file | what |
|---|---|
| this one | GIB 2/1 (`gib.py`), the default system: what each rule does now |
| [BIDDING_PREVIOUS.md](BIDDING_PREVIOUS.md) | the previous system (`ai_bid` with `ai.USE_GIB = False`), which still answers the contested auctions GIB doesn't cover, and the two-metrics warning |
| [BIDDING_RESEARCH.md](BIDDING_RESEARCH.md) | hand evaluation and the research behind every constant: the dataset fits and the noise floor |
| [archive/2026-12-19-bidding.md](archive/2026-12-19-bidding.md) | every rule's full write-up as of 2026-12-19: the board it came from, the versions tried and each measurement |

Each rule below is a switch in `gib.py` (or `ai.py` where named `ai.`), on
unless it says off, mirrored line for line in `frontend/src/lib/engine/`. Its
measurement is a row in [ROBOT_PROGRESS.md](ROBOT_PROGRESS.md) or its monthly
archives; search those and the archived write-up before re-proposing a rule,
because many were measured and left off. The owner's standing rules for new
bidding work are in [CLAUDE.md](../CLAUDE.md) ("How changes ship"): more
conservative, the whole auction read, artificial calls never read as natural,
judgement points rather than HCP.

## GIB 2/1 (`gib.py`), the default

**`gib.py`** is the robots' bidding system: **GIB 2/1 game force**, from BBO's
[GIB system notes](https://www.bridgebase.com/doc/gib_system_notes.php), adopted
in full at the user's request because it is the system players know. 5-card
majors, 15-17 1NT, 20-21 2NT, strong 2♣, weak twos, 2/1 game forcing, 1NT
forcing, Jacoby 2NT, splinters, inverted minors, Soloway jump shifts, two-way
game tries, Reverse Drury, new minor and fourth suit forcing; Stayman, Jacoby
and Texas transfers, Smolen, minor-suit Stayman, minor transfers, shortness
bids, Gerber and quantitative 4NT over notrump; RKCB 0314 with queen and king
asks, DOPI; negative (through 3♠), support (through 2♥), responsive and takeout
(through 4♥) doubles, weak jump overcalls, 1NT overcall, Michaels, Unusual 2NT,
unusual-vs-unusual and the defence to Michaels (bridgebum), leaping minors over
weak twos, Cappelletti, Lebensohl, Jordan 2NT. `ai.ai_bid_explained` asks
`gib.gib_bid` first; it returns None only for contested auctions the notes
leave to judgement, where `ai.py`'s previous logic answers.

- **Measured against the previous system and adopted anyway, by choice**: -6.6
  a board head to head (t = -2.99). Game and notrump are rarely right in this
  variant, and the user chose familiarity over score. **Do not "fix" GIB
  toward the measured system.** The previous system stays intact behind
  `ai.USE_GIB = False` (`settingsAi.useGib` in the port) for comparisons.
- **GIB judges level on this game's card values** (`Hand.judge`, judgement
  points or JP): K=Q=3, A=10=9=1, scaled to 40 a deck, from the fitted trick
  values. What a bid *shows* stays HCP (its alert quotes HCP); whether to stop,
  invite, bid game or try for slam uses JP. `JUDGE_BY_VARIANT = False` restores
  HCP.
- `gib.ILLEGAL` records any call a branch produced that wasn't legal; the guard
  in `gib_bid` substitutes a legal one, and `tests/test_gib.py` asserts the list
  stays empty over 600 auctions.
- **Alerts** quote HCP where GIB does, and "points" only where the branch
  enforces it. An artificial call's alert says "Artificial" and is exempt from
  naming its own suit; `_name_the_suit` appends the suit to any other suit bid's
  alert, so the text depends on the call alone (CLAUDE.md's alert guardrail).

## Measuring a bidding change

- `research/gib_h2h.py SWITCH` (or function names): the variant at N/S against
  the robots without it, then swapped, over the 400 library deals × 4 dealers,
  each contract at its double dummy result. The library is often too small and
  has pointed the wrong way (a light overcall scored +1.5 there and -0.9 on
  fresh deals).
- `research/gib_fresh_h2h.py bid | solve | score`: fresh random deals, solving
  only the contracts a change moves (Rust engine, cached). Seeds 7M, 8M and 9M
  at 2,000 deals each is the usual check (1,000 for a combined PR); no
  10,000-deal runs unless asked.
- `research/gib_handoffs.py`: where GIB hands the call to the fallback
  (`gaps` lists only real gaps, `sites` names the `ai.py` rule behind each).
  14.5% of calls on 49% of boards on 2026-11-24, nearly all second-round calls
  in contested auctions. The open gaps are B2 in
  [REQUIREMENTS.md](REQUIREMENTS.md).
- Expert comparisons: `research/usbc_robots.py`, `usbc_report.py` and
  `usbc_trace.py` (8,926 USBC vugraph deals, robots against experts call by
  call); the championship PBN archive (ContractBridge/pbn-files, 1996-2002) for
  the older studies below.

## Reading the auction

- **Artificial calls are read for what they show** (`ARTIFICIAL_READ`):
  `ai._reads_as` reads each bid from the auction alone (the uncontested
  `shown_suit`, `ai._call_shows` for Cappelletti, Michaels, the unusual 2NT,
  Drury and the negative X, transfers over our X of 1NT, a cue of their suit as
  partner's suit). A suit they showed only by a **double** stays natural
  (`DOUBLE_SHOWN_NATURAL`). The Cappelletti bidder passes partner's choice or
  invites with 15+ or 6-5 (`ai.CAPPELLETTI_INVITE_HCP`), never game alone.
- **Our bids are read with the opponents' in view** (`INTERFERENCE_READ`): a
  bid of a suit they showed first is a cuebid raising partner's last natural
  suit; once they bid over our opening, splinters, Jacoby 2NT and fourth suit
  forcing are off and those calls are natural; their cuebid of our suit isn't
  their suit. With it: `MISFIT_RUN` 7 (a short hand runs from partner's doubled
  suit to its own seven-card suit, never past four), `ADVANCE_FIRST_ONLY` (an
  advancer who passed partner's two-suiter stays passed), `FOURTH_SEAT_COMPETE`
  (a passed partner with four trumps competes to three over their two-level
  bid). `ai.SAVE_DOUBLE` (double their five-level save over our game) is
  **off**.
- **Their artificial bid shows its shown suit** (`THEIR_SHOWN_SUITS`): over 1NT
  P 2♦, diamonds are not theirs, but only to a hand that can bid them at the
  three level (6+ cards, 12+ HCP, `SHOWN_SUIT_LEN`, `SHOWN_SUIT_HCP`);
  `SHOWN_SUIT_PARTNER` makes partner read it the same way.
- **Our natural overcall is not an opening** (`OVERCALL_READ`, with
  `VALUES_AT_FOUR`): (1♦) 2♣ is not a strong 2♣, 2♦/2♥/2♠ not a weak two, and
  a one-level overcall's later bids don't follow 2/1 rules. `BALANCE_READ`:
  the same in the pass-out seat, floor 4 HCP lower. `NATURAL_2C`: a natural
  2♣ overcall is clubs everywhere (over 1♣ it stays Michaels).
- **Their contract is not our game reached** (`THEIR_CONTRACT_DOUBLE`,
  `_over_their_contract`): `continuation` no longer passes "Game reached" when
  they outbid our game or bid 3NT themselves.
- **Partner's raise of my own suit is agreed** (`ai.OWN_SUIT_RAISED`), not
  partner's suit.
- **Partner's game stands** (`ai.PARTNERS_GAME_STANDS`), and a pass over
  partner's call stands (`ai.STOOD_PASS`, `tests/test_stood_pass.py`).

## Opening and pre-empts

- **Weak twos: the suit by judgement points, by seat and vulnerability**
  (`WEAK_TWO_SUIT_JP`, `WEAK_TWO_SECOND_SEAT`, `_weak_two_suit`). GIB's honour
  test means little when the second-highest card wins, so the suit is counted
  in JP: no minimum at favourable or equal vulnerability, 2 at unfavourable,
  one more in second seat. The alert drops "good suit". +1.31 a board.
- **Pre-empts from 3 HCP at favourable vulnerability** (`PREEMPT_FAV_MIN = 3`,
  from the USBC study; `WEAK` is 5-10 otherwise).
- **Eight-card minors open at four, seven at three** (`PREEMPT_FOUR_MINOR`,
  `JAM_OPENINGS` 1-4): 5-10 HCP like 4M.
- **A fourth-seat two-bid shows exactly six**; seven opens 1M.
- **A pre-emptor does not bid again unless partner asks** (`ai.PREEMPTOR_PASSES`;
  not after 2♣, notrump or a sound fourth-seat two-bid).
- **A 2♣ rebid shows six clubs** (`CLUB_REBID_LEN`): five only in unusual
  shapes. **Every lone rebid shows six** (`ai.REBID_ALONE_SIX_FROM = 2`); at the
  three level it needs a seventh card or 16+ HCP (`ai.REBID_ALONE_THREE`).

## Uncontested auctions

- **Game by points** (`GAME`, `GAME_MAJOR`, `NT_GAME`, `MAJOR_OVER_3NT`,
  `RESPONSE_MIN`, `LOTT_MAX`). 3NT here makes about 13% of the time at almost
  any HCP, against 26% for a major game on an 8-card fit, so `GAME` (3NT, a
  minor, `continuation`'s values) is **32** JP and `GAME_MAJOR` **26**.
  Opposite our 1NT/2NT, `NT_GAME` is 28 to keep the invite and Stayman
  structure. `MAJOR_OVER_3NT` (`_major_over_notrump`): bid 4M instead of 3NT
  (or over partner's 3NT) when the hands are known to hold eight. Responses
  need 7+ (`RESPONSE_MIN`).
- **Count the fit** (`FIT_COUNT`, `_fit_bonus`): where GIB judges game once a
  fit is known, JP gain `FIT_POINTS` (3) per trump past eight.
- **Shortness once a fit is agreed** (`SHORT_VOID_TRICKS` 5,
  `SHORT_SINGLETON_TRICKS` 1, `ai._with_shortness`).
- **A game force is never passed below game** (`GF_NO_PASS`, `GF_2NT`,
  `GF_MINOR_STOP`, `_forced_to_game`).
- **After a single raise, 1M-2M** (`_game_try`, `responder_rebid`): opener's
  splinter (`SELF_SPLINTER`, 18+), two-way game tries, the short-suit try's
  shortness ask (`_short_ask`), and responder with a 4-4 fit counts its
  shortness (`RAISE_TRY_GAME`).
- **A major raise counts trump length** (`RAISE_TRUMP_POINTS`): with 4+ trumps
  and under 13 HCP, HCP plus one a trump past three.
- **Responder to 1m with 5-5 in the majors bids 1♠ first** (`SPADES_FIRST_55`).
- **A light response short in opener's minor** (`SHORT_RESPONSE_MIN`): 5-6 HCP
  and a singleton or void in partner's minor bids a four-card suit at the one
  level.
- **Preference**: `FIVE_TWO_PREFERENCE` (5-2 in a first suit that promised five
  over 4-3 in a second), `PREFER_OVER_2NT` (after 1M 1y 2m an invitational
  responder with a doubleton in M bids 2M, not 2NT), `HEART_FIT_RAISE`
  (1♠-1NT-2♥ with four hearts raises or passes, not 2NT), `MINOR_PREF_FOUR`
  (responder's 2m preference after 1m-1y-1z needs four), `ai.OPENER_TWO_SUITS`
  and `BACK_TO_FIRST` (back to opener's or partner's first, longer suit).
- **New minor forcing answered low** (`NMF_ACCEPT`, `_after_nmf`) and **3♣
  checkback over opener's 2NT rebid**.
- **Smolen over 1NT and 2NT** (`_smolen`): 5-4 majors with game values use
  Stayman and jump in the four-card major.
- **Minor-suit games**: the invitational 3m raise promises four
  (`MINOR_RAISE_FOUR`) and opener counts its shortness (`MINOR_RAISE_GAME` 21);
  no 3NT on a minor fit with a short suit (`MINOR_NO_3NT`,
  `_minor_not_notrump`); no game on a known 8-card minor fit outside a game
  force (`GAME_MINOR_8` 38, `GAME_MINOR_DOWN`; `GAME_MINOR_DOWN_OVERCALL`
  **off**); `MINOR_NO_3NT_PASS`. **Off**: `MINOR_SHOW_SHORT` (opener shows
  shortness over the 3m invitation), `MINOR_INVITE_9/10` (4m as an invitation).
- **Bid the fit, not 3NT** (`FIT_OVER_3NT`, `_fit_over_notrump`): where a rule
  would bid 3NT "To play" and the auction has shown an eight-card fit in a suit
  they haven't bid, bid the suit at the same level or one lower.
- **Slam**: settled as not paying here (the robots' slam deals mostly end with
  the opponents buying the hand or a stop in game); no slam tuning without a
  new idea.

## Notrump structures

- **Stayman when they overcall it** (`STAYMAN_CONTESTED`): opener still shows a
  four-card major at Stayman's answer level; responder raises a shown major as
  uncontested, else passes (no 3NT, no 2NT invitation). With no fit:
  `STAYMAN_OPENER_3NT` (a 2NT opener's 3NT with a stopper), `STAYMAN_PENALTY_X`
  (four of their suit and a stopper doubles), `STAYMAN_RESPONDER_3NT`.
  `STAYMAN_3NT_OTHER_MAJOR`.
- **Systems on over our 1NT overcall** (`Ctx.nt_overcall`), every round while
  they pass. After (1x) 1NT (2y): Lebensohl as over our opening
  (`NT_OVERCALL_LEBENSOHL`), a bid of x is Stayman, never natural
  (`NT_OVERCALL_STAYMAN`, 10+ HCP), Texas stays on.
- **Lebensohl over their doubled weak two**, its core only
  (`LEBENSOHL_WEAK_TWO`, `LEBENSOHL_GF = None`): a weak hand that must bid at
  three relays with 2NT. The full convention lost on every version tried. The
  relayer names his suit after the runout double (`LEBENSOHL_RELAYER_FIX`).
- **Our penalty double of their 1NT**: for balanced hands (`NT_X_SHAPE =
  'two'`: an unbalanced 15+ hand with a Cappelletti two-suiter bids it);
  systems on for the doubler's partner, pulling only with a Jacoby or Texas
  transfer (`NT_X_SYSTEMS`).
- **Systems on over their 2♣ overcall of our 1NT** (`NT_2C_SYSTEMS`: X is
  Stayman, 2♦/2♥ transfer), and **a doubled or overcalled systems-on
  transfer** (`TRANSFER_INTERFERED`).
- **Runouts after our 1NT is penalty-doubled** (`NT_RUNOUTS`, `_nt_runout`):
  the user's DONT-like system; the notrump bidder never uses Stayman or
  transfers.
- **Cappelletti** over their 1NT, direct only (`CAPPELLETTI_DIRECT_ONLY`):
  6-4 in the majors bids 2♣, not 2♦ (`CAPPELLETTI_SIX_FOUR`); a six-card major
  bids below 10 HCP from 8 JP (`CAPPELLETTI_SIX_JP`); the 2♦ relay is
  answered (`RELAY_ANSWER`); our 2♣ over 1NT is the one-suiter, 10+ (8 JP with a six-card major) and not
  game forcing (`OVER_1NT_2C`, `OVERCALL_AFTER_RESPONSE`).
- **After their notrump**: a takeout double only over a plain two-level
  transfer completion (`NT_TAKEOUT_TRANSFER_ONLY`). Fourth seat over 1x-P-1NT
  bids a natural 5+ suit on 12-17 or doubles for takeout
  (`OVER_NT_RESPONSE = 'x'`). Six of a major after a transfer bids 4M with game
  values or 3M to invite (`SIX_CARD_TRANSFER_REBID`).

## Competing: our side opened

- **Responder's one-level new suit is forcing over their overcall or double**
  (`ONE_LEVEL_FORCING`, `ONE_LEVEL_RESPONDER`), unless fourth hand bids.
- **A five-card major is bid, not doubled** (`NEG_BIDS_FIVE`): over a minor
  opening, 1M on 6+, 2M on 10+.
- **After the negative double**: the doubler's preference (`NEG_PREFERENCE`),
  game tries after it (`NEG_FIT_GAME_HCP`), opener when they bid over it
  (`_negative_double_competed`), and the negative doubler raises opener's 1NT
  rebid (`NEG_X_NT_RAISE` 14-16).
- **Opener after they overcall the response** (`_rebid_over_their_overcall`)
  and **opener's rebid over a one-level overcall** (`ai.OPENER_OVERCALL_REBID`);
  with 4+ in a lower fourth suit and at most two of partner's, opener bids it
  at the two level (`ai.USBC_OPENER_NEW_SUIT`).
- **Opener no longer doubles for "extra values"** (`EXTRAS_DOUBLE = False`).
- **Opener's 1NT after their balance** (`BALANCED_AFTER_BALANCE`, 2026-12-22):
  1x P P 1y 1NT is 18-19 HCP, balanced, y stopped (`REBID_2NT`'s range); it
  had no meaning and every such hand passed.
- **Responder's free raise of a minor over their overcall**
  (`RESPONDER_MINOR_RAISE_FOUR`, 2026-12-22): 1m (overcall) 2m needs four,
  or three with a side singleton or void (`ai.MINOR_RAISE_SHORT`'s rule).
- **Support doubles**: a raise beside one shows four (`support_x_raise`);
  free bids after they bid again (`SUPPORT_X_FREE = 5`, `SUPPORT_X_INVITE`).
  `SUPPORT_X_2NT` is **off**.
- **Reopening**: opener doubles 1x (y) P (P) on 0-1 of theirs, or 2 with 15+
  (`_reopening`, `REOPEN_DOUBLETON_HCP`), and responder answers, passing for
  penalty with 4+ of theirs and two top honours. 1x (P) P (1y/2y): opener
  reopens (`ai.REOPENING_DOUBLE`, `REOPENING_X_HCP` 14). From expert calls:
  `EXPERT_REOPEN_TWO`, `EXPERT_REOPEN_THREE` (partner always takes it out),
  `EXPERT_BALANCE_X` (responder balances 1x (P) 1y (2z) P (P)); the answers
  never bid their suit (`EXPERT_ANSWER_NOT_THEIRS`). `EXPERT_DOUBLER_EXTRAS` is
  **off**.
- **Game over a three-level jump overcall** (`JUMP_OVERCALL_GAME`): 1M (3x) with
  3+ support and 11+ HCP bids 4M.
- **Cuebid raises**: show support to the LoTT (`CUE_RAISE_FIT`); one that forces
  the three level needs four trumps or 12+ JP (`CUE_LIMIT_AT_3`); 2NT is the
  limit raise when the cuebid would pass three of our suit (`CUE_2NT`);
  responder's cuebid raise of a minor needs 4+ diamonds or 5+ clubs
  (`CUE_MINOR_SUPPORT`); after the limit cuebid opener passes a minimum and
  competes from 12 JP (`CUE_RAISE_MIN_PASS`, `CUE_RAISE_COMPETE`); the
  cuebidder bids five of partner's minor after the sign-off on 17 JP
  (`CUE_MINOR_GAME`, `CUE_MINOR_GAME_SHORT`).
- **The pre-emptive jump raise of a minor needs five trumps**
  (`PREEMPT_MINOR_FIVE`).
- **A passed responder raises to the two level over a balancing action**
  (`PASSED_RESPONDER_RAISE`); a passed advancer who passed freely doesn't answer
  later (`PASSED_ADVANCER_STANDS`).
- **Pre-emptive raises**: opener bids game over partner's pre-emptive raise on
  16 JP (`ai.PREEMPT_RAISE_GAME_JUDGE`); over 1M (1y/2y) 3M (4y) opener bids 5M
  on extra shape (`ai.PREEMPT_RAISE_FIVE = 'five'`); responder raises
  partner's doubled pre-empt to the total trumps' level (`ai.PREEMPT_DOUBLED_RAISE`);
  a free bid over partner's pre-empt values it as a pre-empt
  (`PROMISE_PREEMPT`), and so does a rebid of my own suit
  (`ai.REBID_PROMISE_PREEMPT`). Reading partner's pre-emptive raise as a
  raise to the LoTT (2026-12-08) measured worse and is not built in.
- **Defence to their two-suiter** (`MICHAELS_DEFENSE`, `UNUSUAL_DEFENSE`, from
  bridgebum): X shows values (10+ JP), the higher cuebid is a limit raise or
  better, the lower one five of the fourth suit; four of our major is
  pre-emptive. Opener answers the cuebids (`UNUSUAL_CUE_REPLY`). After the
  lower cuebid over Michaels of our minor, the double fit
  (`DOUBLE_FIT_CUE`, `DOUBLE_FIT_GAME_JUDGE` 14).
- **A strong 2♣ in competition**: over *their* strong 2♣ our double is never
  takeout (`STRONG_2C_NO_TAKEOUT`); *our* 2♣ stays game forcing when they bid
  in (`GF_2C_CONTESTED`), with a forcing pass, suit bids only after it; its
  penalty doubles, 3NT and last-resort double (`GF_2C_PENALTY_LEN`,
  `GF_2C_NT`, `GF_2C_X_LAST`) lost and are **off**.

## Competing: they opened

- **Takeout doubles**: both majors over 1♣/1♦ is takeout shape even with a
  doubleton minor (`MAJORS_TAKEOUT`, `MAJORS_TAKEOUT_BALANCE`); balancing over
  a weak two (`BALANCE_WEAK_TWO`, `BALANCE_WEAK_TWO_X`).
- **Double, then a new suit, shows 18+ HCP** (`DOUBLE_THEN_SUIT`,
  `doubler_guard`); the doubler raises the advance only with extras
  (`ADVANCE_RAISE_HCP`); the doubler answers a responsive double
  (`RESPONSIVE_ANSWER`), and the responsive doubler bids 4M itself on four of
  the answered major and 11+ (`RESPONSIVE_GAME_HCP`); after (1x) X (XX) P (P)
  the doubler names its longest suit (`ai.USBC_XX_RUN`).
- **Advancing a takeout double**: 1NT with a stopper (`TAKEOUT_1NT_ADVANCE`),
  2NT on 11-15 and 3NT on 16+ balanced with a stopper (`TAKEOUT_NT_ADVANCE`),
  game over a three-level takeout double (`ADVANCE_GAME_POINTS`), and a pass
  of their 4m doubled rather than a five-level answer on fewer than six cards
  (`ai.ADVANCE_FIVE_PASS`).
- **Overcalls**: a three-level overcall after their 1NT needs six cards
  (`OVERCALL_3_AFTER_1NT = 6`); a weak advancer with a long suit names it
  (`LONG_ADVANCE`); long suits bid game (`LONG_GAME`, 8+ cards); eight-card
  overcalls bid game directly. Sounder overcalls of every kind, and a
  suit-quality gate on the five-card two-level overcall, lost on fresh deals:
  the stronger Law of Total Tricks here rewards competing.
- **After our weak jump overcall**: no limit raise, the advancer places the
  contract (`WJO_PLACE`); the pre-emptive raise on 6+ JP (`WJO_RAISE_JP`). Jam
  over partner's simple major overcall with five (`JAM_OVERCALL_VUL`). Ten
  trumps jam to game at once (`JAM_GAME`).
- **After our two-suited overcall** (Unusual 2NT, Michaels): advancer with 3+
  in one of partner's suits and game values bids game (`TWO_SUITER_GAME`),
  partner's choice stands (`ai.TWO_SUITER_CHOICE`,
  `TWO_SUITER_RAISE_HCP = 17`), a 7-5 Michaels bidder doesn't pass alone
  (`TWO_SUITER_ALONE`), and advancer picks a minor after our minors over their
  weak two (`WEAK_TWO_MINORS_ADVANCE`).

## Both sides: the level

- **The Law of Total Tricks in competition** (`LOTT`, `_total_tricks`,
  `_partner_length`): when they hold the contract and GIB would pass, bid our
  fit to the level of our known trumps (8 the two level ... up to `LOTT_MAX`).
- **No competing past the six level** (`ai.COMPETE_MAX = 6`) and **no six over
  their five** (`ai.SIX_OVER_FIVE`; `SIX_OVER_FIVE_X` doubles instead).
- **Contested raise to game** with a long suit after partner's raise
  (`CONTESTED_RAISE_GAME`).
- **A suit doubled and left in is passed** (`ai.LEFT_IN`).

## Doubles for penalty and the lead

- **Penalty doubles** (`ai.PENALTY_DOUBLE`, `PENALTY_JUDGE` 20): where the
  robot would pass an opponents' natural suit bid and X has no other meaning,
  double with 5+ trumps (4+ at the three level or higher) when my JP plus the
  middle of the range partner's alerts show reach 20. Partner passes it. Long
  trumps add 4 JP each past the length needed (`PENALTY_TRUMP_JP`); their
  game is doubled from 16 (`PENALTY_JUDGE_GAME`); a double of their
  constructive game is for penalty (`GAME_PENALTY_X`, `ai.PENALTY_FIT_JP` 4).
  When only one opponent bid the suit and their partner acted without
  bidding or naming it, their misfit adds 4 JP (`ai.PENALTY_MISFIT_JP`),
  against a bid at the three level or higher only (`PENALTY_MISFIT_LEVEL`
  3, the user's pick 2026-12-22).
  No part-score penalty double after an opponent showed 20+
  (`PENALTY_STRONG`). A double of their five-level save stays off.
- **A slam bid out of nowhere is doubled on points** (`ai.SLAM_SHOT_X`,
  `SLAM_SHOT_OWN_JP` 8): their 6- or 7-level suit bid as their side's only
  call. Robots never bid slam that way, so it only plays against people.
- **Their 3NT or higher is doubled** when my JP plus the range partner's calls
  showed reach `ai.NT_PENALTY_X` (22). A Blackwood notrump is never doubled.
- **Lead-directing doubles** (`LEAD_DOUBLE`, `LEAD_DOUBLE_JUDGE`): a double of
  their artificial suit bid (Stayman, a transfer, 2♣, the 2♦ waiting response,
  a splinter, Drury, NMF, checkback, a short-suit try) while our side has only
  passed shows 5+ cards there (`LEAD_DOUBLE_MORE`, `LEAD_DOUBLE_SYSTEMS_ON`).
- **The converting pass is alerted with its length**
  (`CONVERT_LENGTH_ALERT`: "4+ ♣"), so declarer and the defence can count it.

## Studies (no switch)

Write-ups in the archive; each found the rules above or ruled ideas out.

- **Why the robots miss game and slam** (2026-10-22): about 191 of the ~235
  points a board lost in the auction are on boards where one side can make
  game, 99 of them the opponents buying the hand. Led to the LoTT, the fit
  count and game by points.
- **Slam bidding doesn't pay here** (2026-10-23): the robots bid slam on 0 of
  404 auctions on the 101 slam deals, and no convention fixes the earlier
  stops.
- **Lessons from championship auctions** (2026-10-29) and **uncontested
  auctions against the championships** (2026-10-31): 14,016 championship
  deals re-bid by the robots, call by call.
- **The minor-suit game bar by fit length** (2026-11-28) and **the minor games
  the robots miss**.
- **Passes with no meaning** (the 2026-11-04 gap analysis,
  [archive](archive/2026-11-04-gap-analysis.md)), the handoff surveys
  (2026-10-14, 10-26, 11-24, 12-07) and the gap map by IMPs lost (2026-12-07).
- **Expert calls at the gaps**: the championship archive (2026-12-07) and the
  USBC vugraph deals (2026-12-13 and 12-15).

## The previous system (`ai.USE_GIB = False`)

Moved to [BIDDING_PREVIOUS.md](BIDDING_PREVIOUS.md). Code comments that cite
"BIDDING.md" for a previous-system measurement, or for "TWO METRICS", mean that
file.

## Hand evaluation and bidding research

Moved to [BIDDING_RESEARCH.md](BIDDING_RESEARCH.md).
