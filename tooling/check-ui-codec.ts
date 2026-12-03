// Browser code never holds a codec endpoint or a codec credential. A payload is decoded by the
// host: the page sends `payload.decode` through the gateway, and the host decides whether a codec
// is configured and who may use it. This scans the kit and the application's browser code (every
// `.ts` and `.svelte` file outside the server's own files, tests excluded) for the symbols that
// would put a codec in the browser: building an HTTP codec, a decoder that runs in the browser
// (`browser-http`), the resource that takes a decoder, a codec token, key, secret, credentials or
// headers, an import of a codec endpoint, and a `fetch` aimed at a codec. Naming the `payload.decode`
// operation and reading a payload's encoding are how the page decodes through the host, so they are
// never matched. The Connections page shows the address of the codec a profile names (a fact the
// host reports, as it shows the Temporal address); showing it is not reaching for it, so a plain
// name such as `codecEndpoint` is not matched.
//
// Usage: node tooling/check-ui-codec.ts [directory...]

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');

export const codecPatterns: { name: string; pattern: RegExp }[] = [
  { name: 'HTTP codec builder', pattern: /\bcreateHttpCodec\b/ },
  { name: 'browser-side decoder mode', pattern: /(["'`])browser-http\1/ },
  {
    name: 'payload resource that takes a decoder',
    pattern: /\bcreatePayloadResource\b/,
  },
  { name: 'payload decoder type', pattern: /\bPayloadDecoder\b/ },
  {
    name: 'codec token, key, secret, credentials or headers',
    pattern: /\bcodec(?:Token|Key|Secret|Credentials?|Headers?)\b/,
  },
  {
    name: 'codec credential in a name or a string',
    pattern:
      /\b(?:codec|CODEC)[-_](?:token|key|secret|credentials?|headers?)\b/i,
  },
  {
    name: 'import of a codec endpoint',
    pattern: /\bimport\b[^;]*\bcodec\w*(?:Endpoint|Url|URL)\b/,
  },
  {
    name: 'fetch or URL aimed at a codec',
    pattern: /\b(?:fetch|new URL)\([^)\n]*\bcodec/i,
  },
  { name: 'codec namespace header', pattern: /(["'`])x-namespace\1/i },
];

export function findCodecAccess(source: string): string[] {
  return codecPatterns
    .filter(({ pattern }) => pattern.test(source))
    .map(({ name }) => name);
}

/** The server's own files, which are not browser code. */
const isServerFile = (path: string) =>
  /(?:^|[\\/])(?:\+server|[^\\/]*\.server)\.ts$/.test(path) ||
  /[\\/]lib[\\/]server[\\/]/.test(path);

export function* browserSources(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (
        ['node_modules', 'generated', 'dist', '.svelte-kit', 'build'].includes(
          entry.name,
        )
      )
        continue;
      yield* browserSources(path);
    } else if (
      /\.(ts|svelte)$/.test(entry.name) &&
      !/\.(test|spec)\.ts$/.test(entry.name) &&
      !isServerFile(path)
    ) {
      yield path;
    }
  }
}

/** Every browser source under the directories that reaches for a codec, with what it reaches for. */
export function codecFindings(directories: string[]) {
  const found: { file: string; names: string[] }[] = [];
  for (const directory of directories) {
    if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory())
      continue;
    for (const file of browserSources(directory)) {
      const names = findCodecAccess(readFileSync(file, 'utf8'));
      if (names.length > 0) found.push({ file, names });
    }
  }
  return found;
}

export const browserDirectories = [
  join(root, 'packages/components/src'),
  join(root, 'applications/temporal-ui/src'),
];

if (import.meta.main) {
  const directories =
    process.argv.slice(2).length > 0
      ? process.argv.slice(2)
      : browserDirectories;
  const findings = codecFindings(directories);
  for (const { file, names } of findings)
    for (const name of names)
      console.error(
        `${relative(root, file)}: browser code reaches for a codec (${name})`,
      );
  if (findings.length === 0)
    console.log('No browser code holds a codec endpoint or a credential.');
  process.exit(findings.length === 0 ? 0 : 1);
}
