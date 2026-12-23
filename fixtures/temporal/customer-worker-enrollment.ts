import assert from 'node:assert/strict';
import {
  applyWorkerHeartbeat,
  parseWorkerSessionRecord,
  planWorkerRegistration,
  supersedeWorkerSession,
  type WorkerConnectionState,
  type WorkerSessionRecord,
} from '@lostgradient/backchannel/worker-contracts';
import type { TemporalWorkerEnrollment } from 'sempiternal-web/server/worker';

/**
 * An in-memory receiver for one installation. It approves the listed
 * Activities and keeps nothing between processes.
 */
export function createInMemoryEnrollment({
  principal,
  scope,
  approved,
  localPermission,
  connections = [],
}: {
  principal: string;
  scope: string;
  approved: readonly string[];
  localPermission: () => 'enabled' | 'disabled';
  /** Read on every call, so a test can change a connection in place. */
  connections?: WorkerConnectionState[];
}) {
  const records: WorkerSessionRecord[] = [];
  let revoked = false;
  let skew = 0;
  const now = () => Date.now() + skew;
  const heartbeat = {
    intervalMilliseconds: 1_000,
    freshnessMilliseconds: 10_000,
  };

  const enrollment: TemporalWorkerEnrollment = {
    async register(request) {
      const current = records.at(-1);
      const plan = planWorkerRegistration({
        request,
        ...(current && { current }),
        highWaterGeneration: current?.generation ?? 0,
      });
      if (current)
        records[records.length - 1] = supersedeWorkerSession(current);
      const {
        version: _version,
        kind: _kind,
        installationId,
        bindingId,
        workerId,
        ...claims
      } = request;
      const registeredAt = now();
      const parsed = parseWorkerSessionRecord({
        version: 1,
        kind: 'worker-session-record',
        scope,
        installationId,
        bindingId,
        registrationId: `registration-${plan.generation}`,
        workerId,
        generation: plan.generation,
        lifecycle: 'active',
        registeredAt,
        lastSeenAt: registeredAt,
        lastSequence: 0,
        heartbeat,
        grants: claims.capabilities.map((capability) => ({
          capability,
          decision: 'granted',
        })),
        accepted: {
          activities: claims.activities.filter((name) =>
            approved.includes(name),
          ),
          concurrency: claims.concurrency,
          verifiedConnections: claims.connections.map(
            ({ reference }) => reference,
          ),
        },
        claims,
      });
      assert.ok(parsed.ok);
      records.push(parsed.value);
      return {
        version: 1,
        kind: 'worker-registration-response',
        outcome: 'accepted',
        registrationId: parsed.value.registrationId,
        scope,
        generation: plan.generation,
        ...(plan.supersedesGeneration && {
          supersedesGeneration: plan.supersedesGeneration,
        }),
        acceptedActivities: parsed.value.accepted.activities,
        concurrency: parsed.value.accepted.concurrency,
        verifiedConnections: parsed.value.accepted.verifiedConnections,
        capabilityGrants: parsed.value.grants,
        heartbeat,
        registeredAt,
      };
    },
    async heartbeat(report) {
      const index = records.findIndex(
        (record) => record.registrationId === report.registrationId,
      );
      const applied =
        index < 0
          ? ({ ok: false, code: 'wrong_registration' } as const)
          : applyWorkerHeartbeat(records[index]!, report, now());
      if (!applied.ok)
        return {
          version: 1,
          kind: 'worker-heartbeat-response',
          outcome: 'rejected',
          code: applied.code,
        };
      records[index] = applied.record;
      return {
        version: 1,
        kind: 'worker-heartbeat-response',
        outcome: 'accepted',
        sequence: report.sequence,
        lastSeenAt: applied.record.lastSeenAt,
      };
    },
    readSnapshot: () => ({
      now: now(),
      connections,
      grant: {
        principal,
        scope,
        revoked,
        activities: approved,
        capabilities: ['cancellation', 'graceful-drain'],
        connections: connections.map(({ reference }) => reference),
        billingIntents: [],
      },
      candidates: records.map((record) => ({
        record,
        localPermission: localPermission(),
        inFlight: 0,
      })),
    }),
  };

  return {
    enrollment,
    records,
    revoke(value = true) {
      revoked = value;
    },
    /** Move the receiver's clock past every freshness window it holds. */
    expire() {
      skew += heartbeat.freshnessMilliseconds + 1;
    },
  };
}
