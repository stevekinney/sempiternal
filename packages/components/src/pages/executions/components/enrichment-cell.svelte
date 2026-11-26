<script lang="ts">
  import { Badge } from '@lostgradient/cinder';
  import { codeLabels, type RowDetail } from '../lib/enrichment.js';

  let { detail }: { detail: RowDetail } = $props();
</script>

{#if detail.state === 'observed'}
  <span class="enriched">{detail.text}</span>
{:else if detail.state === 'unavailable'}
  <span class="enriched">
    <Badge
      size="sm"
      variant={detail.code === 'FORBIDDEN' ? 'warning' : 'neutral'}
    >
      {codeLabels[detail.code] ?? detail.code}
    </Badge>
  </span>
{:else}
  <span class="enriched muted">Not requested</span>
{/if}

<style>
  .enriched {
    font-size: var(--cinder-text-sm);
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--cinder-text-muted);
  }
</style>
