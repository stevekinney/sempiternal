// Proves the application and Cinder share one Svelte runtime. Cinder is installed from npm with
// Svelte as a peer, and pnpm keeps it at its own real path, where `svelte` could resolve to a second
// copy that breaks context and effect scheduling. The proof is on outcomes, not on configuration:
//
//   1. Build the application into scratch directories with source maps, read every map, and
//      collect the version of each `node_modules/svelte` package a source file came from. The set
//      of distinct versions must be exactly the workspace's pinned Svelte version.
//   2. Ask a Vite plugin container to resolve `svelte/internal/client` from three importers (an
//      application file, a kit file and a Cinder file at its real path). All three must resolve to
//      one identical path.
//
// `--negative-control` runs the same check on a variant build in which a pre-enforced resolver
// forces every Svelte import made from Cinder's files to a second copy of Svelte (the installed one,
// copied into the scratch directory with a version of its own), so a second runtime is guaranteed. The check must then fail (exit 1). If the variant still reports one runtime, the
// check proves nothing and the script exits 2.
//
// Usage: node tooling/check-single-svelte.ts [--negative-control]

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createServer } from 'vite';

const root = join(import.meta.dirname, '..');
const application = join(root, 'applications/temporal-ui');
const toolchain = JSON.parse(
  readFileSync(join(root, 'tooling/toolchain.json'), 'utf8'),
) as { svelte: string };

/** Cinder's real path, as pnpm installed it for the application. */
export const cinderDirectory = (): string =>
  realpathSync(join(application, 'node_modules/@lostgradient/cinder'));

/**
 * Installs a second Svelte under `root/node_modules/svelte`: a copy of the application's own, with
 * its version changed so the source maps can tell it apart, and its dependencies linked beside it
 * from the original's own `node_modules`.
 */
function installSecondSvelte(root: string): void {
  const original = realpathSync(join(application, 'node_modules/svelte'));
  const copy = join(root, 'node_modules/svelte');
  cpSync(original, copy, { recursive: true, dereference: false });
  const manifestPath = join(copy, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    version: string;
    dependencies?: Record<string, string>;
  };
  manifest.version = `${manifest.version}-second-runtime`;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  for (const name of Object.keys(manifest.dependencies ?? {})) {
    const target = join(dirname(original), name);
    const link = join(root, 'node_modules', name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(realpathSync(target), link, 'dir');
  }
  writeFileSync(join(root, 'package.json'), '{"private":true}');
}

/** Versions of every `node_modules/svelte` package the source maps in a directory point into. */
export function svelteVersionsIn(directory: string): Set<string> {
  const versions = new Set<string>();
  const visit = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith('.map')) collect(path);
    }
  };
  const collect = (mapPath: string) => {
    const map = JSON.parse(readFileSync(mapPath, 'utf8')) as {
      sources?: string[];
    };
    for (const source of map.sources ?? []) {
      if (!source.includes('/node_modules/svelte/')) continue;
      const absolute = resolve(dirname(mapPath), source);
      const real = existsSync(absolute) ? realpathSync(absolute) : absolute;
      const version = packageVersionOf(real) ?? packageVersionOf(absolute);
      versions.add(version ?? `unresolved:${source}`);
    }
  };
  visit(directory);
  return versions;
}

/** Walks up from a file to the nearest `svelte` package root and reads its version. */
function packageVersionOf(file: string): string | undefined {
  let current = dirname(file);
  while (current !== dirname(current)) {
    const manifest = join(current, 'package.json');
    if (existsSync(manifest)) {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as {
        name?: string;
        version?: string;
      };
      if (parsed.name === 'svelte') return parsed.version;
    }
    current = dirname(current);
  }
  return undefined;
}

type Outcome = {
  versions: string[];
  probes: Record<string, string | undefined>;
  problems: string[];
};

