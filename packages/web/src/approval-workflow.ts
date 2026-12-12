import {
  ApplicationFailure,
  condition,
  currentUpdateInfo,
  defineQuery,
  defineUpdate,
  isCancellation,
  setHandler,
} from '@temporalio/workflow';
import {
  approvalDecisionSchema,
  approvalFailureTypes,
  approvalMessageNames,
  approvalProtocolVersion,
  approvalRequestSchema,
  approvalUpdateId,
} from './approval-protocol.js';
import type {
  ApprovalDecision,
  ApprovalFailureType,
  ApprovalReceipt,
  ApprovalRequest,
  ApprovalState,
  ApprovalStatus,
} from './approval-protocol.js';

export * from './approval-protocol.js';

/** How an approval request ended. */
export type ApprovalSettlement =
  | { status: 'decided'; receipt: ApprovalReceipt }
  | { status: 'expired'; expiredAt: number }
  | {
      status: 'canceled';
      canceledAt: number;
      reason?: string;
      /** True when a Workflow cancellation request closed the approval. */
      workflowCancellation: boolean;
    };

/** Workflow-side control over one open approval request. */
export type ApprovalController = {
  /** The current request, status and decision, as the state Query reports it. */
  readonly state: ApprovalState;
  /**
   * Settles once when a decision is recorded, the request expires, or it is withdrawn.
   *
   * A Workflow cancellation request settles an open request as `canceled` instead of
   * rejecting. The calling Workflow decides how to finish after it.
   */
  readonly settled: Promise<ApprovalSettlement>;
  /**
   * Replace the request with a later revision while it is open.
   *
   * Call this whenever the exact target, action version or parameters change. Decisions for an
   * earlier revision are then refused as `StaleRevision`.
   */
  revise(next: Omit<ApprovalRequest, 'approvalId'>): void;
  /** Close an open request without a decision. Later decisions are refused as `ApprovalCanceled`. */
  withdraw(reason?: string): void;
};

const stateQuery = defineQuery<ApprovalState>(approvalMessageNames.state);
const decideUpdate = defineUpdate<ApprovalReceipt, [ApprovalDecision]>(
  approvalMessageNames.decide,
);

function refuse(type: ApprovalFailureType, message: string): never {
  throw ApplicationFailure.create({ type, message, nonRetryable: true });
}

/**
 * Open a durable approval request in the current Workflow.
 *
 * The request registers the approval state Query and decide Update, and owns its expiry timer.
 * An accepted decision is recorded synchronously, so at most one decision settles a revision.
 * Changed content under a reused command ID is refused as `CommandConflict`, and Update
 * deduplication returns the stored receipt for an exact retry. The protocol assumes a trusted
 * host derives each Update ID and stamps the reviewer, as `approval.decide` does.
 *
 * Open one approval at a time. Opening another replaces the message handlers.
 */
export function openApproval(initial: ApprovalRequest): ApprovalController {
  let request = approvalRequestSchema.parse(initial);
  let status: ApprovalStatus = 'open';
  let decision: ApprovalReceipt | undefined;
  let closedAt: number | undefined;
  let cancellationReason: string | undefined;
  let workflowCancellation = false;
  let generation = 0;
  const ledger = new Map<string, string>();

  const close = (next: Exclude<ApprovalStatus, 'open'>) => {
    status = next;
    closedAt = Date.now();
  };
  const snapshot = (): ApprovalState => ({
    ...request,
    protocolVersion: approvalProtocolVersion,
    status,
    ...(decision ? { decision } : {}),
    ...(closedAt === undefined ? {} : { closedAt }),
    ...(cancellationReason === undefined ? {} : { cancellationReason }),
  });

  setHandler(stateQuery, snapshot);
  setHandler(
    decideUpdate,
    (input) => {
      if (status !== 'open')
        refuse(approvalFailureTypes.decisionConflict, 'Already settled');
      const receipt: ApprovalReceipt = { ...input, decidedAt: Date.now() };
      ledger.set(input.commandId, input.commandDigest);
      decision = receipt;
      close('decided');
      return receipt;
    },
    {
      validator: (candidate) => {
        const parsed = approvalDecisionSchema.safeParse(candidate);
        if (!parsed.success)
          refuse(approvalFailureTypes.invalid, 'Malformed approval decision');
        const input = parsed.data;
        if (
          currentUpdateInfo()?.id !==
          approvalUpdateId(input.commandId, input.commandDigest)
        )
          refuse(
            approvalFailureTypes.unbound,
            'The Update ID does not bind the command ID to its digest',
          );
        const recorded = ledger.get(input.commandId);
        if (recorded !== undefined && recorded !== input.commandDigest)
          refuse(
            approvalFailureTypes.commandConflict,
            'The command ID was already used with different content',
          );
        if (status === 'canceled')
          refuse(approvalFailureTypes.canceled, 'The approval was canceled');
        if (status === 'decided')
          refuse(
            approvalFailureTypes.decisionConflict,
            'A decision already settled this approval',
          );
        if (status === 'expired' || Date.now() >= request.expiresAt)
          refuse(approvalFailureTypes.expired, 'The approval has expired');
        if (input.approvalId !== request.approvalId)
          refuse(
            approvalFailureTypes.actionMismatch,
            'The decision names a different approval',
          );
        if (input.revision !== request.revision)
          refuse(
            approvalFailureTypes.staleRevision,
            `The approval is at revision ${request.revision}`,
          );
        if (input.actionDigest !== request.actionDigest)
          refuse(
            approvalFailureTypes.actionMismatch,
            'The decision binds a different action',
          );
      },
    },
  );

  const settlement = (): ApprovalSettlement => {
    if (status === 'decided' && decision)
      return { status: 'decided', receipt: decision };
    if (status === 'expired')
      return { status: 'expired', expiredAt: closedAt ?? Date.now() };
    return {
      status: 'canceled',
      canceledAt: closedAt ?? Date.now(),
      ...(cancellationReason === undefined
        ? {}
        : { reason: cancellationReason }),
      workflowCancellation,
    };
  };

  const settled = (async () => {
    try {
      while (status === 'open') {
        const observed = generation;
        const remaining = request.expiresAt - Date.now();
        if (remaining <= 0) {
          close('expired');
          break;
        }
        await condition(
          () => status !== 'open' || generation !== observed,
          remaining,
        );
      }
    } catch (error) {
      if (!isCancellation(error)) throw error;
      if (status === 'open') {
        workflowCancellation = true;
        cancellationReason = 'Workflow cancellation requested';
        close('canceled');
      }
    }
    return settlement();
  })();

  return {
    get state() {
      return snapshot();
    },
    settled,
    revise(next) {
      if (status !== 'open')
        throw new Error('Only an open approval can be revised');
      const revised = approvalRequestSchema.parse({
        ...next,
        approvalId: request.approvalId,
      });
      if (revised.revision <= request.revision)
        throw new Error('A revision must increase');
      request = revised;
      generation++;
    },
    withdraw(reason) {
      if (status !== 'open') return;
      cancellationReason = reason;
      close('canceled');
    },
  };
}
