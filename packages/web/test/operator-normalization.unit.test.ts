import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inspectSearchAttributeTypes,
  searchAttributeTypeCodes,
} from '../src/server/search-attribute-types.js';
import { inspectWorkflowRetryState } from '../src/workflow-result.js';

test('Search Attribute reads normalize every writable type and name unknown server codes', () => {
  assert.deepEqual(
    inspectSearchAttributeTypes({ ...searchAttributeTypeCodes, future: 999 }),
    {
      text: 'text',
      keyword: 'keyword',
      integer: 'integer',
      double: 'double',
      boolean: 'boolean',
      datetime: 'datetime',
      'keyword-list': 'keyword-list',
      future: 'unknown',
    },
  );
  assert.deepEqual(inspectSearchAttributeTypes(undefined), {});
});

test('Workflow retry states report developer-facing names with forward-compatible codes', () => {
  assert.deepEqual(inspectWorkflowRetryState(2), {
    retryState: 'non-retryable-failure',
    retryStateCode: 2,
  });
  assert.deepEqual(inspectWorkflowRetryState(), {
    retryState: 'unspecified',
    retryStateCode: 0,
  });
  assert.deepEqual(inspectWorkflowRetryState(999), {
    retryState: 'unknown',
    retryStateCode: 999,
  });
});
