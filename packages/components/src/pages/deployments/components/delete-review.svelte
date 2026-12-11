<script lang="ts">
  // The reviewed delete of a deployment or of one of its builds: `plan.prepare`, `plan.show`, a
  // two-press confirmation and `plan.apply`. There is no direct path: a delete starts from a plan
  // whatever the host allows, so a plan-required host changes nothing here.
  import type { OperationPlan } from 'sempiternal-web';
  import PlanReview from '../../../components/plan-review.svelte';
  import {
    describeOperationPlan,
    withTargetFacts,
    type PlanFacts,
  } from '../../../lib/plan-facts.js';
  import { operationPlanDriver } from '../../../resources/plan-driver.js';
  import {
    deleteDeploymentRequest,
    deleteVersionRequest,
  } from '../lib/deployment-requests.js';
  import AfterApply from './after-apply.svelte';

  let {
    kind,
    namespace,
    deployment,
    build,
    drainage,
    stillThere,
    onclose,
    onapplied,
  }: {
    kind: 'deployment' | 'version';
    namespace: string;
    deployment: string;
    /** For a version: the build under review. */
    build: string;
    /** For a version: what Temporal says about its drainage, such as `Drained Nov 15`. */
    drainage: string;
    stillThere: () => boolean | undefined;
    onclose: (applied: boolean) => void;
    onapplied: () => Promise<void>;
  } = $props();

  const request = $derived(
    kind === 'deployment'
      ? deleteDeploymentRequest(namespace, deployment)
      : deleteVersionRequest(namespace, deployment, build),
  );
  const driver = $derived(operationPlanDriver({ request }));

  function describe(plan: OperationPlan): PlanFacts {
    return withTargetFacts(
      describeOperationPlan(plan),
      kind === 'deployment'
        ? [{ term: 'Versions', definition: 'None. Nothing is serving' }]
        : [{ term: 'Drainage', definition: drainage }],
    );
  }
</script>

{#key `${kind}:${build}`}
  <PlanReview
    {driver}
    {describe}
    {onclose}
    besideFrom={1100}
    copy={kind === 'deployment'
      ? {
          title: 'Delete deployment',
          resource: deployment,
          action: 'Delete deployment',
          operation: 'deployment.delete',
          effects: [
            'Cannot be undone. Removes the deployment and its routing.',
            'It has no versions, so no new run is routed to it and none is pinned.',
          ],
          observed: {
            label: 'Seen in Temporal',
            detail: `Temporal no longer lists ${deployment}`,
          },
        }
      : {
          title: 'Delete version',
          resource: build,
          action: 'Delete version',
          operation: 'deployment.delete-version',
          effects: [
            `Removes build ${build} from the deployment. It is drained, so no run is pinned to it.`,
          ],
          observed: {
            label: 'Seen in Temporal',
            detail: `Temporal no longer lists build ${build}`,
          },
        }}
  >
    {#snippet afterApply()}
      <AfterApply
        name={kind === 'deployment' ? deployment : build}
        noun={kind === 'deployment' ? 'deployment' : 'build'}
        {stillThere}
        {onapplied}
      />
    {/snippet}
  </PlanReview>
{/key}
