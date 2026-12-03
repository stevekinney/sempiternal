<script lang="ts">
  import {
    Badge,
    Callout,
    Collapsible,
    Section,
    Skeleton,
  } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import type { OperationTransport } from 'temporal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import FitTable from '../../../components/fit-table.svelte';
  import Footnote from '../../../components/footnote.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import { capabilityCopy, capabilityKind } from '../../../lib/capability.js';
  import { localTime } from '../../../lib/time.js';
  import { createCapabilityResource } from '../../../resources/capability-resource.svelte.js';
  import { advertisedFeature, proposedActions } from '../operations.js';
  import type { ConnectionProfile } from '../types.js';

  let {
    profile,
    transport,
  }: { profile: ConnectionProfile; transport: OperationTransport } = $props();

  const actions = $derived(proposedActions(profile.id, profile.namespace));
  const capabilities = createCapabilityResource({
    transport: () => transport,
    scope: () => ({ connectionId: profile.id, namespace: profile.namespace }),
    calls: () => actions,
  });
  $effect(() => untrack(() => capabilities.resource.activate()));

  const report = $derived(capabilities.resource.result?.data);
  const allRows = $derived(
    actions.flatMap((action) => {
      const entry = report?.checks.find(
        (check) => check.operation === action.operation,
      );
      if (entry === undefined) return [];
      const kind = capabilityKind(entry);
      return [
        {
          id: action.operation,
          action: action.label,
          where: action.pageLabel,
          kind,
          result: capabilityCopy[kind].label,
          why: capabilityCopy[kind].title,
          support: entry.serverSupport,
          feature: advertisedFeature(action.operation),
        },
      ];
    }),
  );
  // Only what differs from the rest is a row. The actions that are plainly available are counted
  // once and listed under a disclosure, so the table is information and not a screenful of copies
  // of one answer.
  const availableRows = $derived(
    allRows.filter((row) => row.kind === 'available'),
  );
  const exceptionRows = $derived(
    allRows.filter((row) => row.kind !== 'available'),
  );
  const advertisedVersion = $derived(
    report?.checks.find((check) => check.serverSupport !== undefined)
      ?.serverSupport?.serverVersion,
  );
  /** What Temporal says about its own software, said once per feature and grouped by answer. */
  const advertised = $derived.by(() => {
    const yes = new Set<string>();
    const no = new Set<string>();
    for (const row of allRows) {
      if (row.support === undefined) continue;
      (row.support.state === 'advertised' ? yes : no).add(row.feature);
    }
    return [
      ...(yes.size > 0 ? [`advertises ${[...yes].join(' and ')}`] : []),
      ...(no.size > 0 ? [`does not advertise ${[...no].join(' and ')}`] : []),
    ].join(' and ');
  });
  const variantOf = (kind: string) =>
    kind === 'available' || kind === 'preview'
      ? 'success'
      : kind === 'forbidden' ||
          kind === 'unauthenticated' ||
          kind === 'runtime-forbidden'
        ? 'warning'
        : 'neutral';

  const gateState = $derived(
    report === undefined
      ? 'loading'
      : allRows.length === 0
        ? 'empty'
        : 'loaded',
  );
</script>

<Section
  title="What this connection can do here"
  level={2}
  description={`One request checked these proposed calls on ${profile.id}, each with the shape of input its page would send. Installation, your access, runtime evidence and plan policy are separate answers.`}
>
  {#if capabilities.resource.initialError !== undefined}
    <Callout variant="warning" title="The host could not check these calls">
      <ErrorMessage
        message={capabilities.resource.initialError.message}
        code={capabilities.resource.initialError.code}
      >
        The request that checks them did not complete.
      </ErrorMessage>
    </Callout>
  {:else}
    <StateGate
      state={gateState}
      noun="what this connection can do"
      shape={{
        kind: 'blocks',
        // The usual answer is every action plainly available: one disclosure line. That is the
        // shape reserved; a host that holds some actions back adds rows of its own below it.
        blocks: [{ height: [36, 36], lines: 1 }],
      }}
      empty={{
        title: 'Nothing was checked',
        description: 'The host answered with no result for any proposed call.',
        kind: 'blocked',
      }}
    >
      {#if exceptionRows.length > 0}
        <FitTable
          caption="Actions that are not plainly available"
          columns={[
            {
              key: 'action',
              label: 'Action',
              rowHeader: true,
              sizing: 'content',
            },
            {
              key: 'where',
              label: 'Where it is used',
              custom: true,
              sizing: 'fill',
            },
            {
              key: 'result',
              label: 'Result',
              custom: true,
              sizing: 'content',
            },
            {
              key: 'why',
              label: 'What it means',
              custom: true,
              sizing: 'fill',
            },
          ]}
          rows={exceptionRows}
        >
          {#snippet cell({ row, key, value })}
            {#if key === 'result'}
              <Badge size="sm" variant={variantOf(String(row.kind))}>
                {String(value)}
              </Badge>
            {:else}
              <span class="wrap">{String(value)}</span>
            {/if}
          {/snippet}
        </FitTable>
      {/if}
      {#if availableRows.length > 0}
        <Collapsible
          variant="flat"
          trigger={`${availableRows.length} ${availableRows.length === 1 ? 'action is' : 'actions are'} available`}
        >
          <FitTable
            caption="Available actions"
            columns={[
              {
                key: 'action',
                label: 'Action',
                rowHeader: true,
                sizing: 'content',
              },
              { key: 'where', label: 'Where it is used', sizing: 'fill' },
            ]}
            rows={availableRows}
          />
        </Collapsible>
      {/if}
    </StateGate>
    {#if report !== undefined}
      <Footnote>
        {report.checks.length} of at most 20 proposed calls checked at {localTime(
          report.observedAt,
        )}, and nothing was sent.
        {#if advertised !== ''}
          Temporal {advertisedVersion ?? ''}
          {advertised}, which describes its software and not your access.
        {/if}
      </Footnote>
    {:else}
      <!-- The footnote's own line is reserved while the host answers, so the section below does
           not move when it arrives. -->
      <Footnote as="div">
        <div class="reserve">
          <Skeleton lines={2} />
        </div>
      </Footnote>
    {/if}
  {/if}
</Section>

<style>
  /* The footnote says one sentence about the check and one about what Temporal advertises, which
     takes two lines of the caption on a desktop and three on a phone. */
  .reserve {
    display: block;
    block-size: 2lh;
    overflow: hidden;
  }
  @media (max-width: 639px) {
    .reserve {
      block-size: 3lh;
    }
  }
  .wrap {
    overflow-wrap: anywhere;
  }
</style>
