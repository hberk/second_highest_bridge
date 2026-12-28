// What the server works out for itself on a shared board (boards.ts), so a
// forged request can't skew the shared results: the deal a challenge or
// training board names must be the deal played, the player's own score,
// losses and par are worked out here from the board, and the robot's score,
// which only a replay of the robots would give (0.5-2 s of CPU, far past a
// Worker's), must at least be a result that can happen on that deal (the
// user's choice, 2026-12-02).
//
// Every function takes the board's ruleset: Buy it or belt it's challenge and
// training ids name its own libraries, scored under its own par. All six
// are registered here at once (the app loads each only when needed).
import '../../../frontend/src/lib/allDeals';
import {
  dealIds, ddTricks, grade, handsFor, par, scoreFor, type Grade,
} from '../../../frontend/src/lib/engine/challenge';
import { LEVELS, STRAINS, cardKey, type Card, type Seat, type Strain, type Vulnerability } from '../../../frontend/src/lib/engine/card';
import { PLAYERS, type Contract, type Doubled } from '../../../frontend/src/lib/engine/auction';
import { contractScore, trainingDeals, trainingPar } from '../../../frontend/src/lib/trainingDeals';
import { BELT, BELTED, SECOND_HIGHEST, forcedDouble, type Ruleset } from '../../../frontend/src/lib/engine/rulesets';

const CHALLENGE_IDS: Record<Ruleset, Set<number>> = {
  [SECOND_HIGHEST]: new Set(dealIds(SECOND_HIGHEST)),
  [BELT]: new Set(dealIds(BELT)),
  [BELTED]: new Set(dealIds(BELTED)),
};
const DOUBLED: readonly Doubled[] = ['None', 'X', 'XX'];
const sideOf = (s: Seat) => (s === 'North' || s === 'South' ? 'N/S' as const : 'E/W' as const);

const handsKey = (hands: Record<Seat, Card[]>): string =>
  PLAYERS.map((s) => (hands[s] ?? []).map(cardKey).sort().join(' ')).join('|');

export const isChallengeDeal = (id: number, ruleset: Ruleset = SECOND_HIGHEST): boolean => CHALLENGE_IDS[ruleset].has(id);
export const isTrainingDeal = (id: number, ruleset: Ruleset = SECOND_HIGHEST): boolean => trainingDeals(ruleset).has(id);

/** Whether `hands` are the cards of challenge deal `id`, seat for seat. */
export function isChallengeHands(id: number, hands: Record<Seat, Card[]>, ruleset: Ruleset = SECOND_HIGHEST): boolean {
  return CHALLENGE_IDS[ruleset].has(id) && handsKey(hands) === handsKey(handsFor(id, ruleset));
}

/** The player's grade on a challenge board, from N/S, as the app grades it (game.svelte.ts). */
export function challengeGrade(id: number, contract: Contract | null, tricksTaken: Record<'N/S' | 'E/W', number>,
  vulnerability: Vulnerability, ruleset: Ruleset = SECOND_HIGHEST): Grade {
  return grade(id, 'N/S', contract, contract ? tricksTaken[contract.side] : 0, vulnerability, ruleset);
}

/** Every contract a board can end in: level, strain, declarer, doubling. Where
 *  the double is forced (Belt, and second highest belted) none ends undoubled. */
function* contracts(vulnerability: Vulnerability, ruleset: Ruleset) {
  const doublings = forcedDouble(ruleset) ? DOUBLED.filter((d) => d !== 'None') : DOUBLED;
  for (const level of LEVELS) for (const strain of STRAINS) for (const declarer of PLAYERS) for (const doubled of doublings) {
    yield { declarer, strain: strain as Strain, c: { level, strain: strain as Strain, side: sideOf(declarer), tricks_needed: level + 6, doubled, vulnerability } };
  }
}

/** Could the robots' challenge board on deal `id` have been graded so? The
 *  app's grade: bidding loss = par - the contract's double dummy score, play
 *  loss = that score - the actual one, all from N/S. So the double dummy
 *  score is robot + play loss, some contract must score exactly that double
 *  dummy, and the same contract must score `robot` on some number of tricks.
 *  `target` is the deal's par from N/S, for a caller that has it: working it
 *  out is a good part of a board's check. */
export function possibleRobotGrade(id: number, vulnerability: Vulnerability,
  robot: number, biddingLoss: number, playLoss: number, ruleset: Ruleset = SECOND_HIGHEST,
  target = par(id, 'N/S', vulnerability, ruleset).score): boolean {
  const dd = robot + playLoss;
  if (biddingLoss !== target - dd) return false;
  if (robot === 0 && playLoss === 0) return true;   // passed out
  for (const { declarer, strain, c } of contracts(vulnerability, ruleset)) {
    if (scoreFor('N/S', c, ddTricks(id, strain, c.side, declarer, ruleset)) !== dd) continue;
    for (let t = 0; t <= 13; t++) if (scoreFor('N/S', c, t) === robot) return true;
  }
  return false;
}

/** Your score and par on a training board, from N/S, as the trainer scores them. */
export function trainingScores(id: number, contract: Contract | null, vulnerability: Vulnerability,
  ruleset: Ruleset = SECOND_HIGHEST): { score: number; par: number } {
  return { score: contractScore(id, contract, ruleset).score, par: trainingPar(id, vulnerability, ruleset).score };
}

/** Could the robots' auction on training deal `id` have scored `robot`? The
 *  trainer scores a contract double dummy, so it must be some contract's
 *  double dummy score (or 0, passed out). */
export function possibleTrainingRobot(id: number, vulnerability: Vulnerability, robot: number,
  ruleset: Ruleset = SECOND_HIGHEST): boolean {
  if (robot === 0) return true;
  const tricks = trainingDeals(ruleset).get(id)!.tricks;
  for (const { declarer, strain, c } of contracts(vulnerability, ruleset)) {
    if (scoreFor('N/S', c, tricks[`${strain}:${declarer}`]) === robot) return true;
  }
  return false;
}
