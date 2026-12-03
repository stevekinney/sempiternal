import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { builtCommandsInPlan, checkScope, ruleSays } from './check-ui-scope.ts';

const real = join(import.meta.dirname, '..');

function copyOfCommittedFiles(): string {
  const root = mkdtempSync(join(tmpdir(), 'scope-'));
  cpSync(join(real, 'packages/components'), join(root, 'packages/components'), {
    recursive: true,
    filter: (source) => !/node_modules|\/dist|\/src\/generated/.test(source),
  });
  cpSync(
    join(real, 'documentation/temporal-ui'),
    join(root, 'documentation/temporal-ui'),
    { recursive: true },
  );
  return root;
}

test('the rule: a control with every input drawn or taken from context is built', () => {
  assert.equal(
    ruleSays({ control: 'Review delete', inputs: 'none-required' }),
    true,
  );
  assert.equal(ruleSays({ control: 'Start workflow', inputs: 'drawn' }), true);
  assert.equal(ruleSays({ control: 'New schedule', inputs: 'missing' }), false);
  assert.equal(ruleSays({ control: null, inputs: 'missing' }), false);
});

test('exits zero on the committed files', () => {
  assert.deepEqual(checkScope(real), []);
  assert.equal(
    spawnSync(process.execPath, [join(real, 'tooling/check-ui-scope.ts')])
      .status,
    0,
  );
});

test('exits non-zero when a drawn value disagrees with the rule', () => {
  const root = copyOfCommittedFiles();
  try {
    const path = join(root, 'packages/components/drawn-commands.json');
    const file = JSON.parse(readFileSync(path, 'utf8')) as {
      commands: { id: string; drawn: boolean }[];
    };
    const command = file.commands.find(
      (entry) => entry.id === 'schedule.create',
    );
    assert.ok(command);
    command.drawn = true;
    writeFileSync(path, JSON.stringify(file));
    assert.match(
      checkScope(root).join('\n'),
      /schedule\.create: drawn is true but the rule says false/,
    );
    assert.equal(
      spawnSync(process.execPath, [
        join(real, 'tooling/check-ui-scope.ts'),
        '--root',
        root,
      ]).status,
      1,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('exits non-zero when the excluded set or the plan table disagrees', () => {
  const root = copyOfCommittedFiles();
  try {
    const excluded = join(root, 'packages/components/excluded-commands.json');
    writeFileSync(excluded, JSON.stringify({ commands: [] }));
    assert.match(
      checkScope(root).join('\n'),
      /drawn:false set differs from excluded-commands.json/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const other = copyOfCommittedFiles();
  try {
    const plan = join(other, 'documentation/temporal-ui/plan.md');
    writeFileSync(
      plan,
      readFileSync(plan, 'utf8').replace(
        '`schedule.delete` via plan',
        'schedule delete via plan',
      ),
    );
    assert.match(
      checkScope(other).join('\n'),
      /built set differs from the plan table/,
    );
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test('reads the built commands from the plan table', () => {
  const built = builtCommandsInPlan(
    readFileSync(join(real, 'documentation/temporal-ui/plan.md'), 'utf8'),
  );
  assert.ok(built.has('namespace.delete'));
  assert.ok(built.has('standalone-activity.reset'));
  assert.ok(!built.has('namespace.register'));
});

test('a departure that says a built command is not built fails', () => {
  const root = copyOfCommittedFiles();
  try {
    const path = join(root, 'packages/components/accepted-departures.json');
    const file = JSON.parse(readFileSync(path, 'utf8')) as {
      departures: { id: string; summary: string; control: null }[];
    };
    file.departures.push({
      id: 'excluded-command:workflow.resume',
      summary: 'workflow.resume is not built.',
      control: null,
    });
    writeFileSync(path, JSON.stringify(file));
    assert.match(
      checkScope(root).join('\n'),
      /excluded-command:workflow\.resume, but workflow\.resume is not in excluded-commands\.json/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
