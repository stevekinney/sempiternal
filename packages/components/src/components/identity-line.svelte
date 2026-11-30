<script lang="ts">
  // A worker's identity as the second line under its key: the kind in words, then the identity in
  // monospace. The identity is one unbroken string (a break inside `payments@host-7` splits it into
  // two words that read as two identifiers), so where the line is too narrow it is the kind that
  // wraps above it, never the identity.
  let { identity }: { identity: string } = $props();
</script>

<span class="identity" data-worker-identity>
  Identity <code>{identity}</code>
</span>

<style>
  .identity {
    color: var(--cinder-text-muted);
    font-size: 0.9em;
  }
  code {
    font-family: var(--cinder-font-mono);
    white-space: nowrap;
  }
</style>
