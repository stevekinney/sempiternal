import { createHash } from 'node:crypto';
import {
  createNativeSemanticProducer,
  nativeSemanticActivityIdentity,
  type NativeSemanticObservation,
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
const iterations = 20_000;
const samples = 7;
const scenarios = {
  application: () => {},
  disabled: () => disabled.observe(observation),
  metadata: () => enabled.observe(observation),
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
};
const entries = Object.entries(scenarios) as Array<
  [keyof typeof scenarios, () => unknown]
>;
for (const [, observe] of entries) measure(observe);
for (let sample = 0; sample < samples; sample++) {
  const ordered = [
    ...entries.slice(sample % 3),
    ...entries.slice(0, sample % 3),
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
