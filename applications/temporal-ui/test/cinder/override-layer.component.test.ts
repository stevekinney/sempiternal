import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import KitConsumer from './fixtures/kit-consumer.svelte';

// `app.overrides` is declared after the Cinder layers, so a rule inside it beats the Cinder rule it
// targets without needing higher specificity or `!important`.
test('a rule in app.overrides wins over the Cinder rule it targets', async () => {
  const sheet = new CSSStyleSheet();
  await sheet.replace(
    '@layer app.overrides { .cinder-sr-only.app-override-probe { position: relative; } }',
  );
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  const screen = await render(KitConsumer);
  const probe = screen.getByTestId('override-target').element();
  expect(getComputedStyle(probe).position).toBe('relative');
  // The untouched utility still has the Cinder value, so the override is what changed it.
  expect(
    getComputedStyle(screen.getByTestId('utility').element()).position,
  ).toBe('absolute');
});

test('the layer order places app.overrides after every Cinder layer', () => {
  // The cascade orders layers by first appearance across every stylesheet on the page.
  const appearance: string[] = [];
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSLayerStatementRule)) continue;
      for (const name of rule.nameList)
        if (!appearance.includes(name)) appearance.push(name);
    }
  }
  const overrides = appearance.indexOf('app.overrides');
  expect(overrides).toBeGreaterThan(-1);
  for (const layer of [
    'cinder.tokens',
    'cinder.foundation',
    'cinder.components',
    'cinder.utilities',
  ]) {
    expect(appearance.indexOf(layer)).toBeGreaterThan(-1);
    expect(overrides).toBeGreaterThan(appearance.indexOf(layer));
  }
});
