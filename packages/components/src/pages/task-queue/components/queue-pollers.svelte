<script lang="ts">
  // Who polls the queue, from the pollers Temporal reports for this task type. The worker's key
  // comes first where one listed worker is exactly the poller, with its identity muted under it.
  // A queue nothing polls says so in one sentence and names the last worker the registry knew.
  import { Badge, Link, Section } from '@lostgradient/cinder';
  import FitTable from '../../../components/fit-table.svelte';
  import WorkerTitle from '../../../components/worker-title.svelte';
  import ReadFailure from '../../../components/read-failure.svelte';
  import type { OperationError } from 'sempiternal-web';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import type { PollerRow } from '../lib/pollers.js';

  let {
    taskQueue,
    taskType,
    rows,
    failed,
    lastWorker,
    onretry,
  }: {
    taskQueue: string;
    taskType: string;
    rows: PollerRow[];
    failed: OperationError | undefined;
    /** The last worker the registry knew on this queue, with when its heartbeat last came. */
    lastWorker: { key: string; heartbeat: string | undefined } | undefined;
    onretry: () => void;
  } = $props();

  const host = getTemporalUiHost();
  const namespace = $derived(host().scope.namespace ?? '');
  // A worker key is far wider than an identity, so a table headed by one has less room for a build.
  const unkeyed = $derived(rows.every((row) => row.workerKey === undefined));
  const workerHref = (workerInstanceKey: string) =>
    resolveLink(host().links, 'workers', {
      connectionId: host().scope.connectionId,
      namespace,
      workerInstanceKey,
    });
  const versionHref = (build: string, deployment: string | undefined) =>
    deployment === undefined
      ? undefined
      : resolveLink(host().links, 'deployments', {
          connectionId: host().scope.connectionId,
          namespace,
          deploymentName: deployment,
          buildId: build,
        });
</script>

<div id="queue-pollers" class="anchor" data-queue-pollers>
  <Section title="Who polls it" level={2}>
    {#if failed !== undefined}
      <ReadFailure error={failed} heading="The pollers" {onretry} />
    {:else if rows.length === 0}
      <p class="lead" data-no-pollers>
        No pollers in the last 5 minutes.{#if lastWorker !== undefined}{' '}The
          last known worker was
          {#if workerHref(lastWorker.key)}<Link
              underline="always"
              href={workerHref(lastWorker.key) ?? ''}
            >
              <code>{lastWorker.key}</code>
            </Link>{:else}<code>
              {lastWorker.key}
            </code>{/if}{#if lastWorker.heartbeat !== undefined}; its last
            heartbeat was {lastWorker.heartbeat}{/if}.{/if}
      </p>
    {:else}
      <FitTable
        caption={`Pollers on ${taskQueue}, ${taskType}`}
        bands={false}
        columns={[
          {
            key: 'header',
            label: 'Worker',
            rowHeader: true,
            custom: true,
            sizing: 'fill',
            selfBanded: true,
          },
          { key: 'build', label: 'Build', custom: true },
          { key: 'lastPoll', label: 'Last poll', sizing: 'content' },
          { key: 'rate', label: 'Rate limit', sizing: 'content' },
        ]}
        rows={rows.map((row) => ({
          ...row,
          workerHref:
            row.workerKey === undefined ? undefined : workerHref(row.workerKey),
        }))}
      >
        {#snippet cell({ row, key, value })}
          {#if key === 'header'}
            <WorkerTitle
              workerKey={String(value)}
              href={row.workerHref === undefined
                ? undefined
                : String(row.workerHref)}
              identity={row.identity ? String(row.identity) : undefined}
              keyIsIdentity={row.workerKey === undefined}
              breakable
            />
          {:else if row.build}
            {@const href = versionHref(
              String(row.build),
              row.deployment as string | undefined,
            )}
            <span class="build" class:unkeyed>
              {#if href}<Link {href}>
                  <Badge size="sm" monospace truncate>
                    {String(row.build)}
                  </Badge>
                </Link>{:else}<Badge size="sm" monospace truncate>
                  {String(row.build)}
                </Badge>{/if}
            </span>
          {:else}
            <span class="muted">Not reported</span>
          {/if}
        {/snippet}
      </FitTable>
    {/if}
  </Section>
</div>

<style>
  .muted {
    color: var(--cinder-text-muted);
    font-size: 0.9em;
  }
  .lead {
    margin: 0;
  }
  /* A build is a release number or an SDK's build id, which runs to 80 characters and more. Its badge
     ends in an ellipsis, with the whole build in its tooltip, so the worker beside it is not cut; a
     badge's own `max-inline-size: 100%` caps nothing in a column that sizes to its content. The cap
     is 6rem in a narrow table. From 684px of table it is 9rem, or 12rem where no worker key heads a
     row: a key at 9rem fits the 686px of table a 1280px screen gives, and 12rem does not. In a card
     the value has the room of a line, so the build runs to its end before its ellipsis. */
  .build {
    display: inline-block;
    max-inline-size: 6rem;
  }
  @container cinder-table (min-width: 684px) {
    .build {
      max-inline-size: 9rem;
    }
    .build.unkeyed {
      max-inline-size: 12rem;
    }
  }
  @container cinder-table not (min-width: 40rem) {
    .build,
    .build.unkeyed {
      max-inline-size: 100%;
    }
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>
