import { expect, test, type Page } from '@playwright/test';
import {
  journalHandlers,
  journalPath,
  seedTabCommands,
  tabCommands,
  unconfirmedWorkflowId,
  type JournalStubOptions,
} from '../../fixtures/command-journal/journal-stubs.ts';
import { executionsReadHandlers } from '../../fixtures/executions/stub-data.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { hold } from '../../support/hold.ts';
import { visit } from '../../support/navigation.ts';
import {
  longestLineInCharacters,
  widthInCharacters,
} from '../../fixtures/connections/measure.ts';

async function open(
  page: Page,
  options: JournalStubOptions = {},
  commands: readonly unknown[] = tabCommands,
) {
  const stub = await installGatewayStub(page, {
    ...executionsReadHandlers(),
    ...journalHandlers(options),
  });
  await seedTabCommands(page, commands);
  await visit(page, journalPath);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Command journal' }),
  ).toBeVisible();
  return stub;
}

const entries = (page: Page) => page.locator('[data-journal-entry]');
// The title and time belong to the timeline row around the entry, so match the row.
const entryTitled = (page: Page, title: string) =>
  page
    .getByRole('listitem')
    .filter({ has: page.locator('[data-journal-entry]'), hasText: title });

test('[command-journal] the All, Not yet observed and Rejected filters each change the row set', async ({
  page,
}) => {
  await open(page);
  await expect(entries(page)).toHaveCount(8);
  await page.getByRole('radio', { name: 'Not yet observed' }).check();
  await expect(entries(page)).toHaveCount(6);
  await expect(page.locator('[data-journal-state="Rejected"]')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Rejected' }).check();
  await expect(entries(page)).toHaveCount(1);
  await expect(entryTitled(page, 'amend(15)')).toHaveCount(1);
  await page.getByRole('radio', { name: 'All' }).check();
  await expect(entries(page)).toHaveCount(8);
});

test('[command-journal] an unconfirmed start without a run ID shows Unresolved: no run ID and an Executions link', async ({
  page,
}) => {
  const stub = await open(page);
  const entry = entryTitled(page, `Start ${unconfirmedWorkflowId}`);
  await expect(entry).toContainText('Unconfirmed');
  // Reading the journal never asks Temporal about an entry until the person chooses to.
  expect(stub.requests.map((request) => request.operation)).not.toContain(
    'receipt.reconcile',
  );
  await entry
    .getByRole('button', { name: /Check what Temporal shows/ })
    .click();
  await expect(entry.getByText('Unresolved: no run ID')).toBeVisible();
  const link = entry.getByRole('link', { name: 'Search order-ord-064' });
  await expect(link).toHaveAttribute(
    'href',
    /\/namespaces\/default\/executions\?query=WorkflowId%20%3D%20'order-ord-064'$/,
  );
  await link.click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Executions' }),
  ).toBeVisible();
  await expect(page).toHaveURL(/query=WorkflowId/);
});

test('[command-journal] an unknown outcome offers reconcile before retry and no retry control', async ({
  page,
}) => {
  const stub = await open(page);
  const entry = entryTitled(page, 'Terminate order-mwocumce-ord-047');
  await expect(entry).toContainText('Unknown');
  await expect(entry).toContainText(
    'Check what Temporal shows before retrying',
  );
  await expect(page.getByRole('button', { name: /retry/i })).toHaveCount(0);
  await entry
    .getByRole('button', { name: /Check what Temporal shows/ })
    .click();
  await expect(entry.getByText('Temporal shows the run closed')).toBeVisible();
  await expect(page.getByRole('button', { name: /retry/i })).toHaveCount(0);
  // Only receipt.reconcile was sent for it. The terminate itself was never dispatched again.
  expect(stub.requests.map((request) => request.operation)).not.toContain(
    'workflow.terminate',
  );
});

test('[command-journal] a rejected update has no host receipt and no event to find', async ({
  page,
}) => {
  await open(page);
  const entry = entryTitled(page, 'amend(15)');
  await expect(entry).toContainText('Rejected');
  await expect(entry).toContainText('Local receipt: no receipt');
  await expect(entry).toContainText('None');
  await expect(entry).not.toContainText('Input digest');
  await entry
    .getByRole('button', { name: /Check what Temporal shows/ })
    .click();
  await expect(entry.getByText('Unresolved: not found')).toBeVisible();
  await expect(entry).toContainText('rejection by the validator');
});

