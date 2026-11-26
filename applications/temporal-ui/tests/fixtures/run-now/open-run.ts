// Opens a run in the stubbed application the way every run spec does: the handlers installed, the
// page visited, and the run's title on screen, so a spec starts from a page that has read the run.

import { expect, type Page } from '@playwright/test';
import {
  installGatewayStub,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  runHandlers,
  runPath,
  type RunScenario,
  type RunStub,
} from './run-stubs.ts';

export async function openRun(
  page: Page,
  scenario: RunScenario,
  options: {
    path?: string;
    handlers?: StubHandlers;
    /** Leave the run's title unchecked, for a run that cannot be read. */
    unread?: boolean;
  } = {},
): Promise<{
  stub: RunStub;
  requests: { operation: string; input: unknown }[];
}> {
  const stub = runHandlers(scenario);
  const installed = await installGatewayStub(page, {
    ...stub.handlers,
    ...options.handlers,
  });
  await visit(page, options.path ?? runPath());
  if (options.unread !== true)
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: scenario.workflowType ?? 'order',
      }),
    ).toBeVisible();
  return {
    stub,
    requests: installed.requests.map((request) => ({
      operation: request.operation,
      input: request.input,
    })),
  };
}

/** The operations a page asked the gateway for, in order, read live from the stub. */
export function asked(stub: RunStub, operation: string) {
  return stub.calls.filter((call) => call.operation === operation);
}

/** The font family a heading, link or value computes to, and the family `--cinder-font-mono` names. */
export async function fontFamilies(
  page: Page,
  selector: string,
): Promise<{ family: string; monospace: string }> {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => ({
      family: getComputedStyle(element).fontFamily,
      monospace: getComputedStyle(document.documentElement)
        .getPropertyValue('--cinder-font-mono')
        .trim(),
    }));
}

/** WCAG contrast of an element's text on its own background, both resolved to sRGB by a canvas. */
export async function contrastOf(
  page: Page,
  selector: string,
): Promise<number> {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const resolve = (color: string) => {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (context === null) throw new Error('no canvas');
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [red = 0, green = 0, blue = 0, alpha = 255] =
          context.getImageData(0, 0, 1, 1).data;
        return { red, green, blue, alpha: alpha / 255 };
      };
      const style = getComputedStyle(element);
      const foreground = resolve(style.color);
      let background = resolve(style.backgroundColor);
      // A transparent background shows what is behind it, so the walk goes up to the first one that paints.
      for (
        let node = element.parentElement;
        background.alpha < 1 && node;
        node = node.parentElement
      ) {
        const behind = resolve(getComputedStyle(node).backgroundColor);
        // `background` is laid over `behind`.
        const over = background.alpha;
        background = {
          red: background.red * over + behind.red * (1 - over),
          green: background.green * over + behind.green * (1 - over),
          blue: background.blue * over + behind.blue * (1 - over),
          alpha: over + behind.alpha * (1 - over),
        };
      }
      const luminance = ({
        red,
        green,
        blue,
      }: {
        red: number;
        green: number;
        blue: number;
      }) => {
        const channel = (value: number) => {
          const scaled = value / 255;
          return scaled <= 0.03928
            ? scaled / 12.92
            : ((scaled + 0.055) / 1.055) ** 2.4;
        };
        return (
          0.2126 * channel(red) +
          0.7152 * channel(green) +
          0.0722 * channel(blue)
        );
      };
      const [lighter, darker] = [
        luminance(foreground),
        luminance(background),
      ].sort((a, b) => b - a) as [number, number];
      return (lighter + 0.05) / (darker + 0.05);
    });
}
