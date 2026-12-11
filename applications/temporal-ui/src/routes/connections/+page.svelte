<script lang="ts">
  import { connectionsPage as ConnectionsPage } from '@temporal-toolkit/components';
  import { createHttpTransport } from 'sempiternal-web/http';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  // One transport per connection, because a read for a server carries that server's scope.
  const transports = $derived(
    new Map(
      data.connectionProfiles.map((profile) => [
        profile.id,
        createHttpTransport({
          endpoint: `/temporal/${encodeURIComponent(profile.id)}`,
          context: {
            connectionId: profile.id,
            authorizationKey: data.authorizationKey,
          },
        }),
      ]),
    ),
  );
  const transportFor = (connectionId: string) => {
    const transport = transports.get(connectionId);
    if (transport === undefined)
      throw new Error(`No connection is named ${connectionId}.`);
    return transport;
  };
</script>

<svelte:head>
  <title>Connections | Temporal</title>
</svelte:head>

<ConnectionsPage
  profiles={data.connectionProfiles}
  {transportFor}
  profilesFile={data.profilesFile}
/>
