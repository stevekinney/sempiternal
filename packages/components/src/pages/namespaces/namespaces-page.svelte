<script lang="ts">
  // Namespaces on a connection: read from `namespace.list`, and deleted only through a reviewed
  // plan (`namespace.delete` by way of `plan.prepare`, `plan.show` and `plan.apply`). Registering
  // a namespace has no designed form, so no control for it exists. A delete the host holds back
  // shows the host's reason instead of disappearing.
  import {
    Badge,
    Button,
    Callout,
    EmptyState,
    Link,
    PageHeader,
    Table,
    Text,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { namespaceOperations } from 'temporal-web';
  import Address from '../../components/address.svelte';
  import CapabilityReason from '../../components/capability-reason.svelte';
  import PlanReview from '../../components/plan-review.svelte';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { capabilityCopy, type CapabilityKind } from '../../lib/capability.js';
  import { describeOperationPlan } from '../../lib/plan-facts.js';
  import { utcTime } from '../../lib/time.js';
  import { createCommandOperation } from '../../resources/command-operation.svelte.js';
  import { canReviewDelete } from './namespace-rows.js';
  import { deletePlanCopy, deletePlanDriver } from './operations.js';
  import { createDeleteCapabilities } from './resources/delete-capabilities.svelte.js';
  import { createNamespaceListing } from './resources/namespace-list.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;

  const listing = createNamespaceListing({ transport, scope });
  const rows = $derived(listing.result?.data.rows ?? []);
  const deletable = $derived(
    rows.filter(canReviewDelete).map((row) => row.name),
  );
  const capabilities = createDeleteCapabilities({
    transport,
    scope,
    names: () => deletable,
  });
  const commands = createCommandOperation({
    transport,
    scope,
    invalidate: () => void listing.refresh().catch(() => undefined),
  });
  $effect(() => listing.activate());
  $effect(() => capabilities.activate());
  $effect(() => () => commands.dispose());

  /** The namespace whose deletion is open for review. */
  let reviewing = $state<string | null>(null);

  const verdicts = $derived(capabilities.result?.data.verdicts ?? {});
  const unchecked = $derived(capabilities.result?.data.unanswered ?? []);
  /** A plan-only host still offers the action: every delete here already starts from a plan. */
  const held = (name: string) => {
    const kind = verdicts[name]?.kind;
    return (
      kind !== undefined &&
      capabilityCopy[kind].blocks &&
      kind !== 'plan-required'
    );
  };
  /** One reason per kind of result, naming the namespaces it applies to. */
  const reasons = $derived.by(() => {
    const byKind = new Map<CapabilityKind, string[]>();
    for (const name of deletable) {
      const verdict = verdicts[name];
      if (verdict === undefined) continue;
      const names = byKind.get(verdict.kind) ?? [];
      names.push(name);
      byKind.set(verdict.kind, names);
    }
    return [...byKind].map(([kind, names]) => ({
      kind,
      names,
      observedAt: Math.max(
        ...names.map((name) => verdicts[name]?.observedAt ?? 0),
      ),
    }));
  });

  const connectionId = $derived(host().scope.connectionId);
  const tableRows = $derived(
    rows.map((row) => ({
      ...row,
      nameHref:
        row.state === 'Registered'
          ? (resolveLink(host().links, 'attention', {
              connectionId,
              namespace: row.name,
            }) ?? '')
          : '',
    })),
  );

  const authorizationFailed = $derived(
    listing.initialError?.code === 'FORBIDDEN' ||
      listing.initialError?.code === 'UNAUTHENTICATED',
  );

  function runDirect(name: string) {
    return commands.run(
      namespaceOperations.delete,
      { namespace: name },
      namespaceOperations.delete.reference(
        { namespace: name },
        transport().context,
      ),
    );
  }
</script>

<PageHeader
  headingLevel={1}
  title="Namespaces"
  description={`On connection ${connectionId}. Open one to see what needs you there.`}
/>

{#each reasons as reason (reason.kind)}
  <div class="reason">
    <CapabilityReason
      kind={reason.kind}
      operation="namespace.delete"
      viaPlan
      observedAt={reason.observedAt}
    />
    {#if reasons.length > 1 || reason.names.length < deletable.length}
      <Text variant="caption" as="p">
        Applies to: {reason.names.join(', ')}.
      </Text>
    {/if}
  </div>
{/each}

{#if unchecked.length > 0}
  <Text variant="caption" as="p">
    The host did not answer for {unchecked.join(', ')}, so nothing is held back
    for {unchecked.length === 1 ? 'it' : 'them'}. A refusal would still arrive
    when you apply.
  </Text>
{/if}

{#if listing.initialError}
  {#if authorizationFailed}
    <Callout
      variant="warning"
      title="Listing needs a connection-level grant you do not have"
    >
      Namespaces are listed for the whole connection, not for one namespace, so
      a grant on a single namespace does not cover it. The host refused the list
      ({listing.initialError.code}). Ask whoever manages access to this
      connection, or open a namespace you know the name of.
      {#snippet action()}
        <Button
          variant="secondary"
          size="sm"
          label="Read the list again"
          onclick={() => void listing.refresh().catch(() => undefined)}
        />
      {/snippet}
    </Callout>
  {:else}
    <Callout variant="warning" title={listing.initialError.message}>
      {listing.initialError.code}. The namespace list could not be read.
      {#snippet action()}
        <Button
          variant="secondary"
          size="sm"
          label="Read the list again"
          onclick={() => void listing.refresh().catch(() => undefined)}
        />
      {/snippet}
    </Callout>
  {/if}
{:else if listing.result === undefined}
  <Text variant="caption" as="p" role="status">Reading namespaces.</Text>
{:else}
  {#if listing.refreshError}
    <Callout variant="warning" title="The list could not be refreshed">
      {listing.refreshError.code}. This is the last list the host returned, read
      at {utcTime(listing.result.receivedAt)}.
    </Callout>
  {/if}
  {#if rows.length === 0}
    <EmptyState
      headingLevel={2}
      title="No namespaces on this connection"
      description="The server returned an empty list."
    />
  {:else}
    <!-- FitTable has no way to mark a column of controls, so this table composes Cinder's Table. -->
    <Table caption="Namespaces on this server" fit stackBelow="640px">
      <Table.Header>
        <Table.Row>
          <Table.HeaderCell>Namespace</Table.HeaderCell>
          <Table.HeaderCell>State</Table.HeaderCell>
          <Table.HeaderCell>Keeps closed runs for</Table.HeaderCell>
          <Table.HeaderCell>Archives history to</Table.HeaderCell>
          <Table.HeaderCell>Description</Table.HeaderCell>
          <Table.HeaderCell style="inline-size: 14rem">
            Actions
          </Table.HeaderCell>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {#each tableRows as item (item.id)}
          <Table.Row>
            <Table.Cell as="th">
              {#if item.nameHref !== ''}<Link href={item.nameHref}>
                  {item.name}
                </Link>{:else}{item.name}{/if}
            </Table.Cell>
            <Table.Cell><StatusBadge word={item.state} /></Table.Cell>
            <Table.Cell>{item.retention}</Table.Cell>
            <Table.Cell>
              {#if item.archival === 'on' && item.archivalUri !== ''}
                <span class="controls">
                  <Address
                    value={item.archivalUri}
                    label="Copy archive address"
                  />
                </span>
              {:else if item.archival === 'on'}
                <span class="muted">On, no address reported</span>
              {:else if item.archival === 'off'}
                <span><Badge size="sm">Off</Badge></span>
              {:else}
                <span class="muted">Not reported</span>
              {/if}
            </Table.Cell>
            <Table.Cell>
              {#if item.description === ''}
                <span class="muted">No description</span>
              {:else}
                {item.description}
              {/if}
            </Table.Cell>
            <Table.Cell controls="fit">
              {#if canReviewDelete(item)}
                <Button
                  variant="secondary"
                  size="sm"
                  label={`Review delete of ${item.name}`}
                  disabled={held(item.name)}
                  onclick={() => (reviewing = item.name)}
                />
              {:else if item.state === 'Deleting'}
                <span class="muted">Already deleting</span>
              {:else}
                <span class="muted">
                  Not offered while the state is unknown
                </span>
              {/if}
            </Table.Cell>
          </Table.Row>
        {/each}
      </Table.Body>
    </Table>
    <Text variant="caption" as="p">
      Read from namespace.list at {utcTime(listing.result.receivedAt)} UTC.
    </Text>
  {/if}
{/if}

{#if reviewing !== null}
  {#key reviewing}
    <PlanReview
      driver={deletePlanDriver(
        reviewing,
        () => void listing.refresh().catch(() => undefined),
      )}
      describe={describeOperationPlan}
      copy={deletePlanCopy(reviewing)}
      direct={verdicts[reviewing]?.entry.dispatch === undefined
        ? undefined
        : {
            dispatch: verdicts[reviewing]?.entry.dispatch ?? 'direct',
            run: () => runDirect(reviewing ?? ''),
          }}
      onclose={() => (reviewing = null)}
    />
  {/key}
{/if}

<style>
  .reason {
    display: grid;
    gap: var(--cinder-space-2);
    margin-block-end: var(--cinder-space-4);
  }
  .muted {
    color: var(--cinder-text-muted);
  }
  /* On a narrow screen the namespace link stretches over its whole row, above the text and below
   * the controls. A control in a custom cell must sit above that link or a press on it follows the
   * link instead. */
  .controls {
    position: relative;
    z-index: 1;
    display: inline-block;
  }
</style>
