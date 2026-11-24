<script lang="ts">
  // What `nexus-endpoint.describe` reports for the endpoint a link named: identity, version,
  // target, the address Temporal gives it and when it was created and last changed. Read-only.
  import {
    Badge,
    DescriptionList,
    Text,
    type DescriptionListItem,
  } from '@lostgradient/cinder';
  import { approximateMilliseconds } from 'temporal-web';
  import { describeDescription } from '../lib/endpoint-facts.js';
  import type { NexusEndpoint } from '../operations.js';
  import EndpointTarget from './endpoint-target.svelte';

  let { endpoint }: { endpoint: NexusEndpoint } = $props();

  const description = $derived(describeDescription(endpoint.description));
  const items = $derived<DescriptionListItem[]>([
    { term: 'Endpoint ID', definition: { type: 'code', value: endpoint.id } },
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
    ...(endpoint.urlPrefix
      ? [
          {
            term: 'Address Temporal gives it',
            definition: { type: 'code' as const, value: endpoint.urlPrefix },
            wide: true,
          },
        ]
      : []),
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
  ]);
</script>

<section
  class="detail"
  aria-labelledby="endpoint-detail-title"
  data-endpoint-detail={endpoint.id}
>
  <header class="head">
    <Text variant="h3" as="h2" id="endpoint-detail-title">
      Endpoint {endpoint.name}
    </Text>
    <Badge size="sm" monospace>v{endpoint.version}</Badge>
  </header>
  <DescriptionList stack {items} />
  <div class="route">
    <Text variant="h4" as="h3">Routes to</Text>
    <EndpointTarget target={endpoint.target} />
  </div>
  {#if description.state !== 'none'}
    <div class="route">
      <Text variant="h4" as="h3">Description</Text>
      {#if description.state === 'text'}
        <Text variant="body" as="p">{description.text}</Text>
      {:else}
        <Text variant="caption" as="p">
          The description is encoded as <code>{description.encoding}</code> and is
          not shown, because a payload is decoded on purpose.
        </Text>
      {/if}
    </div>
  {/if}
</section>

<style>
  .detail {
    display: grid;
    gap: var(--cinder-space-4);
    margin-block-end: var(--cinder-space-6);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: center;
  }
  .route {
    display: grid;
    gap: var(--cinder-space-2);
  }
</style>
