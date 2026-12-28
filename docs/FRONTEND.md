# Svelte front end (`frontend/`)

The game: a static Svelte 5 + Vite app, how it is held to the Python engine, and its features.

Moved verbatim from `CLAUDE.md` on 2026-10-13, so it is read when the work needs it instead of loading into every session. [CLAUDE.md](../CLAUDE.md) keeps the guardrails and links here.

```bash
cd frontend
npm install
rustup target add wasm32-unknown-unknown   # once, for the double dummy solver
npm run fixtures   # export the Python engine's behaviour (needs Python 3.12+)
npm test           # TS engine parity with Python + headless table flow + WASM solver
npm run check      # svelte-check
npm run dev        # local dev server; tables proxied to localhost:8787 (server/)
npm run build      # the site in frontend/dist (server/cf's `npm run site` builds the deployed one)
```

The game, hosted on Cloudflare (https://bridge.second-highest.workers.dev, the
`cloudflare` job): solo play needs no server and runs entirely in the browser,
236 KB gzipped (744 KB of script, 2026-12-24) with all three games' deal
libraries, plus 16 KB of CSS and 32 KB for the double dummy solver. The six
`data/*_deals.json` libraries are packed by the build (`compactDeals` in
`vite.config.ts`, `src/lib/dealCodec.ts`): 52 seat letters and 20 hex trick
counts a deal, rebuilt into the same objects when the script loads, and
refused at build time if they wouldn't rebuild exactly; unpacked they were
1.1 MB of the script and 143 KB gzipped. It began as a port of a Streamlit app (`app.py`, `web/`), retired on
2026-10-21 once this one did everything it did; the Python engine stays and
remains the reference.
- `frontend/src/lib/engine/` is a **line-for-line TypeScript port** of
  `card.py`, `bridge/` (auction, trick, scoring; the trick rules `legalPlays` and
  `resolveTrick` live in `auction.ts`, there is no `trick.ts`) and
  `ai.py`/`gib.py`/`challenge.py`. It is
  held to the Python by `engine.test.ts` against fixtures from
  `tests/fixtures/export_ts_fixtures.py`: every legal-call list, call, alert and
  card over 800 games (half with a random human South, to reach states an
  all-robot table never does), every scoring case, 1,600 hand evaluations, and
  the robot table, grade and par of two of every three of the 400 library deals. Exact equality,
  floats included. **Change `ai.py` and the port fails until it follows** --
  CI regenerates the fixtures on every run. Port details that matter: Python's
  `max`/`min` keep the first of tied items (`maxBy`/`minBy`), and 3.12's
  compensated `sum()` (`pythonSum`).
  - **Where the port isn't line for line, for speed (2026-12-23).** Every
    answer is still the Python's, held by the fixtures and by a test of its
    own against the plain way:
    - Suit plans and trump losers run on one solver for a single suit
      (`suitTricks` in `ai.ts`: two bits a card, a 320 KB memory) where Python
      walks lists. `suitPlan.test.ts` keeps the list versions as the
      reference.
    - What the bidder reads off an auction is kept with it (`kept` in
      `auction.ts`, `once` and `onceFor` in `gib.ts`), so the 4,000 hands of
      `doubleIsFree` ask it once. An answer that looked at the hand is never
      kept: `ctx.h` notes the look, so a helper may be wrapped only if it
      reads the hand through `ctx`. `kept.test.ts` asks one auction about many
      hands and compares with fresh ones.
    - An endgame's layouts, like the sampled ones, go to the WebAssembly
      solver when it is installed (`endgameBest`).
- `frontend/src/lib/game.svelte.ts` is the table's state machine. The auction is
  rebuilt from the call list rather than stored, so there is one source of truth.
  `game.test.ts` drives it through free and challenge boards, rendering every
  view at every step.
  `new Game(storage, random)` takes the random source that deals and picks
  challenge deals; every test passes a seeded one (`prng` from `meanings.ts`),
  since an unseeded "at least once in ten boards" check failed CI by chance.
