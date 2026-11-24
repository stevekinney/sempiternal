<script lang="ts">
  // What `nexus-endpoint.describe` reports for the endpoint a link named: identity, version,
  // target, the address Temporal gives it and when it was created and last changed. Read-only.
  // Every fact is one row of one list, so the keys and values share a style, and the version is
  // said once, in its own row.
  import {
    DescriptionList,
    Text,
    type DescriptionListItem,
  } from '@lostgradient/cinder';
  import type { Snippet } from 'svelte';
  import { approximateMilliseconds } from 'temporal-web';
  import { describeDescription } from '../lib/endpoint-facts.js';
  import type { NexusEndpoint } from '../operations.js';
  import EndpointTarget from './endpoint-target.svelte';

  let { endpoint }: { endpoint: NexusEndpoint } = $props();

  const description = $derived(describeDescription(endpoint.description));
  // A snippet declared in the markup is typed by svelte2tsx as a function, so it is named a Snippet
  // where the list takes one.
  const items = $derived<DescriptionListItem[]>([
    {
      term: 'Endpoint ID',
      definition: { type: 'code', value: endpoint.id },
      wide: true,
    },
    { term: 'Version', definition: `v${endpoint.version}` },
    {
      term: 'Handled by',
      definition:
        endpoint.target.type === 'worker'
          ? 'A worker'
          : endpoint.target.type === 'external'
            ? 'An external service'
            : 'Not known',
    },
    ...(endpoint.createdAt
      ? [
          {
            term: 'Created',
            definition: {
              type: 'timestamp' as const,
              value: approximateMilliseconds(endpoint.createdAt),
            },
          },
        ]
      : []),
    ...(endpoint.modifiedAt
      ? [
          {
            term: 'Last changed',
            definition: {
              type: 'timestamp' as const,
              value: approximateMilliseconds(endpoint.modifiedAt),
            },
          },
        ]
      : []),
    { term: 'Routes to', definition: routes as Snippet, wide: true },
    ...(endpoint.urlPrefix
      ? [
          {
            term: 'Address Temporal gives it',
            definition: { type: 'code' as const, value: endpoint.urlPrefix },
            wide: true,
          },
        ]
      : []),
    ...(description.state === 'text'
      ? [{ term: 'Description', definition: description.text, wide: true }]
      : description.state === 'encoded'
        ? [{ term: 'Description', definition: encoded as Snippet, wide: true }]
        : []),
  ]);
</script>

{#snippet routes()}
  <EndpointTarget target={endpoint.target} />
{/snippet}

{#snippet encoded()}
  {#if description.state === 'encoded'}
    <Text variant="caption" as="span">
      The description is encoded as <code>{description.encoding}</code> and is not
      shown, because a payload is decoded on purpose.
    </Text>
  {/if}
{/snippet}

<section
  class="detail"
  aria-labelledby="endpoint-detail-title"
  data-endpoint-detail={endpoint.id}
>
  <Text variant="h3" as="h2" id="endpoint-detail-title">
    Endpoint {endpoint.name}
  </Text>
  <DescriptionList variant="grid" {items} />
</section>

<style>
  .detail {
    display: grid;
    gap: var(--cinder-space-3);
    margin-block-end: var(--cinder-space-5);
  }
</style>
