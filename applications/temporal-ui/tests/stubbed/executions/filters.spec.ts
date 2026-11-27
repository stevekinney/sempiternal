import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  attributesHandler,
  orders,
  searchPages,
} from '../../fixtures/executions/stub-data.ts';
import { animationsFinished } from '../../support/animation.ts';
import { hold } from '../../support/hold.ts';
import {
  appliedFilters,
  closeFilterSheet,
  expectQuery,
  open,
  pressAdd,
} from './support.ts';

// The Add filter flow: an attribute, an operator in plain words that suits its type, and a value
// control that follows both. A typed value becomes a clause in the query, so every spec reads the
// query the page asked the server about and the text in the query box.

/** Opens the Add filter popover from the chip that is always last in the row. */
async function openAdd(page: Page): Promise<Locator> {
  await pressAdd(page, 'Add filter');
  const dialog = page.getByRole('dialog', { name: 'Add a filter' });
  await expect(dialog).toBeVisible();
  // A phone's sheet slides in, and a control inside it is not pressed while it moves.
  await animationsFinished(dialog);
  return dialog;
}

async function chooseAttribute(page: Page, dialog: Locator, name: string) {
  await dialog.getByRole('combobox', { name: 'Attribute' }).fill(name);
  await page.getByRole('option', { name: new RegExp(`^${name}\\b`) }).click();
}

const add = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Add filter', exact: true });

const lastQuery = (calls: { criteria: { query: string } }[]) =>
  calls.at(-1)?.criteria.query;

test('[executions] the Add filter flow builds a keyword clause with the operators a keyword has', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(3)], calls as never));
  const dialog = await openAdd(page);
  await chooseAttribute(page, dialog, 'Region');
  await expect(
    dialog.getByLabel('Operator', { exact: true }).locator('option'),
  ).toHaveText([
    'is',
    'is not',
    'is one of',
    'is none of',
    'starts with',
    'is not set',
    'is set',
  ]);
  await dialog
    .getByLabel('Operator', { exact: true })
    .selectOption('STARTS_WITH');
  await dialog.getByRole('textbox', { name: 'Value' }).fill("eu-w'est");
  await add(dialog).click();
  await expect
    .poll(() => lastQuery(calls))
    .toBe("Region STARTS_WITH 'eu-w\\'est'");
  await expectQuery(page, "Region STARTS_WITH 'eu-w\\'est'");
  // The clause is a chip (a line of the Filter sheet on a phone), and the popover is closed.
  await expect(dialog).toBeHidden();
  await expect(
    (await appliedFilters(page)).getByRole('button', {
      name: /^Edit filter Region/,
    }),
  ).toBeVisible();
  await closeFilterSheet(page);
});

test('[executions] the Add filter flow builds a range for a number and joins clauses with AND', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(3)], calls as never));
  let dialog = await openAdd(page);
  await chooseAttribute(page, dialog, 'OrderTotal');
  await dialog.getByLabel('Operator', { exact: true }).selectOption('BETWEEN');
  await dialog.getByRole('spinbutton', { name: 'From' }).fill('100');
  await dialog.getByRole('spinbutton', { name: 'To' }).fill('400.5');
  await add(dialog).click();
  await expect
    .poll(() => lastQuery(calls))
    .toBe('OrderTotal BETWEEN 100 AND 400.5');
  dialog = await openAdd(page);
  await chooseAttribute(page, dialog, 'IsVip');
  await dialog.getByRole('radio', { name: 'True' }).check();
  await add(dialog).click();
  await expect
    .poll(() => lastQuery(calls))
    .toBe('OrderTotal BETWEEN 100 AND 400.5 AND IsVip = true');
});

test('[executions] a boolean has neither value chosen, and Add filter says so under it and takes focus there', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(3)], calls as never));
  const dialog = await openAdd(page);
  await chooseAttribute(page, dialog, 'IsVip');
  await expect(dialog.getByRole('radio', { name: 'True' })).not.toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'False' })).not.toBeChecked();
  // The button is never disabled: pressing it explains what is missing.
  await expect(add(dialog)).toBeEnabled();
  const before = calls.length;
  await add(dialog).click();
  await expect(dialog.getByText('Choose true or false.')).toBeVisible();
  await expect(dialog.getByRole('radio').first()).toBeFocused();
  await page.waitForTimeout(300);
  expect(calls).toHaveLength(before);
});

test('[executions] a value that is missing or does not suit the type is explained under its field, sends nothing and takes focus there', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(3)], calls as never));
  const dialog = await openAdd(page);
  await chooseAttribute(page, dialog, 'HistoryLength');
  const value = dialog.getByRole('spinbutton', { name: 'Value' });
  const before = calls.length;
  // Nothing typed: the button is never disabled, and pressing it says what is missing.
  await expect(add(dialog)).toBeEnabled();
  await add(dialog).click();
  await expect(
    dialog.getByText('Enter a whole number, such as 100.'),
  ).toBeVisible();
  await expect(value).toBeFocused();
  // A range the wrong way round is refused at its first end.
  await dialog.getByLabel('Operator', { exact: true }).selectOption('BETWEEN');
  await dialog.getByRole('spinbutton', { name: 'From' }).fill('9');
  await dialog.getByRole('spinbutton', { name: 'To' }).fill('1');
  await add(dialog).click();
  await expect(
    dialog.getByText('The first number must not be above the second.'),
  ).toBeVisible();
  await expect(dialog.getByRole('spinbutton', { name: 'From' })).toBeFocused();
  await page.waitForTimeout(300);
  expect(calls).toHaveLength(before);
});

