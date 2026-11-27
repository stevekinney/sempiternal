import { describe, expect, it } from 'vitest';
import { shortRun, shortRunInline } from '../../../src/lib/run/identifiers.js';

describe('run identifiers', () => {
  it('names a run by an ellipsis and its last six characters, everywhere', () => {
    const runId = '01a21820-9e7b-7877-b87b-c12757df64e9';
    expect(shortRun(runId)).toBe('…df64e9');
    expect(shortRun('x'.repeat(30) + '123456')).toBe('…123456');
  });

  it('keeps the same digits in a sentence, with a word joiner after the ellipsis', () => {
    const runId = '01a21820-9e7b-7877-b87b-c12757df64e9';
    expect(shortRunInline(runId)).toBe('…⁠df64e9');
    expect(shortRunInline(runId).replace('⁠', '')).toBe(shortRun(runId));
  });
});
