import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  statusWatchOptions,
  watchProjectStatus,
} from '../src/operator-status.js';

test('status watch bounds samples and ends with a versioned NDJSON record', async () => {
  const options = statusWatchOptions('connection.status', {
    watch: true,
    'watch-interval-ms': '100',
    'watch-samples': '2',
    output: 'ndjson',
  });
  assert.ok(options);
  const records: unknown[] = [];
  const result = { version: 1, ok: true, data: {} } as const;
  assert.equal(
    await watchProjectStatus(
      options,
      async () => result,
      (value) => records.push(value),
      new AbortController().signal,
    ),
    0,
  );
  assert.deepEqual(records, [
    { version: 1, type: 'sample', sequence: 1, result },
    { version: 1, type: 'sample', sequence: 2, result },
    { version: 1, type: 'end', state: 'completed', samples: 2 },
  ]);
  assert.throws(
    () =>
      statusWatchOptions('connection.status', {
        watch: true,
        'watch-samples': '121',
      }),
    /1 through 120/,
  );
  assert.throws(
    () => statusWatchOptions('workflow.start', { watch: true }),
    /require sempiternal connection status/,
  );
});

test('canceling observation does not issue another sample or a Temporal command', async () => {
  const abort = new AbortController();
  const records: unknown[] = [];
  let samples = 0;
  const result = { version: 1, ok: true, data: {} } as const;
  assert.equal(
    await watchProjectStatus(
      { samples: 3, intervalMs: 1000 },
      async () => {
        samples++;
        return result;
      },
      (value) => {
        records.push(value);
        abort.abort();
      },
      abort.signal,
    ),
    130,
  );
  assert.equal(samples, 1);
  assert.deepEqual(records.at(-1), {
    version: 1,
    type: 'end',
    state: 'canceled',
    samples: 1,
  });
});