test('[executions] a workflow ID is suggested from the rows already read, and a value that is none of them is added as written', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(3)], calls as never));
  await pressAdd(page, 'Workflow ID');
  const dialog = page.getByRole('dialog', {
    name: 'Workflow ID',
  });
  await expect(dialog).toBeVisible();
  const value = dialog.getByRole('combobox', { name: 'Value' });
  await value.click();
  await expect(page.getByRole('option', { name: 'order-2' })).toBeVisible();
  await value.fill('order-9');
  await value.press('Enter');
  await expect.poll(() => lastQuery(calls)).toBe("WorkflowId = 'order-9'");
});

test('[executions] an attribute whose type the server did not report gets only is and is not', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, {
    ...searchPages([orders(3)], calls as never),
    ...attributesHandler({ Legacy: 'unknown' }),
  });
  const dialog = await openAdd(page);
  await chooseAttribute(page, dialog, 'Legacy');
  await expect(
    dialog.getByLabel('Operator', { exact: true }).locator('option'),
  ).toHaveText(['is', 'is not']);
  await expect(
    dialog.getByText(/The server did not report this attribute's type/),
  ).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Value' }).fill('anything at all');
  await add(dialog).click();
  await expect.poll(() => lastQuery(calls)).toBe("Legacy = 'anything at all'");
});

test('[executions] the footer holds exactly two buttons of one size, and no row of the flow aligns to its end', async ({
  page,
}) => {
  await open(page, searchPages([orders(3)]));
  const dialog = await openAdd(page);
  await chooseAttribute(page, dialog, 'OrderTotal');
  const footer = await dialog.evaluate((form) => {
    const buttons = [...form.querySelectorAll('.footer button')];
    const footer = form.querySelector('.footer');
    return {
      names: buttons.map((button) => button.textContent?.trim()),
      heights: buttons.map((button) => button.getBoundingClientRect().height),
      others: footer === null ? -1 : footer.children.length - buttons.length,
      alignedToEnd: [...form.querySelectorAll('*')].filter(
        (element) => getComputedStyle(element).alignItems === 'end',
      ).length,
    };
  });
  expect(footer.names).toEqual(['Cancel', 'Add filter']);
  expect(footer.heights[0]).toBe(footer.heights[1]);
  expect(footer.others).toBe(0);
  expect(footer.alignedToEnd).toBe(0);
});

test('[executions] each attribute in the list is a name in the identifier face with its type after it', async ({
  page,
}) => {
  await open(page, searchPages([orders(3)]));
  const dialog = await openAdd(page);
  await dialog.getByRole('combobox', { name: 'Attribute' }).click();
  const option = page.getByRole('option', { name: 'OrderTotal, double' });
  await expect(option).toBeVisible();
  const faces = await option.evaluate((element) => {
    const name = element.querySelector('.cinder-combobox__option-label');
    const suffix = element.querySelector('.cinder-combobox__option-suffix');
    return {
      name: name === null ? '' : getComputedStyle(name).fontFamily,
      mono: getComputedStyle(document.body).getPropertyValue(
        '--cinder-font-mono',
      ),
      suffix: suffix?.textContent,
    };
  });
  expect(faces.name).toBe(faces.mono.trim());
  expect(faces.suffix).toBe(', double');
  // The two attributes most filters are on are a group of their own, ahead of the rest.
  await expect(page.getByRole('group', { name: 'Common' })).toBeVisible();
});

test('[executions] while the attribute list loads the field says so, and when it fails Try again reads it again', async ({
  page,
}) => {
  const release = hold();
  let reads = 0;
  const answer = attributesHandler()['namespace.search-attributes'];
  if (answer === undefined) throw new Error('No attributes handler');
  await open(page, {
    ...searchPages([orders(3)]),
    'namespace.search-attributes': async (input: unknown) => {
      reads += 1;
      if (reads === 1) {
        await release.released;
        return {
          error: {
            code: 'UNAVAILABLE',
            message: 'The attribute list is not available',
            retry: 'safe-to-retry',
            outcome: 'not-dispatched',
          },
        };
      }
      return answer(input);
    },
  });
  const dialog = await openAdd(page);
  await expect(dialog.getByPlaceholder('Loading attributes')).toBeVisible();
  release.release();
  // The field opens on the failure, which says what happened and how to go on.
  await dialog.getByRole('combobox', { name: 'Attribute' }).click();
  await expect(page.getByText('The attribute list did not load')).toBeVisible();
  await expect(
    page.getByText('Type a query in the box instead.'),
  ).toBeVisible();
  // Nothing is listed under the message, so Cinder's rule under it parts nothing from nothing.
  const rule = await page
    .locator('.cinder-combobox__load-error')
    .evaluate((node) => ({
      border: getComputedStyle(node).borderBlockEndWidth,
      margin: getComputedStyle(node).marginBlockEnd,
    }));
  expect(rule).toEqual({ border: '0px', margin: '0px' });
  await page.getByRole('button', { name: 'Try again' }).click();
  const attribute = dialog.getByRole('combobox', { name: 'Attribute' });
  await expect(attribute).toBeEnabled();
  expect(reads).toBe(2);
  // The list is open again with the attributes in it, where the person pressed Try again.
  await expect(attribute).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('option').first()).toBeVisible();
});
