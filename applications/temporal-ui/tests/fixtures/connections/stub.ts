// A gateway stub that answers per connection, because the Connections page reads every profile at
// once and `installGatewayStub` answers every connection the same way. Each answer still goes
// through `answerEnvelope`, so a stub that drifts from an operation's output schema throws.

import type { Page, Route } from '@playwright/test';
import type { DoctorOutput, OperationCapability } from 'sempiternal-web';
import {
  answerEnvelope,
  collectOperations,
  type Envelope,
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

export type CapabilityKind =
  | 'available'
  | 'preview'
  | 'plan-required'
  | 'not-installed'
  | 'host-configuration'
  | 'unauthenticated'
  | 'forbidden'
  | 'authorization-unknown'
  | 'invalid-input'
  | 'unknown'
  | 'unsupported'
  | 'disabled'
  | 'runtime-forbidden';

export const allCapabilityKinds: readonly CapabilityKind[] = [
  'available',
  'preview',
  'plan-required',
  'not-installed',
  'host-configuration',
  'unauthenticated',
  'forbidden',
  'authorization-unknown',
  'invalid-input',
  'unknown',
  'unsupported',
  'disabled',
  'runtime-forbidden',
];

const pass = (message: string) => ({ status: 'pass' as const, message });
const skip = (message: string) => ({ status: 'skip' as const, message });

export const healthyDoctor: DoctorOutput = {
  ok: true,
  checks: {
    connectivity: pass('The address accepted a connection.'),
    tls: skip('TLS is disabled for this connection.'),
    auth: pass('A read-only call with the profile credential succeeded.'),
    namespace: pass('The namespace was read.'),
    codec: skip('No Codec Server configured.'),
  },
};

/** A doctor whose TLS check failed, so every check after it is skipped. */
export const tlsFailingDoctor: DoctorOutput = {
  ok: false,
  checks: {
    connectivity: pass('The address accepted a connection.'),
    tls: {
      status: 'fail',
      code: 'TLS_CERTIFICATE_UNTRUSTED',
      message:
        'The server certificate is not trusted by the certificate authority.',
    },
    auth: skip('A prerequisite check failed.'),
    namespace: skip('A prerequisite check failed.'),
    codec: skip('A prerequisite check failed.'),
  },
};

const serverSupportFamilies = ['schedule', 'task-queue-versioning'];

/** What an entry for an operation looks like when the host reports this kind of result. */
export function capabilityEntry(
  kind: CapabilityKind,
  operation: string,
  advertised: 'advertised' | 'not-advertised' = 'advertised',
): OperationCapability {
  const serverSupport = serverSupportFamilies.includes(
    operation.split('.')[0] ?? '',
  )
    ? {
        state: advertised,
        source: 'temporal-system-info' as const,
        serverVersion: '1.32.2',
      }
    : undefined;
  const installed = { operation, installation: 'installed' as const };
  const allowed = { ...installed, authorization: 'allowed' as const };
  switch (kind) {
    case 'not-installed':
      return {
        operation,
        installation: 'unknown-operation',
        authorization: 'not-applicable',
      };
    case 'host-configuration':
      return {
        operation,
        installation: 'host-configuration-required',
        authorization: 'not-applicable',
      };
    case 'unauthenticated':
      return { ...installed, authorization: 'unauthenticated' };
    case 'forbidden':
      return { ...installed, authorization: 'forbidden' };
    case 'authorization-unknown':
      return { ...installed, authorization: 'unknown' };
    case 'invalid-input':
      return { ...installed, authorization: 'invalid-input' };
    case 'unknown':
      return {
        ...allowed,
        capability: { state: 'unknown', reason: 'No evidence' },
        dispatch: 'direct',
        ...(serverSupport && { serverSupport }),
      };
    case 'unsupported':
      return {
        ...allowed,
        capability: { state: 'unsupported', reason: 'Not supported' },
        dispatch: 'direct',
        ...(serverSupport && { serverSupport }),
      };
    case 'disabled':
      return {
        ...allowed,
        capability: { state: 'disabled', reason: 'Turned off' },
        dispatch: 'direct',
        ...(serverSupport && { serverSupport }),
      };
    case 'runtime-forbidden':
      return {
        ...allowed,
        capability: { state: 'forbidden', reason: 'Refused' },
        dispatch: 'direct',
        ...(serverSupport && { serverSupport }),
      };
    case 'plan-required':
      return {
        ...allowed,
        capability: { state: 'supported', maturity: 'stable' },
        dispatch: 'review-plan-required',
        ...(serverSupport && { serverSupport }),
      };
    case 'preview':
      return {
        ...allowed,
        capability: { state: 'supported', maturity: 'preview' },
        dispatch: 'direct',
        ...(serverSupport && { serverSupport }),
      };
    default:
      return {
        ...allowed,
        capability: { state: 'supported', maturity: 'stable' },
        dispatch: 'direct',
        ...(serverSupport && { serverSupport }),
      };
  }
}

export type ConnectionStub = {
  doctor?: DoctorOutput;
  /** `forbidden` makes the namespace list fail, as a connection that answers but denies listing. */
  namespaces?: string[] | 'forbidden';
  /** Namespace names whose state is `deleted`, which the list still returns. */
  deletedNamespaces?: string[];
  health?: 'serving' | 'not-serving';
  version?: string;
  /** The kind every proposed call reports, or a function that picks one per operation. */
  capability?: CapabilityKind | ((operation: string) => CapabilityKind);
  advertised?: 'advertised' | 'not-advertised';
  /**
   * Operations whose answer waits until the promise settles, so a spec can look at the page while a
   * read is still in flight and then release it. Keyed by operation id.
   */
  hold?: Record<string, Promise<unknown>>;
  /** Answers for the operations of a built page the spec navigates to, under this stub's own. */
  extra?: StubHandlers;
};

const failure = (
  code: 'FORBIDDEN' | 'UNAVAILABLE',
  message: string,
): StubAnswer => ({
  error: { code, message, retry: 'do-not-retry', outcome: 'not-dispatched' },
});

/** The handlers for one connection stub, for a spec that installs them through `installGatewayStub`. */
export function handlersFor(stub: ConnectionStub): StubHandlers {
  const answers = { ...stub.extra, ...answersFor(stub) };
  return Object.fromEntries(
    Object.entries(answers).map(([operation, answer]) => [
      operation,
      async (input: unknown) => {
        await stub.hold?.[operation];
        return answer(input);
      },
    ]),
  );
}

function answersFor(stub: ConnectionStub): StubHandlers {
  const version = stub.version ?? '1.32.2';
  return {
    'connection.doctor': () => ({ data: stub.doctor ?? healthyDoctor }),
    'server.health': () => ({
      data:
        stub.health === 'not-serving'
          ? { status: 'not-serving', statusCode: 2 }
          : { status: 'serving', statusCode: 1 },
    }),
    'server.system-info': () => ({
      data: {
        serverVersion: version,
        capabilities: { state: 'unreported' },
        observation: {},
      },
    }),
    'server.cluster-info': () => ({
      data: {
        serverVersion: version,
        clusterId: 'cluster-id',
        clusterName: 'active',
        historyShardCount: 4,
        persistenceStore: 'sqlite',
        visibilityStore: 'sqlite',
        initialFailoverVersion: '1',
        failoverVersionIncrement: '10',
        supportedClients: {},
        observation: {},
      },
    }),
    'namespace.list': () => {
      if (stub.namespaces === 'forbidden')
        return failure('FORBIDDEN', 'This connection may not list namespaces.');
      const deleted = new Set(stub.deletedNamespaces ?? []);
      return {
        data: {
          entries: [...(stub.namespaces ?? ['default']), ...deleted].map(
            (name, index) => ({
              namespaceInfo: {
                id: `id-${index}`,
                name,
                description: '',
                ownerEmail: '',
                state: deleted.has(name) ? 'deleted' : 'registered',
                stateCode: deleted.has(name) ? 3 : 1,
              },
              isGlobal: false,
              historyArchival: { state: 'disabled', stateCode: 1 },
              visibilityArchival: { state: 'disabled', stateCode: 1 },
              observation: {},
            }),
          ),
          observation: {},
        },
      };
    },
    'connection.capabilities': (input) => {
      const checks = (input as { checks: { operation: string }[] }).checks;
      const kind = (operation: string) =>
        typeof stub.capability === 'function'
          ? stub.capability(operation)
          : (stub.capability ?? 'available');
      return {
        data: {
          observedAt: Date.parse('2026-11-20T21:45:03Z'),
          checks: checks.map((check) =>
            capabilityEntry(
              kind(check.operation),
              check.operation,
              stub.advertised,
            ),
          ),
        },
      };
    },
  };
}

export type RecordedRequest = Envelope;

/** Answers `POST /temporal/<connectionId>` per connection. A connection with no stub is unavailable. */
export async function installConnectionsStub(
  page: Page,
  stubs: Record<string, ConnectionStub>,
): Promise<{ requests: RecordedRequest[] }> {
  const requests: RecordedRequest[] = [];
  const operations = collectOperations();
  await page.route('**/temporal/*', async (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const envelope = route.request().postDataJSON() as Envelope;
    requests.push(envelope);
    const stub = stubs[envelope.context.connectionId];
    if (stub === undefined) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          version: 1,
          ok: false,
          error: {
            code: 'UNAVAILABLE',
            operationId: envelope.operation,
            message: 'No stub for this connection.',
            retry: 'safe-to-retry',
            outcome: 'not-dispatched',
          },
        }),
      });
      return;
    }
    const { status, body } = await answerEnvelope(
      envelope,
      handlersFor(stub),
      operations,
    );
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  return { requests };
}
