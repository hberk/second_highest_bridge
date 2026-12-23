// Port of bridge/rulesets.py: which card wins a trick, and how an auction
// may end. SECOND_HIGHEST is the variant this app was built for; BELT ("buy it
// or belt it") is ordinary bridge -- the highest card wins -- where the seat
// that would pass the auction out may not pass an undoubled bid: it doubles
// ("belt it") or bids on ("buy it"). A redoubled bid may be passed, and a deal
// may be passed out. BELTED ("second highest, belted") joins the two: second
// highest's trick rule with Belt's auction rule. Anything stored without a
// ruleset is SECOND_HIGHEST.

export const SECOND_HIGHEST = 'second_highest';
export const BELT = 'belt';
export const BELTED = 'second_highest_belt';
export type Ruleset = typeof SECOND_HIGHEST | typeof BELT | typeof BELTED;
export const RULESETS: readonly Ruleset[] = [SECOND_HIGHEST, BELT, BELTED];
export const DEFAULT_RULESET: Ruleset = SECOND_HIGHEST;

export function checkRuleset(ruleset: string | null | undefined): Ruleset {
  if (ruleset === null || ruleset === undefined) return DEFAULT_RULESET;
  if (!(RULESETS as readonly string[]).includes(ruleset)) throw new Error(`unknown ruleset '${ruleset}'`);
  return ruleset as Ruleset;
}

/** The highest card of the winning suit takes the trick. */
export function highestWins(ruleset: string | null | undefined): boolean {
  return checkRuleset(ruleset) === BELT;
}

/** The auction may not end on an undoubled bid. */
export function forcedDouble(ruleset: string | null | undefined): boolean {
  const r = checkRuleset(ruleset);
  return r === BELT || r === BELTED;
}
