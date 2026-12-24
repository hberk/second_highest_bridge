# Changelog

Each version is the one in `frontend/package.json` and `server/package.json`
(`v0.1.0-alpha` is 0.1.0-alpha), and a date is the day it merged to main.
There are no GitHub releases: the early ones pointed at the retired homelab
and were deleted in November 2026, so main itself, deployed to
https://bridge.second-highest.workers.dev, is the current version. Until 1.0 the robots' bidding and play change from release to release; every change and
what it was measured to be worth is in
[docs/ROBOT_PROGRESS.md](docs/ROBOT_PROGRESS.md).

## v0.1.20-alpha (2026-12-24)

Play Second highest, belted with friends, a smaller download, and a robot
that hits a bug no longer freezes the table.

**Friends tables**
- Second highest, belted can be played at a table with friends. Home's
  Play with friends, the host's Change game and Rematch offer all three
  games.

**Reliability**
- If a robot fails in solo Play or Challenge, the board stops with a
  short message instead of a frozen table. The board's cards, calls and
  the error are kept on your device (the last five) and can be copied.
- The app's main script is smaller: 236 KB to download instead of 318,
  by packing the solved deal libraries.
- After each deploy the live site is checked, and there is a written way
  to roll back.
- A test checks that the robots use no random numbers or clock, so the
  same board always gets the same robot calls and cards.

**History**
- On phones, a long suit with its double dummy marks stays on one row:
  six cards on a phone 390 px wide or more, seven from 420.
- The tricks and par button says it takes up to a minute (it did take 1
  to 3 before the new solver).

**Docs**
- The requirements list was checked against the code: rows met in
  v0.1.19 marked, the download size re-measured, and new proposed rows
  for releases, errors and browser support.

## v0.1.19-alpha (2026-12-23)

A third game, Second highest, belted. The robots no longer keep you
waiting and play better on both sides, and History works out tricks 1 and
2 in seconds.

**Second highest, belted**
- A new game on Home: tricks won by the second highest card, with Buy it
  or belt it's auction (every contract doubled). The robots bid Belt's
  system counted in judgement points: +0.8 IMPs a board against GIB's
  bidding with the forced double, on 2,000 fresh deals.
- Training and Challenge on its own 200 solved deals, and a How to play
  page.

**Card play**
- The robots no longer keep you waiting: on a phone nearly all their cards
  between two of yours take well under a second, about two at most, where
  a hard board could take 15 (50 in Buy it or belt it).
- In second highest and belted they look a trick further ahead: from
  trick 5 instead of 6 they try their cards on the layouts the play so far
  allows. The two sides together give away a fifth of a trick a board
  less, on 4,000 fresh deals.
- Defenders pick their follows, ruffs and discards that way too, as their
  leads already did, and no longer count dummy's cards as the other
  defender's.
- Buy it or belt it: the opening lead no longer cashes an ace blind,
  which gave away the defence's tricks; AK still goes out as a sequence
  (+0.81 IMPs a board).

**History**
- Tricks 1 and 2 are worked out in the background as soon as a board
  ends, in seconds instead of minutes.

**How to play**
- The examples are drawn on the table's own felt.

**Behind the scenes**
- The double dummy solver is rewritten: the same answers from 6 to 10
  times fewer positions.
- The tests run on three machines at once, about 20 minutes instead of 50.
- Shared boards and table logs say which game they come from.

## v0.1.18-alpha (2026-12-23)

Buy it or belt it gets its own bidding system, Suit play, a training recap
in its own terms and tables with friends. The bidding box no longer
stutters while it reads the calls.

**Buy it or belt it**
- The robots bid Belt's own system, built for doubled contracts, not
  second highest's: Belt points (A 5, K 3, Q 1½, J 1, 10 ½), 1M-2M is
  game, they compete by Belt's law, and after the forced double they
  redouble, run or sit. +2.4 IMPs a board against the old Belt robots on
  2,000 fresh deals, with far fewer contracts going down.
- How to play has the Belt robots' system notes, to study.
- Bidding training's recap shows what each strain scores doubled and
  redoubled, with no judgement points.
- Suit play has its own 150 puzzles, solved with the highest card winning.
- Play with friends: the host picks the game before board 1, and
  "Rematch or change game" starts a new match of either game.

**Bidding**
- The bidding box works out what each call means off the page, so it
  opens without a pause on a slow phone.
- No false "again" alert when the overcaller rebids over partner's cuebid.

**Behind the scenes**
- The card play check replays its boards about three times faster, with
  the same cards played; a Belt card play figure is now reported with
  every release.
- Slow tests no longer fail on a busy machine.

## v0.1.17-alpha (2026-12-23)

Try another line in the double dummy replayer, a clearer trick count in
Suit play, robots that don't raise partner's minor on three small cards,
and penalty doubles of a three-level bid that count the opponents'
misfit.

**History**
- Try another line: tap a card the board didn't play and the replayer
  leaves the board there. Play every hand yourself, or take the best card
  or the best play to the end; the line's tricks sit beside the board's,
  with the trick where the two part marked. A Belt board's line follows
  Belt's rules.

