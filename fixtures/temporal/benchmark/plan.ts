export const workloads = [
  'short-workflow',
  'activity-heavy',
  'long-timer',
  'held-update',
  'agent-loop',
  'fan-out',
  'artifact',
  'burst',
  'noisy-tenant',
  'worker-failure',
] as const;

export type Workload = (typeof workloads)[number];

export type Offer = {
  index: number;
  atMs: number;
  deadlineMs: number;
  cohort: string;
  measured: boolean;
};

type Phase = {
  start: number;
  seconds: number;
  rate: number;
  deadline: number;
  cohort: string;
  measured?: boolean;
};

const steady = (rate: number, deadline: number, cohort = 'steady'): Phase[] => [
  { start: 0, seconds: 15, rate, deadline, cohort, measured: false },
  { start: 15, seconds: 60, rate, deadline, cohort },
];

const phases: Record<Workload, Phase[]> = {
  'short-workflow': steady(10, 5),
  'activity-heavy': steady(2, 30),
  'long-timer': [
    { start: 0, seconds: 30, rate: 1, deadline: 330, cohort: 'timer' },
  ],
  'held-update': steady(2, 30),
  'agent-loop': steady(1, 30),
  'fan-out': steady(2, 20),
  artifact: steady(2, 15),
  burst: [
    { start: 0, seconds: 30, rate: 5, deadline: 30, cohort: 'before' },
    { start: 30, seconds: 10, rate: 50, deadline: 30, cohort: 'burst' },
    { start: 40, seconds: 30, rate: 5, deadline: 30, cohort: 'after' },
  ],
  'noisy-tenant': [
    { start: 0, seconds: 60, rate: 2, deadline: 6, cohort: 'quiet' },
    { start: 15, seconds: 30, rate: 20, deadline: 91, cohort: 'noisy' },
  ],
  'worker-failure': [
    { start: 0, seconds: 60, rate: 2, deadline: 30, cohort: 'recovery' },
  ],
};

export function planOffers(workload: Workload, smoke: boolean): Offer[] {
  const schedule = phases[workload].filter(
    (phase) => !smoke || phase.measured !== false,
  );
  // Keep the full start schedule for workloads whose fault or fairness probes
  // depend on wall-clock offsets. Reduce repetitions and steady-state traffic.
  const fullSchedule = [
    'long-timer',
    'noisy-tenant',
    'worker-failure',
  ].includes(workload);
  const origin = smoke && !fullSchedule ? schedule[0]!.start : 0;
  return schedule
    .flatMap((phase) =>
      Array.from(
        {
          length:
            smoke && !fullSchedule
              ? Math.min(2, phase.rate)
              : phase.rate * phase.seconds,
        },
        (_, sample) => ({
          atMs:
            (phase.start - origin) * 1_000 +
            Math.floor((sample * 1_000) / phase.rate),
          deadlineMs: phase.deadline * 1_000,
          cohort: phase.cohort,
          measured: phase.measured ?? true,
        }),
      ),
    )
    .sort((left, right) => left.atMs - right.atMs)
    .map((offer, index) => ({ ...offer, index }));
}

export function phaseBoundaries(offers: Offer[]): number[] {
  const times = new Set([0]);
  const cohorts = new Set<string>();
  for (const offer of offers) {
    const phase = JSON.stringify([offer.cohort, offer.measured]);
    if (!cohorts.has(phase)) {
      times.add(offer.atMs);
      cohorts.add(phase);
    }
  }
  const final = offers.at(-1);
  if (final) times.add(final.atMs);
  return [...times].sort((left, right) => left - right);
}
