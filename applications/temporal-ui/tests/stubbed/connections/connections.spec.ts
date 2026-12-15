import { expect, test, type Page } from '@playwright/test';
import {
  allCapabilityKinds,
  installConnectionsStub,
  tlsFailingDoctor,
  type CapabilityKind,
  type ConnectionStub,
} from '../../fixtures/connections/stub.ts';
import { animationsFinished } from '../../support/animation.ts';
import { visit } from '../../support/navigation.ts';
import { attentionStub, calmState } from '../../fixtures/attention/stubs.ts';
import {
  longestLineInCharacters,
  widthInCharacters,
} from '../../fixtures/connections/measure.ts';

// The stub profile names two connections, `local` and `staging`. The page is scoped to the first.
const healthy: ConnectionStub = { namespaces: ['default'] };
// An answer shared by several actions is one disclosure that says it once.
const heldBackDisclosures = (page: Page) =>
  page.getByRole('button', { name: /^\d+ actions?: / });
const availableDisclosure = (page: Page) =>
  page.getByRole('button', { name: /actions? (is|are) available$/ });
const profileRow = (page: Page, name: string) =>
  page
    .getByRole('table', { name: 'Servers' })
    .getByRole('row')
    .filter({ hasText: name })
    .first();

/**
 * The thirteen kinds cycle over fifteen calls, so `available` and `preview` appear twice. Each of
 * the twelve held-back kinds is one disclosure that states its answer once, with the count of
 * actions it covers; the two plainly available calls are counted under their own.
 */
async function expectEveryKind(page: Page) {
  await expect(heldBackDisclosures(page)).toHaveCount(12);
  await expect(availableDisclosure(page)).toHaveText('2 actions are available');
  for (const kind of allCapabilityKinds) {
    if (kind === 'available') continue;
    const { label, title } = kindCopy[kind];
    const count = kind === 'preview' ? '2 actions' : '1 action';
    await expect(
      page.getByRole('button', { name: `${count}: ${label}. ${title}.` }),
      kind,
    ).toBeVisible();
  }
}

// Every capability kind and the label and explanation the page must show for it.
const kindCopy: Record<CapabilityKind, { label: string; title: string }> = {
  available: {
    label: 'Available',
    title: 'This host reports it as available',
  },
  preview: {
    label: 'Available, preview',
    title: 'This host reports it as a preview',
  },
  'plan-required': {
    label: 'Plan required',
    title: 'Run this action from a reviewed plan',
  },
  'not-installed': {
    label: 'Not installed',
    title: 'This host does not install this operation',
  },
  'host-configuration': {
    label: 'Host configuration required',
    title: 'This host has not been set up for this',
  },
  unauthenticated: {
    label: 'Not signed in',
    title: 'Sign in to this connection',
  },
  forbidden: {
    label: 'Not authorized',
    title: 'Your account cannot run this action',
  },
  'authorization-unknown': {
    label: 'Access not known',
    title: 'The host cannot say whether you may do this',
  },
  'invalid-input': {
    label: 'Cannot be checked',
    title: 'This page proposed a call the host cannot check',
  },
  unknown: {
    label: 'No runtime evidence',
    title: 'The host has no evidence either way',
  },
  unsupported: {
    label: 'Unsupported',
    title: 'The runtime says this is not supported',
  },
  disabled: {
    label: 'Disabled',
    title: 'Turned off for this connection',
  },
  'runtime-forbidden': {
    label: 'Refused by the runtime',
    title: 'The connected server denied access',
  },
};

