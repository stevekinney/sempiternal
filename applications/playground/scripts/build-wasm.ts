import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { constants, createBrotliCompress, createGzip } from 'node:zlib';

const app = fileURLToPath(new URL('..', import.meta.url));
const cli = fileURLToPath(new URL('../../../cli/', import.meta.url));
const source = join(app, 'wasm');
const output = join(app, 'public', 'engine');
const sqliteVersion = 'v0.37.0';
const go = (args: string[], cwd = cli) =>
  execFileSync('go', args, { cwd, encoding: 'utf8' }).trim();
const brotliQuality = 9;
const sources = (await readdir(source)).sort();
const fingerprint = createHash('sha256');
for (const path of [
  fileURLToPath(import.meta.url),
  join(cli, 'go.mod'),
  join(cli, 'go.sum'),
  ...sources.map((name) => join(source, name)),
])
  fingerprint.update(await readFile(path));
fingerprint.update(go(['version']));
fingerprint.update(sqliteVersion);
fingerprint.update(process.versions.zlib);
const buildID = fingerprint.digest('hex');

const metadataPath = join(output, 'build.json');
const cached = await readFile(metadataPath, 'utf8').catch(() => '');
if (
  cached.includes(buildID) &&
  (
    await Promise.all(
      ['temporal.br', 'temporal.gz', 'wasm_exec.js'].map((name) =>
        stat(join(output, name)).then(
          ({ size }) => size > 0,
          () => false,
        ),
      ),
    )
  ).every(Boolean)
) {
  console.log(cached);
  process.exit(0);
}

const temporary = await mkdtemp(join(tmpdir(), 'temporal-playground-'));
try {
  const { Dir: upstream } = JSON.parse(
    go(['mod', 'download', '-json', 'go.temporal.io/server']),
  );
  if (typeof upstream !== 'string')
    throw new Error('Temporal Server module is unavailable.');
  const server = join(temporary, 'server');
  await cp(upstream, server, { recursive: true });
  execFileSync('chmod', ['-R', 'u+w', server]);
  execFileSync('patch', ['-p1', '-i', join(source, 'temporal-sqlite.patch')], {
    cwd: server,
    stdio: 'inherit',
  });

  const module = join(temporary, 'playground');
  await mkdir(module);
  for (const file of ['go.mod', 'go.sum'])
    await cp(join(cli, file), join(module, file));
  for (const file of sources.filter((name) => name.endsWith('.go')))
    await cp(join(source, file), join(module, file));
  go(
    [
      'mod',
      'edit',
      '-replace=go.temporal.io/server=../server',
      `-require=github.com/ncruces/go-sqlite3@${sqliteVersion}`,
    ],
    module,
  );

  const wasm = join(temporary, 'temporal.wasm');
  execFileSync(
    'go',
    [
      'build',
      '-mod=mod',
      '-trimpath',
      '-buildvcs=false',
      `-ldflags=-s -w -X main.buildID=${buildID.slice(0, 16)}`,
      '-gcflags=all=-l',
      '-o',
      wasm,
      '.',
    ],
    {
      cwd: module,
      stdio: 'inherit',
      env: { ...process.env, GOOS: 'js', GOARCH: 'wasm' },
    },
  );

  const assets = join(temporary, 'engine');
  await mkdir(assets);
  await Promise.all([
    pipeline(
      createReadStream(wasm),
      createBrotliCompress({
        params: {
          [constants.BROTLI_PARAM_QUALITY]: brotliQuality,
          [constants.BROTLI_PARAM_SIZE_HINT]: (await stat(wasm)).size,
        },
      }),
      createWriteStream(join(assets, 'temporal.br')),
    ),
    pipeline(
      createReadStream(wasm),
      createGzip({ level: 9 }),
      createWriteStream(join(assets, 'temporal.gz')),
    ),
    cp(
      join(go(['env', 'GOROOT']), 'lib', 'wasm', 'wasm_exec.js'),
      join(assets, 'wasm_exec.js'),
    ),
  ]);
  const sizes = {
    buildID,
    wasmBytes: (await stat(wasm)).size,
    brotliBytes: (await stat(join(assets, 'temporal.br'))).size,
    gzipBytes: (await stat(join(assets, 'temporal.gz'))).size,
  };
  await mkdir(output, { recursive: true });
  for (const file of await readdir(assets)) {
    const staged = join(output, `${file}.${process.pid}.tmp`);
    await cp(join(assets, file), staged);
    await rename(staged, join(output, file));
  }
  await writeFile(metadataPath, JSON.stringify(sizes) + '\n');
  console.log(sizes);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
