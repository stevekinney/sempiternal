import { createHash } from 'node:crypto';
import {
  createNativeSemanticProducer,
  nativeSemanticActivityIdentity,
  type NativeSemanticObservation,
  type NativeSemanticObservationV2,
} from 'sempiternal-web/server';

const identity = nativeSemanticActivityIdentity('fixture', {
  activityId: 'fixture-activity',
  activityType: 'fixture-tool',
  attempt: 1,
  namespace: 'fixture',
  scheduledTimestampMs: 1_767_225_600_000,
  workflowExecution: {
    workflowId: 'fixture-workflow',
    runId: '01a25560-1b7e-7ee0-a2c8-479b54d1e1d8',
  },
})!;
const observation = {
  kind: 'tool',
  identity,
  observationId: 'fixture-observation',
  observation: { name: 'fixture-tool', outcome: 'succeeded' },
} as const satisfies NativeSemanticObservation;
const disabled = createNativeSemanticProducer();
let accepted = 0;
const enabled = createNativeSemanticProducer({
  capture: 'metadata',
  accept() {
    accepted++;
    return true;
  },
});
const measured = { source: 'provider-reported', tokens: 1 } as const;
const modelObservation = {
  kind: 'model',
  identity,
  observationId: 'fixture-observation',
  observation: {
    provider: 'fixture',
    model: 'fixture-model',
    outcome: 'succeeded',
    billing: 'api-key',
    purpose: 'model-inference',
    connection: { scope: 'fixture', id: 'account-1' },
    senderClaim: { runtime: 'local', enforcement: { boundary: 'host' } },
    usage: {
      inputTokens: measured,
      outputTokens: measured,
      cachedInputTokens: measured,
      reasoningTokens: measured,
    },
    charge: { basis: 'authoritative', amount: '0.01', currency: 'USD' },
    evidence: [
      {
        kind: 'provider-response',
        reference: { scope: 'fixture', id: 'response-1' },
      },
    ],
  },
} as const satisfies NativeSemanticObservationV2;
const revisionTwo = createNativeSemanticProducer({
  capture: 'metadata',
  receiverVersions: [2],
  accept() {
    accepted++;
    return true;
  },
  onDowngrade: () => {},
  onLoss: () => {
    throw new Error('Fixture receiver reads revision 2.');
  },
});
const iterations = 20_000;
const samples = 7;
const scenarios = {
  application: () => {},
  disabled: () => disabled.observe(observation),
  metadata: () => enabled.observe(observation),
  revisionTwoModel: () => revisionTwo.observe(modelObservation),
};
function measure(observe: () => unknown) {
  const start = process.hrtime.bigint();
  for (let index = 0; index < iterations; index++) {
    const operation = createHash('sha256').update(String(index)).digest();
    if (operation.length !== 32) throw new Error('Fixture operation failed.');
    observe();
  }
  return Number(process.hrtime.bigint() - start) / iterations;
}

const values: Record<keyof typeof scenarios, number[]> = {
  application: [],
  disabled: [],
  metadata: [],
  revisionTwoModel: [],
};
const entries = Object.entries(scenarios) as Array<
  [keyof typeof scenarios, () => unknown]
>;
for (const [, observe] of entries) measure(observe);
for (let sample = 0; sample < samples; sample++) {
  const ordered = [
    ...entries.slice(sample % entries.length),
    ...entries.slice(0, sample % entries.length),
  ];
  for (const [name, observe] of ordered) values[name].push(measure(observe));
}

const results = Object.fromEntries(
  Object.entries(values).map(([name, series]) => {
    const sorted = [...series].sort((left, right) => left - right);
    return [name, { median: sorted[3], low: sorted[1], high: sorted[5] }];
  }),
);
console.log(
  JSON.stringify(
    {
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      iterations,
      samples,
      accepted,
      nanosecondsPerOperation: results,
    },
    null,
    2,
  ),
);
