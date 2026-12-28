<!-- A newer release saved on this device since the page loaded (another
     tab, after a deploy): this page has stopped saving so as not to write
     over it (REQUIREMENTS E9). One reload brings the new app and every board. -->
<script lang="ts">
  // No props: App shows it while the page is out of date.
</script>

<div class="notice warning outdated-bar" role="alert">
  <span>Updated in another tab. Reload to keep saving.</span>
  <button class="btn primary" onclick={() => location.reload()}>Reload</button>
</div>

<style>
  .outdated-bar {
    position: fixed;
    top: calc(env(safe-area-inset-top, 0px) + 6px);
    left: 8px;
    right: 8px;
    z-index: 50;
    margin: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px 8px 14px;
    background: #3a3220;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
  }
  .outdated-bar .btn { flex: none; padding: 6px 14px; }
</style>
