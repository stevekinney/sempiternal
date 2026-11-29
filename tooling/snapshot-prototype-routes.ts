// Writes `packages/components/route-manifest.json` from the read-only prototype, or with
// `--check` re-reads the prototype and compares it with the committed manifest. The prototype
// is the one pinned in `tooling/prototype-reference.json` (prototype version 30.1, with a digest of
// its source, so a different prototype is refused); `TEMPORAL_UI_PROTOTYPE_DIRECTORY` moves the
// location for one run. It is read, never written, and the manifest records the version it came
// from.
//
// Completeness is mechanical. Every `<Callout`, `<EmptyState` and `<Spotlight` in a route's
// prototype page must contain the evidence needle of a coded state, or of an `uncitedAllowed`
// entry that carries a reason, so no designed state is missed by a reading exercise.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  checkPrototype,
  prototypeDirectory,
  prototypeVersion,
} from './prototype-reference.ts';

export { prototypeDirectory };
const repositoryRoot = join(import.meta.dirname, '..');
export const manifestPath = join(
  repositoryRoot,
  'packages/components/route-manifest.json',
);
export const codedStatesPath = join(
  repositoryRoot,
  'tooling/prototype-coded-states.json',
);

/**
 * The four ids whose prototype pattern ends in required parameters; each also gets a list route.
 * Deployments is not one of them any more: the prototype draws its list as its own page,
 * `deployment-list`, so the version page has no list route to share a path with.
 */
export const listRouteParents: Record<string, string> = {
  'nexus-endpoints': 'nexus-endpoints',
  schedules: 'schedules',
  workers: 'workers',
  batches: 'batches',
};
const listRouteResources = listRouteParents;

export type CodedState = {
  id: string;
  text: string;
  evidence: { file: string; needle: string };
};
export type UncitedAllowed = { file: string; needle: string; reason: string };
/** Where a page sits, which decides the navigation it shows (one level at a time). */
export type RouteLevel = 'design' | 'connection' | 'namespace';
export type ManifestRoute = {
  id: string;
  level: RouteLevel;
  /** True when the page is a row in the navigation of its level. */
  menu?: boolean;
  /** For a page outside the menu: the menu page it belongs under, which the navigation marks as current. */
  parent?: string;
  /** What reaches a page that is not in the menu. */
  reachedFrom?: string;
  shape?: 'collection' | 'detail';
  label: string;
  pattern: string;
  listPattern?: string;
  parameters: string[];
  shipped: boolean;
  kitPage: boolean;
  notes: {
    reads: string[];
    live: string[];
    commands: string[];
    states: string[];
  };
  states: string[];
  codedStates: CodedState[];
  uncitedAllowed: UncitedAllowed[];
};
export type Manifest = { prototypeVersion?: string; routes: ManifestRoute[] };

type PrototypeRoute = {
  id: string;
  level: RouteLevel;
  menu?: boolean;
  parent?: string;
  reachedFrom?: string;
  shape?: 'collection' | 'detail';
  label: string;
  pattern: string;
  notes?: {
    reads: string[];
    live: string[];
    commands: string[];
    states: string[];
  };
};

const tagPattern = /<(Callout|EmptyState|Spotlight)\b/g;

/** The text of each Callout, EmptyState or Spotlight element, from its opening tag to its close. */
export function tagSpans(source: string): string[] {
  const spans: string[] = [];
  for (const match of source.matchAll(tagPattern)) {
    const start = match.index ?? 0;
    const name = match[1] ?? '';
    const rest = source.slice(start);
    const closing = rest.indexOf(`</${name}>`);
    const selfClosing = rest.indexOf('/>');
    const opening = rest.indexOf('>');
    // A self-closing tag ends at its own `/>`; otherwise the element runs to its closing tag.
    const selfClosed = selfClosing !== -1 && selfClosing + 1 === opening;
    const end =
      selfClosed || closing === -1
        ? selfClosing + 2
        : closing + name.length + 3;
    spans.push(rest.slice(0, end));
  }
  return spans;
}

export function parameterNames(pattern: string): string[] {
  return [...pattern.matchAll(/:([A-Za-z]+)/g)].map((match) => match[1] ?? '');
}

function readPrototypeFile(file: string): string {
  return readFileSync(join(prototypeDirectory, 'src', file), 'utf8');
}

