import assert from 'node:assert/strict';
import test from 'node:test';
import { checkOverrides, inspectOverrides } from './check-cinder-overrides.ts';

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
