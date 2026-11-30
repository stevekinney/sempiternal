<script lang="ts">
  // Who polls the queue, from the pollers Temporal reports for this task type. The worker's key
  // comes first where one listed worker is exactly the poller, with its identity muted under it.
  // A queue nothing polls says so in one sentence and names the last worker the registry knew.
  import { Badge, Link, Section } from '@lostgradient/cinder';
  import FitTable from '../../../components/fit-table.svelte';
  import IdentityLine from '../../../components/identity-line.svelte';
  import ReadFailure from '../../../components/read-failure.svelte';
  import type { OperationError } from 'temporal-web';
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
        columns={[
          {
            key: 'header',
            label: 'Worker',
            rowHeader: true,
            custom: true,
            identifier: true,
          },
          { key: 'build', label: 'Build', custom: true },
          { key: 'lastPoll', label: 'Last poll' },
          { key: 'rate', label: 'Rate limit' },
        ]}
        rows={rows.map((row) => ({
          ...row,
          workerHref:
            row.workerKey === undefined ? undefined : workerHref(row.workerKey),
        }))}
      >
        {#snippet cell({ row, key, value })}
          {#if key === 'header'}
            <span class="stack">
              {#if row.workerHref}<Link href={String(row.workerHref)}>
                  <code>{String(value)}</code>
                </Link>{:else}<code>{String(value)}</code>{/if}
              {#if row.identity}<IdentityLine
                  identity={String(row.identity)}
                />{/if}
            </span>
          {:else if row.build}
            {@const href = versionHref(
              String(row.build),
              row.deployment as string | undefined,
            )}
            {#if href}<Link {href}>
                <Badge size="sm" monospace>{String(row.build)}</Badge>
              </Link>{:else}<Badge size="sm" monospace>
                {String(row.build)}
              </Badge>{/if}
          {:else}
            <span class="muted">Not reported</span>
          {/if}
        {/snippet}
      </FitTable>
    {/if}
  </Section>
</div>

<style>
  .stack {
    display: grid;
    gap: var(--cinder-space-1);
  }
  .muted {
    color: var(--cinder-text-muted);
    font-size: 0.9em;
  }
  .lead {
    margin: 0;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>
