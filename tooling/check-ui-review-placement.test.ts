import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkPlacement,
  findPlacementProblems,
} from './check-ui-review-placement.ts';

const tags = new Set(['PlanReview']);
const problems = (source: string) => findPlacementProblems(source, tags);

test('a review beside the table, at the page root, is allowed', () => {
  assert.deepEqual(
    problems(
      `<FitTable rows={rows} />\n{#if open}<PlanReview {driver} />{/if}`,
    ),
    [],
  );
});

test('a review written inside a Table, Table.Row or Table.Cell fails', () => {
  assert.equal(
    problems('<Table><Table.Body><PlanReview /></Table.Body></Table>').length,
    1,
  );
  assert.equal(
    problems(
      '<Table.Row><Table.Cell colspan={3}><PlanReview {driver} /></Table.Cell></Table.Row>',
    ).length,
    1,
  );
  assert.equal(
    problems(
      '<Table.Cell>{#if open}<PlanReview onclose={() => (open = false)} />{/if}</Table.Cell>',
    ).length,
    1,
  );
});

test('a review inside a FitTable or a plain table fails', () => {
  assert.equal(
    problems('<FitTable rows={rows}><PlanReview /></FitTable>').length,
    1,
  );
  assert.equal(
    problems('<table><tbody><tr><td><PlanReview /></td></tr></tbody></table>')
      .length,
    1,
  );
});

test('a review rendered through a snippet inside a table fails', () => {
  const source = `<Table.Cell>{@render panel()}</Table.Cell>\n{#snippet panel()}<PlanReview />{/snippet}`;
  const found = problems(source);
  assert.equal(found.length, 1);
  assert.match(found[0]?.message ?? '', /snippet panel/);
});

test('a review snippet handed to a table as a prop fails', () => {
  assert.equal(
    problems(
      `<FitTable review={panel as Snippet} />\n{#snippet panel()}<PlanReview />{/snippet}`,
    ).length,
    1,
  );
  assert.equal(
    problems(`<FitTable {panel} />\n{#snippet panel()}<PlanReview />{/snippet}`)
      .length,
    1,
  );
});

test('a snippet that is not a review may be rendered inside a table', () => {
  assert.deepEqual(
    problems(
      `<Table.Cell>{@render badge()}</Table.Cell>\n{#snippet badge()}<Badge />{/snippet}`,
    ),
    [],
  );
});

test('a review after a table that closed is allowed, and an arrow function in a prop does not hide the tag', () => {
  assert.deepEqual(
    problems(
      `<Table.Cell><Button onclick={() => open()} /></Table.Cell><PlanReview onclose={() => (a = b > c)} />`,
    ),
    [],
  );
});

test('a component that renders a review, placed inside a table, fails by the name the page imports it under', () => {
  const directory = mkdtempSync(join(tmpdir(), 'review-placement-'));
  try {
    mkdirSync(join(directory, 'pages'));
    writeFileSync(
      join(directory, 'pages', 'remove-cluster.svelte'),
      `<script lang="ts">\n  import PlanReview from '../../components/plan-review.svelte';\n</script>\n<PlanReview />\n`,
    );
    writeFileSync(
      join(directory, 'pages', 'page.svelte'),
      `<script lang="ts">\n  import RemoveCluster from './remove-cluster.svelte';\n</script>\n<Table.Cell><RemoveCluster /></Table.Cell>\n`,
    );
    const found = checkPlacement([join(directory, 'pages')]);
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(
      found[0] ?? '',
      /page\.svelte:4: RemoveCluster is placed inside a table/,
    );
    writeFileSync(
      join(directory, 'pages', 'page.svelte'),
      `<script lang="ts">\n  import RemoveCluster from './remove-cluster.svelte';\n</script>\n<Table.Cell></Table.Cell><RemoveCluster />\n`,
    );
    assert.deepEqual(checkPlacement([join(directory, 'pages')]), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the tree passes, and a page that nests a review in a table fails the script', () => {
  assert.deepEqual(
    checkPlacement([
      join(import.meta.dirname, '../packages/components/src/pages'),
    ]),
    [],
  );
  const directory = mkdtempSync(join(tmpdir(), 'review-placement-'));
  try {
    mkdirSync(join(directory, 'pages'));
    writeFileSync(
      join(directory, 'pages', 'bad.svelte'),
      `<script lang="ts">\n  import PlanReview from '../../components/plan-review.svelte';\n</script>\n<Table.Cell><PlanReview /></Table.Cell>\n`,
    );
    const result = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, 'check-ui-review-placement.ts'),
        join(directory, 'pages'),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(
      result.stderr,
      /bad\.svelte:4: PlanReview is placed inside a table/,
    );
    writeFileSync(
      join(directory, 'pages', 'bad.svelte'),
      `<script lang="ts">\n  import PlanReview from '../../components/plan-review.svelte';\n</script>\n<Table.Cell></Table.Cell><PlanReview />\n`,
    );
    const fixed = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, 'check-ui-review-placement.ts'),
        join(directory, 'pages'),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
