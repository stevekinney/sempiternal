import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LinkOrText from './fixtures/link-or-text.svelte';

test('renders a link when the host link builder returns a string', async () => {
  const screen = await render(LinkOrText, {
    links: { connections: () => '/connections' },
  });
  const subject = screen.getByTestId('subject').element();
  expect(subject.tagName).toBe('A');
  expect(subject.getAttribute('href')).toBe('/connections');
});

test('renders text when the host has no link builder for the page', async () => {
  const screen = await render(LinkOrText, { links: {} });
  expect(screen.getByTestId('subject').element().tagName).toBe('SPAN');
});

test('renders text when the host link builder returns undefined', async () => {
  const screen = await render(LinkOrText, {
    links: { connections: () => undefined },
  });
  expect(screen.getByTestId('subject').element().tagName).toBe('SPAN');
});
