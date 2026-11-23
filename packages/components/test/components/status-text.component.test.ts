import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import StatusText from '../../src/components/status-text.svelte';

test('renders a status segment as an inline badge in the middle of a sentence', async () => {
  const screen = await render(StatusText, {
    segments: [
      'The run may already be ',
      { status: 'Terminated' },
      ', so check before you retry.',
    ],
  });
  const text = (
    screen.container?.textContent ??
    document.body.textContent ??
    ''
  ).replace(/\s+/g, ' ');
  expect(text).toContain(
    'The run may already be Terminated, so check before you retry.',
  );
  await expect.element(screen.getByText('Terminated')).toBeVisible();
});

test('plain text that looks like a marker is text, not a badge', async () => {
  const screen = await render(StatusText, {
    segments: ['A literal [[Failed]] stays text'],
  });
  await expect
    .element(screen.getByText('A literal [[Failed]] stays text'))
    .toBeVisible();
});