- **Two games (2026-12-21).** Home's title is "Bridge, with the rules
  changed". Two tiles pick the game: Second highest or Buy it or belt it
  (`settings.game`, remembered). Play deals under the picked rules
  (`Game.nextRuleset`; a board of the other game is put away for a new one).
  The board keeps its `ruleset` in the live save and in its History record,
  which writes it only for Belt, so older boards read as before. Belt boards
  get a BELT chip by the board number. In the forced seat, Pass is out of
  `legalCalls`, and the felt says "You can't pass 1♥: double it or bid."
  (`AuctionFelt` `mustBelt`). Your forced double reads to the robots as
  `belt.FORCED_ALERT`. Robots dispatch through `belt.robotBidExplained` /
  `robotPlay`. The trick line, claim check, History replayer and DD table all
  take the ruleset, and the replayer and table call the WASM solver with
  `HIGHEST_FLAG`. `installWasmSampledSolver` also installs Belt's sampled
  solver (`setBeltSolver`; until it loads, `ai.beltBitSolver`, the same
  values). A failed download is tried again after 1, 5, 20 and 60 seconds:
  without the solver one card can take a phone minutes.
  Challenge and Training follow the picked game: Belt Challenge deals
  from `data/belt_challenge_deals.json` with its own log entries
  (`ruleset: 'belt'`) and match total, Belt Bidding training is a second
  `Trainer` (`ruleset` BELT, key `shb-training-belt-v1`) on
  `data/belt_training_deals.json` (its recap shows no judgement points:
  "What North–South could score" lists each strain's best doubled contract
  by double dummy tricks, doubled and redoubled), and Belt Suit play is a second
  `SuitTrainer` (`ruleset` BELT, key `shb-suit-belt-v1`) on its own puzzles,
  `data/belt_suit_puzzles.json`, solved with the highest card winning
  (2026-12-22, BT11). Shared Belt boards carry `ruleset: 'belt'`
  (docs/SHARED_BOARDS.md), and the report shows each game apart. Friends'
  tables play the game picked on Home (BT10): `RemoteView` shows it on a Game
  card at the join screen and the lobby, where the host can switch it before
  board 1 (`GameSheet`); after that "Rematch or change game" (`RematchSheet`)
  starts a new match of any of the three games (`GamePicker`). Tests: `beltGame.test.ts`, `table/remote.test.ts`.
- **The third game, Second highest, belted (2026-12-23).** Second highest's
  tricks with Belt's auction (`rulesets.BELTED`, `second_highest_belt`): Home's
  wide third tile, a "Belted" chip (`GAME_CHIPS`), its own section in How to
  play. Challenge and Bidding training run on its own deals
  (`data/belted_*_deals.json`, `Trainer` key `shb-training-belted-v1`); the
  training recap has Belt's doubled scores and keeps judgement points. Suit play
  is second highest's, puzzles and progress alike, since the trick rule is the
  same. Friends' tables play it too (SB5, 2026-12-24: `TABLE_GAMES` lists all
  three). A board's `ruleset` is written by `rulesetField` for every game
  but second highest; code asks `highestWins` or `forcedDouble`, not the game.
