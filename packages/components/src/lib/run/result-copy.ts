// What each closing status means and what its result carries, for the closed run's reading notes.

export const resultLabels = {
  completed: 'Completed',
  failed: 'Failed',
  'timed-out': 'Timed out',
  canceled: 'Canceled',
  terminated: 'Terminated',
  'continued-as-new': 'Continued as new',
} as const;

export type ResultStatus = keyof typeof resultLabels;

export const resultCarries: Record<ResultStatus, string> = {
  completed: 'The encoded result payloads',
  failed: 'The failure, a retry state, and a next run when the run was retried',
  'timed-out': 'A retry state, and a next run when the run was retried',
  canceled: 'The cancellation details',
  terminated: 'The reason and details given by whoever terminated it',
  'continued-as-new': 'The run it continued into',
};

export const retryStateText: Record<string, string> = {
  unspecified: 'The server recorded no retry state.',
  'in-progress': 'A retry was still under way when the run closed.',
  'non-retryable-failure':
    'The failure was marked non-retryable, so no retry was attempted.',
  timeout: 'A timeout ended the retries.',
  'maximum-attempts-reached': 'The retry policy allowed no more attempts.',
  'retry-policy-not-set': 'No retry policy applied, so the run did not retry.',
  'internal-server-error':
    'The server hit an internal error while deciding to retry.',
  'cancel-requested': 'A cancellation request stopped the retries.',
  unknown:
    'The server reported a retry state this toolkit does not name; the code is kept beside it.',
};
