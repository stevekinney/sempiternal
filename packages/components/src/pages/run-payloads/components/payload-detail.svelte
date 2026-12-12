<script lang="ts">
  // One payload, opened: its title, its encoding, its size and the event that holds it, then its
  // body. A payload the page can read is shown in the inspector. One it cannot stays encoded
  // (what the server stores, cut to an excerpt) until `Decode with codec` is pressed, and then
  // shows what the codec answered: the decoded value, a refusal (decoding is authorized apart from
  // reading the run), a payload too large to show here, or the reason the host does not offer
  // decoding at all.
  import type { Snippet } from 'svelte';
  import {
    Badge,
    Button,
    Callout,
    InlineLoading,
    Link,
    PayloadInspector,
  } from '@lostgradient/cinder';
  import { base64ToBytes } from 'sempiternal-web';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { capabilityCopy } from '../../../lib/capability.js';
  import {
    sizeText,
    type PayloadReading,
    type RecordedPayload,
  } from '../../../lib/run/payload-list.js';
  import type { CapabilityVerdict } from '../../../resources/capability-resource.svelte.js';
  import type { Attempt } from '../lib/decode.js';

  let {
    payload,
    attempt,
    verdict,
    eventHref,
    ondecode,
    onhide,
    heading,
  }: {
    payload: RecordedPayload;
    attempt: Attempt | undefined;
    /** What the host says about decoding this exact payload, once it has answered. */
    verdict: CapabilityVerdict | undefined;
    eventHref: string | undefined;
    ondecode: () => void;
    onhide: () => void;
    /** The payload's title. A sheet draws its own in its header, so it leaves this out. */
    heading?: Snippet;
  } = $props();

  // The first and last bytes of what the server stores, so a person can tell two apart without
  // reading either.
  const excerpt = $derived.by(() => {
    try {
      const bytes = base64ToBytes(payload.payload.data ?? '');
      const hex = (part: Uint8Array) =>
        [...part].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      return bytes.length <= 16
        ? hex(bytes)
        : `${hex(bytes.slice(0, 8))}…${hex(bytes.slice(-3))}`;
    } catch {
      return '';
    }
  });
  const held = $derived(
    verdict !== undefined && capabilityCopy[verdict.kind].blocks
      ? verdict.kind
      : undefined,
  );
  const decodeId = 'payload.decode';
</script>

{#snippet value(reading: PayloadReading | undefined, label: string)}
  {#if reading?.state === 'plain'}
    <PayloadInspector
      value={reading.value}
      {label}
      labelCode={payload.subject || undefined}
      initialDepth={2}
    />
  {:else if reading?.state === 'too-large'}
    <Callout variant="neutral" title="This payload is too large to show here">
      It is <code>
        {sizeText(attempt?.state === 'decoded' ? attempt.bytes : payload.bytes)}
      </code>.
      {#if eventHref !== undefined}The <Link
          href={eventHref}
          underline="always"
        >
          event
        </Link> holds it.{:else}The event holds it.{/if}
    </Callout>
  {:else}
    <Callout
      variant="neutral"
      title="The codec returned a payload this page cannot read"
    >
      {#if reading?.state === 'encoded' && reading.encoding !== undefined}
        Its encoding is <code>{reading.encoding}</code>.
      {/if}
    </Callout>
  {/if}
{/snippet}

<div class="detail" data-payload-id={payload.id}>
  <header class="head">
    {#if heading !== undefined}<h2 id="payload-title">
        {@render heading()}
      </h2>{/if}
    <div class="chips">
      {#if payload.reading.encoding !== undefined}
        <Badge size="sm" monospace>{payload.reading.encoding}</Badge>
      {/if}
      <Badge size="sm">{sizeText(payload.bytes)}</Badge>
      {#if eventHref !== undefined}
        <Link href={eventHref} data-finger-link>
          <span>Event <code>#{payload.eventId}</code></span>
        </Link>
      {/if}
      {#if payload.count > 1}
        <span class="stored-label">
          {payload.field === 'input' ? 'Argument' : 'Value'}
          {payload.index + 1} of {payload.count}
        </span>
      {/if}
    </div>
  </header>

  {#if payload.reading.state === 'encoded'}
    <div class="cipher" aria-live="polite">
      {#if attempt?.state === 'decoded'}
        {@render value(attempt.reading, 'Decoded by the codec')}
        <div>
          <Button
            variant="secondary"
            size="sm"
            label="Show what the server stores"
            onclick={onhide}
          />
        </div>
      {:else}
        <div class="stored">
          <span class="stored-label">Stored bytes, first and last</span>
          <code class="ciphertext">{excerpt}</code>
        </div>
        {#if attempt?.state === 'decoding'}
          <InlineLoading
            status="active"
            description="Decoding with the codec"
          />
        {:else if attempt?.state === 'refused'}
          <Callout
            variant="warning"
            title="The codec refused to decode this payload"
          >
            Decoding is authorized separately from reading the run.
            <code class="error-code">{attempt.code}</code>
            {#snippet action()}
              <Button
                variant="secondary"
                size="sm"
                label="Try again"
                onclick={ondecode}
              />
            {/snippet}
          </Callout>
        {:else if attempt?.state === 'held-back'}
          <CapabilityReason
            kind={attempt.kind}
            operation={decodeId}
            control="Decode with codec"
          />
        {:else if attempt?.state === 'failed'}
          <Callout variant="danger" title="The payload could not be decoded">
            <ErrorMessage message={attempt.message} code={attempt.code} />
            {#snippet action()}
              <Button
                variant="secondary"
                size="sm"
                label="Try again"
                onclick={ondecode}
              />
            {/snippet}
          </Callout>
        {:else if held !== undefined}
          <CapabilityReason
            kind={held}
            operation={decodeId}
            control="Decode with codec"
          />
        {:else}
          <div>
            <Button
              variant="primary"
              label="Decode with codec"
              onclick={ondecode}
            />
          </div>
        {/if}
      {/if}
    </div>
  {:else}
    {@render value(payload.reading, payload.kind)}
  {/if}
</div>

<style>
  .detail {
    display: grid;
    gap: var(--cinder-space-4);
    min-inline-size: 0;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-4);
    align-items: baseline;
    justify-content: space-between;
  }
  .head h2 {
    margin: 0;
    font-size: var(--cinder-text-lg);
    font-weight: 600;
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .cipher {
    display: grid;
    gap: var(--cinder-space-3);
    justify-items: stretch;
  }
  .stored {
    display: grid;
    gap: var(--cinder-space-1);
    min-inline-size: 0;
  }
  .stored-label {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
  .ciphertext {
    font-size: 0.9em;
    color: var(--cinder-text-muted);
    overflow-wrap: anywhere;
  }
  .error-code {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>
