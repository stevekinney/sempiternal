import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import StateGate from '../../src/components/state-gate.svelte';

const shape = { kind: 'grouped' as const, rows: 2 };

function empty(variant?: 'primary' | 'secondary') {
  return {
    title: 'Nothing here',
    description: 'Nothing to show.',
    actions: [
      {
        label: 'See everything',
        href: '/everything',
        ...(variant === undefined ? {} : { variant }),
      },
    ],
  };
}

const buttonClass = (container: Element) =>
  container.querySelector('a')?.className ?? '';

test('the first action of an empty state is primary unless it asks for less', async () => {
  const primary = await render(StateGate, {
    state: 'empty',
    noun: 'things',
    shape,
    empty: empty(),
  });
  expect(buttonClass(primary.container)).toContain('button-variant-primary');
  primary.unmount();

  const secondary = await render(StateGate, {
    state: 'empty',
    noun: 'things',
    shape,
    empty: empty('secondary'),
  });
  expect(buttonClass(secondary.container)).toContain(
    'button-variant-secondary',
  );
  expect(buttonClass(secondary.container)).not.toContain(
    'button-variant-primary',
  );
});

test('a headline placeholder draws a status bar, a value bar and a caption bar inside its block', async () => {
  const screen = await render(StateGate, {
    state: 'loading',
    noun: 'the headline',
    shape: {
      kind: 'blocks' as const,
      blocks: [
        {
          height: [84, 105] as [number, number],
          lines: 3,
          as: 'headline' as const,
        },
      ],
    },
  });
  const block = screen.container.querySelector('.block');
  expect(block?.querySelectorAll('.headline > *')).toHaveLength(3);
  // The block is as tall as the loaded headline: the phone height under 700px, the wide one above.
  const narrow = window.matchMedia('(max-width: 699px)').matches;
  expect(block?.getBoundingClientRect().height).toBe(narrow ? 105 : 84);
});
