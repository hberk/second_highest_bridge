// Time limits for the tests that play whole boards with the robots. A board
// of robot play costs about 1-1.5 s here and 2.5-4 s on a busy machine (the
// fixture export on every core and npm test's own workers, 2026-12-22), so
// the 60 s default fails a test of 20 boards there without anything being
// wrong. A test that plays boards gets a limit from how many it plays: 5 s
// a board, twice that for a challenge board, which the robots also play at
// the other table.
const BOARD_MS = 5_000;

/** The limit for a test that plays `boards` boards, `challenges` of them
 *  challenge boards. */
export function boardsLimit(boards: number, challenges = 0): number {
  return (boards + challenges) * BOARD_MS;
}
