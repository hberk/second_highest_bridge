<!-- The host's Rematch at a table with friends: a new match from board 1,
     score 0, seats kept, of either game (BT10). Changing the game is always a
     new match, so one score sheet never mixes the two. -->
<script lang="ts">
  import Sheet from './Sheet.svelte';
  import { BELT, SECOND_HIGHEST, checkRuleset, type Ruleset } from '../engine/rulesets';
  import type { TableSource } from '../tableModel.svelte';

  let { open, game, onclose }: { open: boolean; game: TableSource; onclose: () => void } = $props();

  const current = $derived(checkRuleset(game.ruleset));
  let picked = $state<Ruleset | null>(null);
  const chosen = $derived(picked ?? current);
  $effect(() => { if (!open) picked = null; });

  function start(): void {
    onclose();
    game.rematch?.(chosen === current ? undefined : chosen);
  }
</script>

<Sheet {open} title="Rematch" {onclose}>
  <p class="caption">Start again from board 1, with the score back to 0. Seats stay as they are.</p>
  <div class="games" role="radiogroup" aria-label="Game">
    <button class="game-tile" role="radio" aria-checked={chosen === SECOND_HIGHEST} onclick={() => (picked = SECOND_HIGHEST)}>
      <span class="game-name">Second highest</span>
      <span class="game-rule">The second-highest card takes the trick.</span>
    </button>
    <button class="game-tile" role="radio" aria-checked={chosen === BELT} onclick={() => (picked = BELT)}>
      <span class="game-name">Buy it or belt it</span>
      <span class="game-rule">Normal bridge. Every contract ends doubled.</span>
    </button>
  </div>
  <button class="btn primary full" onclick={start}>
    {chosen === current ? 'Start the rematch' : `Start a ${chosen === BELT ? 'Buy it or belt it' : 'second highest'} match`}
  </button>
</Sheet>

<style>
  .games { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 4px 0 12px; }
  .game-tile {
    display: flex; flex-direction: column; gap: 4px; text-align: left; padding: 12px 14px;
    border: 1px solid var(--line-2); border-radius: 14px; background: transparent; color: var(--text); font: inherit;
  }
  .game-tile[aria-checked="true"] { border-color: var(--gold); background: rgba(255, 255, 255, 0.07); }
  .game-tile[aria-checked="true"] .game-name { color: var(--gold-hi); }
  .game-name { font-weight: 700; font-size: 16px; }
  .game-rule { color: var(--dim); font-size: 13px; line-height: 1.35; }
</style>
