import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { bundleWorkflowCode } from '@temporalio/worker';
import { z } from 'zod';
import toolchain from '../../../tooling/toolchain.json' with { type: 'json' };
import { workloads } from './plan.ts';
import { benchmarkTrial, type Candidate } from './trial.ts';

const { values } = parseArgs({
  options: {
    workload: { type: 'string', multiple: true },
    'candidate-config': { type: 'string' },
    seed: { type: 'string', default: '28' },
    output: { type: 'string' },
    smoke: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});
if (values.help) {
  process.stdout.write(
    `Usage: pnpm benchmark [--workload ID] [--smoke] [--seed N] [--candidate-config PATH] [--output PATH]\nWorkloads: ${workloads.join(', ')}\n`,
  );
} else {
  const cancellation = new AbortController();
  const cancel = () => cancellation.abort(new Error('Benchmark interrupted'));
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  const candidate: Candidate = values['candidate-config']
    ? z
        .strictObject({
          name: z.string().min(1),
          address: z.string().regex(/^(?:\[[0-9a-f:]+\]|[\w.-]+):[0-9]+$/i),
          tls: z.boolean().default(true),
          metadata: z.strictObject({
            persistence: z.string().min(1),
            placement: z.string().min(1),
            cpuLimit: z.string().min(1),
            memoryLimit: z.string().min(1),
            dynamicFlags: z.array(z.string()),
          }),
        })
        .parse(JSON.parse(await readFile(values['candidate-config'], 'utf8')))
    : {
        name: 'embedded-sqlite',
        tls: false,
        metadata: {
          persistence: 'SQLite',
          dynamicFlags: toolchain.featureFlags.standard,
        },
      };
  const selected = z
    .array(z.enum(workloads))
    .parse(values.workload ?? workloads);
  const seed = z.coerce.number().int().nonnegative().parse(values.seed);
  const directory = await mkdtemp(join(tmpdir(), 'temporal-benchmark-bundle-'));
  const hash = (value: string | Buffer) =>
    createHash('sha256').update(value).digest('hex');
  try {
    const { code } = await bundleWorkflowCode({
      workflowsPath: fileURLToPath(new URL('./workflows.ts', import.meta.url)),
      logger: {
        log() {},
        trace() {},
        debug() {},
        info() {},
        warn() {},
        error() {},
      },
    });
    const bundle = join(directory, 'benchmark-workflows.js');
    await writeFile(bundle, code);
    const results = [];
    const usageStart = process.resourceUsage();
    for (const workload of selected) {
      if (cancellation.signal.aborted) break;
      results.push(
        await benchmarkTrial({
          workload,
          candidate,
          seed,
          smoke: true,
          bundle,
          repetition: 0,
          signal: cancellation.signal,
        }),
      );
      if (!values.smoke && results.at(-1)?.passed) {
        for (
          let repetition = 1;
          repetition <= 3 && !cancellation.signal.aborted;
          repetition++
        ) {
          results.push(
            await benchmarkTrial({
              workload,
              candidate,
              seed,
              smoke: false,
              bundle,
              repetition,
              signal: cancellation.signal,
            }),
          );
        }
      }
    }
    const usageEnd = process.resourceUsage();
    const report = {
      version: 1,
      seed,
      revision: execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: fileURLToPath(new URL('../../../', import.meta.url)),
        encoding: 'utf8',
      }).trim(),
      sourceDirty:
        execFileSync('git', ['status', '--porcelain'], {
          cwd: fileURLToPath(new URL('../../../', import.meta.url)),
          encoding: 'utf8',
        }).trim().length > 0,
      bundleSha256: hash(code),
      lockfileSha256: hash(
        await readFile(new URL('../../../pnpm-lock.yaml', import.meta.url)),
      ),
      versions: {
        node: process.versions.node,
        sdk: toolchain.temporalSdk,
        pnpm: toolchain.pnpm,
      },
      host: {
        platform: platform(),
        arch: arch(),
        cpus: cpus().length,
        memoryBytes: totalmem(),
      },
      candidate: {
        name: candidate.name,
        tls: candidate.tls,
        ...candidate.metadata,
      },
      worker: {
        workflowSlots: 8,
        activitySlots: 8,
        pollersPerType: 1,
        cachedWorkflows: 0,
        fairnessActivitySlots: 1,
      },
      dataConverter: 'default',
      transports: {
        execution: 'temporal-grpc',
        agentLoop: 'stdio-mcp',
        artifact: 'http',
      },
      generatorResources: {
        userCpuMicros: usageEnd.userCPUTime - usageStart.userCPUTime,
        systemCpuMicros: usageEnd.systemCPUTime - usageStart.systemCPUTime,
        peakRssKiB: usageEnd.maxRSS,
      },
      results,
      passed:
        !cancellation.signal.aborted && results.every((trial) => trial.passed),
    };
    const content = JSON.stringify(report, null, 2) + '\n';
    if (values.output)
      await writeFile(values.output, content, { flag: 'wx', mode: 0o600 });
    else process.stdout.write(content);
    if (!report.passed) process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
    await rm(directory, { recursive: true, force: true });
  }
}
