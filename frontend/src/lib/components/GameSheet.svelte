<!-- The host's Change game, before the first board at a table with friends. -->
<script lang="ts">
  import Sheet from './Sheet.svelte';
  import GamePicker from './GamePicker.svelte';
  import { GAME_NAMES, type Ruleset } from '../engine/rulesets';

  let { open, current, onpick, onclose }: {
    open: boolean; current: Ruleset; onpick: (g: Ruleset) => void; onclose: () => void;
  } = $props();

  let picked = $state<Ruleset | null>(null);
  const chosen = $derived(picked ?? current);
  $effect(() => { if (!open) picked = null; });

  function play(): void {
    onclose();
    if (chosen !== current) onpick(chosen);
  }
</script>

<Sheet {open} title="Change game" {onclose}>
  <GamePicker {chosen} onpick={(g) => (picked = g)} />
  <button class="btn primary full" onclick={play}>
    {chosen === current ? 'Keep this game' : `Play ${GAME_NAMES[chosen]}`}
  </button>
</Sheet>