test('[command-journal] a reconcile result is what Temporal shows now and does not prove that this request caused it', async ({
  page,
}) => {
  await open(page);
  const entry = entryTitled(page, 'Start batch terminate-stuck-approvals');
  await entry
    .getByRole('button', { name: /Check what Temporal shows/ })
    .click();
  await expect(
    entry.getByText('Temporal shows the batch running'),
  ).toBeVisible();
  await expect(entry).toContainText('41 of 60 handled, 1 failed');
  // The caveat is said once, in the page intro, and not under every result.
  await expect(
    page.getByText('not proof that the command caused it'),
  ).toHaveCount(1);
  await expect(entry).not.toContainText('does not prove');
  await expect(
    entry.getByRole('link', { name: 'Open the batch' }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/batches/terminate-stuck-approvals',
  );
});

test('[command-journal] a host without a receipt store shows the Callout and offers no inspect control', async ({
  page,
}) => {
  const stub = await open(page, { installed: false });
  await expect(
    page.getByText('Receipts are not configured here'),
  ).toBeVisible();
  await expect(page.getByText('--receipt-directory PATH')).toBeVisible();
  const entry = entryTitled(page, 'Update amend(9)');
  await expect(
    entry.getByRole('button', { name: /Inspect the local receipt/ }),
  ).toHaveCount(0);
  await expect(
    entry.getByRole('button', { name: /Check what Temporal shows/ }),
  ).toBeVisible();
  await expect(entry).toContainText('Kept by this app');
  // Start receipts cannot be read, so only this tab's commands are shown.
  await expect(entries(page)).toHaveCount(tabCommands.length);
  expect(stub.requests.map((request) => request.operation)).not.toContain(
    'receipt.list',
  );
});

test('[command-journal] an update and a batch start show their write identity and inspect the local receipt', async ({
  page,
}) => {
  await open(page);
  const entry = entryTitled(page, 'Update amend(9)');
  await expect(entry).toContainText('Update ID');
  await expect(entry).toContainText('amend-9');
  // The host's receipt is read when the entry shows, so its state is there before any click.
  await expect(entry).toContainText('Local receipt: accepted');
  await expect(entry).toContainText('Accepted, ');
  // The digest note is said once, in the page's intro, and no entry repeats it.
  await expect(entry).not.toContainText('Input digest');
  await expect(page.getByText('input digest with each receipt')).toHaveCount(1);
  await expect(entry).not.toContainText(
    'the host’s own record, not Temporal’s',
  );
  await entry
    .getByRole('button', { name: /Inspect the local receipt/ })
    .click();
  await expect(entry).toContainText('the host’s own record, not Temporal’s');
  await entry
    .getByRole('button', { name: /Check what Temporal shows/ })
    .click();
  await expect(
    entry.getByText('Temporal shows the update accepted'),
  ).toBeVisible();
  const batch = entryTitled(page, 'Start batch terminate-stuck-approvals');
  await expect(batch).toContainText('Job ID');
});

test('[command-journal] a start receipt from the host shows its run and links it', async ({
  page,
}) => {
  await open(page);
  const entry = entryTitled(page, 'Start order-ord-063');
  await expect(entry).toContainText('Accepted');
  await expect(entry).toContainText('Local receipt, run recorded');
  await expect(entry).toContainText('Time not recorded');
  await expect(
    entry.getByRole('link', { name: /order-ord-063/ }),
  ).toHaveAttribute(
    'href',
    /\/workflows\/order-ord-063\/runs\/01a1f6d2-91ab-4c4e-8d20-5b7e13f9c0a2$/,
  );
});

test('[command-journal] receipts are read for every registered namespace and a failure names its namespace', async ({
  page,
}) => {
  const stub = await open(
    page,
    {
      namespaces: ['default', 'orders'],
      list: (input) => {
        const { namespace } = input as { namespace: string };
        return namespace === 'orders'
          ? {
              error: {
                code: 'FORBIDDEN',
                message: 'This receipt store belongs to another principal.',
                retry: 'do-not-retry',
                outcome: 'not-dispatched',
              },
            }
          : { data: { receipts: [] } };
      },
    },
    [],
  );
  await expect(
    page.getByText('Receipts for orders could not be read'),
  ).toBeVisible();
  const namespaces = stub.requests
    .filter((request) => request.operation === 'receipt.list')
    .map((request) => (request.input as { namespace: string }).namespace);
  expect(namespaces).toEqual(['default', 'orders']);
  // Receipts may exist that could not be read, so an empty list is not 'No commands yet'.
  await expect(page.getByText('No commands from this tab')).toBeVisible();
  await expect(page.getByText('No commands yet')).toHaveCount(0);
  await expect(page.getByText('(FORBIDDEN)')).toHaveCount(0);
});

test('[command-journal] a namespace listing the host refuses says receipts could not be read and does not claim there are no commands', async ({
  page,
}) => {
  await open(
    page,
    {
      namespaceList: () => ({
        error: {
          code: 'FORBIDDEN',
          message: 'This caller may not list namespaces.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    },
    [],
  );
  await expect(page.getByText('Receipts could not be read')).toBeVisible();
  await expect(
    page.getByText('This caller may not list namespaces.'),
  ).toBeVisible();
  await expect(page.getByText('(FORBIDDEN)')).toHaveCount(0);
  await expect(page.getByText('No commands from this tab')).toBeVisible();
  await expect(page.getByText('No commands yet')).toHaveCount(0);
});

test('[command-journal] commands sent to another connection are not shown', async ({
  page,
}) => {
  await open(page, {}, [{ ...tabCommands[2], connectionId: 'staging' }]);
  await expect(page.getByText('Signal approve to order-ord-061')).toHaveCount(
    0,
  );
});

test('[command-journal] entries read as the design words them, and a rejection quote has one full stop', async ({
  page,
}) => {
  await open(page);
  const rejected = entryTitled(page, 'amend(15)');
  await expect(rejected).toContainText(
    'Rejected by the workflow\'s validator: "amount exceeds limit". A rejected write leaves no receipt and no event; only this app records it.',
  );
  await expect(rejected).not.toContainText('limit."."');
  await expect(rejected).not.toContainText('limit.".');
  await expect(entryTitled(page, 'Update amend(9)')).toContainText(
    'Accepted by the workflow.',
  );
  await expect(entryTitled(page, 'Signal approve')).toContainText(
    "Accepted. Waiting to see the signal in the run's history.",
  );
  await expect(entryTitled(page, 'Terminate order')).toContainText(
    'Outcome unknown: the request timed out. Check what Temporal shows before retrying; the run may already be Terminated.',
  );
});

test('[command-journal] an unknown batch stop shows its prepared receipt and reconciles to the batch', async ({
  page,
}) => {
  await open(page);
  const entry = entryTitled(page, 'Stop batch signal-reprice');
  await expect(entry).toContainText('Unknown');
  await expect(entry).toContainText('Local receipt: prepared');
  await expect(entry).toContainText('Job ID');
  await entry
    .getByRole('button', { name: /Check what Temporal shows/ })
    .click();
  await expect(
    entry.getByText('Temporal shows the batch completed'),
  ).toBeVisible();
  await expect(entry).toContainText(
    'Batch signal-reprice is completed: 1,204 of 1,204 handled. It had already finished before the stop was journaled, so the stop may have had nothing to do.',
  );
  await expect(page.getByRole('button', { name: /retry/i })).toHaveCount(0);
});

test('[command-journal] the observation of an update leads to the run it was sent to', async ({
  page,
}) => {
  await open(page);
  const entry = entryTitled(page, 'Update amend(9)');
  await entry
    .getByRole('button', { name: /Check what Temporal shows/ })
    .click();
  await expect(
    entry.getByText('Temporal shows the update accepted'),
  ).toBeVisible();
  await expect(
    entry.getByRole('link', { name: 'Open the run' }),
  ).toHaveAttribute(
    'href',
    /\/connections\/local\/namespaces\/default\/workflows\/contract-mwocu55m/,
  );
});

const checkButtons = (page: Page) =>
  page.getByRole('button', { name: /^Check what Temporal shows for / });

test('[command-journal] the entry title is the loudest line of its entry', async ({
  page,
}) => {
  await open(page);
  await expect(entries(page)).toHaveCount(8);
  const sizes = await page.evaluate(() =>
    [...document.querySelectorAll('li:has([data-journal-entry])')].map(
      (item) => {
        const title = item.querySelector('.cinder-timeline-item__title');
        const size = (element: Element) =>
          parseFloat(getComputedStyle(element).fontSize);
        const weight = (element: Element) =>
          parseInt(getComputedStyle(element).fontWeight, 10);
        const others: number[] = [];
        for (const element of item.querySelectorAll('*')) {
          if (title?.contains(element) || element === title) continue;
          const direct = [...element.childNodes].some(
            (node) =>
              node.nodeType === Node.TEXT_NODE &&
              (node.textContent ?? '').trim() !== '',
          );
          if (direct) others.push(size(element));
        }
        return {
          title: title?.textContent ?? '',
          titleSize: title === null ? 0 : size(title),
          titleWeight: title === null ? 0 : weight(title),
          largestOther: Math.max(...others),
        };
      },
    ),
  );
  expect(sizes).toHaveLength(8);
  for (const entry of sizes) {
    expect(entry.titleSize, entry.title).toBeGreaterThan(entry.largestOther);
    expect(entry.titleWeight, entry.title).toBeGreaterThanOrEqual(600);
  }
});

test('[command-journal] the intro holds to the measure of the section descriptions', async ({
  page,
}) => {
  await open(page);
  const intro = page.getByText(/^A receipt backs Workflow starts/);
  await expect(intro).toBeVisible();
  const { characters } = await widthInCharacters(intro);
  expect(characters).toBeLessThanOrEqual(longestLineInCharacters + 1);
});

test('[command-journal] the page says only this app keeps a command once, in the intro', async ({
  page,
}) => {
  await open(page);
  await expect(page.getByText('kept only by this app')).toHaveCount(1);
  await expect(page.getByText(/only this app remembers/i)).toHaveCount(0);
});

test('[command-journal] a rejected entry has a neutral dot, not the colour of the Rejected badge', async ({
  page,
}) => {
  await open(page);
  await expect(entries(page)).toHaveCount(8);
  const colours = await page.evaluate(() => {
    const border = (item: Element | null) => {
      const marker = item?.querySelector('.cinder-timeline-item__marker');
      return marker === null || marker === undefined
        ? ''
        : getComputedStyle(marker).borderTopColor;
    };
    const resolve = (token: string) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${token})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    const entries = [
      ...document.querySelectorAll('li:has([data-journal-entry])'),
    ];
    const stateOf = (item: Element) =>
      item
        .querySelector('[data-journal-entry]')
        ?.getAttribute('data-journal-state');
    return {
      rejected: border(
        entries.find((item) => stateOf(item) === 'Rejected') ?? null,
      ),
      unknown: border(
        entries.find((item) => stateOf(item) === 'Unknown') ?? null,
      ),
      danger: resolve('--cinder-status-danger-text'),
      neutral: resolve('--cinder-border-contrast'),
    };
  });
  expect(colours.rejected).not.toBe('');
  expect(colours.rejected).not.toBe(colours.danger);
  expect(colours.rejected).toBe(colours.neutral);
  // The other dots keep their tone.
  expect(colours.unknown).not.toBe(colours.neutral);
});

test('[command-journal] checking every entry shows an observation under each entry that can be checked', async ({
  page,
}) => {
  await open(page);
  await expect(entries(page)).toHaveCount(8);
  await expect(checkButtons(page)).toHaveCount(7);
  for (let remaining = 7; remaining > 0; remaining -= 1)
    await checkButtons(page).first().click();
  await expect(checkButtons(page)).toHaveCount(0);
  const callouts = page.locator('[data-journal-entry] .cinder-callout');
  await expect(callouts).toHaveCount(7);
  for (const title of [
    'Temporal shows the batch running',
    'Temporal shows the update accepted',
    'Temporal shows the run closed',
    'Temporal shows the run open',
    'Unresolved: no run ID',
    'Unresolved: not found',
    'Temporal shows the batch completed',
  ])
    await expect(page.getByText(title), title).toHaveCount(1);
  // A signal has no receipt, so there is nothing to check; its badge says who keeps it, once.
  await expect(entryTitled(page, 'Signal approve')).toContainText(
    'Kept by this app',
  );
  await expect(entryTitled(page, 'Signal approve')).not.toContainText(
    'No receipt covers',
  );
});

test('[command-journal] every entry puts its time and title in the same arrangement at 1280', async ({
  page,
}) => {
  await open(page);
  await expect(entries(page)).toHaveCount(8);
  const arrangements = await timeArrangements(page);
  expect(arrangements).toHaveLength(8);
  expect(new Set(arrangements.map((entry) => entry.arrangement)).size).toBe(1);
});

async function timeArrangements(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('li:has([data-journal-entry])')].map(
      (item) => {
        const time = item.querySelector('.cinder-timeline-item__time');
        const title = item.querySelector('.cinder-timeline-item__title');
        const t = time?.getBoundingClientRect();
        const h = title?.getBoundingClientRect();
        return {
          title: title?.textContent ?? '',
          arrangement:
            t === undefined || h === undefined
              ? 'missing'
              : h.top >= t.bottom - 1
                ? 'time above title'
                : 'time beside title',
        };
      },
    ),
  );
}

test.describe('[command-journal] a phone with a touch screen @own-device', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('[command-journal] every entry puts its time and title in the same arrangement at 390', async ({
    page,
  }) => {
    await open(page);
    await expect(entries(page)).toHaveCount(8);
    const arrangements = await timeArrangements(page);
    expect(arrangements).toHaveLength(8);
    expect(new Set(arrangements.map((entry) => entry.arrangement)).size).toBe(
      1,
    );
  });

  test('[command-journal] the time sits beside the title on one line at 390', async ({
    page,
  }) => {
    await open(page);
    await expect(entries(page)).toHaveCount(8);
    const times = await page.evaluate(() =>
      [...document.querySelectorAll('.cinder-timeline-item__time')].map(
        (time) => ({
          height: time.getBoundingClientRect().height,
          line: parseFloat(getComputedStyle(time).lineHeight),
        }),
      ),
    );
    expect(times.length).toBeGreaterThan(0);
    for (const { height, line } of times)
      expect(height, 'a time that wraps is taller than one line').toBeLessThan(
        line * 1.5,
      );
  });

  test('[command-journal] Inspect, Check and Show reach the 24px touch minimum on a touch screen', async ({
    page,
  }) => {
    await open(page);
    const controls = [
      page
        .getByRole('button', { name: /^Inspect the local receipt for / })
        .first(),
      checkButtons(page).first(),
      page.getByRole('radio', { name: 'Not yet observed' }),
    ];
    for (const control of controls) {
      await control.scrollIntoViewIfNeeded();
      const reach = await control.evaluate((element) => {
        const rectangle = element.getBoundingClientRect();
        const x = rectangle.left + rectangle.width / 2;
        const y = rectangle.top + rectangle.height / 2;
        const hits = (offset: number) => {
          const found = document.elementFromPoint(x, y + offset);
          return found !== null && element.contains(found);
        };
        // The painted face and the hit region the control draws around it, in px above and below.
        let above = 0;
        let below = 0;
        while (hits(-(above + 1)) && above < 60) above += 1;
        while (hits(below + 1) && below < 60) below += 1;
        return { painted: rectangle.height, hit: above + below + 1 };
      });
      expect(reach.hit, await control.innerText()).toBeGreaterThanOrEqual(24);
      expect(reach.painted, await control.innerText()).toBeGreaterThanOrEqual(
        24,
      );
    }
  });
});

// How long the journal takes to appear must not grow with the number of namespaces: each read of a
// receipt store walks every file in it, so reading the namespaces one after another multiplied the
// wait. Each namespace's first read holds until all of them have arrived, so a page that asks one
// after the other never gets its answer.
test('[command-journal] the receipts of every namespace are asked for together, not one after another', async ({
  page,
}) => {
  const bothAsked = hold();
  let asked = 0;
  await open(
    page,
    {
      namespaces: ['default', 'orders', 'billing'],
      list: async () => {
        asked += 1;
        if (asked === 3) bothAsked.release();
        await bothAsked.released;
        return { data: { receipts: [] } };
      },
    },
    [],
  );
  await expect(page.getByText('No commands yet')).toBeVisible();
  expect(asked).toBe(3);
});
