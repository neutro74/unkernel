<script>
  import { getContext } from 'svelte';

  let { label, desc = '', children, stack = false } = $props();
  // Settings search hides rows whose label and description do not match.
  const filter = getContext('settings-filter');
  const hidden = $derived(!!filter?.q && !(label + ' ' + desc).toLowerCase().includes(filter.q.toLowerCase()));
</script>

<div class="row" class:stack class:hidden>
  <div class="text">
    <div class="label">{label}</div>
    {#if desc}<div class="desc">{desc}</div>{/if}
  </div>
  {#if children}<div class="control">{@render children()}</div>{/if}
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 11px 14px;
    min-height: 48px;
  }
  .row + .row {
    border-top: 1px solid var(--line);
  }
  .row.hidden {
    display: none;
  }
  .row.stack {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .label {
    font-size: 13px;
    font-weight: 500;
  }
  .desc {
    margin-top: 2px;
    font-size: 11.8px;
    line-height: 1.4;
    color: var(--muted);
  }
  .control {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }
  .stack .control {
    display: block;
  }
</style>