test('[connections] a failing doctor check names the check and skips the checks that depend on it', async ({
  page,
}) => {
  await installConnectionsStub(page, {
    local: { ...healthy, doctor: tlsFailingDoctor, namespaces: 'forbidden' },
    staging: healthy,
  });
  await visit(page, '/connections');
  await expect(profileRow(page, 'local')).toContainText('Failed');
  // The row is one badge. What failed is said once, in the doctor report below.
  await expect(profileRow(page, 'local')).not.toContainText('TLS check');
  const report = page.getByRole('table', { name: 'Doctor checks for local' });
  // A failing profile opens its report without a click.
  await expect(report).toBeVisible();
  await expect(
    report.getByRole('row').filter({ hasText: 'TLS' }),
  ).toContainText('Fail');
  await expect(
    report.getByText('TLS_CERTIFICATE_UNTRUSTED', { exact: true }),
  ).toBeVisible();
  for (const later of ['Authentication', 'Namespace', 'Codec'])
    await expect(
      report.getByRole('row').filter({ hasText: later }),
    ).toContainText('Skipped');
  await expect(
    page.getByText('local: the TLS check failed', { exact: false }),
  ).toBeVisible();
  await expect(page.getByText('temporal doctor --profile local')).toBeVisible();
  await expect(
    page.getByText('Checks that depend on it are skipped, not failed.'),
  ).toBeVisible();
  // A connection that did not answer is not called healthy.
  await expect(profileRow(page, 'staging')).toContainText('Healthy');
});

test('[connections] a skipped check, such as a profile with no codec, reads as skipped and not as failed', async ({
  page,
}) => {
  await installConnectionsStub(page, { local: healthy, staging: healthy });
  await visit(page, '/connections');
  await expect(profileRow(page, 'local')).toContainText('Healthy');
  // Every read has landed, so a late answer cannot re-render the page under the clicks below.
  await expect(profileRow(page, 'local')).toContainText('1.32.2');
  await page.getByText('local: every check passed', { exact: false }).click();
  const report = page.getByRole('table', { name: 'Doctor checks for local' });
  await expect(
    report.getByRole('row').filter({ hasText: 'Codec' }),
  ).toContainText('Skipped');
  await expect(report.getByText('No Codec Server configured.')).toBeVisible();
  await expect(report.getByText('Fail', { exact: true })).toHaveCount(0);
});

test('[connections] a connection you can reach but cannot list namespaces says it answered and does not allow listing them', async ({
  page,
}) => {
  await installConnectionsStub(page, {
    local: { ...healthy, namespaces: 'forbidden' },
    staging: healthy,
  });
  await visit(page, '/connections');
  await expect(profileRow(page, 'local')).toContainText('Healthy');
  // The cell is one short line.
  await expect(profileRow(page, 'local')).toContainText('Listing not allowed');
  await expect(profileRow(page, 'staging')).not.toContainText(
    'Listing not allowed',
  );
  // No namespace can be opened, and the section says so in plain text.
  await expect(
    page.getByText(
      'This connection has not listed a namespace you can open yet.',
    ),
  ).toBeVisible();
  await expect(page.getByText('No namespaces to show')).toHaveCount(0);
});

