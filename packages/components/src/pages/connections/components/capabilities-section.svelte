<script lang="ts">
  import {
    Callout,
    Collapsible,
    Section,
    Skeleton,
  } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import FitTable from '../../../components/fit-table.svelte';
  import Footnote from '../../../components/footnote.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import {
    capabilityCopy,
    capabilityKind,
    type CapabilityKind,
  } from '../../../lib/capability.js';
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
          support: entry.serverSupport,
          feature: advertisedFeature(action.operation),
        },
      ];
    }),
  );
  // An answer is said once. The actions that share one are counted under a single disclosure that
  // says it, so the section is information and not a screenful of copies of one answer. The
  // plainly available are last, as the usual case.
  const groups = $derived.by(() => {
    const byKind = new Map<CapabilityKind, typeof allRows>();
    for (const row of allRows)
      byKind.set(row.kind, [...(byKind.get(row.kind) ?? []), row]);
    return [...byKind.entries()]
      .map(([kind, rows]) => ({ kind, rows, copy: capabilityCopy[kind] }))
      .sort(
        (a, b) =>
          Number(a.kind === 'available') - Number(b.kind === 'available'),
      );
  });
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
        // shape reserved; a host that holds some actions back adds a disclosure per answer.
        blocks: [{ height: [36, 36], lines: 1 }],
      }}
      empty={{
        title: 'Nothing was checked',
        description: 'The host answered with no result for any proposed call.',
        kind: 'blocked',
      }}
    >
      {#each groups as { kind, rows, copy } (kind)}
        <Collapsible
          variant="flat"
          trigger={kind === 'available'
            ? `${rows.length} ${rows.length === 1 ? 'action is' : 'actions are'} available`
            : `${rows.length} ${rows.length === 1 ? 'action' : 'actions'}: ${copy.label}. ${copy.title}.`}
        >
          <FitTable
            caption={kind === 'available'
              ? 'Available actions'
              : `Actions: ${copy.label}`}
            columns={[
              {
                key: 'action',
                label: 'Action',
                rowHeader: true,
                sizing: 'content',
              },
              { key: 'where', label: 'Where it is used', sizing: 'fill' },
            ]}
            {rows}
          />
        </Collapsible>
      {/each}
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
</style>
