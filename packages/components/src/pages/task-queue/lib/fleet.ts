// `worker-fleet.prepare` then `worker-fleet.apply`: a desired replica count, a signed plan that
// carries the fleet's observed count, and an apply that sends the plan's digest back. The fleet
// belongs to the host and is outside Temporal. There is no read of the current count: it arrives
// in the prepared plan, so nothing here says what the fleet has before one is prepared.
import type { OperationError } from 'sempiternal-web';
import type { FleetPlan } from '../operations.js';
import { clock } from './queue-facts.js';

export const minimumReplicas = 0;
export const maximumReplicas = 10_000;

/** Why a replica count is refused, or `undefined` when it is a whole number from 0 to 10,000. */
export function replicaProblem(value: number | null): string | undefined {
  if (value === null) return undefined;
  return !Number.isInteger(value) ||
    value < minimumReplicas ||
    value > maximumReplicas
    ? 'Use a whole number from 0 to 10,000.'
    : undefined;
}

export const plural = (count: number) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? 'replica' : 'replicas'}`;

/** The change a plan makes: how many replicas it adds or removes. */
export const changeOf = (plan: FleetPlan) =>
  plan.desired.replicas - plan.observed.replicas;

export function titleOf(plan: FleetPlan): string {
  const change = changeOf(plan);
  return change === 0
    ? `Keep ${plan.observed.fleetId} at ${plan.desired.replicas}`
    : `Scale ${plan.observed.fleetId} from ${plan.observed.replicas} to ${plan.desired.replicas}`;
}

export function changeWords(plan: FleetPlan): string {
  const change = changeOf(plan);
  return change === 0
    ? 'None, the fleet already has this count'
    : `${change > 0 ? 'Add' : 'Remove'} ${plural(Math.abs(change))}`;
}

/** `21:42:10, expires 21:47:10 UTC`. */
export const preparedWords = (plan: FleetPlan) =>
  `${clock(plan.preparedAt)}, expires ${clock(plan.expiresAt)} UTC`;

/** A digest or a signature shortened with a middle ellipsis; the full value stays on the copy button. */
export const short = (value: string) =>
  `${value.slice(0, 10)}…${value.slice(-8)}`;

export type PrepareRefusal = 'forbidden' | 'unavailable' | 'other';

export function classifyPrepare(error: OperationError): PrepareRefusal {
  if (error.code === 'FORBIDDEN' || error.code === 'UNAUTHENTICATED')
    return 'forbidden';
  return error.code === 'UNAVAILABLE' ? 'unavailable' : 'other';
}

export type ApplyFailure = {
  /** What went wrong, as a title. */
  title: string;
  /** What to do next. */
  again: string;
  code: string;
  /** True when the request may have reached the host: the outcome is not known. */
  sent: boolean;
};

/** What a refused or lost apply says. A failure after dispatch is unknown, never a plain failure. */
export function classifyApply(error: OperationError): ApplyFailure {
  const sent = error.code === 'UNKNOWN_OUTCOME' || error.outcome === 'unknown';
  if (sent)
    return {
      title: 'The fleet host failed after the plan was sent',
      again:
        'Check the fleet itself before preparing another plan. The host may have applied some or all of the change.',
      code: error.code,
      sent: true,
    };
  const message = error.message.toLowerCase();
  if (error.code === 'INVALID_INPUT')
    return {
      title: 'The worker fleet plan is invalid or has been modified',
      again: 'Prepare a new plan. A plan cannot be edited after it is signed.',
      code: error.code,
      sent: false,
    };
  if (error.code === 'CONFLICT' && message.includes('expire'))
    return {
      title: 'The worker fleet plan has expired',
      again: 'Prepare a new plan and review it again.',
      code: error.code,
      sent: false,
    };
  if (error.code === 'CONFLICT')
    return {
      title: 'The worker fleet changed before apply',
      again: 'Prepare a new plan to review the fleet as it is now.',
      code: error.code,
      sent: false,
    };
  return {
    title: 'The plan was not applied',
    again: error.message,
    code: error.code,
    sent: false,
  };
}
