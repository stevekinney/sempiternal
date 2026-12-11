import {
  operationPlanOperations,
  resetPlanOperations,
  TemporalOperationError,
} from 'sempiternal-web';
import type {
  OperationError,
  OperationPlan,
  OperationTransport,
  ResetPlan,
} from 'sempiternal-web';
import type { z } from 'zod';

/** What `PlanReview` needs from either kind of plan, so one state machine drives both. */
export type PlanDriver<Plan> = {
  /** `plan.prepare` (or `workflow.reset-plan`): a read that seals the plan. */
  prepare(transport: OperationTransport, signal: AbortSignal): Promise<Plan>;
  /** `plan.show`: verifies the sealed plan before it is shown. Resets have no separate show. */
  show(
    transport: OperationTransport,
    plan: Plan,
    signal: AbortSignal,
  ): Promise<Plan>;
  /** `plan.apply` (or `workflow.apply-reset-plan`) with `confirm` equal to the digest. */
  apply(
    transport: OperationTransport,
    plan: Plan,
    confirm: string,
  ): Promise<unknown>;
  digest(plan: Plan): string;
  expiresAt(plan: Plan): number;
  /** What the command journal records about the command an apply runs. */
  identity(plan: Plan): {
    operation: string;
    connectionId: string;
    namespace?: string;
  };
};

type PrepareInput = z.input<typeof operationPlanOperations.prepare.input>;

/** `plan.prepare`, `plan.show` and `plan.apply` for a plannable command. */
export function operationPlanDriver(
  input: PrepareInput,
): PlanDriver<OperationPlan> {
  return {
    prepare: (transport, signal) =>
      transport.execute(operationPlanOperations.prepare, input, { signal }),
    show: (transport, plan, signal) =>
      transport.execute(operationPlanOperations.show, { plan }, { signal }),
    apply: (transport, plan, confirm) =>
      transport.execute(operationPlanOperations.apply, { plan, confirm }),
    digest: (plan) => plan.digest,
    expiresAt: (plan) => plan.expiresAt,
    identity: (plan) => {
      const namespace = plan.preconditions
        .map(({ resource }) =>
          'namespace' in resource ? resource.namespace : undefined,
        )
        .find((value): value is string => typeof value === 'string');
      return {
        operation: plan.request.operation,
        connectionId: plan.connectionId,
        ...(namespace === undefined ? {} : { namespace }),
      };
    },
  };
}

type ResetInput = z.input<typeof resetPlanOperations.prepare.input>;

/** `workflow.reset-plan` then `workflow.apply-reset-plan`: a reset has its own pair of contracts. */
export function resetPlanDriver(input: ResetInput): PlanDriver<ResetPlan> {
  return {
    prepare: (transport, signal) =>
      transport.execute(resetPlanOperations.prepare, input, { signal }),
    show: async (_transport, plan) => plan,
    apply: (transport, plan, confirm) =>
      transport.execute(resetPlanOperations.apply, { plan, confirm }),
    digest: (plan) => plan.digest,
    expiresAt: (plan) => plan.expiresAt,
    identity: (plan) => {
      const { execution } = plan.prepared.input;
      return {
        operation: 'workflow.reset',
        connectionId: execution.connectionId,
        namespace: execution.namespace,
      };
    },
  };
}

export function operationErrorOf(cause: unknown): OperationError {
  if (cause instanceof TemporalOperationError) return cause.detail;
  return {
    code: 'INTERNAL',
    operationId: 'plan',
    message: 'The request could not be completed.',
    retry: 'unknown',
    outcome: 'not-dispatched',
  };
}
