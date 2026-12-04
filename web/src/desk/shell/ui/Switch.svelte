<script>
  let { checked = $bindable(false), label = '', onchange } = $props();
</script>

<button
  class="switch"
  class:on={checked}
  role="switch"
  aria-checked={checked}
  aria-label={label}
  onclick={() => {
    checked = !checked;
    onchange?.(checked);
  }}
>
  <span class="knob"></span>
</button>

<style>
  .switch {
    position: relative;
    width: 38px;
    height: 22px;
    border-radius: 11px;
    background: var(--press);
    border: 1px solid var(--line);
    flex: none;
    transition: background var(--t) var(--ease), border-color var(--t);
  }
  .switch.on {
    background: var(--accent);
    border-color: transparent;
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
    transition: transform var(--t) var(--spring), width var(--t-fast) var(--ease);
  }
  .switch:active .knob {
    width: 20px;
  }
  .on .knob {
    transform: translateX(16px);
  }
  .on:active .knob {
    transform: translateX(12px);
  }
</style>
