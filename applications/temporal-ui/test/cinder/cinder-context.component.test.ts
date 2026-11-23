import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import KitConsumer from './fixtures/kit-consumer.svelte';

test('a Cinder component that uses context renders inside a kit consumer with no console errors', async () => {
  const errors = vi.spyOn(console, 'error');
  const warnings = vi.spyOn(console, 'warn');
  const screen = await render(KitConsumer);
  const link = screen.getByRole('link', { name: 'Connections' });
  await expect.element(link).toBeVisible();
  expect(link.element().getAttribute('href')).toBe('/connections');
  expect(errors).not.toHaveBeenCalled();
  expect(warnings).not.toHaveBeenCalled();
});

test('the root barrel loads the utilities layer, so a utility class computes its documented style', async () => {
  const screen = await render(KitConsumer);
  const style = getComputedStyle(screen.getByTestId('utility').element());
  expect(style.position).toBe('absolute');
  expect(style.width).toBe('1px');
});
