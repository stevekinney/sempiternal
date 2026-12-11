import { Client } from '@temporalio/client';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applicationManifestOperation } from '../application-manifest.js';
import {
  connectionContextSchema,
  type ConnectionContext,
} from '../references.js';
import { doctorOperation } from '../doctor.js';
import { historyCompareOperation } from '../history-comparison.js';
import { protocolVersion } from '../protocol.js';
import { projectStatusOperation } from '../project-status.js';
import { schemaOperation } from '../discovery.js';
import {
  configuredOperatorCodec,
  readOperatorTls,
  readOperatorToken,
  type OperatorConnectionConfiguration,
} from '../operator-configuration.js';
import {
  defaultReceiptDirectory,
  runWithStartReceipt,
  type OperatorEnvelope,
} from '../operator-receipts.js';
import type { RequestContext } from './authorization.js';
import { createRemotePayloadCodec } from './codec-server.js';
import { lazyTemporalConnection } from './connection.js';
import { diagnoseTemporalConnection } from './doctor.js';
import {
  createTemporalOperator,
  type TemporalOperatorOptions,
} from './operator.js';

export type ConfiguredTemporalOperatorOptions = {
  timeoutMs?: number;
  module?: string;
  receiptDirectory?: string;
  viewsDirectory?: string;
  artifactsDirectory?: string;
};

