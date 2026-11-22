import type { TaskQueueDiagnosis } from '../task-queue-diagnosis.js';

type Row = TaskQueueDiagnosis['rows'][number];
type Sample = Row['samples'][number];
type Finding = Row['findings'][number];

function timeNanoseconds(time: { seconds: string; nanos: number }) {
  return BigInt(time.seconds) * 1_000_000_000n + BigInt(time.nanos);
}

export function explainQueueFindings(
  samples: Sample[],
  telemetry?: Row['telemetry'],
): Finding[] {
  const latest = samples.length - 1;
  const current = samples[latest]!;
  const first = samples[0]!;
  const result: Finding[] = [];
  if (current.pollers.state === 'reported' && current.pollers.data.count === 0)
    result.push({
      code: 'no-recent-pollers',
      summary: 'Temporal reported zero recent pollers for this task type.',
      evidence: [{ sample: latest, section: 'pollers' }],
      nextCheck:
        'Check whether the Workers are running and polling this queue and task type.',
    });
  const gap =
    current.statistics.state === 'reported' &&
    current.statistics.data.tasksAddRate >
      current.statistics.data.tasksDispatchRate;
  if (
    latest > 0 &&
    first.statistics.state === 'reported' &&
    current.statistics.state === 'reported'
  ) {
    const before = first.statistics.data;
    const after = current.statistics.data;
    const ageGrew =
      before.approximateBacklogAge &&
      after.approximateBacklogAge &&
      timeNanoseconds(after.approximateBacklogAge) >
        timeNanoseconds(before.approximateBacklogAge);
    const countGrew =
      BigInt(after.approximateBacklogCount) >
      BigInt(before.approximateBacklogCount);
    const evidence = [
      { sample: 0, section: 'statistics' as const },
      { sample: latest, section: 'statistics' as const },
    ];
    if (countGrew)
      result.push({
        code: 'backlog-growing',
        summary: `Approximate backlog increased from ${before.approximateBacklogCount} to ${after.approximateBacklogCount} tasks.`,
        evidence,
        nextCheck:
          'Compare schedule-to-start delay, execution slots, and dispatch limits before changing capacity.',
      });
    if (ageGrew && BigInt(after.approximateBacklogCount) > 0n)
      result.push({
        code: 'backlog-aging',
        summary:
          'The approximate age of the backlog increased between samples.',
        evidence,
        nextCheck:
          'Inspect the oldest waiting task and its routing before changing capacity.',
      });
  }
  if (current.configuration.state === 'reported') {
    const { configuredRequestsPerSecond, effectiveRequestsPerSecond, source } =
      current.configuration.data;
    if (
      configuredRequestsPerSecond !== undefined ||
      (effectiveRequestsPerSecond !== undefined &&
        (source === 'worker' || source === 'api'))
    )
      result.push({
        code: 'rate-limit-configured',
        summary:
          configuredRequestsPerSecond === undefined
            ? `Temporal reported an effective queue limit of ${effectiveRequestsPerSecond} tasks per second.`
            : `Temporal reported a configured queue limit of ${configuredRequestsPerSecond} tasks per second.`,
        evidence: [{ sample: latest, section: 'configuration' }],
        nextCheck:
          'Check whether dispatch is consistently reaching the effective limit.',
      });
  }
  if (
    current.statistics.state === 'reported' &&
    current.statistics.data.rateLimitingActive
  )
    result.push({
      code: 'rate-limit-active',
      summary: 'Temporal reported active dispatch rate limiting.',
      evidence: [{ sample: latest, section: 'statistics' }],
      nextCheck:
        'Inspect effective queue and fairness limits before changing Worker count.',
    });
  if (current.versions.state === 'reported') {
    for (const { target, count, unknownPollers } of current.versions.data) {
      if (target.type === 'unversioned' || count !== 0 || unknownPollers !== 0)
        continue;
      const version =
        target.type === 'version'
          ? `${target.deployment}/${target.buildId}`
          : target.version;
      result.push({
        code: 'routed-build-no-pollers',
        summary: `Routing includes ${version}, and Temporal reported no matching recent pollers in this observation.`,
        evidence: [{ sample: latest, section: 'versions' }],
        nextCheck:
          'Inspect the target build and confirm its Workers are polling this task type.',
      });
    }
  }
  const waiting =
    current.statistics.state === 'reported' &&
    BigInt(current.statistics.data.approximateBacklogCount) > 0n;
  if (
    waiting &&
    telemetry?.state === 'reported' &&
    telemetry.data.availableSlots === 0 &&
    (telemetry.data.usedSlots ?? 0) > 0
  )
    result.push({
      code: 'slots-exhausted',
      summary:
        'The telemetry source reported all execution slots in use while work was waiting.',
      evidence: [
        { sample: latest, section: 'telemetry' },
        { sample: latest, section: 'statistics' },
      ],
      nextCheck:
        'Check CPU, memory, and Activity execution or downstream latency to choose the capacity change.',
    });
  if (waiting && telemetry?.state === 'reported' && telemetry.data.limits) {
    const { limits } = telemetry.data;
    const reached = (['cpuUtilization', 'memoryUtilization'] as const).filter(
      (field) => {
        const limit = limits[field];
        return limit !== undefined && (telemetry.data[field] ?? 0) >= limit;
      },
    );
    if (reached.length)
      result.push({
        code: 'resource-limit-reached',
        summary: `Worker ${reached.map((field) => (field === 'cpuUtilization' ? 'CPU' : 'memory')).join(' and ')} reached the host's utilization limit while work was waiting.`,
        evidence: [
          { sample: latest, section: 'telemetry' },
          { sample: latest, section: 'statistics' },
        ],
        nextCheck:
          'Check how utilization changes with load and review per-Worker resources before raising slot limits.',
      });
    if (
      limits.downstreamLatencyP95Ms !== undefined &&
      (telemetry.data.downstreamLatencyP95Ms ?? 0) >
        limits.downstreamLatencyP95Ms
    )
      result.push({
        code: 'downstream-latency-limit-exceeded',
        summary:
          'Downstream P95 latency exceeded the host limit while work was waiting.',
        evidence: [
          { sample: latest, section: 'telemetry' },
          { sample: latest, section: 'statistics' },
        ],
        nextCheck:
          'Investigate the downstream dependency before increasing Activity concurrency.',
      });
  }
  const missing = [
    ...(current.statistics.state !== 'reported' ? ['statistics' as const] : []),
    ...(current.pollers.state !== 'reported' ? ['pollers' as const] : []),
    ...(current.versions.state !== 'reported' ||
    current.versions.data.some((entry) => entry.unknownPollers > 0)
      ? ['versions' as const]
      : []),
  ];
  if (missing.length || !result.length)
    result.push({
      code: 'insufficient-evidence',
      summary: missing.length
        ? `The available observations cannot answer every capacity question (${missing.join(', ')}).`
        : 'These observations do not establish a capacity bottleneck.',
      evidence: (missing.length ? missing : ['statistics' as const]).map(
        (section) => ({ sample: latest, section }),
      ),
      nextCheck: missing.length
        ? 'Inspect each missing observation for an access error, an unavailable server feature, or absent poller version metadata.'
        : gap || latest > 0
          ? 'Check schedule-to-start delay, Worker slot utilization, and Activity latency for this task type.'
          : 'Take a second sample to distinguish a snapshot from a trend.',
    });
  return result;
}
