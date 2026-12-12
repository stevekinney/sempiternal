import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ProductNavigation from '../../src/lib/product/product-navigation.svelte';
import { productPages, release } from '../../src/lib/product/content.js';
import ChangelogPage from '../../src/routes/product/changelog/+page.svelte';
import DocumentationPage from '../../src/routes/product/documentation/+page.svelte';
import GetStartedPage from '../../src/routes/product/get-started/+page.svelte';
import OverviewPage from '../../src/routes/product/+page.svelte';
import PricingPage from '../../src/routes/product/pricing/+page.svelte';

// SEM-27: each product page renders what it is for, in a real browser.

const heading = (container: HTMLElement) =>
  container.querySelector('h1')?.textContent?.trim();

test('the overview separates available capabilities from roadmap items', async () => {
  const screen = await render(OverviewPage);
  const { container } = screen;
  expect(heading(container)).toBe('Sempiternal');
  expect(container.textContent).toContain(
    'Use Sempiternal’s open-source tools to inspect and operate supported Temporal workflows from the UI, CLI, or MCP.',
  );
  const available = [
    ...container.querySelectorAll('[data-status="available"]'),
  ];
  const roadmap = [...container.querySelectorAll('[data-status="roadmap"]')];
  expect(available.length).toBeGreaterThan(0);
  expect(roadmap.length).toBeGreaterThan(0);
  for (const item of available) {
    expect(item.textContent).toContain('Available');
    expect(item.textContent).not.toContain('Roadmap');
    expect(item.querySelector('a[href^="https://github.com/"]')).not.toBeNull();
  }
  for (const item of roadmap) {
    expect(item.textContent).toContain('Roadmap');
    expect(item.textContent).toContain('Not available.');
    expect(item.querySelector('a')).toBeNull();
  }
  // The roadmap section comes after everything that is available.
  const last = available.at(-1) as Element;
  const first = roadmap[0] as Element;
  expect(
    last.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test('the pricing page says the tools are free and no paid offer is available', async () => {
  const { container } = await render(PricingPage);
  expect(heading(container)).toBe('Pricing');
  expect(
    container.querySelector('[data-pricing="paid-offer"]')?.textContent,
  ).toContain('No paid offer is available.');
  expect(container.textContent).toContain('free under the MIT license');
  expect(container.querySelector('a[href="/product"]')).not.toBeNull();
});

test('the get-started page gives install steps with the exact version and no signup form', async () => {
  const { container } = await render(GetStartedPage);
  expect(heading(container)).toBe('Get started');
  expect(container.textContent).toContain(
    `npm install sempiternal@${release.version}`,
  );
  expect(container.textContent).toContain(
    'npx sempiternal server start --ui-port 8233',
  );
  expect(container.querySelector('form, input')).toBeNull();
  // An identifier in the copy is set in code, with nothing around it inside the element.
  expect(
    [...container.querySelectorAll('p code')].map((code) => code.textContent),
  ).toContain(release.version);
  expect(
    container.querySelector('a[href$="documentation/native-quickstart.md"]'),
  ).not.toBeNull();
});

test('the changelog leads with the stable release', async () => {
  const { container } = await render(ChangelogPage);
  expect(heading(container)).toBe('Changelog');
  expect(container.querySelector('h2')?.textContent?.trim()).toBe(
    release.version,
  );
  expect(container.querySelector('p.meta')?.textContent).not.toContain(
    'Prerelease',
  );
  expect(container.textContent).toContain('Prerelease');
  expect(container.querySelector('time')?.getAttribute('datetime')).toMatch(
    /^\d{4}-\d{2}-\d{2}$/,
  );
});

test('the documentation page links each guide in the repository', async () => {
  const { container } = await render(DocumentationPage);
  expect(heading(container)).toBe('Documentation');
  const links = [...container.querySelectorAll('dt a')].map(
    (link) => (link as HTMLAnchorElement).href,
  );
  expect(links.length).toBeGreaterThan(5);
  for (const href of links)
    expect(href).toMatch(
      /^https:\/\/github\.com\/stevekinney\/sempiternal\/blob\/main\//,
    );
});

test('the product navigation lists every page and marks the current one', async () => {
  const { container } = await render(ProductNavigation, {
    pathname: '/product/pricing',
    placement: 'header',
  });
  const navigation = container.querySelector(
    'nav[aria-label="Sempiternal"]',
  ) as HTMLElement;
  const links = [...navigation.querySelectorAll('a')];
  expect(links.map((link) => link.getAttribute('href'))).toEqual(
    productPages.map((page) => page.href),
  );
  expect(
    links
      .filter((link) => link.getAttribute('aria-current') === 'page')
      .map((link) => link.textContent?.trim()),
  ).toEqual(['Pricing']);
});

test('the footer navigation names Sempiternal, marks nothing current, and keeps links at the 24 px touch minimum', async () => {
  const { container } = await render(ProductNavigation, {
    pathname: '/connections',
    placement: 'footer',
  });
  expect(container.textContent).toContain('Sempiternal');
  const links = [...container.querySelectorAll('a')];
  expect(links).toHaveLength(productPages.length);
  expect(container.querySelector('[aria-current]')).toBeNull();
  for (const link of links)
    expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
});
