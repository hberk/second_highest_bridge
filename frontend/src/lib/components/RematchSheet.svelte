<!-- The host's Rematch at a table with friends: a new match from board 1,
     score 0, seats kept, of any of the three games (BT10, SB5). Changing the
     game is always a new match, so one score sheet never mixes two games. -->
<script lang="ts">
  import Sheet from './Sheet.svelte';
  import GamePicker from './GamePicker.svelte';
  import { GAME_NAMES, checkRuleset, type Ruleset } from '../engine/rulesets';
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
  <GamePicker {chosen} onpick={(g) => (picked = g)} />
  <button class="btn primary full" onclick={start}>
    {chosen === current ? 'Start the rematch' : `Play ${GAME_NAMES[chosen]}`}
  </button>
</Sheet>