**How to play**
- A Buy it or belt it page: its auction rule, a sample auction and a
  trick. It opens on the game picked on Home; chips switch games.

**Training**
- Suit play counts tricks as cards turned up (ours) and sideways (theirs),
  with the tricks still needed, and the result screen replays the best
  line and yours one card at a time on four open hands.
- Shorter training text.

**The robots' bidding**
- Responder's free raise of partner's 1♣ or 1♦ over their overcall needs
  four cards, or three with a side singleton or void
  (`RESPONDER_MINOR_RAISE_FOUR`): +0.66, +0.05 and +0.31 points a board on
  fresh deals.
- A penalty double of a three-level or higher bid counts their misfit:
  when only one of them bid the suit and partner acted without supporting
  it, the double needs 4 judgement points less (`PENALTY_MISFIT_JP`,
  `PENALTY_MISFIT_LEVEL`): -0.13, -0.08 and +0.29 points a board on fresh
  deals, within noise.
- Opener's 1NT after 1x P P 1y is 18-19 balanced with y stopped
  (`BALANCED_AFTER_BALANCE`); before, it had no meaning and opener passed.

## v0.1.16-alpha (2026-12-22)

A second game, Buy it or belt it: plain bridge where every contract ends
doubled. A history of your training boards, and defenders who don't lead
into dummy's tenace.

**Buy it or belt it (new)**
- Home asks which game first: Second highest or Buy it or belt it
  (remembered). Play, Bidding training and Challenge then deal that game.
- Belt is ordinary bridge (the highest card wins the trick) with one
  auction rule: the last seat may not pass an undoubled bid, it must
  double or bid on. A redoubled contract may be passed. Duplicate scoring,
  so a doubled part score that makes can be worth a game.
- Its own robots, its own 400 Challenge deals and 400 Bidding training
  deals, solved under the highest-card rule, and its own par (every failing
  contract doubled, every making one redoubled).
- History, the double dummy table and the claim check follow the game the
  board was played in, and a LIN file says which boards are Belt. Belt
  boards are shared labelled as Belt. Suit play and Play with friends are
  second highest only for now.

**Training**
- A History button beside Bidding | Suit play lists the boards you trained,
  newest first, with filters for boards below par or below the robots; tap
  one to see its recap again. Suit play keeps every try and replays it.
- Seat name tags on the felt are red when that side is vulnerable, white
  when not.
- A long bid explanation no longer runs over North's or your cards on a
  phone: the felt grows instead.

**The robots' bidding**
- A six-card major overcalls their 1NT from 8 judgement points, not 10 HCP
  (`CAPPELLETTI_SIX_JP`).

**The robots' card play**
- A defender doesn't lead a suit into a dummy that plays last with a
  tenace over it (`TENACE_LEAD`).
- A defender's switch in notrump is picked by the sampled search too, so
  the defence no longer blocks partner's long suit (`SAMPLED_DEFENCE_LEAD_NT`).
- The defender's endgame search keeps only layouts in which partner's
  discards make sense (`PARTNER_PLAY_REPLAY`).

## v0.1.15-alpha (2026-12-19)

Penalty doubles of a slam bid out of nowhere and of their 3NT, and two
rules from the USBC experts' calls.

**The robots' bidding**
- A slam bid out of nowhere (their side's only call is a 6- or 7-level
  suit) is doubled on points, whatever the trump length, by a hand
  with 8+ judgement points of its own (`SLAM_SHOT_X`). Robots never bid slam that way, so it only plays
  against people.
- Their 3NT or higher is doubled when my values plus the range
  partner's calls showed reach 22 (`NT_PENALTY_X`): +0.42, +0.93 and
  +0.32 points a board on fresh deals. A Blackwood notrump is never
  doubled.
- From expert calls on the USBC vugraph deals: a takeout doubler no
  longer leaves their contract redoubled, and opener names a lower
  fourth suit over their overcall (`USBC_XX_RUN`,
  `USBC_OPENER_NEW_SUIT`).

## v0.1.14-alpha (2026-12-13)

The board in play survives a reload, a Hint in Bidding training, a
clearer table on phones, defenders who look at dummy before they lead,
and lighter pre-empts at favourable vulnerability.

**The robots' card play**
- The sampled search deals the cards the play and the auction already
  place first (a suit a hand has shown out of, the length its calls
  promised), so a pre-empter's hand no longer leaves it one layout in
  hundreds of tries (`SAMPLED_PLACE_KNOWN`).
- A defender's lead after the opening lead in a suit contract is picked
  by the sampled search from 8 cards on, which sees dummy; the old rule
  could lead into a ruff-and-discard (`SAMPLED_DEFENCE_LEAD`).
- Together, on 199 deals: declarer gives away 1.64 tricks a board (1.65
  in v0.1.13-alpha), the defence 1.61 (1.69), the opening lead 0.40
  (unchanged).

**The robots' bidding**
- At favourable vulnerability a robot pre-empts from 3 HCP, not 5
  (`PREEMPT_FAV_MIN`), as the USBC vugraph experts do: +0.23, +0.21 and
  +0.07 points a board on fresh deals.
