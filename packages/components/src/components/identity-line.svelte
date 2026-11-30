<script lang="ts">
  // A worker's identity as the lines under its key: the kind in words, then the identity in
  // monospace on a line of its own. The two are two lines at every width, on purpose: the identity is
  // one unbroken string (a break inside `payments@host-7` splits it into two words that read as two
  // identifiers), and a label that sometimes sat beside it and sometimes over it read as an accident.
  // Held on lines of their own, the column needs only the identity's width, which keeps the seven-column
  // table a table from 790px of column.
  let { identity }: { identity: string } = $props();
</script>

<span class="identity" data-worker-identity>
  <span>Identity</span>
  <code>{identity}</code>
</span>

<style>
  .identity {
    color: var(--cinder-text-muted);
    font-size: 0.9em;
    display: grid;
    justify-items: start;
  }
  code {
    font-family: var(--cinder-font-mono);
    white-space: nowrap;
  }
</style>
