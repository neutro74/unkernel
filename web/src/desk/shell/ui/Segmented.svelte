<script>
  let { value = $bindable(), options, onchange } = $props();
  let el = $state();
  let ind = $state({ x: 0, w: 0 });

  $effect(() => {
    value;
    options;
    if (!el) return;
    const btn = el.querySelector(`[data-v="${CSS.escape(String(value))}"]`);
    if (btn) ind = { x: btn.offsetLeft, w: btn.offsetWidth };
  });
</script>

<div class="seg" bind:this={el} role="radiogroup">
  <span class="ind" style:transform="translateX({ind.x}px)" style:width="{ind.w}px"></span>
  {#each options as o (o.value)}
    <button
      data-v={o.value}
      class:on={o.value === value}
      role="radio"
      aria-checked={o.value === value}
      onclick={() => {
        value = o.value;
        onchange?.(o.value);
      }}
    >
      {#if o.icon}<o.icon size={14} strokeWidth={1.9} />{/if}
      {o.label}
    </button>
  {/each}
</div>

<style>
  .seg {
    position: relative;
    display: inline-flex;
    padding: 3px;
    border-radius: calc(var(--r-sm) + 3px);
    background: var(--hover);
    border: 1px solid var(--line);
    flex: none;
  }
  .ind {
    position: absolute;
    top: 3px;
    bottom: 3px;
    left: 0;
    border-radius: var(--r-sm);
    background: var(--raised);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2), 0 0 0 1px var(--line);
    transition: transform var(--t) var(--spring), width var(--t) var(--spring);
  }
  button {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 12px;
    border-radius: var(--r-sm);
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
    transition: color var(--t-fast);
  }
  button.on {
    color: var(--text);
  }
</style>
