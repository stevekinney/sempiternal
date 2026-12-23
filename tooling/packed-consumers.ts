import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { svelteVersionsIn } from './check-single-svelte.ts';
import { toolkitExecutable } from './temporal-server.ts';
import toolchain from './toolchain.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = join(root, 'artifacts');

function run(
  command: string,
  arguments_: string[],
  directory: string,
  expectError?: RegExp,
) {
  const execution = spawnSync(command, arguments_, {
    cwd: directory,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const output = execution.stdout + execution.stderr;
  if (execution.error) throw execution.error;
  if (expectError) {
    assert.notEqual(
      execution.status,
      0,
      'intentionally invalid browser build succeeded',
    );
    assert.match(output, expectError);
  } else if (execution.status !== 0) {
    throw new Error(
      `${command} ${arguments_.join(' ')} failed in ${directory}\n${output}`,
    );
  }
  return execution.stdout;
}

function manifest(directory: string) {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    packageManager?: string;
    bin?: Record<string, string>;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    exports?: Record<string, Record<string, string>>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional: boolean }>;
  };
}

function documentedSection(markdown: string, name: string, level: 2 | 3) {
  const lines = markdown.split('\n');
  const heading = `${'#'.repeat(level)} \`${name}\``;
  const start = lines.indexOf(heading);
  assert.notEqual(start, -1, `README is missing the ${name} section`);
  const remaining = lines.slice(start + 1);
  const end = remaining.findIndex((line) => {
    const depth = /^(#+) /.exec(line)?.[1]?.length;
    return depth !== undefined && depth <= level;
  });
  return (end === -1 ? remaining : remaining.slice(0, end)).join('\n');
}

function checkPublicApiReadme(
  directory: string,
  packed: ReturnType<typeof manifest>,
  readme: string,
) {
  const entries = Object.entries(packed.exports ?? {}).map(
    ([entry, conditions]) => {
      assert.ok(
        conditions.types,
        `${packed.name} ${entry} is missing declarations`,
      );
      return {
        name: entry === '.' ? packed.name : packed.name + entry.slice(1),
        declarations: resolve(directory, conditions.types),
      };
    },
  );
  const program = ts.createProgram(
    entries.map(({ declarations }) => declarations),
    {
      module: ts.ModuleKind.NodeNext,
      strict: true,
      skipLibCheck: true,
    },
  );
  const checker = program.getTypeChecker();
  for (const entry of entries) {
    const source = program.getSourceFile(entry.declarations);
    const module = source && checker.getSymbolAtLocation(source);
    assert.ok(module, `Could not load declarations for ${entry.name}`);
    const section = documentedSection(readme, entry.name, 2);
    for (const exported of checker.getExportsOfModule(module)) {
      const name = exported.getName();
      assert.ok(
        section.includes(`\`${name}\``),
        `README must document ${entry.name} export ${name}`,
      );
      const symbol =
        exported.flags & ts.SymbolFlags.Alias
          ? checker.getAliasedSymbol(exported)
          : exported;
      if (!name.endsWith('Operations') || !symbol.valueDeclaration) continue;
      const type = checker.getTypeOfSymbolAtLocation(
        symbol,
        symbol.valueDeclaration,
      );
      if (type.getCallSignatures().length > 0) continue;
      const family = documentedSection(section, name, 3);
      for (const method of type.getProperties()) {
        assert.ok(
          family.includes(`\`${method.getName()}\``),
          `README must document ${entry.name} ${name}.${method.getName()}`,
        );
      }
    }
  }
}

const packageDirectories = [
  'web',
  'mcp',
  'cli',
  'temporal-svelte',
  'temporal-toolset',
];
const tarballs = new Map<string, string>();
mkdirSync(artifacts, { recursive: true });
for (const directoryName of packageDirectories) {
  const directory = join(root, 'packages', directoryName);
  const { name, version } = manifest(directory);
  run('pnpm', ['pack', '--pack-destination', artifacts], directory);
  const file = join(artifacts, `${name}-${version}.tgz`);
  assert.ok(existsSync(file));
  const contents = run('tar', ['-tzf', file], directory).split('\n');
  assert.ok(
    contents.includes('package/README.md'),
    `${name} README did not ship`,
  );
  const packed = JSON.parse(
    run('tar', ['-xOzf', file, 'package/package.json'], directory),
  ) as ReturnType<typeof manifest>;
  assert.equal(packed.version, version);
  checkPublicApiReadme(
    directory,
    packed,
    run('tar', ['-xOzf', file, 'package/README.md'], directory),
  );
  assert.ok(
    !Object.values({ ...packed.dependencies, ...packed.devDependencies }).some(
      (dependency) =>
        dependency.startsWith('workspace:') ||
        dependency.startsWith('catalog:'),
    ),
  );
  for (const [entry, conditions] of Object.entries(packed.exports ?? {})) {
    for (const target of Object.values(conditions)) {
      assert.ok(
        contents.includes(`package/${target.slice(2)}`),
        `${name} ${entry} export target is missing: ${target}`,
      );
    }
  }
  if (name === 'sempiternal') {
    assert.deepEqual(packed.bin, { sempiternal: './dist/operator-cli.js' });
    assert.ok(contents.includes('package/dist/operator-cli.js'));
    assert.equal(
      packed.dependencies?.['sempiternal-web'],
      manifest(join(root, 'packages', 'web')).version,
    );
    assert.equal(
      packed.dependencies?.['sempiternal-mcp'],
      manifest(join(root, 'packages', 'mcp')).version,
    );
    assert.equal(packed.dependencies?.['@modelcontextprotocol/sdk'], undefined);
    for (const entry of [
      'operator-mcp',
      'mcp-bootstrap',
      'operator-artifact-resources',
    ])
      assert.ok(!contents.includes(`package/dist/${entry}.js`));
  }
  if (name === 'sempiternal-mcp') {
    const executable = packed.bin?.['sempiternal-mcp'];
    assert.equal(executable, './dist/cli.js');
    assert.ok(contents.includes('package/dist/cli.js'));
    assert.equal(
      packed.dependencies?.['sempiternal-web'],
      manifest(join(root, 'packages', 'web')).version,
    );
    assert.equal(packed.dependencies?.['sempiternal'], undefined);
  }
  if (name === 'sempiternal-web') {
    assert.equal(packed.bin, undefined);
    assert.equal(packed.dependencies?.['@lostgradient/backchannel'], '0.5.0');
    assert.ok(
      !contents.some((entry) => entry.includes('semantic-event-schema.')),
    );
    assert.equal(packed.dependencies?.['@modelcontextprotocol/sdk'], undefined);
    for (const entry of ['operator-cli', 'operator-mcp', 'mcp-bootstrap'])
      assert.ok(!contents.includes(`package/dist/${entry}.js`));
  }
  if (name === 'temporal-toolset') {
    assert.deepEqual(packed.dependencies, {
      'sempiternal-web': manifest(join(root, 'packages', 'web')).version,
    });
    assert.equal(packed.peerDependencies?.armorer, '^2.5.0');
  }
  if (name === 'temporal-svelte') {
    assert.equal(
      packed.dependencies?.['sempiternal-web'],
      manifest(join(root, 'packages', 'web')).version,
    );
    assert.equal(
      packed.peerDependenciesMeta?.['@sveltejs/kit']?.optional,
      true,
    );
    assert.ok(contents.includes('package/dist/read-resource.svelte.js'));
    const shipped = run(
      'tar',
      ['-xOzf', file, 'package/dist/read-resource.svelte.js'],
      directory,
    );
    assert.match(shipped, /\$effect\.root/);
    assert.match(shipped, /sourceMappingURL=data:application\/json/);
  }
  tarballs.set(name, file);
}

const temporary = mkdtempSync(join(tmpdir(), 'temporal-packed-'));
try {
  const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const catalog = JSON.parse(
    run('pnpm', ['config', 'get', 'catalog', '--json'], root),
  ) as Record<string, string>;
  for (const fixture of ['svelte', 'sveltekit']) {
    const original = join(root, 'fixtures', fixture);
    const directory = join(temporary, fixture);
    cpSync(original, directory, {
      recursive: true,
      filter: (file) => {
        const name = file.slice(original.length + 1).split('/')[0];
        return ![
          'node_modules',
          'dist',
          '.svelte-kit',
          'build',
          'tests',
        ].includes(name ?? '');
      },
    });
    const packageManifest = manifest(directory);
    packageManifest.packageManager = `pnpm@${toolchain.pnpm}`;
    for (const dependencies of [
      packageManifest.dependencies,
      packageManifest.devDependencies,
    ]) {
      for (const [name, specifier] of Object.entries(dependencies ?? {})) {
        if (!dependencies) continue;
        const replacement =
          specifier === 'catalog:'
            ? catalog[name]
            : `file:${tarballs.get(name)}`;
        assert.ok(replacement, `No packed consumer dependency pin for ${name}`);
        dependencies[name] = replacement;
      }
    }
    writeFileSync(
      join(directory, 'package.json'),
      JSON.stringify(packageManifest, null, 2),
    );
    writeFileSync(
      join(directory, 'pnpm-workspace.yaml'),
      `overrides:
  sempiternal-web: 'file:${tarballs.get('sempiternal-web')}'
${workspace.slice(workspace.indexOf('allowBuilds:'))}`,
    );
    if (fixture === 'svelte') {
      cpSync(
        join(root, 'tsconfig.base.json'),
        join(temporary, 'tsconfig.base.json'),
      );
      const configurationPath = join(directory, 'tsconfig.json');
      writeFileSync(
        configurationPath,
        readFileSync(configurationPath, 'utf8').replace(
          '../../tsconfig.base.json',
          '../tsconfig.base.json',
        ),
      );
    }
    run('pnpm', ['install'], directory);
    assert.equal(
      existsSync(join(directory, 'node_modules', '.bin', 'sempiternal')),
      false,
      `${fixture} browser install should not provide a Temporal CLI binary`,
    );
    if (fixture === 'svelte') {
      assert.ok(
        !existsSync(join(directory, 'node_modules', '@sveltejs', 'kit')),
      );
    }
    run('pnpm', ['run', 'build'], directory);
    run('pnpm', ['run', 'typecheck'], directory);
    const client =
      fixture === 'svelte'
        ? join(directory, 'dist')
        : join(directory, '.svelte-kit', 'output', 'client');
    let javascriptFiles = 0;
    for (const relative of readdirSync(client, {
      recursive: true,
      encoding: 'utf8',
    })) {
      if (!relative.endsWith('.js')) continue;
      javascriptFiles++;
      const bundle = readFileSync(join(client, relative), 'utf8');
      assert.doesNotMatch(
        bundle,
        /@temporalio\/(?:client|core-bridge|proto|worker)|@grpc\/grpc-js|@lostgradient\/backchannel|node:fs|node:async_hooks/,
      );
      if (existsSync(join(client, `${relative}.map`))) {
        const { sources } = JSON.parse(
          readFileSync(join(client, `${relative}.map`), 'utf8'),
        ) as { sources: string[] };
        assert.ok(
          !sources.some((source) =>
            /@temporalio\/|grpc-js|backchannel|fixture\.server|sempiternal-web[^\n]*\/server\//.test(
              source,
            ),
          ),
        );
      }
    }
    assert.ok(javascriptFiles > 0, 'expected browser output to inspect');
    if (fixture === 'sveltekit') {
      writeFileSync(
        join(directory, 'src', 'routes', '+page.svelte'),
        `<script>
        import { toTemporalActionResult } from 'temporal-svelte/kit/server';
        console.log(toTemporalActionResult);
      </script><p>Client guard probe</p>`,
      );
      run(
        'pnpm',
        ['run', 'build'],
        directory,
        /Cannot import .* into code that runs in the browser|illegal.*import|server.only module|\$app\/server.*(?:cannot|denied)/i,
      );
    }
    console.log(`Packed ${fixture} consumer verified`);
  }
  const semantic = join(temporary, 'semantic');
  mkdirSync(semantic);
  writeFileSync(
    join(semantic, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      packageManager: `pnpm@${toolchain.pnpm}`,
      dependencies: {
        'sempiternal-web': `file:${tarballs.get('sempiternal-web')}`,
      },
      devDependencies: {
        typescript: toolchain.typescript,
        '@types/node': catalog['@types/node'],
        // Workflow imports need their own SDK, never the Worker runtime.
        '@temporalio/workflow': catalog['@temporalio/workflow'],
      },
    }),
  );
  writeFileSync(
    join(semantic, 'smoke.ts'),
    `import assert from 'node:assert/strict';
import {
  createCustomerOperationRouter,
  createNativeSemanticProducer,
  createOperationExecutor,
  nativeSemanticModelDispatchIdentity,
  type SemanticEvent,
} from 'sempiternal-web/server';

const dispatch = nativeSemanticModelDispatchIdentity('local', {
  activityId: 'model',
  activityType: 'invokeModel',
  attempt: 1,
  namespace: 'demo',
  scheduledTimestampMs: 1_767_225_600_000,
  workflowExecution: {
    workflowId: 'model-workflow',
    runId: '01a25560-1b7e-7ee0-a2c8-479b54d1e1d8',
  },
}, { callKey: 'call-1', dispatchKey: 'dispatch-1' });
assert.ok(dispatch);
// @ts-expect-error The v1 event type must reject other versions.
const unsupportedVersion: SemanticEvent['version'] = 2;
void unsupportedVersion;
const events: SemanticEvent[] = [];
const producer = createNativeSemanticProducer({
  capture: 'metadata',
  accept(event) {
    events.push(event);
    return true;
  },
});
assert.equal(producer.observe({
  identity: dispatch.identity,
  observationId: dispatch.dispatchId,
  kind: 'model',
  observation: { provider: 'loopback', model: 'fixture', outcome: 'succeeded' },
}), 'captured');
assert.equal(events.length, 1);
assert.equal(events[0]?.version, 1);
assert.equal(events[0]?.observationId, dispatch.dispatchId);
// Routing to a customer Worker needs no Worker runtime of its own.
assert.equal(typeof createCustomerOperationRouter({
  registrations: [],
  executor: createOperationExecutor([]),
}).start, 'function');
const { openApproval } = await import('sempiternal-web/approval/workflow');
assert.equal(typeof openApproval, 'function');
// Only the opt-in Worker entry needs the Worker runtime, which is absent here.
const workerEntry: string = 'sempiternal-web/server/worker';
await assert.rejects(import(workerEntry), {
  code: 'ERR_MODULE_NOT_FOUND',
  message: /@temporalio\\/worker/,
});
`,
  );
  // The semantic consumer has no Worker, native server, or provider dependency.
  run('pnpm', ['install', '--no-optional', '--ignore-scripts'], semantic);
  run(
    'pnpm',
    [
      'exec',
      'tsc',
      '--ignoreConfig',
      '--strict',
      '--skipLibCheck',
      '--noEmit',
      '--module',
      'NodeNext',
      '--types',
      'node',
      'smoke.ts',
    ],
    semantic,
  );
  run('node', ['smoke.ts'], semantic);
  console.log('Packed native semantic consumer emitted a v1 model event');
  console.log(`Tarballs are in ${resolve(artifacts)}`);
  const toolset = join(temporary, 'toolset');
  mkdirSync(toolset);
  const development = manifest(join(root, 'packages', 'temporal-toolset'));
  writeFileSync(
    join(toolset, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      packageManager: `pnpm@${toolchain.pnpm}`,
      dependencies: {
        'sempiternal-web': `file:${tarballs.get('sempiternal-web')}`,
        'temporal-toolset': `file:${tarballs.get('temporal-toolset')}`,
        armorer: development.devDependencies?.armorer,
        '@openai/agents': development.devDependencies?.['@openai/agents'],
      },
    }),
  );
  writeFileSync(
    join(toolset, 'pnpm-workspace.yaml'),
    `overrides:\n  sempiternal-web: 'file:${tarballs.get('sempiternal-web')}'\n${workspace.slice(workspace.indexOf('allowBuilds:'))}`,
  );
  run('pnpm', ['install'], toolset);
  run(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
      import assert from 'node:assert/strict';
      import { randomUUID } from 'node:crypto';
      import { RunContext } from '@openai/agents';
      import { createToolbox } from 'armorer';
      import { toTemporalOpenAIAgentTools } from 'temporal-toolset/open-ai/agents';
      import { createTemporalTools } from 'temporal-toolset';
      import { resolveOperatorConnection, withConfiguredTemporalOperator } from 'sempiternal-web/server';
      import { startTemporalServer } from 'sempiternal-web/testing/server';

      const namespace = 'default';
      const server = await startTemporalServer([namespace], { serverExecutable: process.argv[1] });
      try {
        const settings = await resolveOperatorConnection({ address: server.address, namespace });
        await withConfiguredTemporalOperator(settings, { receiptDirectory: './receipts' }, async (operator) => {
          const toolbox = createToolbox(createTemporalTools(operator, ['workflow.start', 'workflow.describe']));
          const workflowId = 'packed-toolset';
          const requestId = randomUUID();
          const tools = await toTemporalOpenAIAgentTools(toolbox);
          const start = tools.find(({ name }) => name === 'temporal_workflow_start');
          assert.ok(start?.type === 'function');
          const started = await start.invoke(new RunContext(), JSON.stringify({
            namespace, workflowId, requestId,
            workflowType: 'probeWorkflow', taskQueue: 'toolset',
            arguments: { encoding: 'application', values: [{ customer: { id: '42' } }] },
          }));
          assert.equal(started?.ok, true, JSON.stringify(started));
          assert.equal(started.receipt?.requestId, requestId);
          const runId = started.data.execution.runId;
          const describe = tools.find(({ name }) => name === 'temporal_workflow_describe');
          assert.ok(describe?.type === 'function');
          const selector = { kind: 'workflow-execution', connectionId: operator.scope.connectionId, namespace, workflowId, runId };
          const described = await describe.invoke(new RunContext(), JSON.stringify({ selector }));
          assert.equal(described?.ok, true, JSON.stringify(described));
          assert.equal(described.data.execution.runId, runId);
        });
      } finally {
        await server.close();
      }
      `,
      await toolkitExecutable(),
    ],
    toolset,
  );
  console.log('Packed Armorer consumer verified against Temporal');

  // The Temporal UI kit: packed with its README, every page under `./pages/<id>`, and installed
  // into a clean Vite consumer that imports a page and builds with one Svelte runtime.
  const kitDirectory = join(root, 'packages/components');
  const kit = manifest(kitDirectory);
  run('pnpm', ['pack', '--pack-destination', artifacts], kitDirectory);
  const kitTarball = join(
    artifacts,
    `temporal-toolkit-components-${kit.version}.tgz`,
  );
  assert.ok(existsSync(kitTarball));
  const kitContents = run('tar', ['-tzf', kitTarball], kitDirectory).split(
    '\n',
  );
  const packedKit = JSON.parse(
    run('tar', ['-xOzf', kitTarball, 'package/package.json'], kitDirectory),
  ) as ReturnType<typeof manifest>;
  assert.ok(
    kitContents.includes('package/README.md'),
    'kit README did not ship',
  );
  assert.ok(kitContents.includes('package/route-manifest.json'));
  assert.ok(kitContents.includes('package/dist/page-layout.css'));
  for (const specifier of Object.values({
    ...packedKit.dependencies,
    ...packedKit.peerDependencies,
  }))
    assert.ok(
      !specifier.startsWith('workspace:') && !specifier.startsWith('catalog:'),
      `kit ships an unresolved specifier ${specifier}`,
    );
  const routeManifest = JSON.parse(
    readFileSync(join(kitDirectory, 'route-manifest.json'), 'utf8'),
  ) as { routes: { id: string; kitPage: boolean }[] };
  for (const { id } of routeManifest.routes.filter((route) => route.kitPage))
    for (const file of ['index.js', 'index.d.ts'])
      assert.ok(
        kitContents.includes(`package/dist/pages/${id}/${file}`),
        `kit page ${id} is missing ${file}`,
      );
  checkPublicApiReadme(
    kitDirectory,
    { ...packedKit, exports: { '.': packedKit.exports!['.']! } },
    run('tar', ['-xOzf', kitTarball, 'package/README.md'], kitDirectory),
  );
  const consumer = join(temporary, 'components-consumer');
  const consumerSource = join(root, 'fixtures/components-consumer');
  cpSync(consumerSource, consumer, {
    recursive: true,
    filter: (file) =>
      !['node_modules', 'dist'].includes(
        file.slice(consumerSource.length + 1).split('/')[0] ?? '',
      ),
  });
  const consumerManifest = manifest(consumer);
  consumerManifest.packageManager = `pnpm@${toolchain.pnpm}`;
  const packedFiles = new Map([
    ...tarballs,
    ['@temporal-toolkit/components', kitTarball],
  ]);
  for (const dependencies of [
    consumerManifest.dependencies,
    consumerManifest.devDependencies,
  ])
    for (const [name, specifier] of Object.entries(dependencies ?? {})) {
      const replacement =
        specifier === 'catalog:'
          ? catalog[name]
          : packedFiles.has(name)
            ? `file:${packedFiles.get(name)}`
            : undefined;
      assert.ok(replacement, `No packed consumer dependency pin for ${name}`);
      dependencies![name] = replacement;
    }
  writeFileSync(
    join(consumer, 'package.json'),
    JSON.stringify(consumerManifest, null, 2),
  );
  writeFileSync(
    join(consumer, 'pnpm-workspace.yaml'),
    `overrides:\n  sempiternal-web: 'file:${tarballs.get('sempiternal-web')}'\n  temporal-svelte: 'file:${tarballs.get('temporal-svelte')}'\n${workspace.slice(workspace.indexOf('allowBuilds:'))}`,
  );
  run('pnpm', ['install'], consumer);
  run('pnpm', ['run', 'build'], consumer);
  assert.deepEqual(
    [...svelteVersionsIn(join(consumer, 'dist'))],
    [toolchain.svelte],
    'the packed kit consumer bundles exactly one Svelte',
  );
  console.log('Packed Temporal UI kit consumer built with one Svelte runtime');
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
