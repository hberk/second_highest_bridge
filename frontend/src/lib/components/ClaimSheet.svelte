<!-- Claiming: pick how many of the tricks left you take, and the claim check
     (claim.ts) decides. It stands only if it holds however the defenders'
     cards lie; if not, play goes on. -->
<script lang="ts">
  import Sheet from './Sheet.svelte';
  import type { TableModel } from '../tableModel.svelte';
  import { runClaimCheck } from '../claimCheck';

  let { open, model: m, onclose }: { open: boolean; model: TableModel; onclose: () => void } = $props();

  let picked = $state<number | null>(null);
  let step = $state<'ask' | 'checking' | 'fails' | 'too-long'>('ask');
  let cancel: (() => void) | null = null;
  const left = $derived(m.tricksLeft);
  const count = $derived(Math.min(picked ?? left, left));

  // Each time the sheet opens, start from "all of them".
  $effect(() => {
    if (open) { picked = null; step = 'ask'; }
  });

  function close(): void {
    cancel?.();
    cancel = null;
    onclose();
  }

  async function submit(): Promise<void> {
    const pos = m.claimPosition();
    if (!pos) return close();
    const tricks = count;
    step = 'checking';
    const run = runClaimCheck(pos, tricks);
    cancel = run.cancel;
    let verdict;
    try {
      verdict = await run.result;
    } catch {
      verdict = 'too-long' as const;
    }
    if (cancel !== run.cancel) return; // closed meanwhile
    cancel = null;
    if (verdict === 'holds') {
      m.game.claim?.(tricks);
      onclose();
    } else {
      step = verdict;
    }
  }

  const title = $derived(step === 'fails' ? 'Not a sure claim' : step === 'too-long' ? 'Too early to check' : 'Claim tricks');
</script>

<Sheet {open} {title} onclose={close}>
  {#if step === 'fails'}
    <p class="caption">On some layout of the defenders' cards you take fewer than {count}.</p>
    <button class="btn primary full big claim-gap" onclick={close}>Play on</button>
  {:else if step === 'too-long'}
    <p class="caption">This claim takes too long to check. Try again after a few more tricks.</p>
    <button class="btn primary full big claim-gap" onclick={close}>Play on</button>
  {:else}
    <p class="caption">How many of the last {left} do you take?</p>
    <div class="claim-counts" role="group" aria-label="Tricks you claim">
      {#each Array.from({ length: left }, (_, i) => i + 1) as k (k)}
        <button class="chip-btn" aria-pressed={k === count} disabled={step === 'checking'} onclick={() => (picked = k)}>{k}</button>
      {/each}
    </div>
    <p class="caption claim-gap-sm">It must hold however the defenders' cards lie.</p>
    <button class="btn primary full big claim-gap" disabled={step === 'checking'} onclick={submit}>
      {step === 'checking' ? 'Checking…' : `Claim ${count}`}
    </button>
    <button class="btn full claim-gap-sm" onclick={close}>Cancel</button>
  {/if}
</Sheet>

<style>
  .claim-counts { display: grid; grid-template-columns: repeat(auto-fill, minmax(56px, 1fr)); gap: 8px; margin-top: 12px; }
  .claim-gap { margin-top: 14px; }
  .claim-gap-sm { margin-top: 10px; }
</style>