export type ConfiguredTemporalOperator = {
  operations: ReturnType<typeof createTemporalOperator>['operations'];
  execute(
    id: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<OperatorEnvelope>;
  scope: ConnectionContext;
  namespace: string;
  host: TemporalOperatorOptions['host'];
};

/** Run an operator session using a resolved profile, and close its connection and host afterward. */
export async function withConfiguredTemporalOperator<Result>(
  settings: OperatorConnectionConfiguration,
  configuration: ConfiguredTemporalOperatorOptions,
  use: (operator: ConfiguredTemporalOperator) => Promise<Result>,
): Promise<Result> {
  const timeout = configuration.timeoutMs;
  const { namespace } = settings;
  const scope = connectionContextSchema.parse({
    connectionId: settings.context,
    authorizationKey: randomUUID(),
  });
  const codec = configuredOperatorCodec(settings, scope, timeout);
  const dataConverter = codec
    ? { payloadCodecs: [createRemotePayloadCodec(codec)] }
    : undefined;
  const tls = await readOperatorTls(settings);
  const connection = lazyTemporalConnection({
    address: settings.address,
    tls,
    // The operation envelope reports ambiguous dispatches to the caller for reconciliation.
    interceptors: [],
  });
  let host: TemporalOperatorOptions['host'];
  try {
    const client = new Client({ connection, namespace, dataConverter });
    const identity = 'temporal-operator';
    const options: TemporalOperatorOptions = configuration.module
      ? await (
          await import(pathToFileURL(resolve(configuration.module)).href)
        ).default({
          client,
          namespace,
          scope,
          identity,
        })
      : { identity };
    host = options.host;
    const receiptDirectory =
      configuration.receiptDirectory ??
      options.receiptStore?.directory ??
      defaultReceiptDirectory();
    const tlsIdentity =
      typeof tls === 'object'
        ? createHash('sha256')
            .update(
              JSON.stringify([
                tls.serverNameOverride,
                tls.serverRootCACertificate?.toString(),
                tls.clientCertPair?.crt.toString(),
              ]),
            )
            .digest('hex')
        : undefined;
    const receiptEndpoint = `${settings.tls ? 'grpcs' : 'grpc'}://${settings.address}${settings.bearerTokenFile || settings.oidcSessionFile ? '#bearer' : ''}${tlsIdentity ? '#tls-' + tlsIdentity : ''}`;
    if (dataConverter && options.dataConverter)
      throw new Error(
        'Configure the payload converter through either the Codec Server or the operator module.',
      );
    const { operations, executor } = createTemporalOperator(client, {
      ...options,
      receiptStore: {
        directory: receiptDirectory,
        endpoint: receiptEndpoint,
        principal: options.identity,
      },
      viewsDirectory: configuration.viewsDirectory ?? options.viewsDirectory,
      artifactStore: configuration.artifactsDirectory
        ? {
            ...options.artifactStore,
            directory: configuration.artifactsDirectory,
            partition:
              options.artifactStore?.partition ??
              JSON.stringify(
                tlsIdentity
                  ? [settings.address, settings.tls, tlsIdentity]
                  : [settings.address, settings.tls],
              ),
          }
        : options.artifactStore,
      dataConverter: options.dataConverter ?? dataConverter,
      doctor:
        options.doctor ??
        ((namespace, context) =>
          diagnoseTemporalConnection({
            address: settings.address,
            tls,
            namespace,
            timeoutMs: timeout,
            signal: context.signal,
            readToken: () => readOperatorToken(settings),
            codec,
          })),
    });
    const request: RequestContext = {
      principal: options.identity,
      scope,
      capability: options.capability,
      authorize({ resource, operation }) {
        if (resource.connectionId !== scope.connectionId) return 'forbidden';
        if (operation.id === historyCompareOperation.descriptor.id)
          return 'allowed';
        const inScope =
          'namespace' in resource
            ? resource.namespace === namespace
            : settings.cluster;
        return inScope ? 'allowed' : 'forbidden';
      },
    };
    const execute = async (
      id: string,
      input: unknown,
      signal?: AbortSignal,
    ): Promise<OperatorEnvelope> => {
      // --timeout is the operation deadline, not a cancellation: the executor reports it as
      // DEADLINE_EXCEEDED and, for operations a worker must answer, says whether one is polling.
      const call = { signal, timeoutMs: timeout };
      // Doctor owns credential loading so it can report failures alongside independent checks.
      if (
        id === doctorOperation.descriptor.id ||
        id === historyCompareOperation.descriptor.id ||
        id === schemaOperation.descriptor.id ||
        id === 'plan.show' ||
        id === applicationManifestOperation.descriptor.id ||
        (id.startsWith('view.') && id !== 'view.run') ||
        id.startsWith('host.') ||
        id === 'receipt.inspect-write' ||
        id.startsWith('artifact.')
      )
        return executor.execute(id, input, scope, request, call);
      let token: string | undefined;
      try {
        token = await readOperatorToken(settings);
      } catch {
        if (id === projectStatusOperation.descriptor.id)
          return executor.execute(
            id,
            input,
            scope,
            {
              ...request,
              authorize(check) {
                return check.operation.id === id ||
                  check.operation.id === doctorOperation.descriptor.id
                  ? request.authorize(check)
                  : 'unauthenticated';
              },
            },
            call,
          );
        return {
          version: protocolVersion,
          ok: false,
          error: {
            operationId: id,
            code: 'UNAUTHENTICATED',
            message: 'The Temporal access token could not be read.',
            outcome: 'not-dispatched',
            retry: 'do-not-retry',
          },
        };
      }
      const invoke = () =>
        token
          ? connection.withApiKey(token, () =>
              executor.execute(id, input, scope, request, call),
            )
          : executor.execute(id, input, scope, request, call);
      if (id !== 'workflow.start') return invoke();
      return runWithStartReceipt({
        input,
        context: scope.connectionId,
        namespace,
        // The receipt stops waiting at the same deadline the operation runs under.
        signal:
          timeout === undefined
            ? signal
            : signal
              ? AbortSignal.any([signal, AbortSignal.timeout(timeout)])
              : AbortSignal.timeout(timeout),
        invoke,
        endpoint: receiptEndpoint,
        directory: receiptDirectory,
        authenticated: token !== undefined,
      });
    };
    return await use({ operations, execute, scope, namespace, host });
  } finally {
    try {
      await host?.close?.();
    } finally {
      await connection.close();
    }
  }
}