- No crash when the 1NT opener redoubles or passes over a doubled
  transfer and the auction goes on.

**Playing**
- The board in play is saved after every call and card, so a reload or
  a phone closing the app picks it up where it was.
- On a phone the bidding box's meaning box opens over the felt, not over
  your hand, and levels wholly below the last bid are hidden.
- On dummy's turn dummy is framed and your own hand dimmed.
- The finished auction shows as a grid with the contract under it.

**History**
- The deal comes first: the tricks-and-par button sits in the result
  card, the auction folds to one line, and the double dummy status sits
  under the step buttons.

**Training**
- A Hint button shows the call the robot would make in your seat, with
  its meaning; the board counts as usual.

## v0.1.13-alpha (2026-12-08)

Declarer looks ahead from trick 6, two bidding rules from the gap map,
passed-out boards in History, and "Training" as the trainer's one name.

**The robots' card play**
- From trick 6, the declaring side picks its card by solving a sample of
  the layouts the play and the auction still allow (about nine a decision)
  and playing the card that wins most tricks over them (`SAMPLED_SEARCH`).
  In the app and at Cloudflare tables the solver is the WebAssembly one the
  History replayer already uses; the Python engine has the same search.
- A pass that leaves partner's takeout double in now says "4+" of their
  suit, so declarer and the defence count that hand's trumps from trick 1
  (on 248 converted doubles: declaring side 0.605 -> 0.528 tricks given a
  board, defence 0.75 -> 0.69).
- Declarer keeps a trump on a ruff-or-discard tie (`RUFF_TIE_DISCARD`) and
  doesn't spend its last trumps drawing a defender's lone winning trump
  (`LAST_TRUMP_CONTROL`).
- Together, on 199 deals: declarer gives away 1.65 tricks a board (2.06
  in v0.1.12-alpha), the defence 1.69 (1.75), the opening lead 0.40
  (unchanged).

**The robots' bidding**
- After our 1NT overcall and their suit bid, the robots play Lebensohl as
  over a 1NT opening (+0.02/+0.11/+0.14 a board).
  A bid of opener's suit there is Stayman, never natural, as the 1NT bidder
  already stops it; a game in opener's suit is never natural either, and
  Texas stays on (4♦ for hearts, 4♥ for spades).
- An eight-card minor opens at the four level (seven at three), and
  partner's jam to five of the minor works over it too
  (+0.10/-0.00/+0.13 a board).
- Strong 2♣ in competition: no takeout double over their strong 2♣, and
  our 2♣ stays forcing when they bid in (a forcing pass, then suit bids
  only; +0.09/+0.14/+0.27 a board on 22+ HCP deals). The pass over their
  bid is alerted "our 2♣ hand decides", as the 2♣ side may still pass.
- When the only answer to partner's takeout double is at the five level
  and there is no six-card suit, the advancer passes for penalty
  (+0.52/+0.01/+0.06).
- The negative doubler raises opener's 1NT rebid: 2NT invites, 3NT on
  more; opener accepts on 14 (`NEG_X_NT_RAISE`, 14-16).
- An answer to a reopening or balancing double never bids their suit
  (`EXPERT_ANSWER_NOT_THEIRS`; the alert said natural, partner read a cue).

**History**
- A passed-out board is kept in History with its par, solo and at tables;
  the session score still counts it once (Fixes #85).

**Training**
- The trainer is called "Training" everywhere: the home screen, the
  desktop tab and the trainer's title (Fixes #84).

**Settings**
- The app's version is shown at the bottom of Settings, so a stale
  home-screen app can be told apart from the current one.

**Docs**
- REQUIREMENTS brought up to date with v0.1.12-alpha; ROADMAP.md retired
  to docs/archive, REQUIREMENTS' order to build is the list.

## v0.1.12-alpha (2026-12-07)

Suit play training, a claim button, a running score and rematch at
tables, three bidding rules for doubled and raised pre-empts, and the
requirements brought up to date.

**Claims**
- Declarer can claim any number of the last tricks, solo or at a table,
  from 8 tricks left. A claim holds only if it makes against every layout of
  the defenders' cards; at a table the server checks it again before the
  board ends, and refuses an earlier claim at once.
- Shared boards say whether the board ended in a claim (a new `claimed`
  column).

**Tables with friends**
- The result screen shows each side's points this match, board by board,
  and the host can start a rematch: board 1 again, with the score at 0
  (MP12). On a computer screen the Session line follows the match too.

**Training**
- A new Suit play trainer, beside Bidding in the Training tab: one suit in
  notrump, a goal ("make 4 tricks"), and you lead from either hand while the
  defenders hold one random layout and play their best. The result grades
  your line by the share of layouts it makes on, against the best line, and
  shows the best line split by split. 150 puzzles, ranked easy, medium and
  hard by how much the tempting wrong cards cost. The solver is exact
  (`bridge/suit_combos.py`, ported to the app with fixture parity).
- Finished puzzles are shared like finished boards (the Worker replays the
  play and stores it in a new D1 table, `suit_plays`), and the shared boards
  report has a Suit play section.

**The robots' card play**
- On the first round of a suit declarer plays, partner's card is chosen once
  for each card the next defender might play, from what declarer's side can
  see, not separately for each layout of the hidden cards
  (`DRAW_PARTNER_SEES`; the user's heart-play board: South now leads the 8♥
  and loses no heart wherever the K and 6 lie).

**The robots' bidding**
- Partner's doubled pre-empt is raised to the total trumps' level with three
  or more.
- Over our pre-emptive raise and their four-level jump, opener bids five of
  the major on extra shape, otherwise passes.
- Lebensohl's 2NT relay over their doubled weak two, for a weak hand that
  would have to bid at three (bridgebum).
- Three rules from championship play at the handoff gaps: reopening doubles
  with a doubleton or over a three-level overcall (partner takes the
  three-level one out), and responder's balancing double.

**Docs**
- `docs/REQUIREMENTS.md` is up to date with PRs #77 to #80, adds E8 (robot
  fixes picked from shared boards) and marks MP12 met.
