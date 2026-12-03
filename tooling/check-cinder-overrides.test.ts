import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  bridgesOf,
  checkBridges,
  checkCeiling,
  checkOverrides,
  findBridges,
  inspectOverrides,
  reachInsOf,
  styleTextOf,
} from './check-cinder-overrides.ts';

const layer = (body: string) => `@layer app.overrides {\n${body}\n}`;

test('counts top-level rules in the layer and not nested rules', () => {
  const css = layer(
    '/* a { } */ .a { color: red; & svg { color: blue; } } .b { color: red; } .c { color: red; }',
  );
  assert.deepEqual(inspectOverrides(css), { rules: 3, outsideLayer: 0 });
  assert.deepEqual(checkOverrides(css, 3), []);
});

test('fails when the budget is exceeded', () => {
  const css = layer('.a { x: 1; } .b { x: 1; } .c { x: 1; } .d { x: 1; }');
  assert.match(checkOverrides(css, 3).join(), /exceed the budget of 3/);
});

test('fails on a rule outside the layer', () => {
  const css = `${layer('.a { x: 1; }')}\n.b { x: 1; }`;
  assert.match(checkOverrides(css, 3).join(), /outside @layer app.overrides/);
});

const component = `<script lang="ts">let a = 1;</script>
<div class="fit"></div>
<style>
  /* a :global(.cinder-ignored) { } */
  .fit { color: red; }
  .fit :global(.cinder-table .cinder-table__row[data-reviewing]),
  .fit :global(.cinder-table td .cinder-button) { color: blue; }
  @media (max-width: 40rem) {
    :global(html:not([data-x])) .fit :global(.cinder-table) { color: blue; }
    @keyframes spin { from { opacity: 0 } to { opacity: 1 } }
  }
  .own { color: green; }
</style>`;

test('finds every :global rule of a component that targets a Cinder class, at any depth, and ignores comments and its own classes', () => {
  assert.deepEqual(bridgesOf(styleTextOf('x.svelte', component)), [
    '.fit .cinder-table .cinder-table__row[data-reviewing]',
    '.fit .cinder-table td .cinder-button',
    'html:not([data-x]) .fit .cinder-table',
  ]);
});

test('finds an unscoped rule in a .css file that names a Cinder class or a data-cinder attribute', () => {
  const css =
    '.page > * + .cinder-section { margin: 0 } .a [data-cinder-stacked] { x: 1 } .b { x: 1 }';
  assert.deepEqual(bridgesOf(styleTextOf('x.css', css)), [
    '.page > * + .cinder-section',
    '.a [data-cinder-stacked]',
  ]);
});

const listing = (entries: string) =>
  `## Bridge gaps\n\n- [gap:known] A thing.\n\n## Listed bridges\n\nintro\n\n### a.svelte\n\n${entries}\n`;
const found = [{ file: 'a.svelte', selector: '.a .cinder-table' }];

test('a bridge that is listed against a defined gap or a COR issue passes', () => {
  assert.deepEqual(
    checkBridges(found, listing('- `.a .cinder-table`: why (gap:known)'))
      .problems,
    [],
  );
  assert.deepEqual(
    checkBridges(found, listing('- `.a .cinder-table`: why (COR-1)')).problems,
    [],
  );
});

test('fails on an unlisted bridge, a stale listing, an uncited listing and an undefined gap', () => {
  assert.match(
    checkBridges(found, listing('')).problems.join(),
    /restyles a Cinder class and is not listed/,
  );
  assert.match(
    checkBridges(
      found,
      listing(
        '- `.a .cinder-table`: why (gap:known)\n- `.gone .cinder-x`: why (gap:known)',
      ),
    ).problems.join(),
    /matches no rule/,
  );
  assert.match(
    checkBridges(
      found,
      listing('- `.a .cinder-table`: because'),
    ).problems.join(),
    /names neither a COR issue nor a gap/,
  );
  assert.match(
    checkBridges(
      found,
      listing('- `.a .cinder-table`: why (gap:made-up)'),
    ).problems.join(),
    /no \[gap:made-up\] entry defines/,
  );
  assert.match(
    checkBridges(found, '# no section').problems.join(),
    /no "## Listed bridges" section/,
  );
});

test('finds the :global reach-ins that name no Cinder class, and not the bridges', () => {
  assert.deepEqual(reachInsOf(styleTextOf('x.svelte', component)), []);
  const reach = `<style>.rail :global(button) { x: 1 } .trace > :global(* + *) { x: 1 } .a :global(.cinder-x) { x: 1 } .own { x: 1 }</style>`;
  assert.deepEqual(reachInsOf(styleTextOf('x.svelte', reach)), [
    '.rail button',
    '.trace > * + *',
  ]);
});

test('the repository documents every bridge it holds, and each listing is against a real rule', () => {
  const root = new URL('..', import.meta.url).pathname;
  const bridges = findBridges(
    root,
    `${root}applications/temporal-ui/src/lib/shell/cinder-overrides.css`,
  );
  assert.ok(bridges.some((bridge) => bridge.file.endsWith('run-frame.svelte')));
  const documentation = readFileSync(
    `${root}documentation/temporal-ui/cinder-changes.md`,
    'utf8',
  );
  const { problems, listedCount } = checkBridges(bridges, documentation);
  assert.deepEqual(problems, []);
  assert.equal(listedCount, bridges.length);
});

test('a ceiling fails above it, and below it until it is lowered', () => {
  assert.deepEqual(checkCeiling(5, 5, 'bridges'), []);
  assert.match(
    checkCeiling(6, 5, 'bridges').join(),
    /6 bridges exceed the ceiling of 5/,
  );
  assert.match(
    checkCeiling(4, 5, 'bridges').join(),
    /lower the ceiling in cinder-overrides.budget.json to 4/,
  );
});
