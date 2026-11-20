import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import proto from '@temporalio/proto';
import protobuf from 'protobufjs';
import type { Root } from 'protobufjs';
import { groups } from './rpc-dispositions.ts';
import { rpcImplementations, rpcFixtureTests } from './rpc-implementations.ts';
import toolchain from './toolchain.json' with { type: 'json' };

if (!(proto instanceof protobuf.Root))
  throw new Error('SDK protobuf reflection root unavailable');
const root: Root = proto;
const dispositions = new Map(
  groups.flatMap(({ service, methods, ...detail }) =>
    methods
      .split(' ')
      .map((method) => [`${service}.${method}`, detail] as const),
  ),
);
if (
  dispositions.size !==
  groups.reduce((count, group) => count + group.methods.split(' ').length, 0)
) {
  throw new Error('RPC classification contains duplicate entries');
}

const definitions = `https://github.com/temporalio/sdk-core/tree/${toolchain.temporalCoreCommit}/crates/protos/protos/api_upstream/temporal/api`;
const services = ['WorkflowService', 'OperatorService'] as const;

const operations = services.flatMap((service) => {
  const serviceNamespace = service.toLowerCase();
  return root
    .lookupService(`temporal.api.${serviceNamespace}.v1.${service}`)
    .methodsArray.map((method) => {
      const disposition = dispositions.get(`${service}.${method.name}`);
      if (!disposition)
        throw new Error(`Unclassified RPC ${service}.${method.name}`);
      dispositions.delete(`${service}.${method.name}`);
      method.resolve();
      const { family, behavior, requirement } = disposition;
      const exposed =
        disposition.disposition === 'public' ||
        disposition.disposition === 'server-only';
      const implementation = rpcImplementations[method.name]?.split(', ') ?? [];
      const tests = rpcFixtureTests(method.name);
      if (implementation.length && !tests.length)
        throw new Error(
          `Missing fixture evidence for ${service}.${method.name}`,
        );
      for (const test of tests) {
        const path = test.replace(/ \([^)]*\)$/, '');
        if (!existsSync(new URL(`../${path}`, import.meta.url)))
          throw new Error(
            `Invalid fixture reference for ${service}.${method.name}: ${test}`,
          );
      }
      return {
        service,
        method: method.name,
        family,
        behavior,
        disposition: disposition.disposition,
        capabilities: implementation,
        authorizationActions: implementation.map(
          (operation) => `temporal.${operation}`,
        ),
        request: method.resolvedRequestType?.fullName.slice(1),
        response: method.resolvedResponseType?.fullName.slice(1),
        source: `${definitions}/${serviceNamespace}/v1/service.proto`,
        sdk: toolchain.temporalSdk,
        serverBaseline: toolchain.temporalServer,
        prerequisite:
          requirement ??
          (exposed
            ? 'Use the capability for this RPC in the configured OSS profile.'
            : 'Outside the browser operation registry.'),
        implementation: implementation.length
          ? 'adapter-present'
          : exposed
            ? 'pending'
            : null,
        tests,
      };
    });
});
if (dispositions.size)
  throw new Error(
    `Stale RPC classifications: ${[...dispositions.keys()].join(', ')}`,
  );

const reflectedMethods = new Set(operations.map(({ method }) => method));
for (const method of Object.keys(rpcImplementations)) {
  if (!reflectedMethods.has(method))
    throw new Error(`Stale operation mapping for ${method}`);
}

const history = root.lookupType('temporal.api.history.v1.HistoryEvent');
const eventType = root.lookupEnum('temporal.api.enums.v1.EventType');

function walk(
  namespace: typeof root | InstanceType<typeof protobuf.Namespace>,
): Array<InstanceType<typeof protobuf.ReflectionObject>> {
  return namespace.nestedArray.flatMap((item) =>
    item instanceof protobuf.Namespace ? [item, ...walk(item)] : [item],
  );
}

const api = root.lookup('temporal.api');
if (!(api instanceof protobuf.Namespace))
  throw new Error('Temporal API reflection namespace unavailable');
const types = walk(api);
const messages = types.filter((item) => item instanceof protobuf.Type);
const payloadTypes = new Set([
  '.temporal.api.common.v1.Payload',
  '.temporal.api.common.v1.Payloads',
  '.temporal.api.common.v1.ExternalPayloadDetails',
]);
const payloadFields = messages.flatMap((message) =>
  message.fieldsArray.flatMap((field) => {
    const type = field.resolve().resolvedType?.fullName;
    return type && payloadTypes.has(type)
      ? [
          {
            message: message.fullName.slice(1),
            field: field.name,
            type: type.slice(1),
            treatment:
              message.name === 'SearchAttributes' ? 'visibility' : 'payload',
          },
        ]
      : [];
  }),
);
const fingerprint = createHash('sha256')
  .update(JSON.stringify(api.toJSON()))
  .digest('hex');

const artifacts = {
  'api-coverage.json': { schemaVersion: 1, operations },
  'protobuf-coverage.json': {
    schemaVersion: 1,
    definitions,
    fingerprint,
    historyEventTypes: eventType.values,
    historyEventVariants: history.oneofsArray.flatMap((oneof) =>
      oneof.fieldsArray.map((field) => ({
        field: field.name,
        fieldNumber: field.id,
        attributes: field.resolve().resolvedType?.fullName.slice(1),
      })),
    ),
    payloadFields,
  },
};

for (const [filename, value] of Object.entries(artifacts)) {
  const target = new URL(`../docs/${filename}`, import.meta.url);
  const expected = JSON.stringify(value, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== expected) {
      throw new Error(
        `${filename} differs from the pinned SDK. Review the API changes and regenerate.`,
      );
    }
  } else {
    writeFileSync(target, expected);
  }
}
console.log(
  `Audited ${operations.length} RPCs, ${Object.keys(eventType.values).length} event types and ${payloadFields.length} direct payload locations.`,
);
