import { expect, type Page } from '@playwright/test';
import {
  installGatewayStub,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// Where a list's placeholder puts the table and where the loaded list puts it, measured with the
// read held and again once it has answered, for the specs that hold a list placeholder to the loaded
// page (Schedules, Batches and Workers hold theirs the same way).

export type ListMeasure = {
  /** The gate's top (page coordinates) and height. */
  top: number;
  height: number;
  /** The header labels the table draws, left to right, with where each sits. A stacked table's are clipped away. */
  headers: { label: string; left: number }[];
  /** The labels the first stacked row draws, top to bottom, with how far under the row's top each sits. */
  stacked: { label: string; top: number }[];
};

/** The widths every placeholder spec holds: a phone, a tablet, the sidebar's first width, the rail's first width and a desktop. */
export const placeholderViewports = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 900, height: 900 },
  { width: 1101, height: 900 },
  { width: 1280, height: 800 },
] as const;

export async function measureListPlaceholder(
  page: Page,
  options: {
    path: string;
    /** The read that fills the list, which is held until the placeholder is measured. */
    held: string;
    handlers: StubHandlers;
    viewport: { width: number; height: number };
    /** What only the loaded list has: its own table, by name. */
    loaded: (page: Page) => Promise<void>;
  },
): Promise<{ loading: ListMeasure; loaded: ListMeasure }> {
  await page.setViewportSize(options.viewport);
  let release: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => (release = resolve));
  const answer = options.handlers[options.held];
  if (answer === undefined) throw new Error(`No ${options.held} handler`);
  await installGatewayStub(page, {
    ...options.handlers,
    [options.held]: async (input) => {
      await wait;
      return answer(input);
    },
  });
  await visit(page, options.path);
  await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  const measure = () =>
    page.evaluate((): ListMeasure => {
      const gate = document.querySelector('[data-state-gate]');
      const rectangle = gate?.getBoundingClientRect();
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      };
      // The placeholder may draw a table twice, one of them hidden for the width.
      const table =
        [...(gate?.querySelectorAll('.cinder-table') ?? [])].find(
          (candidate) => candidate.getClientRects().length > 0,
        ) ?? null;
      const firstRow = table?.querySelector(
        '.cinder-table__body .cinder-table__row',
      );
      const rowTop = firstRow?.getBoundingClientRect().top ?? Number.NaN;
      return {
        top: (rectangle?.top ?? Number.NaN) + scrollY,
        height: rectangle?.height ?? Number.NaN,
        headers: [
          ...(table?.querySelectorAll(
            '.cinder-table__header .cinder-table__header-cell',
          ) ?? []),
        ]
          .filter(visible)
          .map((cell) => ({
            label: (cell.textContent ?? '').trim(),
            left: Math.round(cell.getBoundingClientRect().left),
          })),
        stacked: [
          ...(firstRow?.querySelectorAll('[data-cinder-stack-label]') ?? []),
        ]
          .filter(visible)
          .map((cell) => ({
            label: cell.getAttribute('data-cinder-stack-label') ?? '',
            top: Math.round(cell.getBoundingClientRect().top - rowTop),
          })),
      };
    });
  const loading = await measure();
  release();
  await options.loaded(page);
  return { loading, loaded: await measure() };
}

/** The assertions every list placeholder is held to against its loaded list. */
export function expectListHeld(
  held: { loading: ListMeasure; loaded: ListMeasure },
  tolerance = 2,
): void {
  const { loading, loaded } = held;
  expect(loading.headers.map((header) => header.label)).toEqual(
    loaded.headers.map((header) => header.label),
  );
  loaded.headers.forEach((header, index) =>
    expect(
      Math.abs(header.left - loading.headers[index]!.left),
      `${header.label} sits at x=${loading.headers[index]!.left} loading and ${header.left} loaded`,
    ).toBeLessThanOrEqual(tolerance),
  );
  expect(loading.stacked.map((cell) => cell.label)).toEqual(
    loaded.stacked.map((cell) => cell.label),
  );
  loaded.stacked.forEach((cell, index) =>
    expect(
      Math.abs(cell.top - loading.stacked[index]!.top),
      `${cell.label} sits ${loading.stacked[index]!.top}px into its row loading and ${cell.top}px loaded`,
    ).toBeLessThanOrEqual(tolerance),
  );
  expect(
    Math.abs(loading.top - loaded.top),
    `the list starts ${loading.top} loading and ${loaded.top} loaded`,
  ).toBeLessThanOrEqual(tolerance);
  expect(
    Math.abs(loading.height - loaded.height),
    `the list is ${loading.height}px loading and ${loaded.height}px loaded`,
  ).toBeLessThanOrEqual(tolerance);
}
