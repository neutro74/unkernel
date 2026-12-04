<script>
  let { title = '', children } = $props();
</script>

<div class="group">
  {#if title}<div class="gtitle">{title}</div>{/if}
  <div class="card">{@render children()}</div>
</div>

<style>
  .group {
    margin-top: 14px;
  }
  .group:not(:has(:global(.row:not(.hidden)))) {
    display: none;
  }
  .gtitle {
    margin: 0 4px 6px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .card {
    border-radius: 12px;
    background: var(--surface2);
    box-shadow: 0 0 0 1px var(--line);
    overflow: hidden;
  }
</style>
