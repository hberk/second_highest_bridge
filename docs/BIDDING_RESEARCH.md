# Hand evaluation and bidding research

Split out of [BIDDING.md](BIDDING.md) on 2026-12-07, unchanged. [CLAUDE.md](../CLAUDE.md)'s bidding guardrails apply here too.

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
