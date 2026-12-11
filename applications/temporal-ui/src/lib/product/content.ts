// The product information the `/product` pages show. All the copy is here, so the tests can check
// it against the repository: each available capability cites evidence that exists, nothing on the
// roadmap is presented as available, the compatibility claim matches the compatibility document,
// and the pricing states only the owner-approved basis.
//
// Owner approval (SEM-27, 2026-12-11): the audience and the open-source promise as drafted; open
// source only, with no paid offer; roadmap items listed without a hosted or paid framing, a date or
// a price; install steps in place of a signup; and the Sempiternal name for use in this application.
// Before you change the promise, the audience, the roadmap framing or the pricing basis, the owner
// must approve the change and it must be recorded on the issue.

/** Where the repository's documents are read from on GitHub. */
export const repositoryUrl = 'https://github.com/stevekinney/sempiternal';

/** A link to a file in the repository, at a path relative to its root, with an optional heading anchor. */
export function repositoryLink(path: string, anchor?: string): string {
  return `${repositoryUrl}/blob/main/${path}${anchor === undefined ? '' : `#${anchor}`}`;
}

export type Evidence = {
  label: string;
  /** A path in the repository, relative to its root. */
  path: string;
  /** A heading anchor in that file, as GitHub writes it. */
  anchor?: string;
};

export type Capability =
  | {
      id: string;
      title: string;
      summary: string;
      status: 'available';
      /** At least one document that shows the capability works as described. */
      evidence: readonly [Evidence, ...Evidence[]];
    }
  | {
      id: string;
      title: string;
      summary: string;
      status: 'roadmap';
    };

export const productName = 'Sempiternal';

/** The open-source promise, word for word as the owner approved it. */
export const promise =
  'Use Sempiternal’s open-source tools to inspect and operate supported Temporal workflows from the UI, CLI, or MCP.';

/** The first audience, as the owner approved it. */
export const audience =
  'For TypeScript application teams that already run their own Temporal deployment and struggle to diagnose agent or workflow runs.';

/** The self-hosted Temporal Server releases the tools are tested against. Checked against `documentation/compatibility.md`. */
export const compatibility = {
  minimumServer: '1.31.5',
  bundledServer: '1.32.3',
  typescriptSdk: '1.26.0',
  node: '26.13.1',
} as const;

/** The release the install steps use. Checked against `packages/cli/package.json` and the changelog. */
export const release = {
  version: '0.2.3',
  distTag: 'latest',
} as const;

export const capabilities: readonly Capability[] = [
  {
    id: 'shared-operations',
    title: 'One set of operations in the UI, CLI, and MCP',
    summary:
      'This UI, the `sempiternal` CLI, the STDIO MCP server, and the web gateway run the same Temporal operations through the same handlers.',
    status: 'available',
    evidence: [
      {
        label: 'Operator reference',
        path: 'documentation/operator-reference.md',
      },
      {
        label: 'Shared operator commands',
        path: 'cli/README.md',
        anchor: 'shared-operator-commands',
      },
    ],
  },
  {
    id: 'inspect-runs',
    title: 'Inspect exact Workflow Runs',
    summary:
      'Read a Run’s History, result, failure, and built-in Queries, explain what it is waiting on, and capture an incident for later replay.',
    status: 'available',
    evidence: [
      {
        label: 'Explain a Workflow run',
        path: 'cli/README.md',
        anchor: 'explain-a-workflow-run',
      },
      {
        label: 'Native quickstart',
        path: 'documentation/native-quickstart.md',
      },
    ],
  },
  {
    id: 'reviewed-actions',
    title: 'Review destructive and bulk actions before they run',
    summary:
      'Prepare a plan to cancel, terminate, delete, reset, or batch, review it, and apply only the reviewed plan, which is checked again against current state.',
    status: 'available',
    evidence: [
      {
        label: 'Review destructive and bulk actions',
        path: 'cli/README.md',
        anchor: 'review-destructive-and-bulk-actions',
      },
    ],
  },
  {
    id: 'self-hosted-server',
    title: `Self-hosted Temporal Server ${compatibility.minimumServer} or newer`,
    summary: `Tested against Temporal Server ${compatibility.minimumServer} and ${compatibility.bundledServer} with TypeScript SDK ${compatibility.typescriptSdk}. Some operations also need a server flag or a preview feature; the compatibility document lists each one.`,
    status: 'available',
    evidence: [
      {
        label: 'Compatibility',
        path: 'documentation/compatibility.md',
        anchor: 'self-hosted-temporal-server-support',
      },
      {
        label: 'Feature prerequisites',
        path: 'documentation/compatibility.md',
        anchor: 'feature-prerequisites',
      },
    ],
  },
  {
    id: 'local-server',
    title: 'A packaged Temporal Server for local development',
    summary: `\`sempiternal server start\` runs Temporal Server ${compatibility.bundledServer} on loopback with this UI. Packages are published for macOS and Linux on x64 and ARM64; Windows works through WSL 2.`,
    status: 'available',
    evidence: [
      {
        label: 'Start a local server',
        path: 'cli/README.md',
        anchor: 'start-a-local-server',
      },
      {
        label: 'Windows development with WSL 2',
        path: 'documentation/release-notes.md',
        anchor: 'windows-development-with-wsl-2',
      },
    ],
  },
  {
    id: 'open-source',
    title: 'Open source under the MIT license',
    summary:
      'The CLI, MCP server, web gateway, this UI, and the TypeScript packages are free to use, change, and redistribute.',
    status: 'available',
    evidence: [{ label: 'License', path: 'LICENSE' }],
  },
  {
    id: 'connect-existing-deployment',
    title: 'Revocable connections to an existing deployment',
    summary:
      'A tested network and credential path for an existing Temporal deployment, with reconnection and revocation.',
    status: 'roadmap',
  },
  {
    id: 'agent-timeline',
    title: 'Agent timelines and reported model usage',
    summary:
      'See what an agent did, what it is waiting for, and the model usage it reported, on one Run.',
    status: 'roadmap',
  },
  {
    id: 'durable-decisions',
    title: 'Approve human decisions in this UI',
    summary:
      'Review a pending human decision in this UI, see who may approve it, and confirm the outcome against the exact action. Today the native quickstart shows the pattern in code.',
    status: 'roadmap',
  },
];

