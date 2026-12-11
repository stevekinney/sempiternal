<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import PlanReview from '../../../src/components/plan-review.svelte';
  import { setTemporalUiHost } from '../../../src/host/context.js';
  import { describeOperationPlan } from '../../../src/lib/plan-facts.js';
  import { operationPlanDriver } from '../../../src/resources/plan-driver.js';

  let {
    transport,
    direct,
  }: {
    transport: OperationTransport;
    direct?: {
      dispatch: 'direct' | 'review-plan-required';
      run: () => Promise<unknown>;
    };
  } = $props();

  setTemporalTransport(() => transport);
  setTemporalUiHost(() => ({
    scope: { connectionId: 'local', namespace: 'default' },
    links: {
      'command-journal': ({ connectionId }) =>
        `/connections/${connectionId}/command-journal`,
    },
    navigate: () => {},
    search: new URLSearchParams(),
    setSearch: () => {},
  }));

  const driver = operationPlanDriver({
    request: {
      operation: 'schedule.delete',
      input: { namespace: 'default', scheduleId: 'nightly' } as never,
    },
  } as never);
</script>

<PlanReview
  {driver}
  describe={describeOperationPlan}
  {direct}
  copy={{
    title: 'Delete schedule',
    resource: 'nightly',
    action: 'Delete schedule',
    operation: 'schedule.delete',
    effects: ['The schedule stops starting runs.'],
    observed: {
      label: 'The schedule is gone',
      detail: 'The schedule list no longer shows it',
    },
  }}
/>