test('[connections] a connection the host cannot reach words its failure once per place and explains the capability error', async ({
  page,
}) => {
  await installConnectionsStub(page, { staging: healthy });
  await visit(page, '/connections');
  await expect(profileRow(page, 'local')).toContainText('Unknown');
  await expect(page.getByText('Doctor did not answer')).toHaveCount(0);
  await expect(
    page.getByText('local: could not be checked', { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByText('The doctor could not run its checks'),
  ).toBeVisible();
  await expect(
    page.getByText('The request that checks them did not complete', {
      exact: false,
    }),
  ).toBeVisible();
});

test('[connections] a server that reports it is not serving is Failed and says so in words', async ({
  page,
}) => {
  await installConnectionsStub(page, {
    local: healthy,
    staging: { ...healthy, health: 'not-serving' },
  });
  await visit(page, '/connections');
  await expect(profileRow(page, 'staging')).toContainText('Failed');
  await expect(profileRow(page, 'staging')).not.toContainText('not-serving');
});

test('[connections] a server that answers with no registered namespace says none are registered', async ({
  page,
}) => {
  await installConnectionsStub(page, {
    local: { ...healthy, namespaces: [] },
    staging: healthy,
  });
  await visit(page, '/connections');
  await expect(profileRow(page, 'local')).toContainText('0 namespaces');
  await expect(profileRow(page, 'local')).not.toContainText('Not known');
});

test('[connections] a server that supports a feature only in preview shows the preview result', async ({
  page,
}) => {
  await installConnectionsStub(page, {
    local: {
      ...healthy,
      capability: (operation) =>
        operation === 'deployment.set-ramping' ? 'preview' : 'available',
    },
    staging: healthy,
  });
  await visit(page, '/connections');
  const disclosure = page.getByRole('button', {
    name: '1 action: Available, preview. This host reports it as a preview.',
  });
  await disclosure.click();
  await expect(
    page
      .getByRole('table', { name: 'Actions: Available, preview' })
      .getByRole('row')
      .filter({ hasText: 'Set a deployment’s ramp' }),
  ).toBeVisible();
});

test('[connections] a result per proposed call is shown, up to 20, with the caption that nothing was sent', async ({
  page,
}) => {
  const { requests } = await installConnectionsStub(page, {
    local: healthy,
    staging: healthy,
  });
  await visit(page, '/connections');
  // Every call is plainly available, so they are counted once, under a disclosure that lists them.
  await expect(availableDisclosure(page)).toHaveText(
    '15 actions are available',
  );
  await expect(heldBackDisclosures(page)).toHaveCount(0);
  await availableDisclosure(page).click();
  const available = page.getByRole('table', { name: 'Available actions' });
  await expect(available.getByRole('row')).toHaveCount(16);
  await expect(
    page.getByText('15 of at most 20 proposed calls checked at'),
  ).toBeVisible();
  await expect(page.getByText('and nothing was sent.')).toBeVisible();
  const asked = requests.find(
    (request) => request.operation === 'connection.capabilities',
  );
  expect(asked).toBeDefined();
  const checks = (asked as { input: { checks: unknown[] } }).input.checks;
  expect(checks.length).toBeLessThanOrEqual(20);
  expect(checks.length).toBe(15);
  // The commands the app does not build are never proposed.
  expect(JSON.stringify(checks)).not.toContain('namespace.register');
});

test('[connections] the server advertises Schedules when System Info says so, and the caption says that is its software and not your access', async ({
  page,
}) => {
  await installConnectionsStub(page, {
    local: { ...healthy, advertised: 'advertised' },
    staging: healthy,
  });
  await visit(page, '/connections');
  const footnote = page
    .getByRole('region', { name: 'What this connection can do here' })
    .locator('[data-footnote]');
  await expect(footnote).toContainText('Temporal 1.32.2 advertises Schedules');
  await expect(footnote).not.toContainText('does not advertise');
  await expect(footnote).toContainText(
    'which describes its software and not your access',
  );
});

test('[connections] the server does not advertise Schedules when System Info omits it, and the host evidence still decides', async ({
  page,
}) => {
  await installConnectionsStub(page, {
    local: { ...healthy, advertised: 'not-advertised' },
    staging: healthy,
  });
  await visit(page, '/connections');
  const footnote = page
    .getByRole('region', { name: 'What this connection can do here' })
    .locator('[data-footnote]');
  await expect(footnote).toContainText(
    'Temporal 1.32.2 does not advertise Schedules',
  );
  // The host's own evidence still decides: the call is listed as available all the same.
  await expect(availableDisclosure(page)).toHaveText(
    '15 actions are available',
  );
  await expect(footnote).toContainText(
    'which describes its software and not your access',
  );
});

test('[connections] each of the thirteen capability kinds renders its own copy', async ({
  page,
}) => {
  // Fifteen proposed calls share thirteen kinds, so every kind appears at least once.
  const operations: string[] = [];
  await installConnectionsStub(page, {
    local: {
      ...healthy,
      capability: (operation) => {
        if (!operations.includes(operation)) operations.push(operation);
        return allCapabilityKinds[
          operations.indexOf(operation) % allCapabilityKinds.length
        ] as CapabilityKind;
      },
    },
    staging: healthy,
  });
  await visit(page, '/connections');
  await expectEveryKind(page);
});

test('[connections] the page issues only the six reads it names', async ({
  page,
}) => {
  const { requests } = await installConnectionsStub(page, {
    local: healthy,
    staging: healthy,
  });
  await visit(page, '/connections');
  await expect(profileRow(page, 'staging')).toContainText('Healthy');
  await expect(availableDisclosure(page)).toBeVisible();
  expect(new Set(requests.map((request) => request.operation))).toEqual(
    new Set([
      'connection.doctor',
      'connection.capabilities',
      'namespace.list',
      'server.health',
      'server.system-info',
      'server.cluster-info',
    ]),
  );
  // Every request is a read: nothing is sent to Temporal that changes it.
  for (const request of requests)
    expect(request.operation).not.toMatch(/\.(?:start|delete|register)$/);
});

test('[connections] a server that is down is asked one question and not six', async ({
  page,
}) => {
  const down = {
    ...tlsFailingDoctor,
    checks: {
      ...tlsFailingDoctor.checks,
      connectivity: {
        status: 'fail' as const,
        code: 'UNAVAILABLE',
        message: 'The address did not accept a connection.',
      },
      tls: { status: 'skip' as const, message: 'A prerequisite check failed.' },
    },
  };
  const { requests } = await installConnectionsStub(page, {
    local: healthy,
    staging: { doctor: down },
  });
  await visit(page, '/connections');
  await expect(profileRow(page, 'staging')).toContainText('Failed');
  await expect(profileRow(page, 'staging')).toContainText('Not known');
  const forStaging = requests.filter(
    (request) => request.context.connectionId === 'staging',
  );
  expect(forStaging.map((request) => request.operation)).toEqual([
    'connection.doctor',
  ]);
});

test('[connections] an unknown connection returns 404 without remembering the namespace', async ({
  context,
  page,
}) => {
  const response = await visit(
    page,
    '/connections/unknown-profile/namespaces/orders',
  );
  expect(response?.status()).toBe(404);
  const content = page.getByRole('main');
  await expect(
    content.getByRole('heading', { name: 'Page not found' }),
  ).toBeVisible();
  await expect(
    content.getByRole('link', { name: 'Back to Connections' }),
  ).toHaveAttribute('href', '/connections');
  await expect(
    page.getByText('No connection named "unknown-profile"'),
  ).toBeVisible();
  expect((await context.cookies()).map(({ name }) => name)).not.toContain(
    'temporal-ui-last-namespace.unknown-profile',
  );
});

test('[connections] the keyboard recovery link returns to the server list', async ({
  browserName,
  page,
}) => {
  await installConnectionsStub(page, { local: healthy, staging: healthy });
  await visit(page, '/connections/unknown-profile/namespaces/orders');
  const content = page.getByRole('main');
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(
    page.getByRole('link', { name: 'Skip to content' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(content).toBeFocused();
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  const recovery = content.getByRole('link', { name: 'Back to Connections' });
  await expect(recovery).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(content.getByRole('table', { name: 'Servers' })).toBeVisible();
  await expect(page).toHaveURL(/\/connections$/);
});

test('[connections] an overlong unknown connection fits the phone error page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 812 });
  const connectionId = 'unknown'.repeat(32);
  const response = await visit(page, `/connections/${connectionId}/namespaces`);
  expect(response?.status()).toBe(404);
  await expect(
    page.getByText(`No connection named "${connectionId}"`),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

test('[connections] the namespaces under Recent namespaces come from the connection, with the remembered one first', async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    {
      name: 'temporal-ui-last-namespace.local',
      value: 'beta',
      url: baseURL ?? '',
    },
  ]);
  await installConnectionsStub(page, {
    local: {
      namespaces: ['alpha', 'beta', 'gamma'],
      extra: attentionStub(calmState()),
    },
    staging: healthy,
  });
  await visit(page, '/connections');
  const list = page.getByRole('region', { name: 'Recent namespaces' });
  const links = list.getByRole('link');
  await expect(links).toHaveCount(3);
  await expect(links.nth(0)).toHaveText(/beta/);
  await expect(links.nth(0)).toHaveAttribute(
    'href',
    '/connections/local/namespaces/beta',
  );
  await expect(links.nth(1)).toHaveText(/alpha/);
  await expect(links.nth(2)).toHaveText(/gamma/);
  await expect(list.getByText('Last used')).toHaveCount(1);
  // A namespace link lands on that namespace's Attention page.
  await links.nth(1).click();
  await expect(page).toHaveURL('/connections/local/namespaces/alpha');
  expect(await context.cookies()).toContainEqual(
    expect.objectContaining({
      name: 'temporal-ui-last-namespace.local',
      value: 'alpha',
    }),
  );
  // The calm Attention page, which the stub answers, offers the way on to every execution.
  await expect(
    page.getByRole('link', { name: 'See every execution' }),
  ).toBeVisible();
});

test('[connections] no namespace name is hard-coded: a second stubbed list shows only its own names', async ({
  page,
}) => {
  const names = async (stubbed: string[]) => {
    await installConnectionsStub(page, {
      local: { namespaces: stubbed },
      staging: healthy,
    });
    await visit(page, '/connections');
    const list = page.getByRole('region', { name: 'Recent namespaces' });
    await expect(list.getByRole('link')).toHaveCount(stubbed.length);
    return list.getByRole('link').allInnerTexts();
  };
  const first = await names(['payments', 'ledger']);
  expect(first.map((text) => text.trim())).toEqual(
    expect.arrayContaining([expect.stringContaining('payments')]),
  );
  await page.unrouteAll();
  const second = await names(['audit']);
  expect(second.join(' ')).toContain('audit');
  // Nothing from the first list, and none of the names a design sample might have carried.
  for (const absent of ['payments', 'ledger', 'orders'])
    await expect(page.getByText(absent, { exact: true })).toHaveCount(0);
});

test('[connections] a profile detail shows paths and never the file behind them', async ({
  page,
}) => {
  await installConnectionsStub(page, { local: healthy, staging: healthy });
  await visit(page, '/connections');
  // Every read has landed, so a late answer cannot re-render the page under the clicks below.
  await expect(profileRow(page, 'local')).toContainText('1.32.2');
  await page.getByText('local: every check passed').click();
  await animationsFinished(
    page.getByRole('region', { name: 'local: every check passed' }),
  );
  await page
    .getByText('Profile local: address, TLS, codec and credential')
    .click();
  for (const term of [
    'Client certificate',
    'Client key',
    'Certificate authority',
    'Credential',
  ])
    await expect(page.getByText(term, { exact: true }).first()).toBeVisible();
  await expect(page.getByText('None', { exact: true }).first()).toBeVisible();
});

test('[connections] long namespace names wrap instead of overflowing the page', async ({
  page,
}) => {
  const long = 'a-very-long-namespace-name-that-keeps-going-' + 'x'.repeat(60);
  await installConnectionsStub(page, {
    local: { namespaces: [long, `${long}-two`, 'short'] },
    staging: healthy,
  });
  await visit(page, '/connections');
  // A server's namespaces are a count, so no name, however long, can widen or wrap its row.
  await expect(profileRow(page, 'local')).toContainText('3 namespaces');
  await expect(profileRow(page, 'local')).not.toContainText('short');
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('[connections] the capability footnote holds to the measure of the section descriptions', async ({
  page,
}) => {
  await installConnectionsStub(page, { local: healthy, staging: healthy });
  await visit(page, '/connections');
  const section = page.getByRole('region', {
    name: 'What this connection can do here',
  });
  const footnote = section.locator('[data-footnote]');
  await expect(footnote).toBeVisible();
  const { characters } = await widthInCharacters(footnote);
  expect(characters).toBeLessThanOrEqual(longestLineInCharacters + 1);
});

test('[connections] the doctor section spaces its lead-in line, its callout and its profile reports evenly', async ({
  page,
}) => {
  // `local` has no stub, so its doctor could not run and its report opens on a callout.
  await installConnectionsStub(page, { staging: healthy });
  await visit(page, '/connections');
  const callout = page
    .getByRole('region', { name: 'Doctor and profiles' })
    .locator('[data-cinder-callout], .cinder-callout')
    .filter({ hasText: 'The doctor could not run its checks' });
  await expect(callout).toBeVisible();
  // The profiles file is in use, so the line about the defaults without one is not drawn.
  await expect(
    page.getByText('Without a profiles file the local defaults apply'),
  ).toHaveCount(0);
  const leadIn = page.getByText('Profiles file', { exact: true });
  const firstReport = page.locator('.reports > *').first();
  const box = async (locator: typeof callout) => {
    const rectangle = await locator.boundingBox();
    if (rectangle === null) throw new Error('not rendered');
    return rectangle;
  };
  // A report that opens by itself animates its height, so the gaps are read once it holds still.
  await expect(async () => {
    const leadBox = await box(leadIn);
    const firstBox = await box(firstReport);
    const calloutBox = await box(callout);
    const nextTrigger = await box(
      page.getByRole('button', {
        name: 'Profile local: address, TLS, codec and credential',
      }),
    );
    // The lead-in (the profiles file and the line about project status) is a whole sub-block step
    // (20px) from the reports, so the path does not read as part of them.
    expect(firstBox.y - (leadBox.y + leadBox.height)).toBeGreaterThanOrEqual(
      16,
    );
    expect(
      nextTrigger.y - (calloutBox.y + calloutBox.height),
    ).toBeGreaterThanOrEqual(12);
  }).toPass();
});

test.describe('[connections] a phone with a touch screen @own-device', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('[connections] stacked rows share the heading edge instead of insetting 16px', async ({
    page,
  }) => {
    // One action is held back, so the exceptions table is on the page as well as the servers.
    await installConnectionsStub(page, {
      local: {
        ...healthy,
        capability: (operation) =>
          operation === 'workflow.reset' ? 'forbidden' : 'available',
      },
      staging: healthy,
    });
    await visit(page, '/connections');
    for (const [heading, table] of [
      ['Servers', 'Servers'],
      ['What this connection can do here', 'Actions: Not authorized'],
    ] as const) {
      if (heading !== 'Servers')
        await page
          .getByRole('button', { name: /^1 action: Not authorized\./ })
          .click();
      const box = await page
        .getByRole('heading', { level: 2, name: heading })
        .boundingBox();
      const first = await page
        .getByRole('table', { name: table })
        .getByRole('rowheader')
        .first()
        .boundingBox();
      expect(box, heading).not.toBeNull();
      expect(first, table).not.toBeNull();
      expect(first?.x, table).toBeCloseTo(box?.x ?? -1, 0);
    }
  });

  test('[connections] each of the thirteen capability kinds renders at 390 on a touch screen', async ({
    page,
  }) => {
    const operations: string[] = [];
    await installConnectionsStub(page, {
      local: {
        ...healthy,
        capability: (operation) => {
          if (!operations.includes(operation)) operations.push(operation);
          return allCapabilityKinds[
            operations.indexOf(operation) % allCapabilityKinds.length
          ] as CapabilityKind;
        },
      },
      staging: healthy,
    });
    await visit(page, '/connections');
    await expectEveryKind(page);
  });
});

test('[connections] every footnote sits the same 12px step under what it follows', async ({
  page,
}) => {
  await installConnectionsStub(page, { local: healthy, staging: healthy });
  await visit(page, '/connections');
  const footnotes = page.locator('[data-footnote]');
  // The capability footnote is the one footnote of the page. The doctor's line about the defaults
  // qualifies the profiles file, so it sits with that line and is not a footnote after a table.
  await expect(footnotes).toHaveCount(1);
  const gaps = await footnotes.evaluateAll((elements) =>
    elements.map((element) => {
      const above = element.previousElementSibling?.getBoundingClientRect();
      return element.getBoundingClientRect().top - (above?.bottom ?? 0);
    }),
  );
  for (const gap of gaps) expect(gap).toBeCloseTo(12, 0);
});
