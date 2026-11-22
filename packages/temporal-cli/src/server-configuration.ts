import { environmentalist, secret } from '@lostgradient/environmentalist';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';

const integer = z.union([
  z.number().int(),
  z.string().regex(/^\d+$/).transform(Number),
]);
const port = integer.pipe(z.number().min(0).max(65535));
const nonempty = z
  .string()
  .min(1)
  .refine((value) => value.trim() === value);

/** Resolve embedded server settings from explicit flags, environment, and project configuration. */
export function resolveServerConfiguration(
  flags: Record<string, unknown>,
  env?: Record<string, string>,
  cwd = process.cwd(),
) {
  return environmentalist({
    name: 'temporal',
    envPrefix: 'TOOLKIT_TEMPORAL',
    argv: [],
    env,
    cwd,
    sources: [
      {
        id: 'flags',
        kind: 'typed',
        load: () => ({ values: flags, location: 'argv' }),
      },
      'search-params',
      'env',
      'dotenv',
      {
        id: 'project-config',
        kind: 'typed',
        async load({ cwd }) {
          const location = join(cwd, 'temporal.config.yaml');
          const source = await readFile(location, 'utf8').catch((error) => {
            if (error.code !== 'ENOENT') throw error;
          });
          if (source === undefined) return;

          let configuration: unknown;
          try {
            configuration = parse(source, { merge: true });
          } catch {
            throw new Error(`Invalid YAML in ${location}`);
          }
          const result = z
            .record(z.string(), z.unknown())
            .safeParse(configuration ?? {});
          if (!result.success)
            throw new Error(`Expected a mapping in ${location}`);
          const { persistence, ...settings } = result.data;
          if (
            persistence !== undefined &&
            !z.record(z.string(), z.unknown()).safeParse(persistence).success
          )
            throw new Error(
              `Expected persistence to be a mapping in ${location}`,
            );
          return {
            location,
            values: {
              ...settings,
              // Environmentalist folds configuration keys. Temporal owns the spelling of this section.
              ...(persistence === undefined
                ? {}
                : { persistence: stringify({ persistence }) }),
            },
          };
        },
      },
      'package-json',
      'user-dotfile',
      'xdg-config',
      'home-config',
      'defaults',
    ],
    schema: z.object({
      port: port.default(7233),
      uiPort: port.optional(),
      ui: z.boolean().default(false),
      persistenceConfig: z.string().min(1).optional(),
      persistence: secret(z.string().optional()),
      database: z.string().min(1).optional(),
      codecKeyFile: z.string().min(1).optional(),
      codecModule: z.string().min(1).optional(),
      codecPort: port.optional(),
      uiCodecEndpoint: z.string().min(1).optional(),
      uiOidcConfig: z.string().min(1).optional(),
      jwksFile: z.string().min(1).optional(),
      archiveDirectory: z.string().min(1).optional(),
      clusterName: nonempty.default('active'),
      initialFailoverVersion: integer.pipe(z.number().min(1).max(9)).default(1),
      globalNamespaces: z.boolean().default(false),
      namespaces: z.array(nonempty).min(1).optional(),
      dynamicConfigFile: z.string().min(1).optional(),
      dynamicConfigValues: z
        .array(z.string().regex(/^[^\s=]+=[\s\S]*\S[\s\S]*$/))
        .default([]),
    }),
  });
}
