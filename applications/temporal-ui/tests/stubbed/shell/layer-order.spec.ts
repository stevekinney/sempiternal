import { expect, test } from '@playwright/test';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { quietSettingsHandlers } from '../../fixtures/namespace-settings/namespace-settings.ts';
import { visit } from '../../support/navigation.ts';

// The built application, not only the dev server, must order the cascade layers so that
// `app.overrides` wins over every Cinder layer and Cinder's own layers keep their documented order.
test('[shell] the built stylesheets order the layers cinder.tokens to cinder.utilities and then app.overrides', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...quietSettingsHandlers(),
    ...namespaceListHandler(['default']),
  });
  // A page that reads only what the stub above answers: the namespace list and the empty settings.
  await visit(page, '/connections/local/namespaces/default/settings');
  const appearance = await page.evaluate(() => {
    const names: string[] = [];
    const add = (name: string) => {
      if (!names.includes(name)) names.push(name);
    };
    const visit = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSLayerStatementRule) rule.nameList.forEach(add);
        else if (rule instanceof CSSLayerBlockRule) {
          add(rule.name);
          visit(rule.cssRules);
        }
      }
    };
    for (const sheet of document.styleSheets) visit(sheet.cssRules);
    return names;
  });
  const order = [
    'cinder.tokens',
    'cinder.foundation',
    'cinder.components',
    'cinder.utilities',
    'app.overrides',
  ];
  expect(appearance.filter((name) => order.includes(name))).toEqual(order);
});
