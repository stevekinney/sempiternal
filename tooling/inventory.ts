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

const historyScalarSchemas: Record<string, string> = {
  string: 'z.string()',
  bool: 'z.boolean()',
  bytes: 'wire.base64Schema',
  int32: 'z.number().int()',
  uint32: 'z.number().int()',
  sint32: 'z.number().int()',
  fixed32: 'z.number().int()',
  sfixed32: 'z.number().int()',
  int64: 'wire.decimalSchema',
  uint64: 'wire.decimalSchema',
  sint64: 'wire.decimalSchema',
  fixed64: 'wire.decimalSchema',
  sfixed64: 'wire.decimalSchema',
  float: 'z.union([z.number(), z.enum(["NaN", "Infinity", "-Infinity"])])',
  double: 'z.union([z.number(), z.enum(["NaN", "Infinity", "-Infinity"])])',
};

function wireFieldSchema(field: InstanceType<typeof protobuf.Field>) {
  const resolved = field.resolve().resolvedType;
  const scalar =
    resolved instanceof protobuf.Type
      ? 'wire.wireRecordSchema'
      : resolved instanceof protobuf.Enum
        ? 'z.number().int()'
        : historyScalarSchemas[field.type];
  if (!scalar) throw new Error(`Unclassified protobuf field ${field.fullName}`);
  const schema = field.map
    ? `z.record(z.string(), ${scalar})`
    : field.repeated
      ? `z.array(${scalar})`
      : scalar;
  return `${schema}.optional()`;
}

const attributeFields = new Map(
  history.oneofsArray.flatMap((oneof) =>
    oneof.fieldsArray.map(
      (field) => [field.name.toLowerCase(), field] as const,
    ),
  ),
);
const eventVariants = Object.entries(eventType.values).flatMap(
  ([name, number]) => {
    if (name === 'EVENT_TYPE_UNSPECIFIED') return [];
    const label = name.replace(/^EVENT_TYPE_/, '').toLowerCase();
    const key = `${label.replaceAll('_', '')}eventattributes`;
    const field = attributeFields.get(key);
    const message = field?.resolve().resolvedType;
    if (!field || !(message instanceof protobuf.Type))
      throw new Error(`Missing History attribute case for ${name}`);
    attributeFields.delete(key);
    const shape = message.fieldsArray.map(
      (attribute) => `${attribute.name}: ${wireFieldSchema(attribute)}`,
    );
    return [
      `  '${label.replaceAll('_', '-')}': [${number}, '${field.name}', z.strictObject({ ${shape.join(', ')} })],`,
    ];
  },
);
if (attributeFields.size)
  throw new Error(
    `Unclassified History attribute cases: ${[...attributeFields.keys()].join(', ')}`,
  );

const historyDefinitions = new URL(
  '../packages/sempiternal-web/src/history-event-definitions.ts',
  import.meta.url,
);
const generatedHistoryDefinitions = [
  '// Generated from the pinned SDK by tooling/inventory.ts.',
  "import { z } from 'zod';",
  "import * as wire from './wire.js';",
  '',
  '// prettier-ignore',
  'export const historyEventDefinitions = {',
  ...eventVariants,
  '} as const;',
  '',
].join('\n');
function writeGenerated(target: URL, expected: string) {
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== expected)
      throw new Error(
        `${target.pathname} differs from the pinned SDK. Review the changes and run pnpm inventory.`,
      );
  } else {
    writeFileSync(target, expected);
  }
}
writeGenerated(historyDefinitions, generatedHistoryDefinitions);

const failure = root.lookupType('temporal.api.failure.v1.Failure');
const failureInfo = failure.oneofs.failureInfo;
if (!failureInfo) throw new Error('Missing Failure info variants');
writeGenerated(
  new URL(
    '../packages/sempiternal-web/src/failure-definitions.ts',
    import.meta.url,
  ),
  [
    '// Generated from the pinned SDK by tooling/inventory.ts.',
    "import { z } from 'zod';",
    "import * as wire from './wire.js';",
    '',
    '// prettier-ignore',
    'export const failureDefinitions = {',
    ...failureInfo.fieldsArray.map((field) => {
      const message = field.resolve().resolvedType;
      if (!(message instanceof protobuf.Type))
        throw new Error(`Expected a message for ${field.fullName}`);
      const label = field.name
        .replace(/FailureInfo$/, '')
        .replace(/[A-Z]/g, (part) => `-${part.toLowerCase()}`);
      const shape = message.fieldsArray.map(
        (member) => `${member.name}: ${wireFieldSchema(member)}`,
      );
      return `  '${label}': ['${field.name}', z.strictObject({ ${shape.join(', ')} })],`;
    }),
    '} as const;',
    '',
  ].join('\n'),
);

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
const gatewayMessages = new Set<InstanceType<typeof protobuf.Type>>();
function visitGatewayMessage(message: InstanceType<typeof protobuf.Type>) {
  if (gatewayMessages.has(message)) return;
  gatewayMessages.add(message);
  for (const field of message.fieldsArray) {
    const related = field.resolve().resolvedType;
    if (related instanceof protobuf.Type) visitGatewayMessage(related);
  }
}
for (const operation of operations) {
  if (operation.implementation !== 'adapter-present') continue;
  if (!operation.request || !operation.response)
    throw new Error(`Missing protobuf input or output for ${operation.method}`);
  visitGatewayMessage(root.lookupType(operation.request));
  visitGatewayMessage(root.lookupType(operation.response));
}
const oneofs = messages.flatMap((message) =>
  message.oneofsArray.map((group) => ({
    message: message.fullName.slice(1),
    group: group.name,
    gatewayReachable: gatewayMessages.has(message),
    members: group.fieldsArray.map((field) => field.name),
  })),
);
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
    messageCount: messages.length,
    gatewayMessageCount: messages.filter((message) =>
      gatewayMessages.has(message),
    ).length,
    oneofs,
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
  const target = new URL(`../documentation/${filename}`, import.meta.url);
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
