<script lang="ts">
  // The inputs of a backfill, read before a plan is prepared: a window in UTC and an overlap
  // policy. The estimate under them comes from `schedule.matching-times` for that window, so the
  // review that follows names times Temporal itself computed. A backfill covers at most three
  // days, because the gateway takes three windows of at most 24 hours.
  import { Button, DateRangeField, Select, Text } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { createReadOperation } from '../../../resources/read-operation.svelte.js';
  import { millisecondsOf, utcStamp } from '../lib/schedule-facts.js';
  import {
    maximumBackfill,
    overlapPolicies,
    type OverlapName,
  } from '../lib/schedule-requests.js';
  import { matchingTimes } from '../operations.js';

  let {
    scheduleId,
    overlap: initialOverlap,
    prepared,
    onprepare,
    onedit,
    oncancel,
  }: {
    scheduleId: string;
    /** The schedule's own overlap policy, which the form starts on. */
    overlap: OverlapName;
    /** A plan was prepared from these inputs, so the buttons give way to the review. */
    prepared: boolean;
    onprepare: (backfill: {
      start: number;
      end: number;
      overlap: OverlapName;
      overlapLabel: string;
      times: number[];
    }) => void;
    /** An input changed after a plan was prepared, so that plan no longer matches the form. */
    onedit: () => void;
    oncancel: () => void;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  const minute = 60_000;
  const field = (milliseconds: number) =>
    new Date(milliseconds).toISOString().slice(0, 16);
  /** A `datetime` field's value, `2026-11-18T00:00`, read as UTC. */
  const fromField = (value: string | undefined) =>
    value ? Date.parse(`${value.slice(0, 16)}:00Z`) : Number.NaN;

  const now = Math.floor(Date.now() / minute) * minute;
  let windowValue = $state<{
    start: string | undefined;
    end: string | undefined;
  }>({
    start: field(now - 24 * 60 * minute),
    end: field(now),
  });
  // svelte-ignore state_referenced_locally
  let overlap = $state<OverlapName>(initialOverlap);

  const start = $derived(fromField(windowValue.start));
  const end = $derived(fromField(windowValue.end));
  const windowError = $derived(
    !windowValue.start || !windowValue.end
      ? 'Choose a start and an end.'
      : end < start
        ? 'The end is before the start.'
        : end - start > maximumBackfill
          ? 'A backfill covers at most 3 days. Choose a shorter window.'
          : undefined,
  );
  // A window held at its start has no length, so no scheduled time can fall in it. The gateway
  // rejects a range that does not end after it starts, so the page says so without asking.
  const emptyWindow = $derived(windowError === undefined && end === start);
  const policy = $derived(
    overlapPolicies.find((item) => item.value === overlap) ??
      overlapPolicies[0],
  );

  const estimate = createReadOperation({
    operation: matchingTimes,
    transport,
    scope: () => host().scope,
    readInput: () => ({
      namespace: host().scope.namespace ?? '',
      scheduleId,
      start: { seconds: String(Math.floor(start / 1000)), nanos: 0 },
      end: { seconds: String(Math.floor(end / 1000)), nanos: 0 },
    }),
    enabled: () =>
      host().scope.namespace !== undefined &&
      windowError === undefined &&
      !emptyWindow,
  });
  $effect(() => estimate.activate());

  const times = $derived(
    windowError !== undefined
      ? undefined
      : emptyWindow
        ? []
        : estimate.result?.data.times.flatMap((time) => {
            const value = millisecondsOf(time);
            return value === undefined ? [] : [value];
          }),
  );

  // Changing an input after a plan was prepared drops the review: it was made from the old ones.
  let seen = '';
  $effect(() => {
    const key = `${windowValue.start}|${windowValue.end}|${overlap}`;
    if (seen !== '' && seen !== key && prepared) onedit();
    seen = key;
  });
</script>

<section class="backfill" aria-labelledby="backfill-title" data-backfill-form>
  <Text variant="h3" as="h2" id="backfill-title">Backfill</Text>
  <Text variant="caption" as="p">
    Starts the runs the schedule would have started between two times, as if
    they were due now.
  </Text>
  <div class="inputs">
    <DateRangeField
      id="backfill-window"
      label="Window, UTC"
      startLabel="Start"
      endLabel="End"
      granularity="minute"
      presetsVisible={false}
      bind:value={windowValue}
      error={windowError}
    />
    <Select
      id="backfill-overlap"
      label="If a run is still open"
      description={policy?.note ?? ''}
      bind:value={overlap}
      options={overlapPolicies.map((item) => ({
        value: item.value,
        label: item.label,
      }))}
    />
  </div>
  <Text as="p" data-backfill-estimate>
    {#if windowError}
      No estimate until the window is valid.
    {:else if !emptyWindow && estimate.initialError}
      <ErrorMessage
        message={estimate.initialError.message}
        code={estimate.initialError.code}
      >
        The times in this window could not be read.
      </ErrorMessage>
    {:else if times === undefined}
      Reading the times in this window.
    {:else if times.length > 0}
      {#if times.length === 1}
        About 1 run, at <strong>{utcStamp(times[0] ?? 0)}</strong>.
      {:else}
        About {times.length} runs, from
        <strong>{utcStamp(times[0] ?? 0)}</strong> to
        <strong>{utcStamp(times[times.length - 1] ?? 0)}</strong>.
      {/if}
    {:else}
      No scheduled time falls in this window.
    {/if}
  </Text>
  {#if !prepared}
    <div class="buttons">
      <Button
        variant="primary"
        label="Prepare plan"
        disabled={windowError !== undefined ||
          times === undefined ||
          times.length === 0}
        onclick={() =>
          onprepare({
            start,
            end,
            overlap,
            overlapLabel: policy?.label ?? 'Skip',
            times: times ?? [],
          })}
      />
      <Button variant="secondary" label="Cancel" onclick={oncancel} />
    </div>
  {/if}
</section>

<style>
  .backfill {
    display: grid;
    gap: var(--cinder-space-4);
    justify-items: start;
    padding-block: var(--cinder-space-5);
    border-block: 1px solid var(--cinder-border-faint);
  }
  .inputs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-5);
    align-items: start;
    max-inline-size: 100%;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3) var(--cinder-space-3);
  }
  @media (pointer: coarse) {
    .buttons {
      row-gap: var(--cinder-space-5);
    }
  }
</style>