- Repo cleanup: stale research logs removed, `reports/` moved to
  `docs/archive/`, `BIDDING.md` split into the GIB system, the previous
  system (`BIDDING_PREVIOUS.md`) and the evaluation research
  (`BIDDING_RESEARCH.md`), and two unused exports dropped.


## v0.1.11-alpha (2026-12-02)

Opponent-aware bidding, two trump-drawing fixes, and board sharing and new
tables from Firefox.

**The site**
- Firefox sends `Origin: null` on the site's own requests (the site's
  no-referrer policy), so its finished boards were dropped and it couldn't
  create a table with friends. The Worker now takes a same-origin request
  with a null Origin.
- Security (the scan's two medium findings): every Worker path is limited to
  60 requests a minute per address, the site opens at most 50 tables a day,
  and shared boards are limited to 120 an hour per address and 20,000 a day.
  The server works out a shared board's scores itself from the deal, never
  from the request, and refuses a robot score that can't happen on the deal.
- Security: a script could spend the site's free daily allowance and put the
  tables to rest for everyone. The Worker now limits each address to 60
  requests a minute, answers repeated health checks from memory, and opens
  at most 50 tables a day.
- Security: shared boards could carry made-up scores. The server now checks
  that a challenge or training board is the deal it names, works out the
  player's score, losses and par itself, and refuses a robot score that can't
  happen on that deal.

**The robots' bidding** (every figure in
[docs/ROBOT_PROGRESS.md](docs/ROBOT_PROGRESS.md))
- Partner's bids are read with the opponents' in view: a bid of their suit
  is a cuebid that raises partner, and after their bid over our opening the
  splinter, Jacoby 2NT and fourth-suit-forcing conventions are off.
- An advancer who passed partner's two-suiter stays passed; a short hand runs
  from partner's doubled suit to its own seven-card suit; a passed partner
  with four trumps competes to three over their two-level bid.
- All of these together, against all off on 3 x 1,000 fresh deals: +0.25,
  +0.71 and +0.56 a board.
- No six of a suit over their five-level bid in a competitive auction (after
  our own 4NT or 5NT a six is still the slam): 1♣ (1♥) 2♣ (4♠) 5♣ (5♠) 6♣
  doubled went -800.
- After partner's sign-off in the minor, the cuebidder with 17+ judgement
  points and a singleton or void bids five of the minor (1♦ (2♣) P (2♦) P
  (3♣) P P, where 5♣ made 12 tricks).
- Over partner's weak jump overcall the advancer places the contract: game
  in a major on two or more trumps and 14+ judgement points, 3NT balanced
  with a stopper on as many, otherwise a pre-emptive raise to three on 6+
  judgement points; no cuebid or 2NT invitation ((1♠) 3♥ (P) 3♠ was a cuebid that ended in 4♥ down one).

**The robots' card play**
- A bidding promise the cards prove false is dropped from declarer's count of
  the hidden hands, so a declarer who can't place the cards still draws
  trumps; among equal trump draws, the one that keeps the first round wins
  (J♣, not 5♣, under dummy's AKQ).

## v0.1.10-alpha (2026-12-01)

The approved bidding changes from the Nov 24-28 boards, anonymous board
sharing, visitor counts, and bidding training's tricks table by declarer.

**The site**
- Finished solo, challenge and training boards are shared anonymously (cards,
  calls, play and scores; no name, id or alert text) to a Cloudflare D1
  database, to learn from everyone's play. On by default, with a one-time
  line on the home screen and a Settings switch to turn it off. A daily
  public report of the shared boards is linked from Settings and How to play
  ([docs/SHARED_BOARDS.md](docs/SHARED_BOARDS.md)).
- Visitor counts with Workers Analytics Engine: page loads, tables created
  and table connections, with no cookies and no address.
- One build: the solo-only site and the beta mode are gone; `npm run build`
  is the site with Play with friends. A test (MP10) checks that solo,
  challenge and training make no network calls during play.
- Bidding training on a wide screen shows the whole auction and the bidding
  box down the right.
- Bidding training's tricks table has East and West rows too, says that par
  is bold, and names par's declarer when only one partner makes it in
  notrump ("par 2NT by North").

**The robots' bidding** (every figure in
[docs/ROBOT_PROGRESS.md](docs/ROBOT_PROGRESS.md))
- A pass over partner's call stands: a hand that passed freely doesn't come
  back in a round later with a new suit or notrump answering a call that no
  longer stands (`STOOD_PASS`), and an advancer who passed freely doesn't
  answer partner's stale takeout double (`PASSED_ADVANCER_STANDS`).