export const pricing = {
  heading: 'Free and open source',
  summary:
    'Every Sempiternal tool that is available today is free under the MIT license: the CLI, the MCP server, the web gateway, this UI, and the TypeScript packages.',
  /** The approved basis: there is nothing to buy yet. */
  paidOffer:
    'No paid offer is available. There is no subscription, no hosted service, and nothing to buy.',
  roadmapNote:
    'The capabilities on the roadmap are proposals. None has a price or a date, and none is available.',
} as const;

export type ChangelogEntry = {
  version: string;
  /** The day the version was published to npm, as YYYY-MM-DD. */
  published: string;
  /** Whether the version is the stable release under a dist-tag other than `latest`. */
  prerelease: boolean;
  changes: readonly string[];
};

/** Newest first. Each entry summarizes the release notes for its version. */
export const changelog: readonly ChangelogEntry[] = [
  {
    version: release.version,
    published: '2026-12-11',
    prerelease: false,
    changes: [
      'Install the CLI from the `sempiternal` npm package. The command remains `sempiternal` and includes the browser UI and `sempiternal mcp`.',
      '`sempiternal-mcp` and `sempiternal-web` keep their package names. Existing installs can keep using `sempiternal-cli@0.2.2`.',
    ],
  },
  {
    version: '0.2.2',
    published: '2026-12-11',
    prerelease: false,
    changes: [
      'The first stable Sempiternal release. The release workflow published `sempiternal-cli`, `sempiternal-mcp`, `sempiternal-web`, and the four Temporal Server platform packages under the `latest` dist-tag, with npm provenance.',
      'The CLI, STDIO MCP server, web gateway, and this UI share the same Temporal operations.',
      'Reset, destructive, and bulk actions are reviewed as plans before they are applied, and `plan apply` checks current state again.',
      `Works with self-hosted Temporal Server ${compatibility.minimumServer} or newer, within the tested feature matrix. The bundled development server runs ${compatibility.bundledServer} on macOS and Linux, on x64 and ARM64.`,
      'Every package is licensed under MIT.',
    ],
  },
  {
    version: '0.2.2-rc.1',
    published: '2026-12-11',
    prerelease: true,
    changes: [
      'The first release under the Sempiternal name: `sempiternal-cli`, `sempiternal-mcp`, `sempiternal-web`, and four Temporal Server platform packages, published under the `next` dist-tag. The earlier `temporal-mcp` package remains at its existing versions.',
      'The CLI, STDIO MCP server, web gateway, and this UI share the same Temporal operations.',
      'Reset, destructive, and bulk actions are reviewed as plans before they are applied.',
      `Works with self-hosted Temporal Server ${compatibility.minimumServer} or newer, within the tested feature matrix. The bundled development server runs ${compatibility.bundledServer}.`,
      'Every package is licensed under MIT.',
    ],
  },
];

