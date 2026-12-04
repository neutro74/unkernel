<script lang="ts">
  import { Ghost } from '@lucide/svelte';
  import Group from '../ui/Group.svelte';
  import Row from '../ui/Row.svelte';
  import { act, sh, shell } from '../state.svelte.ts';

  let os = $state<{ version: string; debian: string; kernel: string } | null>(null);
  sh('. /etc/os-release; printf "%s\\n%s\\n" "${VERSION:-$VERSION_ID}" "${DEBIAN_VERSION_FULL:-$(cat /etc/debian_version 2>/dev/null)}"; uname -r')
    .then((o) => {
      const [version, debian, kernel] = o.split('\n');
      os = { version: version ?? '', debian: debian ?? '', kernel: kernel ?? '' };
    })
    .catch(() => {});
  const mem = $derived(shell.info.memMiB >= 1024 ? `${(shell.info.memMiB / 1024).toFixed(shell.info.memMiB % 1024 ? 1 : 0)} GB` : `${shell.info.memMiB} MB`);
</script>

<div class="hero">
  <span class="logo"><Ghost size={34} strokeWidth={1.6} /></span>
  <div>
    <h2>VeilOS</h2>
    <p>{os ? `Version ${os.version}` : 'A whole computer, in your browser'}</p>
  </div>
</div>

<Group title="This computer">
  <Row label="Processor" desc="ARM64, emulated in your browser."><span class="v">{shell.info.cpus} {shell.info.cpus === 1 ? 'core' : 'cores'}</span></Row>
  <Row label="Memory"><span class="v">{mem}</span></Row>
  {#if os}
    <Row label="Based on"><span class="v">Debian {os.debian}</span></Row>
    <Row label="Linux"><span class="v">{os.kernel}</span></Row>
  {/if}
  <Row label="Your files" desc={shell.info.saved ? 'Kept in this browser between visits.' : 'Not saved: open VeilOS in one tab only to keep changes.'} />
</Group>

<Group title="Updates">
  <Row label={shell.updates ? `${shell.updates} updates ready` : 'Apps and the system'} desc="The Store keeps your apps and VeilOS up to date.">
    <button class="btn" onclick={() => { shell.sheet = null; act.openStore(); }}>Open the Store</button>
  </Row>
</Group>

<Group title="Power">
  <Row label="Restart" desc="Closes every app and starts VeilOS again.">
    <button class="btn" onclick={() => act.power('restart')}>Restart</button>
  </Row>
  <Row label="Shut down" desc="Closes every app and turns VeilOS off.">
    <button class="btn danger" onclick={() => act.power('shutdown')}>Shut down</button>
  </Row>
</Group>

<style>
  .hero {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 18px 20px;
    border-radius: 18px;
    background:
      radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--accent) 14%, transparent), transparent 60%),
      color-mix(in srgb, var(--text) 3.5%, transparent);
  }
  .logo {
    display: grid;
    place-items: center;
    width: 60px;
    height: 60px;
    border-radius: 18px;
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  h2 {
    margin: 0;
    font-size: 22px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .hero p {
    margin: 2px 0 0;
    color: var(--muted);
  }
  .v {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
</style>
