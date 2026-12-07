<!-- A multiplayer table's running score (MP12): the points each side has
     scored this match, and, a tap away, board by board. Sides are by
     direction, so the score stays put when people change seats. -->
<script lang="ts">
  import { STRAIN_SYMBOLS, type Side, type Strain } from '../engine/card';
  import type { ScoreLine } from '../table/protocol';

  let { rows, names, mySide }: { rows: ScoreLine[]; names: Record<Side, string>; mySide: Side } = $props();

  const won = (side: Side) => rows.reduce((a, r) => a + Math.max(0, side === 'N/S' ? r.ns : -r.ns), 0);
  const totals = $derived<Record<Side, number>>({ 'N/S': won('N/S'), 'E/W': won('E/W') });
  const sides = $derived<Side[]>(mySide === 'N/S' ? ['N/S', 'E/W'] : ['E/W', 'N/S']);
  const other = (s: Side): Side => (s === 'N/S' ? 'E/W' : 'N/S');

  function contract(r: ScoreLine): string {
    const m = r.contract?.match(/^([1-7])(C|D|H|S|NT)(XX|X)?$/);
    if (!m || !r.declarer) return 'Passed out';
    return `${m[1]}${STRAIN_SYMBOLS[m[2] as Strain]}${m[3] ?? ''} ${r.declarer[0]}`;
  }
  const result = (r: ScoreLine) => (r.diff > 0 ? `+${r.diff}` : r.diff < 0 ? `−${-r.diff}` : '=');
</script>

<section class="res-card ts">
  <div class="eyebrow">Score · {rows.length} {rows.length === 1 ? 'board' : 'boards'}</div>
  {#each sides as s (s)}
    <div class="ts-side" class:ts-lead={totals[s] > totals[other(s)]}>
      <span class="ts-names">{names[s]} <span class="dim">{s}</span></span>
      <span class="ts-total">{totals[s].toLocaleString('en')}</span>
    </div>
  {/each}
  <details class="ts-boards">
    <summary>Boards</summary>
    <table class="challenge-table">
      <thead><tr><th>#</th><th>Contract</th><th></th><th>N/S</th><th>E/W</th></tr></thead>
      <tbody>
        {#each rows as r (r.num)}
          <tr>
            <th>{r.num}</th>
            <td>{contract(r)}</td>
            <td class:ss-plus={r.contract && r.diff >= 0} class:ss-minus={r.diff < 0}>{r.contract ? result(r) : ''}</td>
            <td>{r.ns > 0 ? r.ns : ''}</td>
            <td>{r.ns < 0 ? -r.ns : ''}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </details>
</section>

<style>
  .ts { display: flex; flex-direction: column; gap: 6px; text-align: left; }
  .ts-side { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; font-size: 16px; color: var(--dim-2); }
  .ts-names { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ts-names .dim { font-size: 12px; margin-left: 4px; }
  .ts-total { font-variant-numeric: tabular-nums; font-weight: 700; }
  .ts-lead { color: var(--text); }
  .ts-lead .ts-total { color: var(--good); }
  .ts-boards summary { cursor: pointer; color: var(--dim); font-size: 13px; padding: 4px 0; }
  .ts-boards table { width: 100%; }
</style>
