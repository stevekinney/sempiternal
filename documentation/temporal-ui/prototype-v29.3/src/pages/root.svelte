<script lang="ts">
  import { Badge, DescriptionList, PageHeader, Section, Segment, SegmentedControl, Text } from '@lostgradient/cinder';
  import { href, namespaceHref } from '../links';

  const scenarios = {
    local: { label: 'Local development', destination: '/connections/local/namespaces/default', page: namespaceHref('default'), rule: 1, why: 'One connection and one namespace you can use, so there is nothing to choose. Temporal’s own system namespace does not count.' },
    returning: { label: 'Returning, many namespaces', destination: '/connections/local/namespaces/orders', page: namespaceHref('orders'), rule: 2, why: 'You last used orders, it still exists, and you are still allowed in.' },
    several: { label: 'One connection, many namespaces', destination: '/connections/local/namespaces', page: href('namespaces'), rule: 3, why: 'There is only one connection, so you go to it and choose a namespace there.' },
    removed: { label: 'Remembered namespace is gone', destination: '/connections/local/namespaces', page: href('namespaces'), rule: 3, why: 'The remembered namespace was deleted, so that check fails and you choose from the connection’s namespaces instead of seeing an error.' },
    many: { label: 'Several connections', destination: '/connections', page: href('connections'), rule: 4, why: 'There is more than one connection, so you choose one first.' },
    'signed-out': { label: 'Hosted, signed out', destination: '/sign-in?return=/', page: '', rule: 0, why: 'A hosted version signs you in first, then runs these rules again.' },
  } as const;
  let scenario = $state<keyof typeof scenarios>('local');
  const rules = [
    { label: 'Signed out', detail: 'Hosted only: sign in, then return to /' },
    { label: 'One connection and one namespace', detail: 'Go straight to that namespace. Temporal’s own system namespace does not count.' },
    { label: 'A remembered namespace', detail: 'Go there if it still exists and you are still allowed in' },
    { label: 'One connection', detail: 'Go to that connection’s namespaces, including when its list fails or is slow' },
    { label: 'Anything else', detail: 'Redirect to /connections, the chooser' },
  ];
  const chosen = $derived(scenarios[scenario]);
</script>

<PageHeader headingLevel={1} title="What / does" description="It is not a page. It redirects on the server to the most specific place it can be sure of." />

<SegmentedControl id="root-scenario" label="Try a situation" bind:value={scenario}>
  {#each Object.entries(scenarios) as [id, item] (id)}
    <Segment value={id}>{item.label}</Segment>
  {/each}
</SegmentedControl>

<Section title="Where you land" level={2}>
  <DescriptionList variant="two-column" items={[{ term: 'Destination', definition: { type: 'code', value: chosen.destination }, ...(chosen.page && { href: chosen.page }) }, { term: 'Why', definition: chosen.why }]} />
</Section>

<Section title="The rules, checked in order" level={2}>
  <ol class="rules">
    {#each rules as rule, index (rule.label)}
      <li class:applies={index === chosen.rule}>
        <div class="head">
          <Text as="span">{rule.label}</Text>
          {#if index === chosen.rule}<Badge variant="accent" size="sm">Applies here</Badge>{:else if index < chosen.rule}<Text variant="caption" as="span">Does not apply</Text>{:else}<Text variant="caption" as="span">Not reached</Text>{/if}
        </div>
        <Text variant="caption" as="span">{rule.detail}</Text>
      </li>
    {/each}
  </ol>
</Section>

<style>
  .rules { margin: 0; padding-inline-start: 1.4em; display: grid; gap: var(--cinder-space-3); }
  .rules li { display: grid; gap: var(--cinder-space-1); color: var(--cinder-text-muted); }
  .rules li.applies { color: var(--cinder-text-default); font-weight: var(--cinder-font-semibold); }
  .head { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
</style>
