# Shared boards

Every finished board, from anyone who plays on the live site, so the robots can
be studied on more than our own play: where people beat the robots in
Challenge and Bidding training, and which robot contracts go down. Decided by
the user on 2026-11-28: on by default, anonymous, a one-line notice on the home
screen until closed, a switch in Settings, and solo, challenge and training
boards alike.

## What is sent, and when

Once a board is over, never during play: a solo or challenge board when its
last trick is done or it passes out, a training board when its recap appears.
`App.svelte` hands it to `share.ts`, which sends it with `navigator.sendBeacon`
to `POST /boards` on the site's own origin (Firefox sends `Origin: null` there, because of the
site's `Referrer-Policy: no-referrer`, so the Worker also takes `Sec-Fetch-Site: same-origin`), together with any board an
earlier send couldn't deliver (kept in `localStorage` under `shb-share-queue`,
at most 40). Only the live site sends (`npm run site` sets `VITE_SHARE=1`;
local dev and the tests never do), and only while Settings > **Share finished
boards** is on. Boards loaded from LIN and boards played at a table with
friends are not sent.

A record (`shareRecord.ts`, `SharedBoard`) holds:

| mode | what |
|---|---|
| solo | the board as LIN: hands, calls, play, claim |
| challenge | the LIN, the deal's id in `data/solved_deals.json`, and the grade: your score and the robots', and each side's bidding and play loss against par |
| training | the deal's id in `data/training_deals.json`, the board number (dealer and vulnerability), the calls, and your score, the robots' and par |
| suit | a Suit play puzzle (since 2026-12-06): the puzzle's id in `data/suit_puzzles.json`, West's cards (East holds the rest), every card of the play, and the share of the best line's chance your cards kept |

and the app's version. A Buy it or belt it board (since 2026-12-21) also
carries `ruleset: 'belt'`, and its challenge and training ids are Belt's own
libraries' (`data/belt_challenge_deals.json`, `data/belt_training_deals.json`).
A Belt Suit play puzzle (since 2026-12-22) carries `ruleset: 'belt'` too, and
its id is in `data/belt_suit_puzzles.json`. A Second highest, belted board
carries `ruleset: 'second_highest_belt'`, with ids in
`data/belted_challenge_deals.json` and `data/belted_training_deals.json`; its
Suit play is second highest's puzzles, sent as second highest. **Never**: a name, a player or device id, a cookie, an
address, the alert text (a self-alert is typed text) or a board's label. The
LIN's player names are the seat names.

## What is stored

