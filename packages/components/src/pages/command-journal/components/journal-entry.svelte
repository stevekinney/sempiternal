<script lang="ts">
  // One command in the journal: its state, who keeps the record, what it acted on, and the two
  // reads that follow it up. `receipt.reconcile` shows what Temporal shows now, and
  // `receipt.inspect-write` shows what the host recorded. Neither sends the command again, and no
  // entry offers a retry: an unknown outcome is reconciled first.
  import {
    inspectWriteReceiptOperation,
    reconcileReceiptOperation,
  } from 'sempiternal-web';
  import { getTemporalTransport } from 'temporal-svelte';
  import {
    Badge,
    Button,
    Callout,
    DescriptionList,
    Link,
    Text,
  } from '@lostgradient/cinder';
  import ErrorMessage from '../../../components/error-message.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import StatusText from '../../../components/status-text.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import { localTime } from '../../../lib/time.js';
  import {
    describeReconciliation,
    writeReceiptCopy,
    type JournalEntry,
    type JournalLink,
    type ReconcileView,
  } from '../journal-model.js';
  import { operationErrorOf } from '../resources/receipt-journal.svelte.js';

  let {
    entry,
    receiptsAvailable,
  }: {
    entry: JournalEntry;
    /** Whether this host keeps receipts, so a write receipt can be inspected. */
    receiptsAvailable: boolean;
  } = $props();

  const host = getTemporalUiHost();
  const transport = getTemporalTransport();

  type Check =
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'done'; view: ReconcileView }
    | { status: 'failed'; message: string; code: string };
  type Inspection =
    | { status: 'idle' }
    | { status: 'loading' }
    | {
        status: 'done';
        state: keyof typeof writeReceiptCopy;
        observedAt?: number;
      }
    | { status: 'failed'; message: string; code: string };

  let check = $state.raw<Check>({ status: 'idle' });
  let inspection = $state.raw<Inspection>({ status: 'idle' });
  /** Whether the person asked to inspect the receipt, which shows what the inspection means. */
  let inspectionRequested = $state(false);

  // The host's receipt for a write is local and read-only, so it is read as soon as the entry shows
  // and the badge and evidence say what the host recorded before anyone clicks.
  $effect(() => {
    if (
      receiptsAvailable &&
      entry.write !== undefined &&
      inspection.status === 'idle'
    )
      void runInspection();
  });

  function hrefOf(link: JournalLink | undefined): string | undefined {
    if (link === undefined) return undefined;
    const { connectionId } = host().scope;
    const links = host().links;
    switch (link.page) {
      case 'run-now':
        return resolveLink(links, 'run-now', {
          connectionId,
          namespace: link.namespace,
          workflowId: link.workflowId,
          runId: link.runId,
        });
      case 'executions': {
        const href = resolveLink(links, 'executions', {
          connectionId,
          namespace: link.namespace,
        });
        return href === undefined || link.query === undefined
          ? href
          : `${href}?query=${encodeURIComponent(link.query)}`;
      }
      case 'batches':
        return resolveLink(links, 'batches', {
          connectionId,
          namespace: link.namespace,
          jobId: link.jobId,
        });
      case 'attention':
        return resolveLink(links, 'attention', {
          connectionId,
          namespace: link.namespace,
        });
    }
  }

  async function runCheck() {
    const receipt = entry.reconcile;
    if (receipt === undefined) return;
    check = { status: 'loading' };
    try {
      const result = await transport().execute(reconcileReceiptOperation, {
        receipt,
      });
      check = { status: 'done', view: describeReconciliation(result, receipt) };
    } catch (cause) {
      const error = operationErrorOf(cause, 'receipt.reconcile');
      check = { status: 'failed', message: error.message, code: error.code };
    }
  }

  function requestInspection() {
    inspectionRequested = true;
    void runInspection();
  }

  async function runInspection() {
    const write = entry.write;
    if (write === undefined) return;
    inspection = { status: 'loading' };
    try {
      const result = await transport().execute(inspectWriteReceiptOperation, {
        receipt: write.receipt,
      });
      inspection =
        result.state === 'not-found'
          ? { status: 'done', state: 'not-found' }
          : {
              status: 'done',
              state: result.state,
              observedAt: result.observedAt,
            };
    } catch (cause) {
      const error = operationErrorOf(cause, 'receipt.inspect-write');
      inspection = {
        status: 'failed',
        message: error.message,
        code: error.code,
      };
    }
  }

  const receiptBadge = $derived.by(() => {
    if (entry.hostReceipt !== undefined)
      return `Local receipt${entry.hostReceipt.runRecorded ? ', run recorded' : ', no run recorded'}`;
    if (
      entry.write !== undefined &&
      receiptsAvailable &&
      inspection.status === 'done'
    )
      return `Local receipt: ${writeReceiptCopy[inspection.state].label.toLowerCase()}`;
    return 'Kept by this app';
  });
