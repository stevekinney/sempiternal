// A direct command with a read-back, as steps: preflight (the host reported the call available),
// dispatched, accepted, then seen in Describe. Pause, Resume and the version change are all this
// one shape. Nothing here retries: a command whose outcome is unknown ends the pipeline there, and
// the person checks the command journal and what Temporal shows before anything is sent again.
import { TemporalOperationError, type OperationError } from 'sempiternal-web';

export type PipelinePhase =
  | 'idle'
  | 'sending'
  /** Accepted; Describe is being read for the change. */
  | 'checking'
  | 'seen'
  /** Accepted, and this page cannot see the change yet, so it says it is waiting and stops looking. */
  | 'waiting'
  /** Accepted, and Describe did not show the change while this page looked. */
  | 'not-seen'
  /** Sent, and the answer was lost. */
  | 'unknown'
  /** The call was refused or failed with a known outcome. */
  | 'failed';

/**
 * `unknown` and `waiting` are the two ways a step ends without finishing: neither draws a busy
 * indicator, because nothing on this page is working. `unknown` is a request whose outcome nobody
 * knows; `waiting` is a change this page cannot see yet.
 */
export type StepState = 'done' | 'active' | 'pending' | 'unknown' | 'waiting';

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Describe is read up to this many times, a second and a half apart, after a command is accepted. */
export const lookAttempts = 6;
export const lookEveryMilliseconds = 1_500;

export function createPipeline(options: {
  /** Sends the command. */
  send: () => Promise<unknown>;
  /** Reads Describe again and says whether it shows the change. */
  seen: () => Promise<boolean>;
  /** False when nothing this page can read will show the change yet (a target build with no worker). */
  canSee?: () => boolean;
}) {
  let phase = $state<PipelinePhase>('idle');
  let error = $state.raw<OperationError | undefined>();
  let generation = 0;

  async function start() {
    if (phase === 'sending' || phase === 'checking' || phase === 'unknown')
      return;
    const mine = ++generation;
    phase = 'sending';
    error = undefined;
    try {
      await options.send();
    } catch (cause) {
      if (mine !== generation) return;
      if (cause instanceof TemporalOperationError) {
        error = cause.detail;
        phase = cause.detail.code === 'UNKNOWN_OUTCOME' ? 'unknown' : 'failed';
      } else {
        error = {
          code: 'INTERNAL',
          operationId: 'workflow',
          message: 'The request could not be completed.',
          retry: 'unknown',
          outcome: 'not-dispatched',
        };
        phase = 'failed';
      }
      return;
    }
    if (mine !== generation) return;
    if (options.canSee?.() === false) {
      phase = 'waiting';
      return;
    }
    phase = 'checking';
    for (let attempt = 0; attempt < lookAttempts; attempt += 1) {
      if (attempt > 0) await wait(lookEveryMilliseconds);
      if (mine !== generation) return;
      let shown = false;
      try {
        shown = await options.seen();
      } catch {
        shown = false;
      }
      if (mine !== generation) return;
      if (shown) {
        phase = 'seen';
        return;
      }
    }
    phase = 'not-seen';
  }

  return {
    get phase() {
      return phase;
    },
    get error() {
      return error;
    },
    /** True while the pipeline is on screen in place of the control that starts it. */
    get shown() {
      return phase !== 'idle' && phase !== 'failed';
    },
    start,
    /** Back to the control. An unknown outcome is kept: it blocks a retry until the person has checked. */
    reset() {
      if (phase === 'unknown' || phase === 'sending' || phase === 'checking')
        return;
      generation += 1;
      phase = 'idle';
      error = undefined;
    },
    dispose() {
      generation += 1;
    },
  };
}

export type Pipeline = ReturnType<typeof createPipeline>;

export type PipelineStep = {
  id: string;
  label: string;
  description?: string;
  state: StepState;
};

/**
 * The four steps of a pipeline as they stand in a phase. An unknown outcome ends the pipeline on a
 * stopped step, never a busy one, and says nothing was confirmed after dispatch.
 */
export function stepsOf(
  phase: PipelinePhase,
  labels: {
    preflight: string;
    accepted?: string;
    verify: string;
    verifyDescription?: string;
    waiting?: { label: string; description: string };
  },
): PipelineStep[] {
  const done = (index: number): StepState => {
    const reached: Record<PipelinePhase, number> = {
      idle: 0,
      sending: 1,
      checking: 3,
      seen: 4,
      waiting: 3,
      'not-seen': 3,
      unknown: 2,
      failed: 1,
    };
    const at = reached[phase];
    if (index < at) return 'done';
    if (index === at) {
      if (phase === 'sending' || phase === 'checking') return 'active';
      return phase === 'unknown' || phase === 'failed' ? 'unknown' : 'waiting';
    }
    return 'pending';
  };
  const verify =
    phase === 'waiting' && labels.waiting !== undefined
      ? labels.waiting
      : phase === 'not-seen'
        ? {
            label: 'Not seen yet',
            description:
              'Describe did not show it while this page looked. The run header reads it again when you return to the tab.',
          }
        : phase === 'unknown'
          ? {
              label: labels.verify,
              description: 'Not known: the outcome of the request is unknown.',
            }
          : { label: labels.verify, description: labels.verifyDescription };
  const states = [0, 1, 2, 3].map(done);
  // A pipeline that stopped on a step marks every step after it stopped too, so no later step is
  // left looking as if it would still happen.
  const first = states.findIndex(
    (state) => state === 'unknown' || state === 'waiting',
  );
  const stopped =
    first === -1
      ? states
      : states.map((state, index) =>
          index >= first ? (states[first] as StepState) : state,
        );
  return [
    {
      id: 'preflight',
      label: 'Preflight',
      description: labels.preflight,
      state: stopped[0] as StepState,
    },
    { id: 'dispatch', label: 'Dispatched', state: stopped[1] as StepState },
    {
      id: 'accepted',
      label: 'Accepted',
      ...(labels.accepted === undefined
        ? {}
        : { description: labels.accepted }),
      state: stopped[2] as StepState,
    },
    {
      id: 'verify',
      label: verify.label,
      ...(verify.description === undefined
        ? {}
        : { description: verify.description }),
      state: stopped[3] as StepState,
    },
  ];
}
