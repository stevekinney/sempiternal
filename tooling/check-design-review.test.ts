import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkDesignReview } from './check-design-review.ts';

const route = {
  id: 'demo',
  shipped: true,
  states: [],
  codedStates: [{ id: 'extra-state', text: 'Extra' }],
};

function fixture(review: string): string {
  const root = mkdtempSync(join(tmpdir(), 'review-'));
  mkdirSync(join(root, 'packages/components'), { recursive: true });
  writeFileSync(
    join(root, 'packages/components/route-manifest.json'),
    JSON.stringify({ routes: [route] }),
  );
  writeFileSync(
    join(root, 'packages/components/accepted-departures.json'),
    JSON.stringify({ departures: [{ id: 'known-departure' }] }),
  );
  mkdirSync(join(root, 'documentation/temporal-ui/evidence/m1'), {
    recursive: true,
  });
  writeFileSync(
    join(root, 'documentation/temporal-ui/evidence/m1/design-review.md'),
    review,
  );
  return root;
}

test('routes none always passes', () => {
  const root = fixture('');
  try {
    assert.deepEqual(checkDesignReview(root, 'none'), []);
    assert.equal(
      spawnSync(process.execPath, [
        join(import.meta.dirname, 'check-design-review.ts'),
        '--routes',
        'none',
      ]).status,
      0,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails a design row with no verdict', () => {
  const root = fixture('demo#layout | match | the layout matches\n');
  try {
    assert.match(
      checkDesignReview(root, 'demo').join('\n'),
      /demo#extra-state has no verdict/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails a departure outside accepted-departures.json', () => {
  const root = fixture(
    'demo#layout | match | ok\ndemo#extra-state | departure | invented-departure\n',
  );
  try {
    assert.match(
      checkDesignReview(root, 'demo').join('\n'),
      /invented-departure"\) that is not in accepted-departures.json/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails an unknown row id and an unknown verdict', () => {
  const root = fixture(
    'demo#layout | match | ok\ndemo#extra-state | match | ok\ndemo#imaginary | match | ok\ndemo#layout | approved | ok\n',
  );
  try {
    const problems = checkDesignReview(root, 'demo').join('\n');
    assert.match(problems, /demo#imaginary is not a design row/);
    assert.match(problems, /unknown verdict "approved"/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a departure may name several accepted departures and each must exist', () => {
  const root = fixture(
    'demo#layout | departure | known-departure, known-departure\ndemo#extra-state | departure | known-departure, invented-departure\n',
  );
  try {
    const problems = checkDesignReview(root, 'demo');
    assert.equal(problems.length, 1);
    assert.match(
      problems.join('\n'),
      /demo#extra-state .*"invented-departure"/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('passes with a verdict for every row and an accepted departure', () => {
  const root = fixture(
    'demo#layout | match | ok\ndemo#extra-state | departure | known-departure\n',
  );
  try {
    assert.deepEqual(checkDesignReview(root, 'demo'), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
