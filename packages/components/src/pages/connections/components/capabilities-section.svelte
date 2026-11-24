<script lang="ts">
  import { Badge, Callout, Section, Text } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import type { OperationTransport } from 'temporal-web';
  import FitTable from '../../../components/fit-table.svelte';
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
  const rows = $derived(
    actions.flatMap((action) => {
      const entry = report?.checks.find(
        (check) => check.operation === action.operation,
      );
      if (entry === undefined) return [];
      const kind = capabilityKind(entry);
      const support = entry.serverSupport;
      return [
        {
          id: action.operation,
          action: action.label,
          where: action.pageLabel,
          kind,
          result: capabilityCopy[kind].label,
          why: capabilityCopy[kind].title,
          server:
            support === undefined
              ? ''
              : support.state === 'advertised'
                ? `Advertises ${advertisedFeature(action.operation)}`
                : `Does not advertise ${advertisedFeature(action.operation)}`,
        },
      ];
    }),
  );
  const advertisedVersion = $derived(
    report?.checks.find((check) => check.serverSupport !== undefined)
      ?.serverSupport?.serverVersion,
  );
  const variantOf = (kind: string) =>
    kind === 'available' || kind === 'preview'
      ? 'success'
      : kind === 'forbidden' ||
          kind === 'unauthenticated' ||
          kind === 'runtime-forbidden'
        ? 'warning'
        : 'neutral';
</script>

<Section
  title="What this connection can do here"
  level={2}
  description={`One request checked these proposed calls on ${profile.id}, each with the shape of input its page would send. Installation, your access, runtime evidence and plan policy are separate answers.`}
>
  {#if capabilities.resource.initialError !== undefined}
    <Callout variant="warning" title="The host could not check these calls">
      The request that checks them did not complete: {capabilities.resource
        .initialError.message}
    </Callout>
  {:else if report === undefined}
    <Text variant="caption" as="p" aria-busy="true">
      Checking what this connection can do…
    </Text>
  {:else}
    <div class="capabilities">
      <FitTable
        caption="What this connection can do here"
        columns={[
          { key: 'action', label: 'Action', rowHeader: true },
          { key: 'where', label: 'Where it is used', custom: true },
          { key: 'result', label: 'Result', custom: true },
          { key: 'why', label: 'What it means', custom: true },
          {
            key: 'server',
            label:
              advertisedVersion === undefined
                ? 'Temporal says'
                : `Temporal ${advertisedVersion} says`,
            custom: true,
          },
        ]}
        {rows}
      >
        {#snippet cell({ row, key, value })}
          {#if key === 'result'}
            <Badge size="sm" variant={variantOf(String(row.kind))}>
              {String(value)}
            </Badge>
          {:else if key === 'server'}
            {#if value}<span class="wrap">{String(value)}</span>{:else}<span
                class="muted"
              >
                Not reported
              </span>{/if}
          {:else}
            <span class="wrap">{String(value)}</span>
          {/if}
        {/snippet}
      </FitTable>
    </div>
    <div class="measure">
      <Text variant="caption">
        Checked {report.checks.length} of at most 20 proposed calls at {localTime(
          report.observedAt,
        )}. Nothing was sent. What Temporal advertises describes the server
        software. It can coexist with a disabled namespace or a denied action,
        so it never overrides your access or the host's own evidence. A result
        of no runtime evidence means the host has none, not that the call would
        fail.
      </Text>
    </div>
  {/if}
</Section>

<style>
  /* The phone's stacked row labels each value with its column's name, in a 6.5rem column. The
     longest name, "Temporal 1.32.2 says", needs more, or it wraps against a one-line value. */
  .capabilities :global(.cinder-table[data-cinder-stack-card]) {
    --_cinder-table-stack-label-size: 9.5rem;
  }
  /* A caption holds to the measure of the section description above it: sixty characters of the
     description's own size, set here in that size, with the caption keeping its own. */
  .measure {
    max-inline-size: 60ch;
    font-size: var(--cinder-text-sm);
  }
  .wrap {
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--cinder-text-muted);
  }
</style>
