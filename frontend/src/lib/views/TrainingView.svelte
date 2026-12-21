<!-- The Training tab: Bidding training or Suit play, one switch apart. The
     choice is kept in the browser (shb-training-mode). -->
<script lang="ts">
  import type { Trainer } from '../trainer.svelte';
  import type { SuitTrainer } from '../suitTrainer.svelte';
  import TrainerView from './TrainerView.svelte';
  import SuitTrainerView from './SuitTrainerView.svelte';

  let { trainer, suit, belt = false }: { trainer: Trainer; suit: SuitTrainer; belt?: boolean } = $props();

  const KEY = 'shb-training-mode';
  const saved = (() => { try { return localStorage.getItem(KEY); } catch { return null; } })();
  let mode = $state<'bidding' | 'suit'>(saved === 'suit' ? 'suit' : 'bidding');

  function pick(m: 'bidding' | 'suit') {
    mode = m;
    try { localStorage.setItem(KEY, m); } catch { /* storage off: the switch still works */ }
  }
</script>

<div class="tr-wrap">
  <!-- Buy it or belt it trains bidding only: Suit play is second highest's. -->
  {#if !belt}
    <div class="tr-seg" role="tablist" aria-label="Training">
      <button role="tab" aria-selected={mode === 'bidding'} class:on={mode === 'bidding'} onclick={() => pick('bidding')}>Bidding</button>
      <button role="tab" aria-selected={mode === 'suit'} class:on={mode === 'suit'} onclick={() => pick('suit')}>Suit play</button>
    </div>
  {/if}
  <div class="tr-body">
    {#if belt || mode === 'bidding'}{#key trainer}<TrainerView {trainer} />{/key}{:else}<SuitTrainerView {suit} />{/if}
  </div>
</div>

<style>
  .tr-wrap { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .tr-seg { display: flex; margin: 8px auto 0; width: min(270px, 70%); border: 1px solid var(--line-2); border-radius: 20px; padding: 3px; flex: none; }
  .tr-seg button { flex: 1; background: none; border: 0; padding: 5px 0; border-radius: 16px; color: var(--dim); font-weight: 600; font-size: 13px; }
  .tr-seg button.on { background: var(--gold); color: var(--accent-ink); }
  .tr-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .tr-body > :global(*) { flex: 1; min-height: 0; }
</style>
