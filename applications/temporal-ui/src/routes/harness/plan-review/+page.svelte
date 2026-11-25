<script lang="ts">
  import {
    PlanReview,
    describeOperationPlan,
    operationPlanDriver,
  } from '@temporal-toolkit/components';

  const driver = operationPlanDriver({
    request: {
      operation: 'schedule.delete',
      input: { namespace: 'default', scheduleId: 'nightly-reconcile' },
    },
  });
</script>

<PlanReview
  {driver}
  describe={describeOperationPlan}
  copy={{
    title: 'Delete schedule',
    resource: 'nightly-reconcile',
    action: 'Delete schedule',
    operation: 'schedule.delete',
    effects: ['The schedule stops starting runs.'],
    observed: {
      label: 'The schedule is gone',
      detail: 'The schedule list no longer shows it',
    },
  }}
/>