export function findProblems(manifest: Manifest): string[] {
  const problems: string[] = [];
  for (const route of manifest.routes) {
    const needles = [
      ...route.codedStates.map((state) => ({
        ...state.evidence,
        label: state.id,
      })),
      ...route.uncitedAllowed.map((entry) => ({
        file: entry.file,
        needle: entry.needle,
        label: 'uncitedAllowed',
      })),
    ];
    for (const needle of needles) {
      if (!existsSync(join(prototypeDirectory, 'src', needle.file))) {
        problems.push(
          `${route.id}: ${needle.label} evidence file ${needle.file} is missing`,
        );
      } else if (!readPrototypeFile(needle.file).includes(needle.needle)) {
        problems.push(
          `${route.id}: ${needle.label} needle is not in ${needle.file}: ${needle.needle}`,
        );
      }
    }
    for (const entry of route.uncitedAllowed) {
      if (entry.reason.trim() === '')
        problems.push(`${route.id}: an uncitedAllowed entry has no reason`);
    }
    const pageFile = `pages/${route.id}.svelte`;
    if (!existsSync(join(prototypeDirectory, 'src', pageFile))) continue;
    const pageNeedles = needles
      .filter((needle) => needle.file === pageFile)
      .map((needle) => needle.needle);
    for (const span of tagSpans(readPrototypeFile(pageFile))) {
      if (!pageNeedles.some((needle) => span.includes(needle))) {
        problems.push(
          `${route.id}: an uncited element in ${pageFile}: ${span.slice(0, 80).replaceAll('\n', ' ')}`,
        );
      }
    }
  }
  return problems;
}

export async function buildManifest(): Promise<Manifest> {
  const module = (await import(
    pathToFileURL(join(prototypeDirectory, 'src/routes.ts')).href
  )) as {
    routes: PrototypeRoute[];
  };
  const curated = (
    JSON.parse(readFileSync(codedStatesPath, 'utf8')) as {
      routes: Record<
        string,
        { codedStates?: CodedState[]; uncitedAllowed?: UncitedAllowed[] }
      >;
    }
  ).routes;
  return {
    prototypeVersion,
    routes: module.routes.map((route): ManifestRoute => {
      const notes = route.notes ?? {
        reads: [],
        live: [],
        commands: [],
        states: [],
      };
      const parameters = parameterNames(route.pattern);
      const listPattern =
        route.id in listRouteParents ? listPatternOf(route.pattern) : undefined;
      return {
        id: route.id,
        level: route.level,
        ...(route.menu === true ? { menu: true } : {}),
        ...(route.parent === undefined ? {} : { parent: route.parent }),
        ...(route.reachedFrom === undefined
          ? {}
          : { reachedFrom: route.reachedFrom }),
        ...(route.shape === undefined ? {} : { shape: route.shape }),
        label: route.label,
        pattern: route.pattern,
        ...(listPattern === undefined ? {} : { listPattern }),
        parameters,
        shipped: route.id !== 'design',
        kitPage: route.id !== 'design' && route.id !== 'root',
        notes: {
          reads: notes.reads,
          live: notes.live,
          commands: notes.commands,
          states: notes.states,
        },
        states: notes.states,
        codedStates: curated[route.id]?.codedStates ?? [],
        uncitedAllowed: curated[route.id]?.uncitedAllowed ?? [],
      };
    }),
  };
}

/** The list route keeps the resource segment and drops the required parameters after it. */
export function listPatternOf(pattern: string): string {
  const segments = pattern.split('/');
  const cut = segments.findIndex(
    (segment, position) =>
      segment.startsWith(':') &&
      Object.hasOwn(listRouteResources, segments[position - 1] ?? ''),
  );
  return segments.slice(0, cut === -1 ? segments.length : cut).join('/');
}

export function compareManifests(
  committed: Manifest,
  current: Manifest,
): string[] {
  const problems: string[] = [];
  if (committed.prototypeVersion !== current.prototypeVersion)
    problems.push(
      `the manifest was taken from prototype version ${committed.prototypeVersion ?? 'unrecorded'}, and the approved design is prototype version ${current.prototypeVersion}`,
    );
  const ids = (manifest: Manifest) =>
    manifest.routes.map((route) => route.id).join(',');
  if (ids(committed) !== ids(current))
    problems.push(
      `route ids differ: committed ${ids(committed)} versus prototype ${ids(current)}`,
    );
  for (const route of current.routes) {
    const other = committed.routes.find(
      (candidate) => candidate.id === route.id,
    );
    if (other === undefined) continue;
    for (const field of [
      'level',
      'menu',
      'parent',
      'reachedFrom',
      'shape',
      'pattern',
      'listPattern',
      'states',
      'codedStates',
    ] as const) {
      if (JSON.stringify(other[field]) !== JSON.stringify(route[field]))
        problems.push(`${route.id}: ${field} differs from the prototype`);
    }
  }
  return problems;
}

if (import.meta.main) {
  const unpinned = checkPrototype(prototypeDirectory);
  if (unpinned.length > 0) {
    for (const problem of unpinned) console.error(problem);
    process.exit(1);
  }
  const current = await buildManifest();
  const problems = findProblems(current);
  if (process.argv.includes('--check')) {
    const committed = JSON.parse(
      readFileSync(manifestPath, 'utf8'),
    ) as Manifest;
    problems.push(...compareManifests(committed, current));
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  if (!process.argv.includes('--check')) {
    writeFileSync(manifestPath, `${JSON.stringify(current, null, 2)}\n`);
    console.log(
      `Wrote ${current.routes.length} routes from prototype version ${prototypeVersion} to ${manifestPath}`,
    );
  } else {
    console.log(
      `The manifest matches prototype version ${prototypeVersion} (${current.routes.length} routes).`,
    );
  }
}
