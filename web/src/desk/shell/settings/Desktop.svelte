<script lang="ts">
  import Group from '../ui/Group.svelte';
  import Row from '../ui/Row.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import Switch from '../ui/Switch.svelte';
  import { act, shell } from '../state.svelte.ts';
  import { prefs, setPref } from '../../prefs.svelte.ts';

  let clock = $state(prefs.clock24 === null ? 'auto' : prefs.clock24 ? '24' : '12');
  let align = $state<string>(prefs.taskbar);
  const setClock = (v: string) => setPref('clock24', v === 'auto' ? null : v === '24');
</script>

<Group title="Taskbar">
  <Row label="Alignment" desc="Where Start and your apps sit.">
    <Segmented bind:value={align} options={[{ value: 'center', label: 'Center' }, { value: 'left', label: 'Left' }]} onchange={(v: string) => setPref('taskbar', v as 'center' | 'left')} />
  </Row>
  <Row label="Pinned apps" desc="Right-click an app in the taskbar or Start to pin it or unpin it.">
    <button class="btn" onclick={() => act.resetPins()}>Reset taskbar</button>
  </Row>
  <Row label="Open Start with Alt" desc="Tap Alt on its own to open or close Start.">
    <Switch checked={prefs.altMenu} onchange={(v: boolean) => setPref('altMenu', v)} />
  </Row>
</Group>

<Group title="Clock">
  <Row label="Time format">
    <Segmented bind:value={clock} options={[{ value: 'auto', label: 'Auto' }, { value: '12', label: '1:00 PM' }, { value: '24', label: '13:00' }]} onchange={setClock} />
  </Row>
  <Row label="Show the date" desc="Under the time in the taskbar.">
    <Switch checked={prefs.clockDate} onchange={(v: boolean) => setPref('clockDate', v)} />
  </Row>
</Group>

<Group title="Notifications">
  <Row label="Do not disturb" desc="Notifications wait in quick settings instead of popping up.">
    <Switch checked={prefs.quiet} onchange={(v: boolean) => setPref('quiet', v)} />
  </Row>
  {#if shell.missed.length}
    <Row label="Waiting notifications" desc={`${shell.missed.length} you haven't seen.`}>
      <button class="btn" onclick={() => (shell.missed = [])}>Clear</button>
    </Row>
  {/if}
</Group>