</script>

<div
  class="entry"
  data-journal-entry={entry.id}
  data-journal-state={entry.state}
>
  <span class="badges">
    <StatusBadge word={entry.state} />
    <Badge size="sm" variant="neutral">{receiptBadge}</Badge>
  </span>
  <Text as="p" class="detail">
    {#if entry.detailSegments}<StatusText
        segments={entry.detailSegments}
      />{:else}{entry.detail}{/if}
  </Text>
  {#if entry.targets.length > 0}
    <span class="targets">
      {#each entry.targets as target (target.label)}
        {@const href = hrefOf(target.link)}
        <span>
          <Text variant="caption" as="span">{target.label}</Text>
          {#if href}<Link {href}><code>{target.code}</code></Link>{:else}<code>
              {target.code}
            </code>{/if}
        </span>
      {/each}
    </span>
  {/if}
  {#if entry.write !== undefined && receiptsAvailable}
    <!-- The entry centres its children at their own width, so the facts take the whole entry:
         the terms sit beside their values wherever there is room for both. -->
    <div class="facts">
      <DescriptionList
        variant="two-column"
        items={[
          {
            term: 'Write',
            definition: { type: 'code', value: entry.write.receipt.operation },
          },
          ...entry.write.identity.map((part) => ({
            term: part.term,
            definition: { type: 'code' as const, value: part.definition },
          })),
          {
            term: 'Local evidence',
            definition:
              inspection.status === 'done'
                ? inspection.state === 'not-found'
                  ? 'None'
                  : `${writeReceiptCopy[inspection.state].label}${inspection.observedAt === undefined ? '' : `, ${localTime(inspection.observedAt, false)}`}`
                : inspection.status === 'failed'
                  ? 'Could not be read'
                  : 'Reading the host’s receipt',
          },
        ]}
      />
    </div>
  {/if}
  {#if entry.reconcile === undefined}
    <!-- Nothing to check: the "Kept by this app" badge already says so, once. -->
  {:else}
    {#if inspection.status === 'done' && inspectionRequested}
      <Text variant="caption" as="p">
        {writeReceiptCopy[inspection.state].label}: {writeReceiptCopy[
          inspection.state
        ].body}
      </Text>
    {:else if inspection.status === 'failed'}
      <Text variant="caption" as="p">
        <ErrorMessage message={inspection.message} code={inspection.code}>
          The receipt could not be inspected.
        </ErrorMessage>
      </Text>
    {/if}
    {#if check.status === 'done'}
      {@const link = check.view.link}
      {@const href = link === undefined ? undefined : hrefOf(link)}
      <!-- The text runs the box's width and the link follows it, so the box has no dead space. -->
      <Callout variant="neutral" title={check.view.title}>
        <StatusText segments={check.view.body} />{#if href && link}{' '}<Link
            {href}
            underline="always"
          >
            {link.label}
          </Link>{/if}
      </Callout>
    {:else}
      <div class="checks">
        {#if entry.write !== undefined && receiptsAvailable}
          <Button
            variant="secondary"
            size="sm"
            label="Inspect the local receipt"
            aria-label={`Inspect the local receipt for ${entry.title}`}
            disabled={inspection.status === 'loading'}
            onclick={requestInspection}
          />
        {/if}
        <Button
          variant="secondary"
          size="sm"
          label="Check what Temporal shows"
          aria-label={`Check what Temporal shows for ${entry.title}`}
          disabled={check.status === 'loading'}
          onclick={runCheck}
        />
      </div>
      {#if check.status === 'failed'}
        <Callout variant="warning" title="Temporal could not be checked">
          <ErrorMessage message={check.message} code={check.code}>
            Nothing was sent again.
          </ErrorMessage>
        </Callout>
      {/if}
    {/if}
  {/if}
</div>

<style>
  /* An entry holds to the measure of the intro above the list, so its lines never run wider than
     about ninety characters, and its callouts and details take the same width as its text. */
  .entry {
    max-inline-size: 80ch;
    font-size: var(--cinder-text-sm);
    display: grid;
    gap: var(--cinder-space-2);
    justify-items: start;
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .checks {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
  }
  /* The entry's own text sits below the title in size, so the title is the loudest line. */
  .entry :global(.detail) {
    font-size: var(--cinder-text-sm);
  }
  /* A touch screen needs the follow-up reads to be 44px targets, not a small face with a hit region
     drawn around it. */
  @media (any-pointer: coarse) {
    .checks :global(.cinder-button) {
      min-block-size: var(--cinder-touch-target-min, 2.75rem);
    }
  }
  .facts {
    inline-size: 100%;
  }
  .targets {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-1) var(--cinder-space-4);
    align-items: baseline;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>
