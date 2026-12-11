// The exact request of each change a deployment page makes. The ramp is a direct call; the two
// deletes are the `plan.prepare` requests a review is made from.
import type { OperationPlan } from 'sempiternal-web';
import type { SetRampInput } from '../operations.js';

/** The one ramp step the Slider moves by. */
export const rampStep = 5;
export const rampMinimum = 0;
export const rampMaximum = 100;

/** `deployment.set-ramping` for one build: the token the page last read, and the share of new runs. */
export function rampRequest(target: {
  namespace: string;
  deployment: string;
  buildId: string;
  conflictToken: string;
  percentage: number;
}): SetRampInput {
  return {
    namespace: target.namespace,
    deployment: target.deployment,
    target: { type: 'version', buildId: target.buildId },
    conflictToken: target.conflictToken,
    percentage: target.percentage,
  };
}

export const deleteDeploymentRequest = (
  namespace: string,
  deployment: string,
): OperationPlan['request'] => ({
  operation: 'deployment.delete',
  input: { namespace, deployment },
});

export const deleteVersionRequest = (
  namespace: string,
  deployment: string,
  buildId: string,
): OperationPlan['request'] => ({
  operation: 'deployment.delete-version',
  input: { namespace, deployment, buildId },
});
