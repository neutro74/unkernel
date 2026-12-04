<script lang="ts">
  import { Moon, Sun, MonitorSmartphone, Ghost } from '@lucide/svelte';
  import Group from '../ui/Group.svelte';
  import Row from '../ui/Row.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import Switch from '../ui/Switch.svelte';
  import { tip } from '../tooltip.js';
  import { ACCENTS } from '../theme.ts';
  import { hostTheme } from '../host.ts';
  import { prefs, setPref, type Theme, type Wallpaper } from '../../prefs.svelte.ts';
  import { wallpaper } from '../../ui.ts';

  const hosted = hostTheme.mode !== null;
  const themes = [
    ...(hosted ? [{ value: 'veil', label: 'Veil', icon: Ghost }] : []),
    { value: 'dark', label: 'Dark', icon: Moon },
    { value: 'light', label: 'Light', icon: Sun },
    { value: 'system', label: 'Auto', icon: MonitorSmartphone },
  ];
  let theme = $state<Theme>(prefs.theme === 'veil' && !hosted ? 'dark' : prefs.theme);

  const WALLS: [Wallpaper, string][] = [
    ['glow', 'Glow'],
    ['dusk', 'Dusk'],
    ['grid', 'Grid'],
    ['plain', 'Plain'],
  ];
  let previews = $state<Record<string, string>>({});
  $effect(() => {
    prefs.theme;
    prefs.accent;
    let gone = false;
    // After the theme is applied (its own effect), so the previews are in the new palette.
    setTimeout(async () => {
      const out: Record<string, string> = {};
      for (const [w] of WALLS) out[w] = URL.createObjectURL(await wallpaper(192, 120, 2, w).convertToBlob());
      if (gone) return;
      for (const u of Object.values(previews)) URL.revokeObjectURL(u);
      previews = out;
    }, 30);
    return () => (gone = true);
  });
</script>

<Group title="Theme">
  <Row label="Mode" desc={hosted ? 'Veil follows the theme you chose in Veil. Auto follows this device.' : 'Auto follows this device, dark at night if it does.'}>
    <Segmented bind:value={theme} options={themes} onchange={(v: Theme) => setPref('theme', v)} />
  </Row>
  <Row label="Accent colour" desc="Buttons, switches and highlights." stack>
    <div class="accents">
      {#if hosted}
        <button class="sw veil" class:on={prefs.accent === 'veil'} onclick={() => setPref('accent', 'veil')} use:tip={'As in Veil'}><Ghost size={13} strokeWidth={2} /></button>
      {/if}
      {#each ACCENTS as a (a.id)}
        <button class="sw" class:on={prefs.accent === a.id} style:--c={a.hex ?? 'var(--text)'} onclick={() => setPref('accent', a.id)} use:tip={a.name} aria-label={a.name}></button>
      {/each}
    </div>
  </Row>
</Group>

<Group title="Wallpaper">
  <Row label="Background" desc="Behind your windows." stack>
    <div class="walls">
      {#each WALLS as [id, name] (id)}
        <button class="wall" class:on={prefs.wallpaper === id} onclick={() => setPref('wallpaper', id)}>
          {#if previews[id]}<img src={previews[id]} alt="" />{:else}<span class="ph"></span>{/if}
          <span>{name}</span>
        </button>
      {/each}
    </div>
  </Row>
</Group>

<Group title="Motion">
  <Row label="Reduce motion" desc="Windows and menus appear without animating.">
    <Switch checked={prefs.reduceMotion} onchange={(v: boolean) => setPref('reduceMotion', v)} />
  </Row>
</Group>

<style>
  .accents {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding: 4px 2px;
  }
  .sw {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--c);
    box-shadow: inset 0 0 0 1px var(--line);
    transition:
      transform var(--t) var(--spring),
      box-shadow var(--t);
  }
  .sw.veil {
    --c: var(--raised);
    color: var(--text);
  }
  .sw:hover {
    transform: scale(1.1);
  }
  .sw.on {
    box-shadow:
      0 0 0 2px var(--bg),
      0 0 0 4px var(--c);
  }
  .sw.veil.on {
    box-shadow:
      0 0 0 2px var(--bg),
      0 0 0 4px var(--text);
  }
  .walls {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 12px;
    width: 100%;
    padding-top: 4px;
  }
  .wall {
    display: flex;
    flex-direction: column;
    gap: 7px;
    color: var(--muted);
    font-size: 12.5px;
    transition: transform var(--t) var(--spring);
  }
  .wall:active {
    transform: scale(0.97);
  }
  .wall img,
  .ph {
    width: 100%;
    aspect-ratio: 16 / 10;
    border-radius: 12px;
    box-shadow: 0 0 0 1px var(--line);
    transition: box-shadow var(--t);
    background: var(--surface2);
  }
  .wall.on img {
    box-shadow:
      0 0 0 2px var(--bg),
      0 0 0 4px var(--accent);
  }
  .wall.on {
    color: var(--text);
  }
</style>
