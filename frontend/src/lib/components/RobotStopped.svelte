<!-- A robot threw (REQUIREMENTS E11): the board stops here, never a frozen
     table. Used by both table layouts. -->
<script lang="ts">
  import type { TableSource } from '../tableModel.svelte';

  let { game }: { game: TableSource } = $props();
  let copied = $state(false);

  async function copyDetails() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(game.robotErrorDetails?.() ?? {}, null, 1));
      copied = true;
    } catch {
      // No clipboard here: the details stay kept on the device.
    }
  }
</script>

<section class="res-card">
  <div class="res-verdict">A robot hit a bug</div>
  {#if game.robotErrorGrading}
    <p class="res-detail">Your board is in History, but it couldn't be compared with the robots. It's kept on this device so the bug can be fixed.</p>
  {:else}
    <p class="res-detail">This board can't go on. It's kept on this device so the bug can be fixed.</p>
  {/if}
</section>
<button class="btn primary full big" onclick={() => { copied = false; game.newBoard(); }}>Deal the next board</button>
<button class="btn full" onclick={copyDetails}>{copied ? 'Copied' : 'Copy the details'}</button>
