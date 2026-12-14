<script lang="ts">
  // Where an endpoint routes a call: to a worker (a namespace and a task queue, each linked when
  // the host links that page) or to an external service (an address). A target the gateway could
  // not classify is said to be unknown rather than guessed.
  import { Link } from '@lostgradient/cinder';
  import Address from '../../../components/address.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { targetLinks } from '../lib/target-links.js';
  import type { NexusEndpointTarget } from '../operations.js';

  let { target }: { target: NexusEndpointTarget } = $props();
  const host = getTemporalUiHost();
  const links = $derived(targetLinks(host(), target));
  const namespaceHref = $derived(links.namespaceHref);
  const queueHref = $derived(links.queueHref);
</script>

{#if target.type === 'worker'}
  <span class="pairs" data-target="worker">
    <span class="muted">Namespace</span>
    {#if namespaceHref}<Link href={namespaceHref}>
        <code>{target.namespace}</code>
      </Link>{:else}<code>{target.namespace}</code>{/if}
    <span class="muted">Task queue</span>
    {#if queueHref}<Link href={queueHref}>
        <code>{target.taskQueue}</code>
      </Link>{:else}<code>{target.taskQueue}</code>{/if}
  </span>
{:else if target.type === 'external'}
  <span data-target="external">
    <Address value={target.url} label="Copy endpoint URL" />
  </span>
{:else}
  <span class="muted" data-target="unknown">
    Not known: this server reported a target this page does not recognize.
  </span>
{/if}

<style>
  .pairs {
    display: grid;
    grid-template-columns: auto 1fr;
    /* The namespace and the task queue are each a link one line tall, so their rows stand 6px apart:
       their centres then sit more than 24px apart, the touch minimum, and a finger meant for one
       does not land on the other. */
    gap: var(--cinder-space-1-5) var(--cinder-space-3);
    align-items: baseline;
  }
  code {
    font-family: var(--cinder-font-mono);
    /* A task queue is one identifier: it moves to the next line whole instead of breaking at a hyphen. */
    overflow-wrap: break-word;
  }
  @media (min-width: 640px) {
    .pairs code {
      white-space: nowrap;
    }
  }
  .muted {
    color: var(--cinder-text-muted);
    font-size: 0.9em;
  }
</style>