async function runCheck(options: {
  negativeControl: boolean;
}): Promise<Outcome> {
  // Inside the application directory, because SvelteKit imports its server output after the build
  // and that output has to resolve the application's own packages.
  mkdirSync(join(application, '.scratch'), { recursive: true });
  const scratch = mkdtempSync(join(application, '.scratch/single-svelte-'));
  const environment: Record<string, string> = {
    TEMPORAL_UI_BUILD_DIRECTORY: join(scratch, 'build'),
    TEMPORAL_UI_FRAMEWORK_DIRECTORY: join(scratch, 'framework'),
    TEMPORAL_UI_BUILD_SOURCEMAP: 'true',
    TEMPORAL_UI_VITE_CACHE_DIRECTORY: join(scratch, 'vite-cache'),
    ...(options.negativeControl
      ? {
          TEMPORAL_UI_SECOND_SVELTE_RUNTIME_FROM: cinderDirectory(),
          TEMPORAL_UI_SECOND_SVELTE_RUNTIME_ROOT: join(
            scratch,
            'second-svelte',
          ),
        }
      : {}),
  };
  if (options.negativeControl)
    installSecondSvelte(join(scratch, 'second-svelte'));
  try {
    const build = spawnSync(
      join(application, 'node_modules/.bin/vite'),
      ['build'],
      {
        cwd: application,
        env: { ...process.env, ...environment },
        stdio: ['ignore', 'ignore', 'inherit'],
      },
    );
    if (build.status !== 0)
      throw new Error(
        `The scratch build failed with exit code ${build.status ?? 'none'}.`,
      );
    const versions = [...svelteVersionsIn(scratch)].sort();

    Object.assign(process.env, environment);
    const server = await createServer({
      root: application,
      configFile: join(application, 'vite.config.ts'),
      server: { middlewareMode: true, hmr: false, watch: null },
      appType: 'custom',
      logLevel: 'silent',
    });
    const importers = {
      'application file': join(application, 'src/routes/+layout.svelte'),
      'kit file': join(root, 'packages/components/src/index.ts'),
      'Cinder file': join(
        cinderDirectory(),
        'src/components/button/button.svelte',
      ),
    };
    const probes: Record<string, string | undefined> = {};
    try {
      // A probe server on the shared cache deletes the bundle a running dev server is serving.
      if (resolve(server.config.cacheDir) !== resolve(scratch, 'vite-cache'))
        throw new Error(
          `The probe server must use the scratch cache, not ${server.config.cacheDir}.`,
        );
      for (const [label, importer] of Object.entries(importers)) {
        const resolved = await server.pluginContainer.resolveId(
          'svelte/internal/client',
          importer,
        );
        probes[label] = resolved?.id.split('?')[0];
      }
    } finally {
      await server.close();
    }

    const problems: string[] = [];
    if (versions.length !== 1 || versions[0] !== toolchain.svelte) {
      problems.push(
        `expected exactly Svelte ${toolchain.svelte} in the source maps, found ${JSON.stringify(versions)}`,
      );
    }
    if (
      new Set(Object.values(probes)).size !== 1 ||
      Object.values(probes).includes(undefined)
    ) {
      problems.push(
        `svelte/internal/client resolves differently by importer: ${JSON.stringify(probes)}`,
      );
    }
    return { versions, probes, problems };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    for (const name of Object.keys(environment)) delete process.env[name];
  }
}

if (import.meta.main) {
  const negativeControl = process.argv.includes('--negative-control');
  const outcome = await runCheck({ negativeControl });
  console.log(
    `Svelte versions in the source maps: ${outcome.versions.join(', ')}`,
  );
  console.log(
    `Resolved svelte/internal/client: ${JSON.stringify(outcome.probes, null, 2)}`,
  );
  for (const problem of outcome.problems) console.error(problem);
  if (negativeControl) {
    if (outcome.problems.length === 0) {
      console.error(
        'The negative control still reports a single Svelte runtime, so this check proves nothing.',
      );
      process.exit(2);
    }
    console.error('The negative control was detected, as it should be.');
    process.exit(1);
  }
  process.exit(outcome.problems.length === 0 ? 0 : 1);
}
