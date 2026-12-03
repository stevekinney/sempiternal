import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ReviewOpener from '../../src/components/review-opener.svelte';

test('while its review is closed the opener is a plain button that opens it', async () => {
  const onclick = vi.fn();
  const screen = await render(ReviewOpener, {
    label: 'Review delete',
    ariaLabel: 'Review delete of orders',
    onclick,
  });
  const button = screen.getByRole('button', {
    name: 'Review delete of orders',
  });
  await expect.element(button).toBeVisible();
  expect(button.element().hasAttribute('aria-pressed')).toBe(false);
  await button.click();
  expect(onclick).toHaveBeenCalledTimes(1);
});

test('while its review is open the same place reads Under review, pressed and current, and does nothing', async () => {
  const onclick = vi.fn();
  const screen = await render(ReviewOpener, {
    label: 'Review delete',
    ariaLabel: 'Review delete of orders',
    active: true,
    onclick,
  });
  const button = screen.getByRole('button', { name: 'Under review' });
  await expect.element(button).toBeVisible();
  expect(button.element().getAttribute('aria-pressed')).toBe('true');
  expect(button.element().getAttribute('aria-current')).toBe('true');
  expect(
    screen.getByRole('button', { name: /^Review delete/ }).elements(),
  ).toHaveLength(0);
  await button.click();
  expect(onclick).not.toHaveBeenCalled();
});

test('an opener names what is under review in its own words', async () => {
  const screen = await render(ReviewOpener, {
    label: 'Review cancel',
    active: true,
    activeLabel: 'Cancel under review',
    onclick: () => {},
  });
  await expect
    .element(screen.getByRole('button', { name: 'Cancel under review' }))
    .toBeVisible();
});