export type InstallStep = { title: string; body: string; command?: string };

export const installSteps: readonly InstallStep[] = [
  {
    title: 'Check your platform',
    body: `macOS or Linux on x64 or ARM64, with Node ${compatibility.node}, the version the release is tested with. On Windows, use a WSL 2 distribution.`,
  },
  {
    title: 'Install Sempiternal',
    body: `Install the exact version, so the CLI and the server package for your platform match. \`${release.version}\` is the stable release under the \`${release.distTag}\` dist-tag.`,
    command: `npm install sempiternal@${release.version} "temporal-server-$(node -p process.platform)-$(node -p process.arch)@${release.version}"`,
  },
  {
    title: 'Start a local server with this UI',
    body: 'The server listens on loopback. Open the address it reports in your browser.',
    command: 'npx sempiternal server start --ui-port 8233',
  },
  {
    title: 'Walk through a real Workflow',
    body: 'The native quickstart runs a TypeScript Workflow, inspects its exact Run, and recovers a pending approval after the Worker is replaced. It then connects the tools to an existing cluster.',
  },
];

export type DocumentationLink = Evidence & { description: string };

export type DocumentationGroup = {
  title: string;
  links: readonly DocumentationLink[];
};

export const documentation: readonly DocumentationGroup[] = [
  {
    title: 'Start',
    links: [
      {
        label: 'Native quickstart',
        path: 'documentation/native-quickstart.md',
        description:
          'Install the tools, run a Workflow on a local server, and connect to an existing cluster.',
      },
      {
        label: 'Start a local server',
        path: 'cli/README.md',
        anchor: 'start-a-local-server',
        description:
          'Run the packaged Temporal Server and this UI on your machine.',
      },
      {
        label: 'Connection profiles and doctor',
        path: 'cli/README.md',
        anchor: 'connection-profiles-and-doctor',
        description: 'Name a connection and check it before you use it.',
      },
    ],
  },
  {
    title: 'Operate',
    links: [
      {
        label: 'Operator reference',
        path: 'documentation/operator-reference.md',
        description: 'Every CLI command and MCP tool, generated from source.',
      },
      {
        label: 'CLI guide',
        path: 'cli/README.md',
        description:
          'Inspect, diagnose, and change Workflows, Task Queues, and Workers.',
      },
      {
        label: 'Trust boundaries',
        path: 'documentation/native-operator-trust-boundaries.md',
        description: 'Who controls what when you run the operator tools.',
      },
    ],
  },
  {
    title: 'Integrate',
    links: [
      {
        label: 'Web integration',
        path: 'documentation/integration.md',
        description:
          'The contracts for serving the operations from your own application.',
      },
      {
        label: 'API reference',
        path: 'documentation/api-reference.md',
        description: 'The TypeScript packages and their exports.',
      },
      {
        label: 'Native Temporal adapter',
        path: 'documentation/native-temporal-adapter.md',
        description:
          'Map your application’s executions and commands to Temporal operations.',
      },
    ],
  },
  {
    title: 'Releases and support',
    links: [
      {
        label: 'Compatibility',
        path: 'documentation/compatibility.md',
        description:
          'Supported Temporal Server releases and the prerequisites of each feature.',
      },
      {
        label: 'Release notes',
        path: 'documentation/release-notes.md',
        description: 'What each release contains and how to verify an install.',
      },
      {
        label: 'Release coverage',
        path: 'documentation/release-coverage.md',
        description: 'The verification behind each supported behavior.',
      },
    ],
  },
];

export type ProductPage = { id: string; label: string; href: string };

/** The product pages, in the order their navigation lists them. Each has a route under `src/routes/product`. */
export const productPages: readonly ProductPage[] = [
  { id: 'overview', label: 'Overview', href: '/product' },
  { id: 'get-started', label: 'Get started', href: '/product/get-started' },
  { id: 'pricing', label: 'Pricing', href: '/product/pricing' },
  { id: 'changelog', label: 'Changelog', href: '/product/changelog' },
  {
    id: 'documentation',
    label: 'Documentation',
    href: '/product/documentation',
  },
];

/** True for an address inside the product pages. */
export function isProductPath(pathname: string): boolean {
  return pathname === '/product' || pathname.startsWith('/product/');
}

/** The product page an address opens, matched exactly so a nested address marks nothing. */
export function currentProductPage(pathname: string): ProductPage | undefined {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/')
      ? pathname.slice(0, -1)
      : pathname;
  return productPages.find((page) => page.href === normalized);
}
