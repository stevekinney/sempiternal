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
import {
  longestLineInCharacters,
  widthInCharacters,
} from '../../fixtures/connections/measure.ts';

// The stub profile names two connections, `local` and `staging`. The page is scoped to the first.
const healthy: ConnectionStub = { namespaces: ['default'] };
const profileRow = (page: Page, name: string) =>
  page
    .getByRole('table', { name: 'Servers' })
    .getByRole('row')
    .filter({ hasText: name })
    .first();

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
    title: 'This host sends it only from a reviewed plan',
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
    title: 'The host does not know who is asking',
  },
  forbidden: {
    label: 'Not authorized',
    title: 'You are not allowed to do this here',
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
    title: 'The runtime says this is turned off',
  },
  'runtime-forbidden': {
    label: 'Refused by the runtime',
    title: 'The runtime refuses this caller',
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
  await expect(profileRow(page, 'local')).toContainText('TLS check');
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
  await expect(profileRow(page, 'local')).toContainText(
    'This server answered but does not allow listing them',
  );
  await expect(profileRow(page, 'local')).not.toContainText(
    'Not known until it answers',
  );
  await expect(profileRow(page, 'staging')).not.toContainText(
    'does not allow listing them',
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
  await expect(page.getByText('Doctor did not answer')).toHaveCount(1);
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
  await expect(profileRow(page, 'staging')).toContainText(
    'Reports it is not serving',
  );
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
  await expect(profileRow(page, 'local')).toContainText('None registered');
  await expect(profileRow(page, 'local')).not.toContainText(
    'Not known until it answers',
  );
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
  const row = page
    .getByRole('table', { name: 'What this connection can do here' })
    .getByRole('row')
    .filter({ hasText: 'Set a deployment’s ramp' });
  await expect(row).toContainText('Available, preview');
  await expect(row).toContainText('This host reports it as a preview');
});

