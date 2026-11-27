<script lang="ts">
  import { Badge } from '@lostgradient/cinder';
  import { toneOf, type Tone } from '../lib/status-tone.js';

  // The badge never splits across lines, so a status mentioned mid-sentence reads as one unit.
  let { word, tone }: { word: string; tone?: Tone } = $props();
</script>

<span class="status" data-status-badge>
  <Badge size="sm" variant={tone ?? toneOf(word)}>{word}</Badge>
</span>

<style>
  .status {
    display: inline-block;
    white-space: nowrap;
    vertical-align: baseline;
  }
</style>
