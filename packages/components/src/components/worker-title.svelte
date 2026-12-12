<script lang="ts">
  // A worker's title in a list: its key, then its identity. In a table the identity is two lines under
  // the key, the kind in words and then the identity in monospace on a line of its own: the identity
  // is one unbroken string (a break inside `payments@host-7` splits it into two words that read as two
  // identifiers), and held on lines of their own the column needs only the identity's width, which
  // keeps the seven-column Workers table a table from 790px of column. In a stacked card the two are
  // fields like the card's others (owner, 2026-11-30): `Worker` and `Identity` in the card's label
  // column, each beside its value, in the finger-tall band of a table with `bands`.
  import { Link } from '@lostgradient/cinder';

  let {
    workerKey,
    href,
    identity,
    label = 'Worker',
    keyIsIdentity = false,
    breakable = false,
  }: {
    workerKey: string;
    href?: string;
    identity?: string;
    /** The title column's header, said beside the key in a card. */
    label?: string;
    /**
     * The title is the worker's identity, not its key (a poller no listed worker matches), so it
     * stays on one line in a card as the identity under a key does.
     */
    keyIsIdentity?: boolean;
    /**
     * Let an identity that does not fit its column break where the line ends, instead of holding
     * the table wider than its box. An identity that fits stays on one line. The task queue's
     * pollers set it, where four columns share the room; the Workers list keeps an identity whole in a table, and a stacked card always breaks one that
     * is longer than its line.
     */
    breakable?: boolean;
  } = $props();
</script>

<span class="title" data-breakable={breakable ? '' : undefined}>
  <!-- The table's header names the column; in a card this repeats it where the eye reads it. -->
  <span class="label kind" aria-hidden="true">{label}</span>
  <span
    class="key"
    class:plain={!href}
    data-key-identity={keyIsIdentity ? '' : undefined}
  >
    {#if href}<Link {href}><code>{workerKey}</code></Link>{:else}<code>
        {workerKey}
      </code>{/if}
  </span>
  {#if identity !== undefined}<span class="identity" data-worker-identity>
      <span class="label">Identity</span>
      <code>{identity}</code>
    </span>{/if}
</span>

<style>
  .title {
    display: grid;
    gap: var(--cinder-space-1);
    justify-items: start;
  }
  .kind {
    display: none;
  }
  .key:not(.plain) {
    padding: var(--cinder-ring-width);
  }
  .identity {
    display: grid;
    justify-items: start;
    color: var(--cinder-text-muted);
    font-size: 0.9em;
  }
  code {
    font-family: var(--cinder-font-mono);
    white-space: nowrap;
  }
  /* A breakable identity, and a key that stands in for one, wraps only where the column has no more
     room, and breaks anywhere, since an identity is one string with no spaces. */
  .title[data-breakable] code {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  /* A card's label column is Cinder's, and its fields stand a card's field gap apart. */
  @container cinder-table not (min-width: 640px) {
    .title {
      grid-template-columns:
        var(--_cinder-table-stack-label-size, 6.5rem)
        minmax(0, 1fr);
      column-gap: var(--cinder-space-3);
      row-gap: var(--cinder-space-1);
      align-items: center;
      inline-size: 100%;
    }
    .kind {
      display: block;
    }
    .identity {
      display: contents;
      font-size: inherit;
    }
    .label {
      color: var(--cinder-text-muted);
      font-family: var(--cinder-font-sans);
      font-size: var(--cinder-text-sm);
      font-weight: var(--cinder-font-normal);
    }
    .key,
    .identity code {
      display: flex;
      align-items: center;
      min-block-size: var(--fit-field-band, auto);
      min-inline-size: 0;
    }
    /* Cinder sets a card's title a step larger than its fields; the key and the identity are
       fields here, so they take a field's size, and monospace at 0.9em of it, as every other
       identifier in the card is drawn. */
    .title {
      font-size: var(--cinder-text-sm);
      font-weight: var(--cinder-font-normal);
    }
    .title code {
      font-size: 0.9em;
    }
    /* A worker key can be longer than the value column. The table keeps it on one line. */
    .key:not([data-key-identity]) code {
      white-space: normal;
      overflow-wrap: anywhere;
    }
    /* An identity is one string with no spaces and can be longer than the value column, so in a
       card it breaks where the line ends rather than running past the page's edge. */
    .identity code {
      color: var(--cinder-text-muted);
      white-space: normal;
      overflow-wrap: anywhere;
    }
    .label {
      display: flex;
      align-items: center;
      min-block-size: var(--fit-field-band, auto);
    }
    /* A key can wrap, so its label stands beside its first line, not between its lines: both start
       at the top of the row, with the room a one-line value has above it in its band. */
    .label.kind,
    .key {
      align-self: start;
      align-items: flex-start;
      padding-block: calc((var(--fit-field-band, 1lh) - 1lh) / 2);
    }
    .key:not(.plain) {
      padding-block: max(
        var(--cinder-ring-width),
        calc((var(--fit-field-band, 1lh) - 1lh) / 2)
      );
      padding-inline: 0;
    }
    /* A key with no link is a bare `code` in a smaller face. As a flex item it would take a shorter
       line of its own and sit above its label's baseline; in a block it sits on the row's line. */
    .key.plain {
      display: block;
    }
  }
  @container cinder-table (width < 16rem) {
    /* Give identifiers the full row when there is little room at enlarged text sizes. */
    .title {
      grid-template-columns: minmax(0, 1fr);
    }
    .title code {
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
</style>