test('[connections] a result per proposed call is shown, up to 20, with the caption that nothing was sent', async ({
  page,
}) => {
  const { requests } = await installConnectionsStub(page, {
    local: healthy,
    staging: healthy,
  });
  await visit(page, '/connections');
  const table = page.getByRole('table', {
    name: 'What this connection can do here',
  });
  await expect(table.getByRole('row')).toHaveCount(16);
  await expect(
    page.getByText('Checked 15 of at most 20 proposed calls at'),
  ).toBeVisible();
  await expect(page.getByText('Nothing was sent.')).toBeVisible();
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

test('[connections] the server advertises Schedules when System Info says so, and the caption says that never overrides the host', async ({
  page,
}) => {
  await installConnectionsStub(page, {
    local: { ...healthy, advertised: 'advertised' },
    staging: healthy,
  });
  await visit(page, '/connections');
  const row = page
    .getByRole('table', { name: 'What this connection can do here' })
    .getByRole('row')
    .filter({ hasText: 'Trigger or pause a schedule' });
  await expect(row).toContainText('Advertises Schedules');
  await expect(row).not.toContainText('Does not advertise Schedules');
  await expect(
    page.getByRole('columnheader', { name: 'Temporal 1.32.2 says' }),
  ).toBeVisible();
  await expect(
    page.getByText("it never overrides your access or the host's own evidence"),
  ).toBeVisible();
});

test('[connections] the server does not advertise Schedules when System Info omits it, and the host evidence still decides', async ({
  page,
}) => {
  await installConnectionsStub(page, {
    local: { ...healthy, advertised: 'not-advertised' },
    staging: healthy,
  });
  await visit(page, '/connections');
  const row = page
    .getByRole('table', { name: 'What this connection can do here' })
    .getByRole('row')
    .filter({ hasText: 'Trigger or pause a schedule' });
  await expect(row).toContainText('Does not advertise Schedules');
  await expect(row).toContainText('Available');
  await expect(
    page.getByText("it never overrides your access or the host's own evidence"),
  ).toBeVisible();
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
  const table = page.getByRole('table', {
    name: 'What this connection can do here',
  });
  await expect(table.getByRole('row')).toHaveCount(16);
  expect(allCapabilityKinds).toHaveLength(13);
  for (const kind of allCapabilityKinds) {
    const { label, title } = kindCopy[kind];
    // A stacked row prints each column's name before its value, so a cell's name is not its value
    // alone: match the value's own text, which reads the same in the table and in the stack.
    await expect(
      table.getByText(label, { exact: true }).first(),
      kind,
    ).toBeVisible();
    await expect(
      table.getByText(title, { exact: true }).first(),
      kind,
    ).toBeVisible();
  }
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
  await expect(
    page.getByRole('table', { name: 'What this connection can do here' }),
  ).toBeVisible();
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
  await expect(profileRow(page, 'staging')).toContainText('Connectivity check');
  await expect(profileRow(page, 'staging')).toContainText(
    'Not known until it answers',
  );
  const forStaging = requests.filter(
    (request) => request.context.connectionId === 'staging',
  );
  expect(forStaging.map((request) => request.operation)).toEqual([
    'connection.doctor',
  ]);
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
    local: { namespaces: ['alpha', 'beta', 'gamma'] },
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
  // The namespace page is not built in this milestone, so the link lands on the placeholder.
  await links.nth(1).click();
  await expect(page.locator('[data-route-status="unbuilt"]')).toHaveAttribute(
    'data-route-id',
    'attention',
  );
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
  await expect(profileRow(page, 'local')).toContainText('short');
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
  const footnote = section.getByText(
    /^Checked \d+ of at most 20 proposed calls/,
  );
  await expect(footnote).toBeVisible();
  const { characters } = await widthInCharacters(footnote);
  expect(characters).toBeLessThanOrEqual(longestLineInCharacters + 1);
});

test('[connections] the doctor section spaces its callout, its profile reports and its closing line evenly', async ({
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
  const closing = page.getByText(
    'Without a profiles file the local defaults apply',
  );
  // The last profile's report is the last child of the list of reports, trigger and body together.
  const lastReport = page.locator('.reports > *').last();
  const box = async (locator: typeof callout) => {
    const rectangle = await locator.boundingBox();
    if (rectangle === null) throw new Error('not rendered');
    return rectangle;
  };
  // A report that opens by itself animates its height, so the gaps are read once it holds still.
  await expect(async () => {
    const closingBox = await box(closing);
    const lastBox = await box(lastReport);
    const calloutBox = await box(callout);
    const nextTrigger = await box(
      page.getByRole('button', {
        name: 'Profile local: address, TLS, codec and credential',
      }),
    );
    // The line that closes the section keeps the same 16px the reports keep between themselves.
    expect(closingBox.y - (lastBox.y + lastBox.height)).toBeGreaterThanOrEqual(
      16,
    );
    expect(
      nextTrigger.y - (calloutBox.y + calloutBox.height),
    ).toBeGreaterThanOrEqual(12);
  }).toPass();
});

test.describe('[connections] a phone with a touch screen', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('[connections] stacked rows share the heading edge instead of insetting 16px', async ({
    page,
  }) => {
    await installConnectionsStub(page, { local: healthy, staging: healthy });
    await visit(page, '/connections');
    for (const name of ['Servers', 'What this connection can do here']) {
      const heading = await page
        .getByRole('heading', { level: 2, name })
        .boundingBox();
      const first = await page
        .getByRole('table', { name })
        .getByRole('rowheader')
        .first()
        .boundingBox();
      expect(heading, name).not.toBeNull();
      expect(first, name).not.toBeNull();
      expect(first?.x, name).toBeCloseTo(heading?.x ?? -1, 0);
    }
  });

  test('[connections] the Temporal column label stays on one line in a stacked row', async ({
    page,
  }) => {
    await installConnectionsStub(page, { local: healthy, staging: healthy });
    await visit(page, '/connections');
    const label = page
      .getByRole('table', { name: 'What this connection can do here' })
      .locator('[data-cinder-stack-label^="Temporal"]')
      .first();
    await expect(label).toBeVisible();
    const lines = await label.evaluate((cell) => {
      const style = getComputedStyle(cell);
      return cell.getBoundingClientRect().height / parseFloat(style.lineHeight);
    });
    // A value that is one short line next to a label that wraps would read as two lines.
    expect(lines).toBeLessThan(1.5);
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
    const table = page.getByRole('table', {
      name: 'What this connection can do here',
    });
    await expect(table.getByRole('row')).toHaveCount(16);
    for (const kind of allCapabilityKinds) {
      const { label, title } = kindCopy[kind];
      await expect(
        table.getByText(label, { exact: true }).first(),
        kind,
      ).toBeVisible();
      await expect(
        table.getByText(title, { exact: true }).first(),
        kind,
      ).toBeVisible();
    }
  });
});
