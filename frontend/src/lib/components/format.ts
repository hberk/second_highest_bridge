import { STRAIN_SYMBOLS, type Seat, type Side, type Strain } from '../engine/card';
import type { Contract } from '../engine/auction';

/** A rank as the screen shows it: the ten is T, as in hand records. */
export const rankText = (rank: string): string => (rank === '10' ? 'T' : rank);

/** Python's f"{n:+d}". */
export const signed = (n: number): string => (n >= 0 ? `+${n}` : `${n}`);

export function contractLabel(c: Contract | null): string {
  return c ? `${c.level}${STRAIN_SYMBOLS[c.strain]}${c.doubled === 'None' ? '' : c.doubled} by ${c.declarer}` : 'passed out';
}

const SIDE_SEATS: Record<Side, [Seat, Seat]> = { 'N/S': ['North', 'South'], 'E/W': ['East', 'West'] };

/** Who par is played by: "by North" when only one partner takes par's tricks
 *  (in this game the opening lead switches sides, so the two can differ),
 *  else the side, "N/S". */
export function parBy(par: { side: Side | null; strain: Strain | null; tricks: number },
  tricks: Partial<Record<Strain, Partial<Record<Seat, number>>>>): string {
  if (!par.side || !par.strain) return '';
  const makers = SIDE_SEATS[par.side].filter((s) => tricks[par.strain!]?.[s] === par.tricks);
  return makers.length === 1 ? `by ${makers[0]}` : par.side;
}
