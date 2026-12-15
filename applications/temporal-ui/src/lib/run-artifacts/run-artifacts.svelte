<script lang="ts">
  // The artifacts a run names: one row of descriptor fields for each finalized artifact whose
  // descriptor carries this run's identifiers. The row is a preview and nothing more; the contents
  // are read, a bounded chunk at a time, only when the operator presses Open. A refusal (not
  // permitted, no store configured, expired) shows no contents and says why.
  import { onMount } from 'svelte';
  import { Badge, Button, Callout, Skeleton } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import {
    artifactSizeText,
    artifactTimeText,
    listRunArtifacts,
    readArtifactChunk,
    type ArtifactPreview,
    type Listing,
    type RunReference,
    type Withheld,
  } from './run-artifacts.js';

  let { run }: { run: RunReference } = $props();

  const transport = getTemporalTransport();
  let listing = $state.raw<Listing | undefined>();

  type Opened = {
    chunks: Uint8Array[];
    nextOffset: number | undefined;
    reading: boolean;
    withheld?: Withheld;
  };
  let opened = $state.raw<Readonly<Record<string, Opened>>>({});

  onMount(() => {
    const controller = new AbortController();
    const { namespace, workflowId, runId } = run;
    void listRunArtifacts(
      transport(),
      { namespace, workflowId, runId },
      { signal: controller.signal },
    ).then((answer) => {
      if (!controller.signal.aborted) listing = answer;
    });
    return () => controller.abort();
  });

  async function read(preview: ArtifactPreview, offset: number) {
    const id = preview.artifactId;
    const before = opened[id] ?? {
      chunks: [],
      nextOffset: undefined,
      reading: false,
    };
    if (before.reading) return;
    opened = { ...opened, [id]: { ...before, reading: true } };
    const chunk = await readArtifactChunk(transport(), run, id, offset);
    opened = {
      ...opened,
      [id]:
        chunk.state === 'read'
          ? {
              chunks: [...before.chunks, chunk.bytes],
              nextOffset: chunk.nextOffset,
              reading: false,
            }
          : { ...before, reading: false, withheld: chunk },
    };
  }

  function text(chunks: Uint8Array[]) {
    const decoder = new TextDecoder('utf-8');
    return (
      chunks.map((part) => decoder.decode(part, { stream: true })).join('') +
      decoder.decode()
    );
  }
</script>

<section class="artifacts" aria-labelledby="run-artifacts-heading">
  <h2 id="run-artifacts-heading">Artifacts</h2>
  {#if listing === undefined}
    <div aria-busy="true" aria-label="Loading artifacts">
      <Skeleton height="4.5rem" width="100%" />
    </div>
  {:else if listing.state === 'withheld'}
    <Callout variant="neutral" title="Artifacts are not shown">
      {listing.reason}
    </Callout>
  {:else if listing.previews.length === 0}
    <p class="quiet">No artifact names this run.</p>
  {:else}
    <ul class="list">
      {#each listing.previews as preview (preview.artifactId)}
        {@const reading = opened[preview.artifactId]}
        <li class="item" data-artifact-id={preview.artifactId}>
          <div class="head">
            <Badge size="sm">{preview.kind}</Badge>
            <span>{artifactSizeText(preview.sizeBytes)}</span>
            <Badge size="sm">Finalized</Badge>
          </div>
          <dl class="facts">
            <div>
              <dt>Created</dt>
              <dd>{artifactTimeText(preview.createdAt)}</dd>
            </div>
            <div>
              <dt>Expires</dt>
              <dd>{artifactTimeText(preview.expiresAt)}</dd>
            </div>
            <div>
              <dt>SHA-256</dt>
              <dd><code>{preview.sha256}</code></dd>
            </div>
          </dl>
          {#if reading === undefined}
            <div>
              <Button
                variant="secondary"
                size="sm"
                label="Open artifact"
                onclick={() => read(preview, 0)}
              />
            </div>
          {:else}
            {#if reading.chunks.length > 0}
              <!-- A scrollable region must be reachable by keyboard, so it takes focus. -->
              <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
              <pre
                class="contents"
                tabindex="0"
                role="region"
                aria-label="Artifact contents">{text(reading.chunks)}</pre>
            {/if}
            {#if reading.withheld !== undefined}
              <Callout variant="neutral" title="Contents are not shown">
                {reading.withheld.reason}
              </Callout>
            {:else if reading.nextOffset !== undefined}
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  label={reading.reading ? 'Reading' : 'Show more'}
                  disabled={reading.reading}
                  onclick={() => read(preview, reading.nextOffset ?? 0)}
                />
              </div>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .artifacts {
    display: grid;
    gap: var(--cinder-space-4);
    min-inline-size: 0;
    padding-block-start: var(--cinder-space-6);
  }
  h2 {
    margin: 0;
    font-size: var(--cinder-text-lg);
  }
  .list {
    display: grid;
    gap: var(--cinder-space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .item {
    display: grid;
    gap: var(--cinder-space-3);
    min-inline-size: 0;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .facts {
    display: grid;
    gap: var(--cinder-space-2);
    margin: 0;
  }
  .facts dt {
    color: var(--cinder-text-muted);
  }
  .facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  code,
  .contents {
    font-family: var(--cinder-font-mono);
  }
  .contents {
    margin: 0;
    max-block-size: 24rem;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .quiet {
    margin: 0;
    color: var(--cinder-text-muted);
  }
</style>
