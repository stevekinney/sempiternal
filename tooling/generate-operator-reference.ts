import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { z } from 'zod';

const root = new URL('../', import.meta.url);
const catalog = new URL(
  'packages/sempiternal-cli/dist/operator-catalog.js',
  root,
);
const { operatorCatalog } = await import(catalog.href);
const reference = fileURLToPath(
  new URL('documentation/operator-reference.md', root),
);
const migration = fileURLToPath(
  new URL('documentation/cli-migration.json', root),
);
const commandSchema = z.object({
  path: z.string(),
  purpose: z.string(),
  flags: z.array(z.string()),
  requirement: z.string().optional(),
  contract: z
    .object({
      descriptor: z.object({
        id: z.string(),
        behavior: z.string(),
        outputSchemaId: z.string(),
      }),
      inputSchema: z.looseObject({ required: z.array(z.string()).optional() }),
    })
    .optional(),
  mcpTool: z.string().optional(),
});
const commands = z.array(commandSchema).parse(await operatorCatalog());
const asCode = (value: string) => '`' + value + '`';
const flagList = (flags: string[]) =>
  [...new Set(flags)].map(asCode).join(', ') || '—';
const sharedCommands = commands.filter(
  ({ contract, mcpTool }) => contract && mcpTool,
);
const commonFlags =
  sharedCommands[0]?.flags.filter((flag) =>
    sharedCommands.every(({ flags }) => flags.includes(flag)),
  ) ?? [];
const contents = [
  '# CLI and MCP reference',
  '',
  'Generated from the built-in Temporal operator registry. Run `pnpm reference:generate` to refresh this file.',
  '',
  'Use `sempiternal help <command>` for flags, examples, and prerequisites. Use `sempiternal schema get <operation-id>` for the complete input and result schemas. MCP `tools/list` reports tools installed by the current host. Entries that require configuration appear in the built-in reference so you can discover them offline.',
  '',
  'The [legacy CLI migration map](cli-migration.json) records old commands and flags, replacement input paths, and explicit gaps.',
  '',
  '## Shared operations',
  '',
  'Every shared command offers these common flags. The last column lists additional flags advertised for that command. MCP callers supply structured JSON matching the input schema.',
  '',
  flagList(commonFlags),
  '',
  '| CLI command | MCP tool | Effect | Required JSON fields | Additional flags |',
  '| --- | --- | --- | --- | --- |',
];
const cell = (value: string) => value.replaceAll('|', '\\|');
for (const { path, contract, mcpTool, flags } of sharedCommands) {
  if (!contract || !mcpTool) continue;
  contents.push(
    `| ${asCode(path)} | ${asCode(mcpTool)} | ${contract.descriptor.behavior} | ${contract.inputSchema.required?.map(asCode).join(', ') || 'See schema'} | ${flagList(flags.filter((flag) => !commonFlags.includes(flag)))} |`,
  );
}
contents.push(
  '',
  '## Local and discovery commands',
  '',
  '| CLI command | Purpose | Flags |',
  '| --- | --- | --- |',
);
for (const { path, contract, purpose, flags } of commands) {
  if (!contract)
    contents.push(
      `| ${asCode(path)} | ${cell(purpose)} | ${flagList(flags)} |`,
    );
}
const generated = await format(contents.join('\n') + '\n', {
  ...(await resolveConfig(reference)),
  filepath: reference,
});
if (process.argv.includes('--check'))
  assert.equal(
    readFileSync(reference, 'utf8'),
    generated,
    'Generated operator reference has drifted.',
  );
else writeFileSync(reference, generated);

const knownPaths = new Set(
  commands.flatMap(({ path }) => {
    const parts = path.split(' ');
    return parts.map((_, index) => parts.slice(0, index + 1).join(' '));
  }),
);
const knownIds = new Set(
  commands.flatMap(({ contract }) =>
    contract ? [contract.descriptor.id] : [],
  ),
);
const flagMappings = z.record(z.string(), z.string());
const migrationCommand = z.object({
  targets: z.array(z.string()),
  disposition: z.enum([
    'direct',
    'structured',
    'composed',
    'group',
    'unavailable',
    'out-of-scope',
  ]),
  note: z.string().optional(),
  flags: flagMappings,
});
const manifest = z
  .object({
    schemaVersion: z.literal(1),
    source: z.object({
      commandCount: z.number().int().positive(),
      runtimeCommandCount: z.number().int().positive(),
    }),
    commands: z.record(z.string(), migrationCommand),
    runtimeCommands: z.record(z.string(), migrationCommand),
    sharedFlags: z.record(z.string(), flagMappings),
  })
  .parse(JSON.parse(readFileSync(migration, 'utf8')));
assert.equal(
  Object.keys(manifest.commands).length,
  manifest.source.commandCount,
);
assert.equal(
  Object.keys(manifest.runtimeCommands).length,
  manifest.source.runtimeCommandCount,
);

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function hasInputPath(value: unknown, segments: string[]): boolean {
  if (!segments.length) return value !== undefined;
  const schema = object(value);
  if (!schema) return false;
  const [segment, ...remaining] = segments;
  if (!segment) return false;
  const selection = object(schema.properties)?.[segment.replace(/\[\]$/, '')];
  const next = segment.endsWith('[]') ? object(selection)?.items : selection;
  if (hasInputPath(next, remaining)) return true;
  return ['oneOf', 'anyOf', 'allOf'].some((variant) => {
    const alternatives = schema[variant];
    return (
      Array.isArray(alternatives) &&
      alternatives.some((option) => hasInputPath(option, segments))
    );
  });
}

const knownFlags = new Set(
  commands.flatMap(({ flags }) => flags).concat('--help'),
);
for (const [path, command] of Object.entries({
  ...manifest.commands,
  ...manifest.runtimeCommands,
})) {
  for (const target of command.targets)
    assert.ok(
      knownPaths.has(target) || knownIds.has(target),
      `Unknown destination ${target} for ${path}`,
    );
  if (
    command.disposition === 'unavailable' ||
    command.disposition === 'out-of-scope'
  )
    assert.ok(
      command.note && command.targets.length === 0,
      `Missing reason for ${path}`,
    );
  for (const [legacyFlag, destination] of Object.entries(command.flags)) {
    const label = `${path} ${legacyFlag} → ${destination}`;
    if (destination.startsWith('--'))
      assert.ok(knownFlags.has(destination.split('=')[0]!), label);
    else if (destination.startsWith('input:'))
      assert.ok(
        commands.some(
          ({ contract }) =>
            contract &&
            command.targets.includes(contract.descriptor.id) &&
            hasInputPath(
              contract.inputSchema,
              destination.slice('input:'.length).split('.'),
            ),
        ),
        label,
      );
    else if (destination.startsWith('select:'))
      assert.ok(knownIds.has(destination.slice('select:'.length)), label);
    else if (destination.startsWith('lookup:')) {
      const [, id, field] = destination.split(':');
      assert.ok(
        commands.some(
          ({ contract }) =>
            contract &&
            contract.descriptor.id === id &&
            field &&
            hasInputPath(contract.inputSchema, [field]),
        ),
        label,
      );
    } else
      assert.ok(['unavailable', 'not-applicable'].includes(destination), label);
  }
}
for (const flags of Object.values(manifest.sharedFlags))
  for (const destination of Object.values(flags))
    assert.ok(
      destination === 'unavailable' ||
        knownFlags.has(destination.split('=')[0]!),
      destination,
    );

console.log(
  `Verified ${knownIds.size} operation references and ${manifest.source.commandCount + manifest.source.runtimeCommandCount} legacy command mappings.`,
);
