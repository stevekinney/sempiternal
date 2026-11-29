import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkRowHeaders,
  findRowHeaderProblems,
  findTitleProblems,
  findWeightProblems,
  fitTableSetsRegularWeight,
} from './check-ui-row-headers.ts';

test('a row header column that says monospace passes', () => {
  assert.deepEqual(
    findRowHeaderProblems(
      `const columns = [{ key: 'name', label: 'Cluster', rowHeader: true, monospace: true }];`,
    ),
    [],
  );
});

test('a custom row header column passes when the file renders it in code', () => {
  assert.deepEqual(
    findRowHeaderProblems(
      `columns={[{ key: 'name', label: 'Endpoint', rowHeader: true, custom: true }]}\n<code class="name">{name}</code>`,
    ),
    [],
  );
});

test('negative control: an identifier row header that is not monospace fails', () => {
  const problems = findRowHeaderProblems(
    `const columns = [\n  { key: 'name', label: 'Namespace', rowHeader: true },\n];`,
  );
  assert.equal(problems.length, 1);
  assert.equal(problems[0]?.line, 2);
  assert.match(problems[0]?.message ?? '', /Namespace/);
});

test('a custom row header with no code element in the file fails', () => {
  assert.equal(
    findRowHeaderProblems(
      `columns={[{ key: 'name', label: 'Endpoint', rowHeader: true, custom: true }]}`,
    ).length,
    1,
  );
});

test('a plain label row header is exempt, and a monospace flag on another column does not count', () => {
  assert.deepEqual(
    findRowHeaderProblems(
      `[{ key: 'check', label: 'Check', rowHeader: true }, { key: 'code', label: 'Code', monospace: true }]`,
    ),
    [],
  );
  assert.equal(
    findRowHeaderProblems(
      `[{ key: 'name', label: 'Server', rowHeader: true }, { key: 'code', label: 'Code', monospace: true }]`,
    ).length,
    1,
  );
});

test('an identifier class heavier than regular fails; regular passes', () => {
  assert.equal(
    findWeightProblems(
      `<style>\n  .name {\n    font-family: mono;\n    font-weight: 600;\n  }\n</style>`,
    ).length,
    1,
  );
  assert.deepEqual(
    findWeightProblems(`<style>.name { font-weight: 400; }</style>`),
    [],
  );
  assert.deepEqual(
    findWeightProblems(`<style>.title { font-weight: 700; }</style>`),
    [],
  );
});

test('FitTable must set the row header and its link to regular weight', () => {
  const good = `<style>
  .fit :global(.cinder-table th[scope='row']),
  .fit :global(.cinder-table th[scope='row'] a) {
    font-weight: 400;
  }
</style>`;
  assert.equal(fitTableSetsRegularWeight(good), true);
  assert.equal(
    fitTableSetsRegularWeight(`<style>.value { font-weight: 600; }</style>`),
    false,
  );
  assert.equal(
    fitTableSetsRegularWeight(
      good.replace('font-weight: 400', 'font-weight: 600'),
    ),
    false,
  );
});

test('the command line exits 1 on a drifted table and 0 on a clean one', () => {
  const directory = mkdtempSync(join(tmpdir(), 'row-headers-'));
  try {
    mkdirSync(join(directory, 'pages'));
    const fitTable = join(directory, 'fit-table.svelte');
    writeFileSync(
      fitTable,
      `<style>\n.fit :global(.cinder-table th[scope='row']),\n.fit :global(.cinder-table th[scope='row'] a) {\n  font-weight: 400;\n}\n</style>`,
    );
    writeFileSync(
      join(directory, 'pages', 'sibling.svelte'),
      `<script>const columns = [{ key: 'name', label: 'Cluster', rowHeader: true, monospace: true }];</script>`,
    );
    const run = () =>
      spawnSync(
        process.execPath,
        [
          join(import.meta.dirname, 'check-ui-row-headers.ts'),
          join(directory, 'pages'),
          fitTable,
        ],
        { encoding: 'utf8' },
      );
    assert.equal(run().status, 0);
    writeFileSync(
      join(directory, 'pages', 'drifted.svelte'),
      `<script>const columns = [{ key: 'name', label: 'Namespace', rowHeader: true }];</script>`,
    );
    const failed = run();
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /drifted\.svelte:1/);
    assert.deepEqual(
      checkRowHeaders(join(directory, 'pages'), fitTable).length,
      1,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a page title snippet that sets the identifier in code passes', () => {
  assert.deepEqual(
    findTitleProblems(
      `{#snippet identifier()}<span class="kind">Schedule</span><code>{scheduleId}</code>{/snippet}\n<PageHeader headingLevel={1} title={identifier as Snippet} />`,
    ),
    [],
  );
});

test('a snippet named title that holds no code element fails', () => {
  const problems = findTitleProblems(
    `<PageHeader headingLevel={1}>\n  {#snippet title()}{scheduleId}{/snippet}\n</PageHeader>`,
  );
  assert.equal(problems.length, 1);
  assert.equal(problems[0]?.line, 2);
  assert.match(problems[0]?.message ?? '', /title/);
});

test('negative control: a named title snippet that is a bare identifier fails', () => {
  const problems = findTitleProblems(
    `{#snippet identifier()}<span>{jobId}</span>{/snippet}\n<PageHeader title={identifier as Snippet} />`,
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0]?.message ?? '', /identifier/);
});

test('a plain string title is words, not an identifier, and passes', () => {
  assert.deepEqual(
    findTitleProblems(`<PageHeader headingLevel={1} title="Schedules" />`),
    [],
  );
});
