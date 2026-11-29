// One word-to-colour map for every status, so the same word reads the same everywhere.
export type Tone =
  'success' | 'warning' | 'danger' | 'info' | 'accent' | 'neutral';

export const statusTones: Readonly<Record<string, Tone>> = {
  Healthy: 'success',
  Approved: 'success',
  Registered: 'success',
  Active: 'success',
  Completed: 'success',
  Verified: 'success',
  Observed: 'success',
  Accepted: 'success',
  Current: 'success',
  Connected: 'success',
  Replicating: 'success',
  // Cinder paints `info` like neutral on purpose (COR-2314), so a live state has no tone of its own
  // there. Running takes the accent, the one hue that stands apart from the neutral Completed.
  Running: 'accent',
  Started: 'neutral',
  Ramping: 'info',
  Verifying: 'info',
  'Not yet observed': 'info',
  'This cluster': 'accent',
  Deleting: 'warning',
  'Shutting down': 'warning',
  'Shut down': 'neutral',
  Paused: 'warning',
  Draining: 'warning',
  Unknown: 'warning',
  Unconfirmed: 'warning',
  'Not replicating': 'warning',
  'Timed out': 'warning',
  Failed: 'danger',
  'Failed twice': 'danger',
  Rejected: 'danger',
  Unreachable: 'danger',
  'Heartbeat stopped': 'danger',
  Disconnected: 'danger',
  Stuck: 'danger',
  Terminated: 'neutral',
  Canceled: 'neutral',
  'Continued as new': 'neutral',
};

/** The tone of a status word; a word with no entry is neutral. */
export function toneOf(word: string): Tone {
  return Object.hasOwn(statusTones, word)
    ? (statusTones[word] as Tone)
    : 'neutral';
}