- Defense to their Michaels and Unusual 2NT from bridgebum: double shows
  values (10+ judgement points) with penalty interest in their suits; opener
  reads responder's cuebid (1♥ (2♥) 2♠) as a heart raise, never spades.
  After the lower cuebid over Michaels of our minor (1♣ (2♣) 2♥, five
  diamonds), opener raises the fourth minor with three and the double fit is
  found; five of the minor on 14+ judgement points. After the limit cuebid
  and their bid, opener passes a minimum.
- Penalty doubles of their game from 16 judgement points (part scores keep
  their bar).
- Responder's one-level new suit is forcing over their overcall or double,
  and later calls follow the uncontested system while they pass.
- Opener bids game over partner's pre-emptive raise in competition on 16+
  judgement points; opener reopens 1x (P) P (1y) with a takeout double, and
  the passed responder answers it; opener rebids over a one-level overcall
  after partner's response.
- Over a fourth-seat two-bid, 3M invites (it isn't a pre-emptive raise). The
  fourth-seat two-bid shows exactly six; with seven, open 1M.
- After partner's jump to game in our one-level major and their bid over it,
  opener with seven trumps (11 together) competes to five.
- The invitational minor raise after opener's new suit promises four; opener
  bids five of the minor on shortness and 21+ points.
- No game on a known 8-card minor fit outside a game force; the 8-card stop
  reads opener's 1m...2m rebid as five.
- 1♠ 1NT 2♥ with four hearts: responder raises to 3♥ from 10 judgement
  points, bids 4♥ with game values, or passes, never 2NT.
- All of these together, against all off on 3 x 1,000 fresh deals: +1.89,
  +1.05 and +1.52 a board. Card play is unchanged; mistakes added up per side
  are in [docs/ROBOT_PROGRESS.md](docs/ROBOT_PROGRESS.md).

## v0.1.9-alpha (unreleased)

The approved bidding changes from the Nov 22 boards and an always-on
Next trick button.

- The game has one site, https://bridge.second-highest.workers.dev: main no
  longer deploys to GitHub Pages (hberk.github.io), and the homelab is
  retired (its deploy, log-fetch and auto-update scripts are gone; the Node
  server stays for local development and tests).

- Play setting "Always show Next trick", on by default: the button shows
  after every trick, so everyone at a table sees the trick is over. Leading a
  card straight away still works.
- After 1M 1y 2m, an invitational responder with a doubleton in opener's
  major gives preference to 2M instead of bidding 2NT; opener passes it.
- Responder to 1♣ or 1♦ with 5-5 in the majors bids 1♠ first, then 3♥
  (game forcing) or 2♥ (to play) next round.
- A double of the opponents' constructive game (both of them bid, game not
  a pre-emptive jump) is for penalty, never takeout, and counts our length in
  their suit.
- A bid of a suit the opponents showed only by a double (1♦ 1♥ X 2♠) is
  natural, not a cue for partner's suit.
- After a game try, count the trumps: responder accepts with four, opener
  passes the 3M sign-off with five and bids on with six.
- Robot opener answers the shortness ask after a short-suit game try (the
  robots never ask it themselves).
- A two-suiter (Michaels, Unusual 2NT, Cappelletti) with 6-5 or better comes
  back in after partner passes; advancer passes it or bids game on a real fit.
- Our artificial calls are read for what they show, never as the suit they
  name, and partner's artificial bid is never passed. After Cappelletti and
  partner's choice, the raise invites (15+ HCP or 6-5) and advancer accepts
  on 10+ HCP, or 8+ with four trumps. Alerts for a raise of a suit I showed
  first say "agreed", not "support".
- Over their 1NT, 6-4 in the majors bids 2♣ (one long suit) and then the
  six-card major; 2♦ for the majors is kept for 5-4 and 5-5.
- Bidding my own suit again at the three level with partner silent needs a
  seventh card or 16+ HCP.
- In a game force with no fit, raise partner's twice-bid suit with two cards
  or rebid my own six before 2NT/3NT.

The bidding changes together, against all off on 1,000 fresh deals:
+0.91, +0.65, +1.81 points a board (three seeds, t 1.6, 1.2, 3.2). Card play
is unchanged; on the same 199 deals the changed contracts move tricks given
away a board to 2.12 for the declaring side, 0.41 for the opening lead and
1.78 for the defence (from 2.13, 0.41, 1.82).

## v0.1.8-alpha (unreleased)

Thirteen approved bidding changes from the Nov 19-21 boards, one bidding fix,
and the tricks table split by declarer.

