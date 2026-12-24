<!-- The three games as tiles, laid out as on Home: two side by side, the
     third full width under them. Used by a table's Rematch and Change game. -->
<script lang="ts">
  import { GAME_NAMES, GAME_RULES, TABLE_GAMES, type Ruleset } from '../engine/rulesets';

  let { chosen, onpick }: { chosen: Ruleset; onpick: (g: Ruleset) => void } = $props();
</script>

<div class="games" role="radiogroup" aria-label="Game">
  {#each TABLE_GAMES as g, i (g)}
    <button class="game-tile" class:wide={i === 2} role="radio" aria-checked={chosen === g} onclick={() => onpick(g)}>
      <span class="game-name">{GAME_NAMES[g]}</span>
      <span class="game-rule">{GAME_RULES[g]}</span>
    </button>
  {/each}
</div>

<style>
  .games { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 4px 0 12px; }
  .game-tile {
    display: flex; flex-direction: column; gap: 4px; text-align: left; padding: 12px 14px;
    border: 1px solid var(--line-2); border-radius: 14px; background: transparent; color: var(--text); font: inherit;
  }
  .game-tile.wide { grid-column: 1 / -1; }
  .game-tile[aria-checked="true"] { border-color: var(--gold); background: rgba(255, 255, 255, 0.07); }
  .game-tile[aria-checked="true"] .game-name { color: var(--gold-hi); }
  .game-name { font-weight: 700; font-size: 16px; }
  .game-rule { color: var(--dim); font-size: 13px; line-height: 1.35; }
</style>
