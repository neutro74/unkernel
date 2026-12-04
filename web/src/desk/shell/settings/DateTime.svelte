<script lang="ts">
  import Group from '../ui/Group.svelte';
  import Row from '../ui/Row.svelte';
  import { sh } from '../state.svelte.ts';

  const zones: string[] = (Intl as typeof Intl & { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let zone = $state('');
  let busy = $state(false);
  let err = $state('');

  sh('cat /etc/timezone 2>/dev/null || readlink /etc/localtime | sed "s#.*/zoneinfo/##"')
    .then((z) => (zone = z || 'Etc/UTC'))
    .catch((e) => (err = String(e.message ?? e)));

  async function set(z: string) {
    if (!/^[A-Za-z0-9_+\-/]+$/.test(z)) return;
    busy = true;
    err = '';
    try {
      await sh('[ -e "/usr/share/zoneinfo/$1" ] && ln -sf "/usr/share/zoneinfo/$1" /etc/localtime && echo "$1" > /etc/timezone', { root: true, args: [z] });
      zone = z;
    } catch (e) {
      err = String((e as Error).message ?? e);
    }
    busy = false;
  }
  const label = (z: string) => z.replace(/_/g, ' ').replace(/\//g, ' / ');
</script>

<Group title="Time zone">
  <Row label="Time zone" desc="The time the apps in VeilOS show. The taskbar's clock follows this device.">
    <select class="field" value={zone} disabled={busy || !zone} onchange={(e) => set((e.currentTarget as HTMLSelectElement).value)}>
      {#if zone && !zones.includes(zone)}<option value={zone}>{label(zone)}</option>{/if}
      {#each zones as z (z)}<option value={z}>{label(z)}</option>{/each}
    </select>
  </Row>
  {#if here && zone && here !== zone}
    <Row label="This device is in {label(here)}" desc="Use the same time zone in VeilOS.">
      <button class="btn" disabled={busy} onclick={() => set(here)}>Use it</button>
    </Row>
  {/if}
</Group>
{#if err}<p class="note err">{err}</p>{/if}

<style>
  select {
    max-width: 260px;
  }
</style>
