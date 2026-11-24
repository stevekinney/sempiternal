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
    PageHeader,
    Text,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { namespaceOperations } from 'temporal-web';
  import Address from '../../components/address.svelte';
  import FitTable from '../../components/fit-table.svelte';
  import CapabilityReason from '../../components/capability-reason.svelte';
  import PlanReview from '../../components/plan-review.svelte';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { capabilityCopy, type CapabilityKind } from '../../lib/capability.js';
  import { localTime } from '../../lib/time.js';
  import { createCommandOperation } from '../../resources/command-operation.svelte.js';
  import { canReviewDelete, type NamespaceRow } from './namespace-rows.js';
  import {
    deletePlanCopy,
    deletePlanDriver,
    describeDeletePlan,
  } from './operations.js';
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

  /** A namespace the host leaves available needs no words, so it takes no space. */
  const shownReasons = $derived(
    reasons.filter((reason) => reason.kind !== 'available'),
  );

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

  const columns = [
    { key: 'name', label: 'Namespace', rowHeader: true },
    { key: 'state', label: 'State', custom: true },
    { key: 'retention', label: 'Keeps closed runs for' },
    { key: 'archival', label: 'Archives history to', custom: true },
    { key: 'description', label: 'Description', custom: true },
    { key: 'actions', label: 'Actions', custom: true },
  ];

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

{#if shownReasons.length > 0}
  <div class="reasons">
    {#each shownReasons as reason (reason.kind)}
      <CapabilityReason
        kind={reason.kind}
        operation="namespace.delete"
        observedAt={reason.observedAt}
      />
      {#if reasons.length > 1 || reason.names.length < deletable.length}
        <Text variant="caption" as="p">
          Applies to: {reason.names.join(', ')}.
        </Text>
      {/if}
    {/each}
  </div>
{/if}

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
      a grant on a single namespace does not cover it. The host refused to list
      them. Ask whoever manages access to this connection, or open a namespace
      you know the name of.
      {#snippet action()}
        <Button
          variant="secondary"
          size="sm"
          label="Read again"
          onclick={() => void listing.refresh().catch(() => undefined)}
        />
      {/snippet}
    </Callout>
  {:else}
    <Callout variant="warning" title="Namespaces could not be read">
      {listing.initialError.code}. {listing.initialError.message}
      {#snippet action()}
        <Button
          variant="secondary"
          size="sm"
          label="Read again"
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
      at {localTime(listing.result.receivedAt)}.
    </Callout>
  {/if}
  {#if rows.length === 0}
    <EmptyState
      headingLevel={2}
      title="No namespaces on this connection"
      description="The server returned an empty list."
    />
  {:else}
    <FitTable caption="Namespaces on this server" {columns} rows={tableRows}>
      {#snippet cell({ row, key, value })}
        {#if key === 'state'}
          <StatusBadge word={String(value)} />
        {:else if key === 'archival'}
          {#if row.archival === 'on' && row.archivalUri !== ''}
            <Address
              value={String(row.archivalUri)}
              label="Copy archive address"
            />
          {:else if row.archival === 'on'}
            <span class="muted">On, no address reported</span>
          {:else if row.archival === 'off'}
            <span><Badge size="sm">Off</Badge></span>
          {:else}
            <span class="muted">Not reported</span>
          {/if}
        {:else if key === 'description'}
          {#if row.description === ''}
            <span class="muted">No description</span>
          {:else}
            {row.description}
          {/if}
        {:else if key === 'actions'}
          {#if canReviewDelete(row as NamespaceRow)}
            <span class="action">
              <Button
                variant="secondary"
                size="sm"
                label="Review delete"
                aria-label={`Review delete of ${row.name}`}
                disabled={held(String(row.name))}
                onclick={() => (reviewing = String(row.name))}
              />
            </span>
          {:else if row.state === 'Deleting'}
            <span class="muted">Already deleting</span>
          {:else}
            <span class="muted">Not offered while the state is unknown</span>
          {/if}
        {/if}
      {/snippet}
    </FitTable>
  {/if}
{/if}

{#if reviewing !== null}
  {#key reviewing}
    <PlanReview
      driver={deletePlanDriver(
        reviewing,
        () => void listing.refresh().catch(() => undefined),
      )}
      describe={describeDeletePlan}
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
  .reasons {
    display: grid;
    gap: var(--cinder-space-2);
  }
  /* A linked name stretches over its whole row when the table stacks, so the button sits above it,
     in a labelled Actions row like the Nexus endpoints and Clusters routes. */
  .action {
    position: relative;
    z-index: 1;
    display: block;
  }
  .muted {
    color: var(--cinder-text-muted);
  }
</style>
