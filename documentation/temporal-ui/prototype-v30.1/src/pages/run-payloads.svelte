<script lang="ts">
  import { Badge, Button, Callout, GroupedList, GroupedListItem, InlineLoading, Link, PayloadInspector, SelectableRow, Select, Text } from '@lostgradient/cinder';
  import CapabilityReason from '../components/capability-reason.svelte';
  import ExampleControls from '../components/example-controls.svelte';
  import RunFrame from '../components/run-frame.svelte';
  import SideDrawer from '../components/side-drawer.svelte';
  import StateGate from '../components/state-gate.svelte';
  import { payloadsOf } from '../run-analysis';
  import { openAtMs, runs } from '../sample';
  import { href } from '../links';
  import { deepLink, prototype } from '../state.svelte';

  const sample = $derived(runs[prototype.runId]);
  type Decode = 'decoded' | 'refused' | 'too-large' | 'not-installed' | 'decoding';
  const decodeChoices: Decode[] = ['decoded', 'refused', 'too-large', 'not-installed', 'decoding'];
  // No captured run has an encrypted payload, so the prototype can add one: it stands in for a run
  // whose payloads pass through a codec. A link can name it and the outcome of decoding it.
  let encrypted = $state(deepLink.parameters.encrypted === '1');
  const linkedDecode = decodeChoices.find((item) => item === deepLink.parameters.decode);
  let outcome = $state<Decode>(linkedDecode ?? 'decoded');
  // What decoding has done to the encrypted payload so far: nothing yet, or one of the outcomes.
  let attempt = $state<Decode | null>(linkedDecode ?? null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(timer));
  function decode() {
    attempt = 'decoding';
    clearTimeout(timer);
    if (outcome === 'decoding') return;
    timer = setTimeout(() => (attempt = outcome), 700);
  }
  $effect(() => {
    // Changing the example outcome starts decoding over.
    void outcome;
    if (!linkedDecode || outcome !== linkedDecode) attempt = null;
  });

  // "Input to flaky, event #12" becomes a kind ("Input"), a subject ("flaky"), and an event number.
  // While the run is open, only the payloads recorded by now exist.
  const reached = $derived(prototype.scenario === 'closed' ? null : openAtMs(sample));
  const found = $derived(
    payloadsOf(sample).filter((item) => reached === null || (sample.events.find((event) => event.id === item.eventId)?.timeMs ?? 0) <= reached).map((item) => {
      const [, kind = item.label, subject = ''] = /^(Input to|Result of|Workflow input|Workflow result|Signal)\s*(.*?)(?:, event #\d+)?$/.exec(item.label) ?? [];
      const workflow = kind.startsWith('Workflow');
      return { ...item, prefix: workflow ? kind : kind === 'Signal' ? 'Signal' : kind, subject: workflow ? '' : subject, isSignal: kind === 'Signal', kind: kind === 'Signal' ? 'Signal' : kind === 'Input to' || kind === 'Workflow input' ? 'Input' : 'Result', encrypted: false, size: new TextEncoder().encode(JSON.stringify(item.value)).length };
    }),
  );
  const cipher = { id: 'encrypted', label: '', eventId: 1, value: undefined as unknown, encoding: 'binary/encrypted', prefix: 'Workflow input', subject: '', isSignal: false, kind: 'Input', encrypted: true, size: 69 };
  const payloads = $derived(encrypted ? [cipher, ...found] : found);
  // A link can name one payload; choosing another puts it in the address.
  let selectedId = $state<string | null>(deepLink.parameters.payload ?? (linkedDecode ? 'encrypted' : null));
  // Where the list and the detail do not fit side by side, choosing a payload opens it in a sheet, as History does.
  let narrow = $state(false);
  $effect(() => {
    const media = matchMedia('(max-width: 899px)');
    const sync = () => (narrow = media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });
  function choose(id: string | null) {
    selectedId = id;
    if (id === null) return history.replaceState(null, '', href('run-payloads', { run: prototype.runId }));
    history.replaceState(null, '', href('run-payloads', { run: prototype.runId, payload: id }));
  }
  // Beside the list the first payload is open; in a sheet nothing is until one is chosen.
  const selected = $derived(payloads.find((item) => item.id === selectedId) ?? (narrow ? undefined : payloads[0]));
  const eventLink = $derived(selected ? href('run-history', { run: prototype.runId, event: String(selected.eventId) }) : '');
</script>

{#snippet titleOf(item: (typeof payloads)[number])}{item.prefix}{#if item.subject}{' '}<code>{item.subject}</code>{/if}{/snippet}
{#snippet chips(item: (typeof payloads)[number])}
  <div class="chips">
    <Badge size="sm" monospace>{item.encoding}</Badge>
    <Badge size="sm">{item.size} {item.size === 1 ? 'byte' : 'bytes'}</Badge>
    <Link href={href('run-history', { run: prototype.runId, event: String(item.eventId) })}>Event <code>#{item.eventId}</code></Link>
  </div>
{/snippet}
{#snippet body(selected: (typeof payloads)[number])}
            {#if selected.encrypted}
    <div class="cipher" aria-live="polite">
      {#if attempt === 'decoded'}
        <PayloadInspector value={{ orders: 12, region: 'us-west', window: '2026-11-19' }} label="Decoded by the codec" initialDepth={2} />
        <div><Button variant="secondary" size="sm" label="Show what the server stores" onclick={() => (attempt = null)} /></div>
      {:else}
        <code class="ciphertext">8f3a9c01d4e7b2…7c41e9</code>
        {#if attempt === 'decoding'}
          <InlineLoading status="active" description="Decoding with the codec" />
        {:else if attempt === 'refused'}
          <Callout variant="warning" title="The codec refused to decode this payload">
            Decoding is authorized separately from reading the run. <code class="error-code">FORBIDDEN</code>
            {#snippet action()}<Button variant="secondary" size="sm" label="Try again" onclick={decode} />{/snippet}
          </Callout>
        {:else if attempt === 'too-large'}
          <Callout variant="neutral" title="This payload is too large to show here">
            It is <code>1.8 MB</code>. The <Link href={eventLink}>event</Link> holds it.
          </Callout>
        {:else if attempt === 'not-installed'}
          <CapabilityReason kind="not-installed" operation="payload.decode" />
        {:else}
          <div><Button variant="primary" label="Decode with codec" onclick={decode} /></div>
        {/if}
      {/if}
    </div>
  {:else}
    <PayloadInspector value={selected.value} label={selected.kind} labelCode={selected.subject || undefined} initialDepth={2} />
  {/if}
{/snippet}

<RunFrame tab="run-payloads">
  <ExampleControls>
    <Select id="payload-encrypted" label="Example: payloads in this run" size="sm" value={encrypted ? 'encrypted' : 'plain'} onValueChange={(next: string) => { encrypted = next === 'encrypted'; attempt = null; }} options={[{ value: 'plain', label: "The run's own payloads" }, { value: 'encrypted', label: 'Add an encrypted payload' }]} />
    {#if encrypted}
      <Select id="payload-decode" label="Example: what decoding does" size="sm" bind:value={outcome} options={[{ value: 'decoded', label: 'The codec decodes it' }, { value: 'decoding', label: 'Decoding is still in flight' }, { value: 'refused', label: 'The codec refuses' }, { value: 'too-large', label: 'It is too large to show inline' }, { value: 'not-installed', label: 'This host has no payload commands' }]} />
      <Text variant="caption" as="p" class="example-note">The encrypted payload, and what the codec decodes it to, are made up for this example.</Text>
    {/if}
  </ExampleControls>

  <div class="run-empty">
    <StateGate
      noun="payloads"
      shape={{ kind: 'grouped', rows: 5 }}
      forceEmpty={payloads.length === 0}
      empty={{ title: 'This run has no payloads', description: 'Inputs and results are recorded as events in the history.', kind: 'first-use', icon: '<path d="M4 7h16M4 12h16M4 17h10" />', actions: [{ label: 'See the history', href: href('run-history', { run: prototype.runId }), variant: 'secondary' }] }}
    >
      <div class="payloads">
      <Text variant="h3" as="h2">{payloads.length} {payloads.length === 1 ? 'payload' : 'payloads'} in this run</Text>
      <div class="split">
        {#if narrow}
          <!-- Where the detail opens in a sheet, each row says it opens something: a chevron and a divider. -->
          <GroupedList aria-label={`${payloads.length} payloads in this run`}>
            {#each payloads as item (item.id)}
              <GroupedListItem selected={item.id === selected?.id} chevron onclick={() => choose(item.id)}>
                {#snippet title()}{item.prefix}{#if item.subject}{' '}<code>{item.subject}</code>{/if}{/snippet}
                {#snippet subtitle()}Event <code>#{item.eventId}</code>{/snippet}
                {#snippet trailing()}{#if item.encrypted}<Badge size="sm" variant="warning">Encrypted</Badge>{:else if item.isSignal}<Badge size="sm" variant="info">Signal</Badge>{/if}{/snippet}
              </GroupedListItem>
            {/each}
          </GroupedList>
        {:else}
          <nav class="list" aria-label={`${payloads.length} payloads in this run`}>
            {#each payloads as item (item.id)}
              <SelectableRow selected={item.id === selected?.id} selectedState="current" onclick={() => choose(item.id)} density="condensed">
                {#snippet title()}{item.prefix}{#if item.subject}{' '}<code>{item.subject}</code>{/if}{/snippet}
                {#snippet description()}Event <code>#{item.eventId}</code>{/snippet}
                {#snippet meta()}{#if item.encrypted}<Badge size="sm" variant="warning">Encrypted</Badge>{:else if item.isSignal}<Badge size="sm" variant="info">Signal</Badge>{/if}{/snippet}
              </SelectableRow>
            {/each}
          </nav>
        {/if}
        {#if selected && !narrow}
          <section class="detail" aria-labelledby="payload-title">
            <header class="head">
              <h2 id="payload-title">{@render titleOf(selected)}</h2>
              {@render chips(selected)}
            </header>
            {@render body(selected)}
          </section>
        {/if}
      </div>
      </div>
    </StateGate>
  </div>

  {#if narrow && selected}
    <SideDrawer open={true} label={`Payload ${selected.prefix}`} onclose={() => choose(null)}>
      {#snippet title()}{@render titleOf(selected)}{/snippet}
      {@render chips(selected)}
      {@render body(selected)}
    </SideDrawer>
  {/if}
</RunFrame>

<style>
  .payloads { display: grid; gap: var(--cinder-space-5); min-inline-size: 0; }
  .split { display: grid; grid-template-columns: minmax(0, 17rem) minmax(0, 1fr); gap: var(--cinder-space-7); align-items: start; }
  .list { display: grid; gap: var(--cinder-space-1); }
  .detail { display: grid; gap: var(--cinder-space-4); min-inline-size: 0; }
  .head { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-4); align-items: baseline; justify-content: space-between; }
  .head h2 { margin: 0; font-size: var(--cinder-text-lg); font-weight: 600; min-inline-size: 0; overflow-wrap: anywhere; }
  .chips { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  .cipher { display: grid; gap: var(--cinder-space-3); justify-items: stretch; }
  .ciphertext { font-size: 0.9em; color: var(--cinder-text-muted); }
  code { font-family: var(--cinder-font-mono); }
  :global(.example-note) { flex-basis: 100%; }
  @media (max-width: 900px) { .split { grid-template-columns: minmax(0, 1fr); } }
</style>
