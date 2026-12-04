<script>
  let { value = $bindable(0), min = 0, max = 1, step = 0.01, format = (v) => v } = $props();
  const pct = $derived(((value - min) / (max - min)) * 100);
</script>

<div class="slider">
  <input type="range" {min} {max} {step} bind:value style:--p="{pct}%" />
  <span class="val">{format(value)}</span>
</div>

<style>
  .slider {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 132px;
  }
  input {
    flex: 1;
    appearance: none;
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(90deg, var(--accent) var(--p), var(--press) var(--p));
    outline: none;
  }
  input::-webkit-slider-thumb {
    appearance: none;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
    transition: transform var(--t) var(--spring);
  }
  input::-webkit-slider-thumb:hover {
    transform: scale(1.15);
  }
  input::-moz-range-thumb {
    width: 16px;
    height: 16px;
    border: 0;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  }
  .val {
    width: 34px;
    text-align: right;
    font-size: 12px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
</style>