`server/cf/src/boards.ts` rebuilds each row from the board itself, so a forged
request can't add anything either: the LIN is replayed under this game's rules
(`fromLin`, which refuses an illegal call or card) and written again without
alerts, training calls are replayed, every number is range-checked, and the day
comes from the server's clock. Scores are the server's own
(`server/cf/src/grading.ts`, since 2026-12-02): a challenge board's cards must
be the deal its `deal_id` names, and a training board's deal must exist; your
score, losses and par are worked out from the board as the app works them out,
never taken from the request; and the robot's score, which only a replay of the
robots would give (0.5-2 s of CPU, far past a Worker's 10 ms), must be a result
that can happen on that deal (some contract's double dummy score, and for a
challenge board a grade that adds up: bidding loss = par - double dummy score,
play loss = double dummy score - actual). In the two games where every
contract ends doubled, only doubled and redoubled scores count. A robot score that can't happen
refuses the board (`robot`). The checks take about 0.3 ms a board. The address
is used only for the rate limits and never stored: 120 boards an hour an
address (`BOARDS_PER_HOUR`), 20,000 a day from everyone (`BOARDS_PER_DAY`,
well under D1's 100,000 rows written a day), and 60 requests a minute an
address to any of the Worker's paths (`PER_ADDRESS`). A refused board is skipped, never the
batch, and counted: its reason, game and app version, nothing about who sent it.
The app never reads the answer, so this is how a release whose boards are being
dropped shows up: a `boards refused:` line in Workers Logs, and the "Shared boards
refused" table of `npm run visitors` (at most five points a request). Rows go into the D1 database **`bridge_boards`**, table **`boards`**,
which `boards.ts` creates on first use:

| column | holds |
|---|---|
| `day` | the UTC day it arrived |
| `mode` | `solo`, `challenge` or `training` |
| `app` | the app version |
| `deal_id` | challenge and training: the deal's id |
| `board_num`, `dealer`, `vul` | the board |
| `auction` | the calls from the dealer, `P P 1S X ...` |
| `contract`, `declarer` | `4S`, `3NTX`, `2HXX` and `South`; empty when passed out |
| `tricks` | declarer's tricks (empty in training: no play) |
| `ns_score` | N/S's score as played (solo and challenge) |
| `you`, `robot`, `margin` | challenge and training: the player's score, the robots', and the difference (positive: the player did better) |
| `your_bidding_loss`, `your_play_loss`, `robot_bidding_loss`, `robot_play_loss` | challenge: each side's loss against par |
| `par` | training: par on the board |
| `lin` | solo and challenge: the whole board as LIN, to replay in History or research/ |
| `ruleset` | the game: `second_highest`, `belt` (Buy it or belt it) or `second_highest_belt` (Second highest, belted). The Worker replays and grades the board under that game's rules, deals and par, so a Belt or belted board sent without its label is refused. Added 2026-12-21: older rows are empty (second highest), and an older table gets the column on first use |
| `claimed` | solo and challenge: 1 when declarer claimed before trick 13, 0 when every card was played, empty with no play. The app checks a claim before it ends the board; the Worker takes the LIN's claim as sent, so leave claimed boards out of a play study. Added 2026-12-07: older rows are empty, and an older table gets the column on first use |

**Suit play puzzles** go to their own table, **`suit_plays`**, made with
`boards` (`server/cf/src/suitPlays.ts`). The play is replayed there: the puzzle
must exist, West's cards must be cards North and South lack, every card must
come from its seat's hand, a seat discards only when out of the suit, and the
play runs until North and South are both out. A Belt puzzle is looked up in
Belt's own list and replayed with the highest card winning. The tricks, and whether the
target was made, are counted there. The one number taken from the app is
`kept`: grading it needs the suit solver, far past a Worker's 10 ms, so it is
only range-checked (0 to 1), and the stored play can be graded again offline
with `bridge/suit_combos.py`.

| column | holds |
|---|---|
| `day`, `app` | as in `boards` |
| `puzzle_id`, `level`, `target` | the puzzle, its level and the tricks it asks for |
| `west` | West's cards (`QJT8`, `-` for none); East holds the rest |
| `tricks`, `made` | declarer's tricks in the suit, and 1 if the target was made |
| `kept` | the share of the best line's chance your cards kept: 1 is the best line |
| `best`, `difficulty` | the puzzle's best chance and difficulty score, when it was played |
| `plays` | every card, tricks split by ` / `: `N2 E6 S5 W7 / NA E- SK WT / ...` |
| `ruleset` | `second_highest` or `belt`, never the belted game (added 2026-12-22: older rows are empty, which means second highest; an older table gets the column on first use). The report shows each game apart |

Free plan: D1 allows 5 GB, 100,000 rows written and 5 million read a day, apart
from the Durable Object allowance the tables use. A row is under 1 KB.

## Setting it up (once)

1. **The deploy token needs D1.** The first deploy creates `bridge_boards`
   itself (Wrangler provisions a D1 binding that has no id), which needs the
   `CLOUDFLARE_API_TOKEN` secret to hold **Account > D1 > Edit**. In the
   Cloudflare dashboard: your profile > **API Tokens** > the deploy token >
   **Edit** > add the permission > **Continue to summary** > **Update token**.
   The token's value doesn't change. Without it the deploy warns that it
   skipped provisioning and is likely to fail.
2. **For the report workflow** (optional): create a second token with only
   **Account > D1 > Read**, and add it as `CLOUDFLARE_D1_TOKEN` in GitHub:
   Settings > Environments > `cloudflare` > **Add environment secret**.

## Looking at the results in Cloudflare

**The dashboard's D1 console** is the quickest way. Sign in at
dash.cloudflare.com, then **Storage & databases > D1 SQL database >
bridge_boards**. **Tables** shows the rows; **Console** runs any SQL, and
these are the useful ones (paste one, press **Execute**):

```sql
-- How many boards came in, per day, mode and game (empty ruleset: second highest)
SELECT day, mode, COALESCE(ruleset, 'second_highest') AS game, COUNT(*) AS boards
FROM boards GROUP BY day, mode, game ORDER BY day DESC;

-- Every query below mixes the three games: add
--   AND COALESCE(ruleset, 'second_highest') = 'second_highest'   (or ruleset = 'belt', or 'second_highest_belt')
-- to keep to one. The daily report (npm run boards) splits them.

-- Challenge: do players beat the robot, and where does the robot lose?
SELECT COUNT(*) AS boards, SUM(margin > 0) AS players_won, SUM(margin < 0) AS robot_won,
       ROUND(AVG(margin)) AS avg_margin,
       ROUND(AVG(robot_bidding_loss)) AS robot_bidding_loss, ROUND(AVG(robot_play_loss)) AS robot_play_loss,
       ROUND(AVG(your_bidding_loss)) AS player_bidding_loss, ROUND(AVG(your_play_loss)) AS player_play_loss
FROM boards WHERE mode = 'challenge';

-- The challenge deals where players beat the robot by most
SELECT deal_id, COUNT(*) AS boards, ROUND(AVG(margin)) AS avg_margin,
       ROUND(AVG(robot_bidding_loss)) AS robot_bidding_loss, ROUND(AVG(robot_play_loss)) AS robot_play_loss
FROM boards WHERE mode = 'challenge' GROUP BY deal_id ORDER BY AVG(margin) DESC LIMIT 20;

-- Bidding training: the deals where players out-bid the robots by most
SELECT deal_id, COUNT(*) AS boards, ROUND(AVG(margin)) AS avg_margin, ROUND(AVG(par - robot)) AS robots_short_of_par
FROM boards WHERE mode = 'training' GROUP BY deal_id ORDER BY AVG(margin) DESC LIMIT 20;

-- Suit play: per level, how often players make the target and find the best line
SELECT level, COUNT(*) AS plays, ROUND(100 * AVG(made)) AS made_pct, ROUND(100 * AVG(kept >= 0.9999)) AS best_line_pct,
       ROUND(100 * AVG(kept)) AS chance_kept_pct
FROM suit_plays GROUP BY level ORDER BY AVG(difficulty);

-- Suit play: the puzzles players find hardest, against their difficulty score
SELECT puzzle_id, level, difficulty, COUNT(*) AS plays, ROUND(100 * AVG(kept >= 0.9999)) AS best_line_pct
FROM suit_plays GROUP BY puzzle_id HAVING plays >= 3 ORDER BY best_line_pct, difficulty DESC LIMIT 20;

-- Contracts the robots declared and went down in (North, East or West declaring)
SELECT contract, COUNT(*) AS played, SUM(tricks < CAST(substr(contract, 1, 1) AS INTEGER) + 6) AS down
FROM boards WHERE declarer IN ('North', 'East', 'West') AND tricks IS NOT NULL
GROUP BY contract ORDER BY down DESC LIMIT 20;

-- One deal's boards in full, to replay: copy a lin value into Hand history > Import
SELECT day, auction, contract, declarer, tricks, margin, lin FROM boards WHERE mode = 'challenge' AND deal_id = 17;
```

The console's queries count against the free reads (5 million a day), which
these come nowhere near.

**The public report.** Every day the **Shared boards** workflow publishes the
all-time tables as `STATS.md` on the repository's `stats` branch
(https://github.com/hberk/second_highest_bridge/blob/stats/STATS.md), so anyone
can see what everyone's boards show; Settings and How to play link to it. Only
the latest report is kept: the branch is one commit, replaced daily. The page
exists from the first daily run after this reaches main with
`CLOUDFLARE_D1_TOKEN` set. Rows attached to an on-demand run expire after 7
days; the boards in D1 are kept.

**The report workflow on demand** prints the same tables without opening the dashboard:
GitHub > Actions > **Shared boards** > **Run workflow** (days to show, 30 by
default). The tables appear on the run's page, and every row is attached as
`boards.jsonl` for research/. Locally: `CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_D1_TOKEN=... npm run boards [days] [--out boards.jsonl]` in
`server/cf`.

## Why this is allowed without a consent banner

The privacy rules (GDPR and the UK's version, the ePrivacy/PECR cookie rules)
cover data that identifies a person, which includes an address or a device id,
and the cookie rules need consent before an app stores an id on the device to
recognise someone. A record here has neither: the cards, calls and scores of a
board, with nothing that links it to a player, another board or a device. So
the notice says plainly what is sent and the switch turns it off; the queue in
`localStorage` holds unsent boards only, never an id. If accounts or per-player
statistics come later, that is the point where consent is needed. (The user's
reading as of 2026-11-28, not legal advice.)

## Tests

- `frontend/src/lib/offline.test.ts` (MP10): with every network API trapped,
  solo, challenge and training boards send nothing; with the app's hooks
  attached, each board is handed over exactly once and only after it is over;
  a record holds no alert, label or name; `share.ts` sends only to `/boards`
  and keeps a board when the send fails; `App.svelte` shares only under
  `VITE_SHARE` and with the setting on.
- `server/cf/test/boards.test.ts`: the row for each mode, the refusals, a
  self-alert's text not surviving, and a batch through the Worker into D1 in
  workerd, with the Origin check and the rate limit.
