import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// A route cannot be measured for touch targets without being measured for its rhythm: the helper
// that defines the first calls the second, and no spec calls the second on its own. A route that
// registers through `defineTouchTargetChecks` directly (clusters, Nexus endpoints, the standalone
// pages) therefore gets every rule, not only the routes that go through `defineVisualChecks`.
const testsRoot = fileURLToPath(new URL('../..', import.meta.url));
const sources = (directory: string): string[] =>
  readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory()
      ? sources(path)
      : path.endsWith('.ts')
        ? [path]
        : [];
  });

test('[harness] every route that is measured for touch is measured for its page rhythm', () => {
  const touch = readFileSync(
    join(testsRoot, 'support', 'touch-targets.ts'),
    'utf8',
  );
  expect(touch).toMatch(
    /definePageRhythmChecks\(\{ routeId, path, fixture, ready \}\)/,
  );
  const direct = sources(testsRoot)
    .filter((path) => !path.includes(`${join('support', 'page-rhythm.ts')}`))
    .filter((path) => !path.includes(join('support', 'touch-targets.ts')))
    .filter((path) => !path.includes('harness'))
    .filter((path) =>
      readFileSync(path, 'utf8').includes('definePageRhythmChecks('),
    )
    .map((path) => relative(testsRoot, path));
  expect(
    direct,
    'a spec registers its rhythm checks on its own, so it can drift from its touch checks',
  ).toEqual([]);
});

test('[harness] every spec that registers a route reaches the rhythm checks through one helper', () => {
  const registering = sources(testsRoot)
    .filter((path) => !path.includes('support'))
    .filter((path) => {
      const text = readFileSync(path, 'utf8');
      return (
        text.includes('defineTouchTargetChecks(') ||
        text.includes('defineVisualChecks(')
      );
    });
  expect(registering.length).toBeGreaterThan(10);
  const visual = readFileSync(
    join(testsRoot, 'support', 'define-visual-checks.ts'),
    'utf8',
  );
  expect(visual).toContain('defineTouchTargetChecks({');
});

// A route is covered when a visual spec registers it by id through a helper that reaches the rhythm
// checks. The required routes come from the route manifest, not from the specs that already
// register, so a route family that registers nothing fails here instead of passing by absence.
const registeringHelpers = [
  'defineVisualChecks(',
  'defineTouchTargetChecks(',
  'defineRunCaptures(',
  'defineStandaloneVisualChecks(',
];

/**
 * The visual spec id each manifest route registers under. A route the application serves with the
 * placeholder for a page that is not built yet is measured once, as `shell`, which draws it.
 */
const registeredAs: Record<string, string> = {
  connections: 'connections',
  namespaces: 'namespaces',
  'nexus-endpoints': 'nexus-endpoints',
  clusters: 'clusters',
  'command-journal': 'command-journal',
  attention: 'attention',
  'project-status': 'project-status',
  executions: 'executions',
  'workflow-chain': 'workflow-chain',
  'run-now': 'run-now-open',
  'run-history': 'run-frame-history',
  'run-failure': 'run-frame-failure',
  'run-messages': 'run-frame-messages',
  'run-payloads': 'run-frame-payloads',
  'run-actions': 'run-frame-actions',
  'standalone-activity': 'standalone-activity',
  'standalone-nexus': 'standalone-nexus',
};

/** Visual specs that register nothing of their own, each with the reason it is not a route spec. */
const notRouteSpecs: Record<string, string> = {
  'executions/states.spec.ts':
    'captures 55 interactive states of the Executions route, which the `executions` route spec measures for its rhythm; each capture keeps the layout assertions',
  'harness/visually-hidden.spec.ts': 'a self-test of the harness',
  'shell/brand-alignment.spec.ts':
    'measures the shell header alignment, not a route',
  'shell/phone-scope.spec.ts': 'measures the shell scope control on a phone',
  'shell/scope-spacing.spec.ts': 'measures the shell scope control spacing',
  'states/callout-alignment.spec.ts':
    'measures the callout edge on pages the route specs register',
  'workflow-chain/callout-alignment.spec.ts':
    'measures the callout edge on a page the route spec registers',
};

const visualRoot = join(testsRoot, 'visual');
const visualSources = () =>
  sources(visualRoot).filter((path) => path.endsWith('.spec.ts'));
const registersRhythm = (text: string) =>
  registeringHelpers.some((helper) => text.includes(helper));

test('[harness] every route in the manifest is registered under an id a visual spec uses', () => {
  const manifest = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(
          '../../../../../packages/components/route-manifest.json',
          import.meta.url,
        ),
      ),
      'utf8',
    ),
  ) as { routes: { id: string; kitPage: boolean; pattern: string }[] };
  const registered = visualSources()
    .filter((path) => registersRhythm(readFileSync(path, 'utf8')))
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n');
  const unregistered: string[] = [];
  for (const route of manifest.routes) {
    if (!route.kitPage) continue;
    const id = registeredAs[route.id];
    if (id === undefined) {
      // Only a route whose page is not built is drawn by the placeholder.
      const built = readdirSync(
        fileURLToPath(
          new URL(
            '../../../../../packages/components/src/pages',
            import.meta.url,
          ),
        ),
      ).includes(route.id);
      if (built)
        unregistered.push(`${route.id}: built, but not named in registeredAs`);
      continue;
    }
    // The run tabs register in a loop over their names, under one template id.
    const tab = id.startsWith('run-frame-')
      ? id.slice('run-frame-'.length)
      : undefined;
    const found =
      tab === undefined
        ? new RegExp(`(routeId|id): '${id}'`).test(registered)
        : registered.includes('id: `run-frame-${tab}`') &&
          registered.includes(`'${tab}'`);
    if (!found)
      unregistered.push(`${route.id}: no visual spec registers '${id}'`);
  }
  expect(
    unregistered,
    'a route in the manifest that no visual spec measures for its rhythm',
  ).toEqual([]);
});

test('[harness] every visual spec registers its route for the rhythm checks, or says why it is not a route spec', () => {
  const silent = visualSources()
    .filter((path) => !registersRhythm(readFileSync(path, 'utf8')))
    .map((path) => relative(visualRoot, path))
    .filter((path) => notRouteSpecs[path] === undefined);
  expect(
    silent,
    'a visual spec that registers no rhythm checks and is not named in notRouteSpecs',
  ).toEqual([]);
  // A name in the allowlist whose spec no longer exists, or now registers, is stale.
  const stale = Object.keys(notRouteSpecs).filter((name) => {
    const path = join(visualRoot, name);
    try {
      return registersRhythm(readFileSync(path, 'utf8'));
    } catch {
      return true;
    }
  });
  expect(stale, 'an entry of notRouteSpecs that is stale').toEqual([]);
});

test('[harness] each helper that registers routes for a spec reaches the rhythm checks itself', () => {
  // `defineRunCaptures` once built its own layout and touch checks and never reached the rhythm
  // checks, so no run route was measured while the spec text still looked registered. Each helper
  // must call the one that does.
  for (const helper of [
    ['fixtures', 'run-now', 'captures.ts'],
    ['fixtures', 'standalone-activity', 'visual-checks.ts'],
    ['support', 'define-visual-checks.ts'],
  ])
    expect(
      readFileSync(join(testsRoot, ...helper), 'utf8'),
      `${helper.join('/')} reaches the rhythm checks through defineTouchTargetChecks`,
    ).toContain('defineTouchTargetChecks(');
});