- Multiplayer tables moved to Cloudflare (PR #74, merged 2026-11-18): a
  Worker and a Durable Object per table at
  https://bridge.second-highest.workers.dev, deployed from main. When the
  free plan's daily allowance runs out, a table says it is resting and when
  it is back, in your time.
- Bidding training's recap and History show double dummy tricks a row per
  declarer, with your contract's cell boxed, so 5♣ by South reads South's
  tricks, not North's.
- Rebidding your own suit opposite partner's weak two counts partner's
  pre-empt as less, so the robots stop at the two or three level.
- After 1x (overcall) 1M .. 2M, responder with six trumps bids the game it
  would bid unopposed.
- A passed responder raises to the two level, not a pre-emptive jump, after
  the opponents' balancing action.
- A game-forcing auction is never passed below game, and responder with no
  fit yet bids 2NT ("No fit yet. Game forcing.").
- With partner's two suits, go back to the first one when it is the bigger
  fit; a doubleton in partner's five-card first suit goes back to it rather
  than a 4-3 fit.
- The penalty double counts long trumps.
- Responder raises partner's weak two over their overcall on any strength
  above 9 HCP with three trumps.
- Answering a takeout double: 1NT on 6-10 HCP with a stopper, 2NT on 11-15
  (invites) and 3NT on 16+.
- The takeout doubler raises partner's uncontested advance only with extras
  (16+ HCP and four trumps, or 19+ with three).
- Fix: after a positive answer to 2♣ and opener's 2NT, responder's
  three-level bids are natural, not transfers (a 4♠ on a 5-1 fit became 4♥).
- Garbage Stayman over partner's penalty double of their 1NT; your 2♣ there
  is answered as Stayman.
- Opposite our Unusual 2NT or Michaels, advancer bids game on trumps and
  shortness.
- A balancing takeout double over a weak two on shortness, with partner's
  penalty pass.

The bidding changes together, against all off on 1,000 fresh deals:
+1.02, +2.77, +1.17 points a board (three seeds, t 2.5, 5.8, 3.2). Card play
is unchanged; on the same 199 deals the changed contracts move tricks given
away a board to 2.13 for the declaring side, 0.41 for the opening lead and
1.82 for the defence (from 2.11, 0.40, 1.80).

## v0.1.7-alpha (unreleased)

Seven approved changes from the Nov 17 boards: five bidding fixes, one
card-play change and History's tricks and par.

- Defenders' endgame (five cards or fewer) keeps only the layouts in which
  each hidden hand would have bid what it bid (hand 145). Card play, tricks
  given away a board on the same 199 deals: declaring side 2.15 to 2.11,
  opening lead 0.39 to 0.40, defence 1.86 to 1.80 (+0.05 tricks a board
  head to head, t 4.2).
- 1NT 2♣ 2♥ 3NT shows four spades: opener with four corrects to 4♠
  (2NT 3♣ 3♥ 3NT too).
- Responder's pre-emptive jump raise of a minor over an overcall or a double
  needs five trumps.
- Doubles of Drury, new minor forcing, checkback and the short-suit game try
  are lead-directing, and the doubled side bids on as if they had passed.
- Responder's 2♣/2♦ preference after 1m 1y 1z needs four cards, or three
  with a singleton; otherwise 1NT.
- In the pass-out seat, a hand that bid its suit with five, an inferred
  eight-card fit and 10+ HCP competes to the three level (1♦ P 2♦ 2♠ P P 3♦).
- History shows each board's double dummy tricks per strain and par
  (challenge deals at once, other deals solved on a tap and kept on the
  device). Par names the contract a competitive auction ends in.

The bidding changes together (six switches), against all off on 1,000 fresh deals:
+0.59, +1.34, +0.90 points a board (three seeds, t 1.2, 2.8, 2.2).
About half of that is 10 auctions in which the switched-off robots passed out
a doubled new minor forcing, checkback or Drury bid, which the new rule itself
stops; without them: -0.04, +0.70, +0.44 (t -0.1, 2.0, 1.7).

## v0.1.6-alpha (unreleased)

Eight approved changes from the Nov 12-13 boards: seven bidding fixes and
one screen fix.

- After opener's single raise of responder's major (1♦ 1♥ 2♥), responder
  bids game on 15+ judgement points with four trumps instead of needing 21
  (+0.24 to +0.29 a board, three seeds).
- No 3NT "to play" on an eight-card minor fit with a singleton or void in a
  suit partner hasn't shown: pass partner's three of the minor when the
  auction isn't game forcing, otherwise bid five of it (+0.27 to +0.34 a board).
- After our Michaels or Unusual 2NT, advancer with six of partner's major
  bids game in it at once.
- Opener's new suit after one of a suit shows two suits; partner with as many
  of the first goes back to it.
- After their 1NT opening, a three-level overcall needs six cards.
- The penalty double of their 1NT is for strong balanced hands and strong
  one-suiters; two-suiters bid Cappelletti. After the Lebensohl runout
  double, the 2NT relayer names his suit over 3♣.
- Over our 1NT and their 2♣, the Stayman double's alert says what it shows,
  and systems on keeps the minor transfers (2NT clubs, 3♣ diamonds, six
  cards); Lebensohl's 2NT relay is gone there.
- Bidding training: the double dummy table has suit headers over the tricks
  row.

## v0.1.5-alpha (unreleased)

Four fixes from the Nov 11 robot review.

- A robot about to bid 3NT "to play" on a known eight-card fit bids the fit
  instead, at the same level or one lower (+0.22 a board, three seeds). Not
  over partner's notrump, where the cheap calls are Stayman and transfers,
  and New Minor Forcing doesn't count as length.
- Five bidding logic bugs: Cappelletti only directly over 1NT; six of the
  major after a transfer no longer says "5"; opener passes 1NT 2♦ 2♥ (X) P P;
  the Lebensohl 2NT relay after a runout is answered; a transfer doubled after
  our 1NT overcall is completed or bid by responder.
- A defender doesn't lead for partner's ruff when declarer's bidding accounts
  for every trump left.
- Opener no longer doubles an opposing bid on 18+ HCP alone ("extra values"): partner
  left it in; opener passes (+1.0 a board over 10,000 fresh deals, three seeds).

Measured and left out: look-ahead play in tricks 6 to 8 (+0.13 tricks a
board, needs the web app's sampler and async robots first), the lone-trump
draw (flat), penalty doubles on four trumps only without a fit (a tie).

## v0.1.4-alpha (2026-11-10)

The Nov 10 fixes from played boards, and the table count: every card-play
rule now reads one count of what its seat has seen, and the fallback lead,
the declaring side's discards and fourth hand on defence are chosen from it.
Card play, tricks given away a board on the same 199 deals: declaring side
2.58 to 2.15, opening lead 0.39 to 0.40 (the bidding changes move some
contracts), defence 2.12 to 1.87. The count's three play rules measured +0.03 to +0.06 tricks a
board each to the side that uses them (seated, 3 x 1,000 fresh deals). The
bidding fixes +0.53 / +0.35 / +0.22 (long suits) and +0.02 / +0.21 / +0.22
(over 1x-P-1NT) points a board on 10,000-deal sets.

**The game**
- The challenge result is one scorecard: You, Robots and Par side by side,
  with par's contract named next to its score. The match totals come next,
  then the button for the next board, then the deal review.

**The robots**
- An eight-card major or a nine-card minor bids game at once: opening, over
  their opening, or as advancer's first call.
- Advancer with 10+ HCP and a seven-card suit names it, at the three level at
  most.
- Fourth seat over 1x-P-1NT bids a natural five-card suit at the two level
  (12-17 HCP) or doubles for takeout (12+ HCP with the shape, or 18+)
  instead of always passing, and the answer to a takeout double never names
  a suit they bid, game in a major included (2♥ P 3♦ X P is not 4♥).
- The fallback lead picks its suit by playing each suit out over the layouts
  the count allows.
- Declarer and dummy price each discard by what it costs in its suit.
- Fourth hand on defence plays the led suit out over the count.
- Declarer's side third hand plays the led suit out before following (the 8♠
  that keeps the 6♠ to trap West's 7♠).
- A discard keeps the low card that beats dummy in a located suit (South
  throws the A♠ and keeps the 2♠ over dummy's 4 3).
- Declarer doesn't draw trumps when every defence trump would take a round
  anyway (two or more out), and leads for a ruff instead of a trump that
  draws nothing (dummy's lone 6♥ ruffs the K♠).

## v0.1.3-alpha (2026-11-09)

The Nov 6 and Nov 9 fixes from played boards. The four Nov 6 card-play fixes
together measure +0.10 tricks and +11.8 points a board to the side that uses
them (seated, 3 x 1,000 fresh deals, t above 6 on each); the declarer's
crossing ruff adds +0.01. Card play, tricks given away a board on the same
199 deals: declaring side 2.74 to 2.58, opening lead 0.40 to 0.39, defence
2.41 to 2.12. The Nov 6 bidding fixes together +0.07 a board (3 x 1,000 fresh
deals, noise: the auctions are rare); the Nov 9 ones +0.01 to +0.08 each on
10,000-deal sets.

**The game**
- Par is now true duplicate par (both sides bid; sacrifices count), and its ⓘ opens on tap.
- Double dummy results are kept per board when you switch between the Your
  board and Robots' board tabs or pick another board in History.

**The robots**
- An answer to partner's responsive double is not read as the 18+
  double-then-suit, so advancer doesn't raise it.
- The responsive doubler bids game in a major partner answers with 11+ HCP
  and four cards in it (only after a real responsive double, and never in
  their suit).
- A takeout doubler's new suit at the three level shows six or more cards.
- Over their 1NT, a Cappelletti 2♣ one-suiter passes partner's 2♦ relay
  with diamonds instead of bidding 3♦.
- After a support double, responder's jump to three of their suit needs five
  cards.
- A negative doubler gives preference to opener's first suit instead of
  passing a worse fit; opener passes the preference.
- With 11+ HCP the negative doubler raises the longest fit to the three level
  instead (game in a major on 15+), and a strong opener invites over a
  preference to a major. Never five of a minor.
- Declarer leads the card that wins unless the suit is ruffed (the K♥ from
  dummy's K 4 2 over the bare ace).
- Declarer without trumps in hand crosses to the trump hand by a ruff to
  draw trumps, ruffing high enough to keep the low trumps that draw the rest.
- Second hand covers when dummy leads too (East's T♣ from K T 7 4 3 under
  dummy's 9♣).
- Third hand on defence plays the led suit out over partner's and declarer's
  possible holdings, and with dummy last plays the cheapest card that wins
  whatever dummy does.

## v0.1.2-alpha (2026-11-05)

The Nov 4 evening fixes from played boards. The bidding fixes together
measure +0.56 points a board against v0.1.1-alpha (3 x 1,000 fresh deals);
the two card-play fixes together +0.03 tricks and +4.15 points a board to the
side that uses them (seated, 3 x 1,000 fresh deals). Card play, tricks given away a
board on the same 199 deals: declaring side 2.81 to 2.74, opening lead 0.40
to 0.40, defence 2.48 to 2.41.

**The game**
- When you declare a suit contract, your own hand sorts like dummy's: trumps
  on the left.

**The robots**
- A 2♣ rebid shows six clubs, five only with a singleton or void.
- Systems on over our penalty double of their 1NT (transfers to run, the
  doubler completes or doubles their runout) and over their 2♣ overcall of
  our 1NT (X is Stayman, 2♦/2♥ transfer). If they double the transfer or
  bid over it, it is still completed (the review's fix).
- A three-card raise of partner's 1♣/1♦ opening needs a side singleton or
  void.
- Support redoubles: after 1x (P) 1y (X), opener redoubles with exactly three.
- Fourth hand doesn't ruff partner's winning trick.
- Second to fourth hand plays a trump or notrump suit out exactly once every
  card in it is located.
- Smolen is bid only over the Stayman denial (a human's 4♦ answer isn't one).

**Research**
- `robot_line_report.py` reports card play as mistakes added up per side,
  with `--compare` for a change's before and after.

## v0.1.1-alpha (2026-11-04)

The Nov 4 fixes from played boards and the gap analysis, measured together
at +1.18 points a board against v0.1.0-alpha (3 x 1,000 fresh deals).

**The robots**
- A suit doubled and passed round is passed, never rebid; every lone rebid of
  one's own suit shows six cards.
- No penalty double of a part score once an opponent has shown 20+.
- Opener's raise beside a support double is alerted as 4+ cards.
- A five-card fit bids game at once over partner's simple major overcall, at
  any vulnerability; nobody competes past the six level.
- Advancer bids game in a five-card major over a three-level takeout double
  with 9+ points.
- Our cuebids over their Unusual 2NT are answered; advancer picks a minor
  after our 4M/4NT minors over their weak two.
- The doubler answers partner's responsive double; the suit their transfer shows is
  ours to bid only with 6+ cards and 12+ HCP, and partner reads that bid as
  natural, not a cuebid.
- Measured and left as is: a five-card two-level overcall needs no particular
  suit quality.

## v0.1.0-alpha (2026-11-03)

The first tagged release: everything up to and including PR #62.

**The game**
- Second-highest bridge in the browser (https://hberk.github.io/second_highest_bridge/):
  play South against three robots, with alerts on every robot call and your own.
- Challenge mode on 400 double-dummy-solved deals, grading each board into
  what the auction and the card play cost.
- Bidding training on its own solved deals.
- Hand history with a card-by-card replayer, double dummy marks on every card
  (the Rust solver as WebAssembly), and LIN export and import.
- Multiplayer beta at bridge.ettamei.com: two to four people, robots in the
  other seats (both addresses since retired: the game is at
  https://bridge.second-highest.workers.dev from v0.1.9-alpha).

**The robots**
- GIB 2/1 bidding, with the competitive rules from the championship study
  (balancing, the Law of Total Tricks, penalty doubles, pre-empts, Stayman and
  negative doubles over interference).
- Card play: declarer 0.025 tricks a board below double dummy on the
  library. (Corrected 2026-11-05: that is a net figure, in which declarer's
  and the defence's mistakes cancel. Added up, each side gave away about 2.8
  tricks a board; see docs/ROBOT_PROGRESS.md.)

**In this release (PR #62)**
- A takeout double of 1♣/1♦ with both majors, direct and balancing seat.
- After our Michaels or Unusual 2NT, partner's choice of suit stands; a 6-5
  hand invites, but not over their double; over their bid, a five-card holding
  competes to the level of the fit.
- Balancing over a weak two: a good six-card suit at the two level; no
  three-level balance on a poor five-card suit.
- An eight-card major bids game at once over their one-level opening;
  reverses in a contested auction.
- The 2NT minor ask over their 1NT is answered; negative doubles with
  Lebensohl over (1NT) 2♥/2♠.
- Fixed: partner's rebid of the suit they opened was read as a cuebid.
