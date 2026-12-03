<script lang="ts" module>
  // One word-to-color map for every status in the prototype, so the same word reads the same everywhere.
  // Cinder paints `info` as neutral on purpose (COR-2314), so a live state has no tone of its own there. Running takes the accent, the one hue that stands apart from the neutral Completed and Continued as new.
  type Tone = 'success' | 'warning' | 'danger' | 'info' | 'accent' | 'neutral';
  const tones: Record<string, Tone> = {
    Healthy: 'success', Approved: 'success', Registered: 'success', Active: 'success', Completed: 'success', Verified: 'success', Observed: 'success', Accepted: 'success', Current: 'success', Connected: 'success', Replicating: 'success', Running: 'accent', Started: 'neutral',
    Ramping: 'info', Verifying: 'info', 'Not yet observed': 'info', 'This cluster': 'accent',
    Deleting: 'warning', Paused: 'warning', Draining: 'warning', Unknown: 'warning', Unconfirmed: 'warning', 'Not replicating': 'warning', 'Timed out': 'warning',
    Failed: 'danger', 'Failed twice': 'danger', Rejected: 'danger', Unreachable: 'danger', 'Heartbeat stopped': 'danger', Disconnected: 'danger', Stuck: 'danger',
    Terminated: 'neutral', Canceled: 'neutral', 'Continued as new': 'neutral',
  };
  export const toneOf = (word: string): Tone => tones[word] ?? 'neutral';
</script>

<script lang="ts">
  import { Badge } from '@lostgradient/cinder';
  // The badge never splits across lines, so a status mentioned mid-sentence reads as one unit. The
  // markup has no surrounding whitespace, so punctuation after it sits flush.
  let { word, tone }: { word: string; tone?: Tone } = $props();
</script><span class="status"><Badge size="sm" variant={tone ?? toneOf(word)}>{word}</Badge></span><style>
  .status { display: inline-block; white-space: nowrap; vertical-align: baseline; }
</style>