- **Screens (the Felt design, 2026-10-16).** Phone first, portrait, dark
  green. `App.svelte` switches between a home page (`HomeView`) and the
  table, Challenge, History and How to play. Play, Challenge and History are
  tabs in one slim row (`TabStrip`, 2026-10-23, the user's call: tabs again,
  but compact): the spade goes home, `?` opens How to play (which keeps a
  back button, `TopBar`, and opens on the game picked on Home, with chips
  for each game's rules, 2026-12-22), and Challenge and History use the row as their whole
  top bar, so only the table pays for it (about 40px; the bidding box and
  your hand still fit a 390x844 screen). The tab is "Training" everywhere
  (home page, phone row, desktop header; 2026-12-08, the user's call: it holds
  Bidding and Suit play), and if the counts still outgrow the row, the tabs scroll inside it, so the
  page never scrolls sideways. The screen follows the URL hash
  (`#table`, `#history`), so the browser's back button and the phone's back
  swipe work. Settings live in a
  bottom sheet (`Sheet` + `SettingsPanel`), opened from the gear on home and
  at the table. `TableView` is one 520px column: the auction on an oval of
  felt (`AuctionFelt`, each seat's latest call where it sits and the newest
  alert spelled out; a seat shows its last few calls, North 4, South 3, West
  and East 2, and folds earlier ones into a "+n" card, so a long auction
  stays on the felt; each seat's name tag is red when its side is
  vulnerable and white when not, as on a bridge board (2026-12-21, the
  user's ask); the whole auction is a button away, in Play and in
  Bidding training; on a wide screen Bidding training shows it in a panel on
  the right with the bidding box under it, as the desktop table does, and
  drops the button: the user's call, 2026-11-28), the trick on the felt (`TrickFelt`) with a line under it
  saying who is winning and why (`trickText.ts`), your hand as an overlapping
  fan at the bottom (`Fan`; legal cards rise, the rest grey out), the dummy
  above the felt once it's down. Dummy's trumps sit on declarer's left, as at
  a real table, whatever the trump-first setting (2026-10-30): the top row of
  a dummy on your right, the bottom row of one on your left, the left end of
  partner's dummy, the right end of your hand when you are dummy. The other
  suits alternate colours (`hand.ts`). There is no X-ray view of the robots' hands
  (removed 2026-10-21, the user's call): the hand record in History shows them.
  The full auction is a sheet. **History and Challenge (2026-10-23)** share `HistoryView` in the same
  look: a result card, a ‹ › board picker (a Your board / Robots' board switch
  when the review shows two boards of one deal), the auction, the trick on the
  felt (`TrickFelt`) with the line saying who wins it, the four hands around
  it, and the step buttons in a bar kept at the bottom of the screen
  (`.hv-controls`, sticky). The trick log, LIN record and import sit in
  collapsed sections at the end. **Wide screens (1200px and up,
  `viewport.svelte.ts`) get a desktop layout instead**: a header with the
  sections as tabs and the Display menu (`DeskHeader`), and
  `DesktopTableView`, with everything on screen at once: a strip of board
  facts (board, dealer, vulnerability, high bid or contract, trick, tricks
  won, session), West and East as seat panels beside a larger felt
  (`SeatCard`), the dummy above, your hand in large cards with the full
  strength line (HCP, 2nd-highest value, shape), and down the right the
  auction, your call (`BidPad` docked: its meaning box opens to the left),
  the last trick and the session table. Both layouts read the table from one
  `TableModel` (`tableModel.svelte.ts`: whose turn, which hands are face up,
  seat labels, the last-trick peek, fast play), so they can't disagree, and
  `game.test.ts` renders and checks both at every step of every board. Home
  is the same on both. `index.html` and `public/manifest.webmanifest`
  make it a full-screen app when added to an iPhone's home screen. The icon
  ("the second spade": an ivory spade with a gold 2, on the felt) is
  `public/favicon.svg`; `scripts/make_icons.py` draws the home-screen,
  manifest and `.ico` sizes from it with Pillow, so edit the SVG and rerun it;
  `felt.css` keeps content clear of the notch and home bar with the
  safe-area insets.
- **UI review changes (2026-12-12, the user's picks from the review's phone
  mockups; wording unchanged, the user's call).** The board in play is kept
  in `shb-live-board-v1` after every call and card (`Game.saveLive`), so a
  reload, or a phone closing the home-screen app, comes back to it; it is
  checked call by call and card by card against the rules on the way in
  (`adoptLive`) and dropped, for a new deal, if anything is off, and it goes
  once the board is over (`saves.test.ts`). On a phone the call's meaning box
  opens over the felt, not over your hand; the bidding box hides whole levels
  below the last bid. When the card to play is dummy's, the dummy is framed
  in gold and your own hand dims, and the felt no longer repeats the dummy's
  label; the trick cards are a little larger. Once the auction is over, the
  felt shows it as the four-column grid with the contract right under it.
  History puts the deal higher: the tricks-and-par button waits in the result
  card, the auction folds to one line (its bids) that opens to the grid, and
  the double dummy status and legend sit under the step buttons.
- **Bidding training (2026-10-27, the user's idea and design).** A tab of
  its own (`TrainerView`, state in `trainer.svelte.ts`, apart from `Game`; its deals and scoring in plain `trainingDeals.ts`, which the Worker shares to check shared boards):
  you bid South with a robot North, robots bid East and West, and the board
  ends with the auction. While you bid, your hand shows its judgement points
  (`Fan`'s `jp` tags, and the total with HCP and shape). **Hint**
  (2026-12-09, the user's ask; the board still counts, nothing marks it):
  `Trainer.hint()` is the robot's call in your seat (`aiBidExplained`, the
  same robot reading as the recap's check), and `BidPad.showHint` opens the
  meaning box on it, headed "Hint: robot bids 1♥" (a pass shows the robot's
  reason). On a phone the button ends the Pass / Double / Redouble row (the
  user's call: close to the bids); on a wide screen it is in the "Your call"
  panel head. When the auction
  ends the bidding box gives way to the recap, on the same screen: the
  contract's double dummy score against par (duplicate par, both sides bidding, since 2026-11-06; saved boards are
  repriced on load; no IMPs,
  the user's call) and against the robots' contract on the same board,
  then your tally per board vs par and vs the robots, over every board and
  the last 20 (the user's ask, 2026-10-28: to watch the gap to the robots
  close as they improve). The log keeps no robot score: `Trainer.tally`
  reruns today's robots on each logged board (they are deterministic;
  cached per board), so a robot change moves the tally on old boards too;
  "Reset score" (2026-11-02, the user's ask: to see how new robots do)
  moves `scoreFrom` to the end of the log, so the tally counts only later
  boards while the old ones still keep their deals from being dealt again;
  partner's hand beside yours (East-West behind a link), both hands' JP
  against the 26 / 32 / 33 lines (`GAME_MAJOR`, `GAME`, `SLAM`, exported
  from `gib.ts` for it), the auction with each of your calls against the
  robot's call with your hand, the robots' own auction on the same deal
  under it (the user's ask, 2026-10-28: to see what was reasonable), with
  the first call where the two part ringed in both and the robots' meaning
  for theirs, where your hand fell outside what a call
  showed (`misfits`, from the alert's HCP range and suit lengths), and what
  each strain makes. **The deals are not the challenge's** (the user's
  call: a hand seen here would be seen again in Challenge):
  `data/training_deals.json`, from `research/solve_training_deals.py`, fresh
  deals solved for all four declarers in every strain. Deals are not
  repeated until all have been trained; the log is kept in `localStorage` (`shb-training-v1`), with the board being bid,
  so a reload carries on with it rather than dealing a new hand; a damaged
  save is checked and dropped, never trusted. The robots' loop stops only
  past 319 calls, the longest legal auction (a stop at 60, as in
  `challenge.ts`, froze a board a person had bid long). `trainer.test.ts` bids
  boards to the end, checks the recap's arithmetic and renders it.
- **Training history (2026-12-21, the user's ask).** A History button beside
  the Bidding | Suit play switch lists what you trained, newest first. Bidding:
  board, contract, vs par, vs robots (filters: below par, below robots); a tap
  opens the board's full recap again (`Trainer.open`, rebuilt from the log),
  with the board being bid waiting underneath. Each log entry now keeps the
  board's calls and alerts; entries saved before have only the score, so
  their recap shows the deal, par and the robots' auction but says your
  auction wasn't saved. Suit play keeps every try (`tries` in `shb-suit-v1`,
  the latest 500: puzzle, layout, your cards; the defenders' cards follow
  from them) and replays one to its result card (`SuitTrainer.open`).
- **Suit play (2026-12-06, the user's idea).** The Training tab's second
  mode (`TrainingView`: a Bidding | Suit play switch, kept in
  `shb-training-mode`). One suit in North and South, no trump, a target; you
  lead from either hand and the defenders hold one layout, drawn by its
  chance, playing their best against the best line from wherever you are
  (`suitPlay.ts`). Each card is graded by `engine/suitCombos.ts`, a
  line-for-line port of `bridge/suit_combos.py` held to it by
  `suitCombos.test.ts` (chances, layouts made, first cards, difficulty, lines
  and node counts, exact). The result card shows your line's chance (the best
  chance scaled by what each card kept of it) against the best, the cards that
  cost, a Replay of the best line or yours (a small table with all four hands
  open, one card a step) and the best line by split. While you play, a We/They
  bar shows the tricks as on a real table: ours upright, theirs sideways,
  dashed slots for the tricks still needed (the user's design, 2026-12-22). The 150
  puzzles (`data/suit_puzzles.json`, from `research/make_suit_puzzles.py`)
  come in three levels, thirds by `Solution.difficulty` (along the best line,
  each choice that lowers the chance counts by the share of the chance it
  gives up, averaged over the choices, summed over the play and weighted by
  layout chance: the user asked on 2026-12-06 that a costly trap count more
  than a cheap one); each is
  solved in the browser as it opens (median 64 ms, slowest 3.5 s in Node),
  since a puzzle's search is capped at 60,000 positions. Progress and results
  are kept in `shb-suit-v1` (`suitTrainer.svelte.ts`), and each finished
  puzzle is shared like a finished board (mode `suit`,
  [SHARED_BOARDS.md](SHARED_BOARDS.md)), so the levels can be checked against
  how people actually do. Buy it or belt it has its own 150 puzzles
  (`data/belt_suit_puzzles.json`, `make_suit_puzzles.py --ruleset belt`, its
  own seed), solved with the highest card winning (`ruleset` through
  `Search`, `Solution`, `solve` and `perfect`, Python and TS alike), its own
  save (`shb-suit-belt-v1`) and the one changed line on screen, the rule
  strip: "the highest card wins, as in bridge."
- **Two-tap bidding with meanings** (`BidPad.svelte`, `meanings.ts`). Every
  call is a button. The first tap opens a box saying what the call would mean
  here; tapping the same button again makes it; the box also takes a
  self-alert. The meaning comes from the robots themselves: an alert depends
  only on the auction and the call (machine-checked, see
  [ARCHITECTURE.md](ARCHITECTURE.md)), so `callMeanings` asks `aiBidExplained`
  what it would bid with 4,000 sampled hands in this seat and keeps each
  call's alert. The sample is seeded from the auction (the same auction always
  reads the same) and skewed towards strong and long hands, which uniform
  deals rarely reach. It's what partner, a robot, will take the call to mean.
  `describeCall` turns an alert into a title ("Negative double", "Transfer",
  "Natural"), tags ("4+ ♠", "6+ HCP") and a plain sentence from a glossary of
  the conventions GIB uses. A call no sampled hand makes says so: "No agreed
  meaning". Pass gets a general explanation, since robot pass reasons read
  the hand. `meanings.test.ts` checks the sampled meaning against the robots'
  real alert at every bid of real auctions. Nothing here touches the engine,
  so the fixtures don't cover it, and `ai.py` stays free of any RNG: the
  sampler's is its own.
  **The sample runs in a worker** (`meaningsWorker.ts`, one per page, kept;
  `meaningsAsync.ts` asks it). On the page it was one long task as the pad
  opened, measured 2026-12-22 in Chrome on the cloud container (already
  slower than the laptop's ~100 ms): 175 ms typical and 0.9 s worst
  unthrottled, 0.9 s typical and 4.3 s worst at 4x CPU throttling, long and
  contested auctions twice early ones; at 4x the first pad froze the page for
  0.87 s. In the worker the page has no long task at all. A tap that comes
  before the sample opens its box when the sample arrives (0.2-0.35 s at 4x).
  The worker's sample goes into the page's memo (`rememberSample`), so
  `callMeaning` and the training recap still find it. With no worker, or one
  that fails to load, the page samples as before, 60 ms after the pad appears.
- Styles: `felt.css` holds the Felt design and its colour tokens, loaded
  last, so the older sheets (`table.css`, ported from the Streamlit app's
  stylesheet, and `app-shell.css`) take on its colours where
  History and Challenge still use them. `mobile.css` now only tightens How to
  play's felt diagrams on phones. Svelte escapes all text, and no `{@html}`
  is used anywhere.
- **Self-alerts**: "Add an alert" in the box a first tap opens; the text goes
  with the next call (`Game.humanBids(call, alert)`), is cleaned by
  `cleanAlert` (one line, at most 70 characters; `clean_alert` in
  `bridge/auction.py` is its Python twin), and is shown live even on a pass,
  while robot pass reasons stay hidden. The robots don't read it: they read a person's
  call by `callMeaning`, bidding and play alike (`robotReadings`, `alerts.ts`): `gib_alert`'s
  twin, which stops sampling once the call has come up `ENOUGH` (12) times, and costs nothing
  when the bidding box has already sampled the auction (a shared, bounded memo in
  `meanings.ts`; 2026-11-02, the wait after your call went from 154 ms to under 1 ms). Because the
  app takes free text, `lin.test.ts` fails if `{@html}` appears in any
  component.
- **LIN** (`frontend/src/lib/lin.ts`, and `bridge/lin.py` in Python): BBO's
  hand-record format, exported and imported in the History tab. **The two
  write byte-identical LIN**: `export_ts_fixtures.py` writes Python's LIN for
  300 boards to `lin.json`, and `lin.test.ts` must parse each to Python's
  score and write it back unchanged. **They also refuse the same input**:
  `lin_hostile.json` holds odd and hostile texts with Python's verdict
  (prototype keys as a vulnerability, `mc` values `Number()` would read, other
  scripts' digits, a byte-order mark, an over-long alert), and `lin.test.ts`
  must agree on each. Imported alerts get the typed-alert clean-up (one line,
  70 characters); an import reads at most 500 boards and 1 MB, and boards
  already imported are skipped. Exported
  and imported in the History tab. `toLin` writes only what LIN holds (deal,
  dealer, vulnerability, calls, alerts as `mb|1S!|an|...|`, cards); `fromLin`
  rebuilds contract, trick winners and score by **replaying the board under
  its game's rules**: a Belt or belted board carries `gm|belt|` or
  `gm|second_highest_belt|` (our own key; TypeScript
  only, since `bridge/lin.py` writes second highest), and a board without one
  is second highest. The replay doubles as validation: out-of-turn cards,
  revokes, illegal calls and duplicate cards are refused, so most LINs from
  ordinary bridge are rejected, and so is a board that stops early (an
  unfinished auction, or play that ends without an `mc` claim): there is
  nothing to score. It reads BBO's variants (a missing fourth hand,
  `mc` claims, lower case, `!S` suit symbols). `|` in an alert becomes `/`,
  the one lossy step. BBO's own viewer applies ordinary rules, so it shows our
  tricks going to the wrong hands. A board that ended in a claim gets double
  dummy values for the tricks that were played.
- **Table conveniences** (`qol.test.ts`): **Last trick** on the
  felt from trick 2 on (the peek is keyed to the moment it was asked for, so
  any card played drops it); **auto-play forced cards** (`settings.autoPlay`,
  off by default, and `Game.autoPlayForced` defaults to false so the
  state machine and its tests behave as before unless asked) and **fast
  play** (`settings.fastPlay`, next trick after 1.2 s); **tap to advance**
  (2026-11-02): a finished trick moves on with a tap anywhere on the felt
  (`TrickFelt`'s `onadvance`) or the Next trick button, and when you won it
  you just play your next card (`TableModel.leadNext` / `play`: the trick
  clears and the card leads); **always show Next trick** (2026-11-22,
  `settings.alwaysNext`, on by default): the button and the felt's hint show
  after a trick you won too (`TableModel.showNext`), because multiplayer
  players couldn't tell the trick was over; off, that trick has no button; **undo** (2026-11-02):
  `Game.undoBid` takes back your last call and the robots' after it until
  "Start play", solo only: not in Challenge or Training (both scored
  against the robots, and undo would show their replies first), not once
  passed out, not at a multiplayer table (`TableSource.canUndo` is
  optional); a **session
  scoreboard** (`SessionScore.svelte`) on the home page: N/S total, made and
  set counts, a board-by-board running total, and the margin against the
  robots on challenge boards. Passed-out boards count (`Game.passedOutCount`);
  boards imported from LIN don't (`imported`). Auto-play is off by default
  (since 2026-10-15). Last trick and the auction are buttons beside your
  hand.
- **Claims** (2026-12-07; `claim.ts`, `ClaimSheet.svelte`): declarer, on
  their side's lead, taps **Claim** and picks how many of the tricks left.
  `checkClaim` decides with only the cards declarer can see: a game against an
  adversary who places the unseen cards as play goes on (any layout that fits
  the hand sizes and the suits shown out of), first trying 8 random layouts
  double dummy for a quick "fails". It holds only if declarer's side takes that
  many however the cards lie; if not, play goes on. Two unseen cards next in
  rank are NOT interchangeable while partner may still play the other to the
  same trick: under second-highest rules which defender holds the higher one
  decides it (the explicit-layout test caught this). It runs in a worker
  (`claimWorker.ts`). Instant with 7 tricks left; with 9 or more it usually
  ran out of its 3M-position budget, so **Claim** shows only from 8 tricks
  left (`CLAIM_MAX_LEFT`), and `checkClaim` answers an earlier claim "too
  early" without searching (the PR #83 review, user's call). A claimed
  board's record stops early, as an imported LIN claim does.
- **Double dummy in the replayer** (2026-10-21; `src/lib/dd/`,
  `dd.test.ts`). `research/solver-rs` compiled to WebAssembly
  (`research/solver-rs/wasm`, 87 KB; [SOLVER.md](SOLVER.md#the-rust-engine)),
  the same file the robots' sampled search runs on. At each
  step, every legal card of the seat to play carries how the contract ends if
  it's played and both sides play perfectly after: **−n** (red) down n, **=**
  (grey) exactly, **+n** (green) n overtricks; the card played is underlined.
  Signed as well as coloured, for colour-blind players, and measured against
  the contract on a defender's turn too (the user's choices, from a mock).
  On in History and in the challenge review (`analysis` prop; the challenge
  review had it off until 2026-10-22), so the robots' line can be checked
  card by card. Under the replayer, **Where tricks were lost** lists every
  analysed card that was worse for its side than the best card held
  (`tricksLost`): trick, seat, how the contract moved (e.g. −1 → =) and the
  card(s) that kept it; a tap jumps the replayer there. It grows as earlier
  tricks are analysed. `dd.test.ts` checks the list accounts for every trick:
  from the first decision analysed, N/S's tricks are the best they could force,
  less what N/S gave away, plus what E/W gave away.
  - **Try another line** (2026-12-22, the user's design from phone mockups,
    `/mnt/project-files/dd-alternate-lines/`; `dd/line.ts`, `line.test.ts`).
    Every marked card is a button (`SeatBox` `onpick`): tapping one the board
    didn't play leaves the board there, and from then on you play all four
    hands, or **Best card** / **Best to the end** (double dummy for the side to
    play; among equal cards the board's own card, else the lowest, so the
    lines differ only where they must). A card names the switch ("Trick 3:
    North plays 9♦ instead of K♦") with the board's mark against the line's;
    **Board and your line** lists each trick's winner in both, the tricks a
    different side won highlighted. Each line card is one `load` + `analyse`
    of the next decision: the WASM `load` keeps the position after the last
    play, so `analyse(plays.length)` answers it (`DdAnalysis` `{ next, seed }`;
    values are kept by the cards before them, so trying a third card reuses
    them). A line that starts in tricks 1-2 takes 0.3 s a card (median of
    33 in Node; 3.7 s at worst).
  - **It runs in a worker**, one per board shown (`worker.ts`, terminated on
    leaving the board, which frees the table), and fills in from the last
    trick back with one `Search` kept through the board: the endgame is
    instant and fills the table the earlier tricks reuse.
  - **When the worker won't load.** A tab opened before a deploy points at a
    worker file the site no longer has (hashed names), and a weak connection
    can drop the download; both used to end in "the solver could not start"
    until a reload. The worker posts `{ready}` as its first act, so an error
    before it means the script never loaded: the page checks the file (404:
    "the app has been updated. Reload the page."), otherwise retries once
    quietly, then offers Try again.
  - **Depth.** Tricks 3-13 when the board is shown (`AUTO_CARDS = 11`), kept
    only while History is open. Tricks 1-2 in the background
    (`dd/early.svelte.ts`, A3, approved 2026-12-23): a board joins the queue
    the moment it ends (solo or at a table), while the next one is played; one
    board and one decision at a time, in a worker of its own that is closed
    when the queue empties. The board History shows goes first, stopping
    another board's decision (asked again later). Values are kept in
    localStorage (`shb-dd-early-v1`, 300 boards, a few hundred bytes each), so
    a board is never solved twice; a board started and not finished is picked
    up when the app opens. Boards from before A3, and imported ones, start
    when shown. The replayer says "tricks 3–13 · 1–2 solving…", then
    "tricks 1–13".
    Measured on 11 robot boards, WebAssembly in Node on the cloud container
    (2026-12-23): tricks 3-13 in 0.14 s median, 2.3 s worst (1.9 s and 19 s
    with the solver before it); tricks 1-2 after them, 1.6 s median, 8.5 s
    worst (19 s and 149 s). All 2,296 card values are the same as the old
    solver's. Phones are slower, about 4x on the bench's phone profile.
  - **Memory.** `TABLE_LIMIT = 2_097_152` slots of 32 bytes, allocated when
    a board loads: 69 MB of WebAssembly memory, measured, and it never grows
    (102 MB until 2026-12-23). The native limit (1 GB) would kill a phone
    tab. A smaller table costs time, never a different value (`dd.test.ts`
    also runs with 7 entries).
  - **Checked against the Python solver** (`export_ts_fixtures.py` writes
    `dd.json`: every decision of the last five tricks of 16 boards, 320 in
    all), value for value, and against the native build on 38 stored robot
    lines in the spike (every card of every decision, identical).
  - **No fallback.** `npm run wasm` (run before dev, test and build) needs
    Rust with the `wasm32-unknown-unknown` target and fails without it; CI
    adds the target. The page's CSP allows `'wasm-unsafe-eval'` for it.
  - **Tricks per strain and par (2026-11-17).** Under each History board's
    result, a row per declarer (`components/DdTricks.svelte`, shared with
    Bidding training's recap, which shows North and South; since 2026-11-21,
    as the better declarer's count could sit beside a score of down one, and
    the contract played is boxed) and
    par from `parFromTricks` (`dd/table.svelte.ts`). Challenge deals use the
    stored table at once; any other deal is solved on a tap in
    `dd/tableWorker.ts` (the wasm `value` export: one load per strain, its
    four declarers sharing the table), 3.5 to 32 s a deal in Node here
    (3 to 58 s on three boards on a desktop with the 2026-12-23 solver),
    then kept in `shb-dd-tables-v1` (20 numbers a deal, newest 500) so it's
    never solved twice. Checked against a stored training table (`table.test.ts`).
- **Saved games** (`frontend/src/lib/saves.ts`, `saves.test.ts`): finished
  boards, challenge results and the passed-out count are kept in `localStorage`
  under `shb-games-v1` (newest 500 boards) and restored by `new Game()`, which
  also carries the board number on. Every access is guarded: a full or blocked
  storage never stops play, and an unreadable save is copied to
  `shb-games-backup` rather than overwritten. Records are `HistoryRecord`, the
  shape `docs/ONLINE_PLAN.md` stores server-side. `new Game(null)` keeps
  nothing (the default in Node, so tests start clean).
  - **At most 500 boards, imported ones dropped first** (`trimHistory`): a
    big LIN import used to push out every board the player had played.
  - **Tabs don't overwrite each other.** Each save re-reads storage and
    merges (`mergeGames`; a board's identity is `boardKey`: number, dealer,
    hands and calls, since two tabs can each deal "board 11"), and each tab
    takes on another tab's save or clear through the `storage` event.
    Before, a tab wrote its own copy over whatever another tab had saved.
  - **Saves from every release load (E9).** `frozen-saves/` holds every
    `localStorage` item six releases (0.1.0 to 0.1.19) left after playing
    with their own code, and what they shared; `frozenSaves.test.ts` loads
    them with today's app (boards, challenge log, board in play, training,
    settings) and `server/cf`'s `frozenBoards.test.ts` grades their shared
    boards. `scripts/freeze-save.test.ts` makes one from any release:
    freeze the release before any change to a save's format.
  - **A format change is a migration.** The save carries `SAVE_VERSION`;
    a change bumps it and adds `MIGRATIONS[old]` (parsed JSON in, the next
    version out, never edited once shipped). A migrated save keeps its
    original in `shb-games-backup`. The board in play (`LIVE_VERSION`) and
    training (`TRAINING_VERSION`) are dropped, not migrated, on a change.
  - **An old page never writes over a newer save.** A tab left open across
    a deploy that finds a save of a newer version (`newerSave`) stops
    saving (`Game.outdated` / `Trainer.outdated`) and shows "Updated in
    another tab. Reload to keep saving." with Reload over every screen
    (`OutdatedBar.svelte`, approved 2026-12-28). Its boards stay in its
    History until it is reloaded.
  - **Deal and puzzle ids never move.** A training or Suit play board is
    shared by id, so `frozenBoards.test.ts` pins every shipped deal and
    puzzle: a library only grows, with new ids.
- **Multiplayer (the beta, 2026-10-27; [MULTIPLAYER_PLAN.md](MULTIPLAYER_PLAN.md)).**
  Every table view reads a `TableSource` (`tableModel.svelte.ts`): the solo
  `Game` or a `RemoteTable` (`table/remote.svelte.ts`), and seats everything
  from `mySeat` (`seats.ts`: you at the bottom, partner across). Solo play is
  `mySeat = 'South'` and renders as it always did. `RemoteView.svelte` is the
  table's own screen: join with a name, the seats, the share link, lock, and a
  strip of who sits where above the ordinary table. The route is `#/t/<id>`.
  There is one build (`npm run build`, out to `dist/`; the separate solo-only
  build was removed on 2026-11-28). Its CSP allows one socket origin,
  `wss://bridge.second-highest.workers.dev`, added by `vite.config.ts`.
  Cloudflare's build (`npm run site`) also sets `VITE_VISITS=1`: one
  anonymous visit beacon per page load, and `VITE_SHARE=1`: each finished
  board's anonymous record once it is over, while Settings > Share finished
  boards is on (on by default; a one-line notice on the home screen until
  closed). Nothing during play (MP10, `src/lib/offline.test.ts`;
  [SHARED_BOARDS.md](SHARED_BOARDS.md)). `npm run dev` proxies
  `/tables` to a table server on `localhost:8787` (`server/`, `npm run dev`
  with `ALLOWED_ORIGINS=http://localhost:5173`). Boards finished at a table
  go into Hand history with `table_id` and `my_seat`, outside the solo
  session score.
- Deployment: `.github/workflows/pages.yml` exports fixtures, type-checks,
  tests and builds, and its `cloudflare` job deploys the site (solo and
  tables) with the Worker from `main` (GitHub Pages was retired on 2026-11-22).
  The fixture export and the Python suite are skipped when no Python-side file
  changed (a cache keyed on a hash of every tracked file outside `frontend/`,
  `server/`, `docs/` and `.github/`, plus the Python version; see the
  workflow's header).
  **Nothing runs while the repo is private** (metered Actions minutes; every
  job is skipped, except a manual "Run workflow"). Once public, every push and
  pull request is checked. `vite.config.ts` sets `base: './'`, so the build
  works at any address. The CSP is a `<meta>` in `frontend/index.html` and
  `server/cf/_headers`: scripts from `'self'` only, no outside origin (the
  Cloudflare Web Analytics beacon went with the solo-only build). Styles need
  `'unsafe-inline'` for inline style attributes, measured. See
  `docs/HOSTING_AND_LOCAL_SAVES.md`. TypeScript is pinned to 6 because
  svelte-check does not yet support 7 on its own.
