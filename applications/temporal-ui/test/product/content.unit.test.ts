import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import * as content from '../../src/lib/product/content.js';
import {
  audience,
  capabilities,
  changelog,
  compatibility,
  currentProductPage,
  documentation,
  installSteps,
  isProductPath,
  pricing,
  productPages,
  promise,
  release,
  repositoryLink,
  type Evidence,
} from '../../src/lib/product/content.js';

// SEM-27: the product information separates what is available from what is on the roadmap, cites
// evidence for every available capability, states only the owner-approved promise, audience and
// pricing basis, and makes no unsupported uptime or compatibility claim.

const application = join(import.meta.dirname, '../..');
const repository = join(application, '../..');
const read = (path: string) => readFileSync(join(repository, path), 'utf8');

/** The anchor GitHub gives a Markdown heading. */
const anchorOf = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-');

const anchorsIn = (path: string) =>
  new Set(
    read(path)
      .split('\n')
      .filter((line) => /^#{1,6} /.test(line))
      .map((line) => anchorOf(line.replace(/^#+ /, ''))),
  );

function expectResolves(evidence: Evidence): void {
  expect(
    existsSync(join(repository, evidence.path)),
    `${evidence.path} exists`,
  ).toBe(true);
  if (evidence.anchor !== undefined)
    expect(
      anchorsIn(evidence.path).has(evidence.anchor),
      `${evidence.path} has a heading for #${evidence.anchor}`,
    ).toBe(true);
}

/** Every string the product pages show: the content module and the page and component sources. */
function productCopy(): string {
  const sources = [
    join(application, 'src/lib/product'),
    join(application, 'src/routes/product'),
  ].flatMap(function files(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? files(join(directory, entry.name))
        : entry.name.endsWith('.svelte')
          ? [readFileSync(join(directory, entry.name), 'utf8')]
          : [],
    );
  });
  return [JSON.stringify(content), ...sources].join('\n');
}

describe('positioning', () => {
  test('the promise and audience are the owner-approved text, word for word', () => {
    expect(promise).toBe(
      'Use Sempiternal’s open-source tools to inspect and operate supported Temporal workflows from the UI, CLI, or MCP.',
    );
    expect(audience).toBe(
      'For TypeScript application teams that already run their own Temporal deployment and struggle to diagnose agent or workflow runs.',
    );
  });
});

describe('available capabilities and the roadmap', () => {
  const available = capabilities.filter(
    (capability) => capability.status === 'available',
  );
  const roadmap = capabilities.filter(
    (capability) => capability.status === 'roadmap',
  );

  test('both lists have entries and every id is unique', () => {
    expect(available.length).toBeGreaterThan(0);
    expect(roadmap.length).toBeGreaterThan(0);
    const ids = capabilities.map((capability) => capability.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test.each(available)(
    'available capability $id cites evidence that exists in the repository',
    (capability) => {
      expect(capability.status).toBe('available');
      if (capability.status !== 'available') return;
      expect(capability.evidence.length).toBeGreaterThan(0);
      for (const evidence of capability.evidence) expectResolves(evidence);
    },
  );

  test('the proposed paid journey is on the roadmap and cites no evidence', () => {
    for (const id of [
      'connect-existing-deployment',
      'agent-timeline',
      'durable-decisions',
    ]) {
      const capability = capabilities.find((entry) => entry.id === id);
      expect(capability?.status, id).toBe('roadmap');
      expect(capability, id).not.toHaveProperty('evidence');
    }
  });

  test('no capability, available or on the roadmap, is framed as a hosted or paid service', () => {
    for (const capability of capabilities)
      expect(`${capability.title} ${capability.summary}`).not.toMatch(
        /(?<!self-)hosted|managed service|subscription|paid|price/i,
      );
    expect(
      readFileSync(
        join(application, 'src/routes/product/+page.svelte'),
        'utf8',
      ),
    ).not.toMatch(/(?<!self-)hosted/i);
  });
});

describe('claims', () => {
  test('no copy makes an uptime, availability-percentage, or service-level claim', () => {
    const copy = productCopy();
    expect(copy).not.toMatch(/\buptime\b/i);
    expect(copy).not.toMatch(/\bSLA\b|service[- ]level/i);
    expect(copy).not.toMatch(/\b9\d(\.\d+)?\s?%/);
    expect(copy).not.toMatch(
      /guarantee|always on|zero downtime|high availability/i,
    );
  });

  test('no copy makes a blanket compatibility claim', () => {
    const copy = productCopy();
    expect(copy).not.toMatch(
      /fully compatible|compatible with (all|any|every)|any (version of )?Temporal|every Temporal|Temporal Cloud|drop-in replacement/i,
    );
  });

  test('the compatibility claim matches documentation/compatibility.md', () => {
    const document = read('documentation/compatibility.md');
    expect(document).toContain(
      `Temporal Server ${compatibility.minimumServer} is the minimum supported self-hosted release.`,
    );
    expect(document).toContain(
      `The packaged embedded server uses ${compatibility.bundledServer}.`,
    );
    expect(document).toContain(
      `| Temporal TypeScript SDK and protobuf package | ${compatibility.typescriptSdk} |`,
    );
    expect(document).toContain(`| Node.js | ${compatibility.node} |`);
    expect(read('.node-version').trim()).toBe(compatibility.node);
  });
});

describe('pricing explanation', () => {
  test('states the approved basis: free MIT tools and no paid offer', () => {
    expect(pricing.summary).toMatch(/free under the MIT license/);
    expect(pricing.paidOffer).toMatch(/^No paid offer is available\./);
    expect(read('LICENSE')).toMatch(/^MIT License/);
  });

  test('shows no price, currency, or billing period anywhere', () => {
    expect(productCopy()).not.toMatch(
      /[$€£]\s?\d|\bUSD\b|per (month|year|seat|user)|\/mo\b|annual(ly)?\b|free trial/i,
    );
  });
});

describe('changelog', () => {
  // The pages name only a version that is published on npm. The CLI package can be ahead of it,
  // with a release prepared but not yet published, by at most the step from a prerelease to its
  // release: while `0.2.2` was prepared, the pages named the published `0.2.2-rc.1`.
  test('leads with the published release of the version the CLI package holds', () => {
    const cli = JSON.parse(read('packages/cli/package.json')) as {
      version: string;
    };
    expect([cli.version, cli.version.split('-')[0]]).toContain(
      release.version.split('-')[0],
    );
    expect(changelog[0]?.version).toBe(release.version);
    // A stable release is installed from `latest`, a prerelease from `next`.
    expect(release.distTag).toBe(changelog[0]?.prerelease ? 'next' : 'latest');
  });

  test('entries are newest first, dated, and marked as prereleases when they are', () => {
    const dates = changelog.map((entry) => entry.published);
    expect(dates).toEqual([...dates].sort().reverse());
    for (const entry of changelog) {
      expect(entry.published).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.prerelease).toBe(entry.version.includes('-'));
      expect(entry.changes.length).toBeGreaterThan(0);
    }
  });

  test('the release notes describe the same release', () => {
    expect(read('documentation/release-notes.md')).toContain(
      `Sempiternal \`${release.version}\` is the first stable release. The release workflow published all seven packages under the \`${release.distTag}\` dist-tag with npm provenance.`,
    );
  });
});

describe('signup: the install steps', () => {
  test('install the CLI and the platform server at the same exact version', () => {
    const install = installSteps.find((step) =>
      step.command?.startsWith('npm install'),
    );
    expect(install?.command).toBe(
      `npm install sempiternal-cli@${release.version} "temporal-server-$(node -p process.platform)-$(node -p process.arch)@${release.version}"`,
    );
  });

  test('start the server with this UI and collect nothing', () => {
    expect(installSteps.map((step) => step.command)).toContain(
      'npx sempiternal server start --ui-port 8233',
    );
    expect(productCopy()).not.toMatch(/<form|<input|type="email"|newsletter/i);
  });
});

describe('documentation navigation', () => {
  test.each(documentation.flatMap((group) => group.links))(
    'documentation link $label resolves to a file in the repository',
    (link) => {
      expectResolves(link);
      expect(repositoryLink(link.path, link.anchor)).toMatch(
        /^https:\/\/github\.com\/stevekinney\/sempiternal\/blob\/main\//,
      );
    },
  );
});

describe('product pages', () => {
  test.each(productPages)('$label has a route at $href', ({ href }) => {
    expect(
      existsSync(join(application, 'src/routes', href, '+page.svelte')),
    ).toBe(true);
  });

  test('every product route directory is a listed page', () => {
    const directories = readdirSync(join(application, 'src/routes/product'), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `/product/${entry.name}`);
    expect(directories.sort()).toEqual(
      productPages
        .map((page) => page.href)
        .filter((href) => href !== '/product')
        .sort(),
    );
  });

  test('an address is a product page only under /product, and only an exact page is current', () => {
    expect(isProductPath('/product')).toBe(true);
    expect(isProductPath('/product/pricing')).toBe(true);
    expect(isProductPath('/products')).toBe(false);
    expect(isProductPath('/connections')).toBe(false);
    expect(currentProductPage('/product/pricing/')?.id).toBe('pricing');
    expect(currentProductPage('/product')?.id).toBe('overview');
    expect(currentProductPage('/product/pricing/extra')).toBeUndefined();
  });

  test('the route check knows the product pages belong to the application', () => {
    expect(read('tooling/check-ui-routes.ts')).toMatch(
      /applicationOnlyDirectories = \[[^;]*'product'[^;]*\];/,
    );
  });
});
