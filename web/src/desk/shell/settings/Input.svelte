<script lang="ts">
  import Group from '../ui/Group.svelte';
  import Row from '../ui/Row.svelte';
  import Slider from '../ui/Slider.svelte';
  import Switch from '../ui/Switch.svelte';
  import { prefs, setPref } from '../../prefs.svelte.ts';

  let speed = $state(prefs.scroll);
  $effect(() => setPref('scroll', Math.round(speed * 100) / 100));

  const KEYS: [string, string][] = [
    ['Alt', 'Open or close Start'],
    ['Alt Tab', 'Switch between windows'],
    ['Alt ← / →', 'Snap a window to half the screen'],
    ['Alt ↑', 'Maximize'],
    ['Alt ↓', 'Restore, then minimize'],
    ['Alt F4', 'Close the window'],
    ['Alt D', 'Show the desktop'],
    ['Alt E', 'Open Files'],
    ['Alt T', 'Open a terminal'],
    ['Alt + drag', 'Move a window from anywhere in it'],
    ['Alt + right-drag', 'Resize a window'],
  ];
</script>

<Group title="Scrolling">
  <Row label="Natural scrolling" desc="Content moves the way your fingers do, as on a phone.">
    <Switch checked={prefs.natural} onchange={(v: boolean) => setPref('natural', v)} />
  </Row>
  <Row label="Scroll speed">
    <Slider bind:value={speed} min={0.5} max={2} step={0.1} format={(v: number) => `${v.toFixed(1)}×`} />
  </Row>
</Group>

<Group title="Keyboard shortcuts">
  {#each KEYS as [k, what] (k)}
    <Row label={what}><span class="keys">{#each k.split(' ') as part, i (i)}<span class="kbd">{part}</span>{/each}</span></Row>
  {/each}
</Group>

<style>
  .keys {
    display: flex;
    gap: 4px;
  }
  .keys .kbd {
    font-size: 11.5px;
    padding: 2px 7px;
  }
</style>
