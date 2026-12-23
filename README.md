# Second-Highest Bridge

Contract bridge with one rule changed: **the second-highest card of the winning
suit takes the trick**, not the highest.

**Play it in your browser: https://bridge.second-highest.workers.dev/**

Nothing to install, no account. Solo play runs entirely in the page, and your
finished boards are saved in your browser.

**A second game, Buy it or belt it:** plain bridge (the highest card wins
the trick) where every contract ends doubled: the last seat may not pass an
undoubled bid. Pick the game on Home; Play, Bidding training and Challenge
each have a Belt version with its own robots and solved deals.

**A third, Second highest, belted:** the second-highest card wins the trick,
and the last seat may not pass an undoubled bid. It has its own Challenge and
Bidding training deals; tables with friends don't play it yet.

**Play with friends (beta):** on the same site, two to four people at one
table, robots in the empty seats, by invite link and a name, no account.
Everyone sees the table from their own seat at the bottom, a dropped
connection picks up where it left off, the table keeps a running score with a
rematch button, and finished boards land in each player's history. The tables run on Cloudflare's free plan, so on a very busy
day they can rest until midnight UTC.

## The rules

Everything is ordinary contract bridge (auction, contracts, duplicate scoring)
except who wins a trick:

- The winning suit is trumps if any trump was played, otherwise the suit led.
  That holds in notrump too.
- Of the cards played in the winning suit, the **second-highest** wins.
- If only one card of the winning suit was played, it wins.

So the ace is often a liability, length in trumps is worth more than honours,
and many of bridge's instincts point the wrong way.

### Buy it or belt it

The second game is ordinary bridge, highest card wins, with one auction rule:
**nobody may let an undoubled contract stand.**

- When a bid is followed by two passes, the next player may not pass: they
  **belt it** (double) or **buy it** (bid on).
- A doubled contract may be redoubled, and a redoubled one may be passed. A
  deal where all four pass at the start is passed out.
- So every contract is played doubled or redoubled, and with duplicate
  scoring a doubled part score that makes can be worth a game.

Second highest, belted keeps this auction rule and gives the trick to the
second-highest card.

How to play in the app has all three games' rules.

## What's here

- **Play South against three robots.** They bid **GIB 2/1**, the system BBO's
  robots play, with alerts on every robot call: hover a call to see what it
  shows, and tap a call in the bidding box to see what it would show before
  you make it. Alert your own calls too. As declarer you can claim the rest.
  A board in progress survives a reload.
- **Bidding training.** Bid South with a robot partner on deals of its own;
  the board ends with the auction and is scored against par, with partner's
  hand, the robots' auction on the same deal and what every contract makes.
  A Hint shows the call the robot would make in your seat, and what it means.
  History lists the boards you trained and opens any one's recap again.
- **Suit play training.** Puzzles of one suit in notrump with a goal ("make
  N tricks"), easy to hard: you play both hands, and your line is graded by
  the share of layouts it makes on, against the best line, solved exactly
  under second-highest rules. Buy it or belt it has its own puzzles, solved
  with the highest card winning.
- **Challenge the robots.** Deals come from a library of 400 deals solved
  exactly (double dummy) in every strain. You play a board, an all-robot table
  plays the same cards, and the difference is split into what the **auction**
  cost and what the **card play** cost.
- **Hand history.** Replay any board card by card, try another line from any
  card and see where it parts from the board, see how many tricks each
  declarer makes in every strain and the par score, and export or import it as
  LIN, BBO's hand-record format. LINs are replayed under second-highest rules
  unless the file marks a board as Belt, so a board from ordinary bridge will
  usually be refused.
- **A double dummy solver** for the variant, which is how the library was
  solved. How many tricks a deal is worth with perfect play wasn't known for
  this game. The hand history runs it in your browser: step through a board
  and every card shows how the contract would end if it were played.

## How good the robots are

Measured on the library deals:

- **Card play still gives away tricks on both sides.** Scored card by card
  against double dummy (v0.1.17-alpha, 199 library deals), the declaring side
  gives away 1.59 tricks a board, the opening lead 0.41 and the defence after
  it 1.54, down from 2.81, 0.40 and 2.48 at v0.1.1-alpha; 90% of boards still
  have at least one costly card. The endings are close to perfect, the middle
  of the hand is not. Because robots sit on both sides, those mistakes mostly cancel
  in the final score, which is why net figures look close to perfect.
- **The auction is where the points go:** 237 points a board below par
  (v0.1.9-alpha, 2026-11-24, the last full run; all 400 library deals at all 16 board positions,
  `research/challenge_losses.py`), par here being the best result the side
  could reach double dummy. No table reaches it, and the figure hardly moves
  between releases (233 at v0.1.0-alpha) because robots sit in every seat:
  what one pair gains, the other gives back. So each bidding change is
  measured head to head instead, robots with it against robots without.

Every rule the robots use, and what it was worth, is in
[`docs/ROBOT_PROGRESS.md`](docs/ROBOT_PROGRESS.md) (rows before December 2026
in [`docs/archive/`](docs/archive/README.md)); changes by release are in
[`CHANGELOG.md`](CHANGELOG.md).

## Running it yourself

The web app is in `frontend/` (Svelte). It needs Node and, for the double
dummy solver, Rust with the WebAssembly target:

```bash
rustup target add wasm32-unknown-unknown
cd frontend
npm install
npm run dev
```

The Python code at the top level is the reference engine the web app is ported
from: rules, scoring, robot bidding and play, the solver and the research
tooling. It needs Python 3.12 and nothing else to install.

The tables have a local server (Node 24) for development: run it with
`cd server && npm install && npm run dev`, and `npm run dev` in `frontend/`
sends its tables there. `server/cf/` is the same tables as a Cloudflare
Worker, the one that is deployed from main.

Tests:

```bash
python tests/run_all.py     # the Python engine and solver
cd frontend && npm test     # the web app, held to the Python engine call for call
cd server && npm test       # the tables over real sockets
cd server/cf && npm test    # the tables on Cloudflare's runtime
```

The web app's engine is a line-for-line TypeScript port of the Python one. Its
tests check that it reproduces the Python engine exactly: every call, alert
and card over 800 full games, and the robot table, grade and par of two in
three of the library deals.

Design notes and measurements live in [`docs/`](docs/), with
[`CLAUDE.md`](CLAUDE.md) as the overview (it is also the instructions for
coding agents working here); what to build next is "The order to build" in
[`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md). Every improvement to the robots and
what it was worth is in [`docs/ROBOT_PROGRESS.md`](docs/ROBOT_PROGRESS.md).

## Credits

The championship auctions behind the robots' competitive bidding study, and
the card play behind their notrump defence and trump play (see
[`docs/CHALLENGE.md`](docs/CHALLENGE.md)), come from
[ContractBridge/pbn-files](https://github.com/ContractBridge/pbn-files),
a collection of PBN hand records from world and national championships.

The USBC deals in `research/data/usbc_deals.jsonl.gz` (US Bridge Championships
and a few other US events, 2021-2025, as shown on BBO Vugraph), against which
the robots' bidding is compared call by call (`research/usbc_robots.py`), come
from [ureshvahalia/bridge_deals_db](https://github.com/ureshvahalia/bridge_deals_db).

## Security

See [SECURITY.md](SECURITY.md) to report a problem privately.

## License

[MIT](LICENSE)
