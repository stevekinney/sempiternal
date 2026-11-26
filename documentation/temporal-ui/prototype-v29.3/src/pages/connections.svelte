<script lang="ts">
  import Address from '../components/address.svelte';
  import FitTable from '../components/fit-table.svelte';
  import StateGate from '../components/state-gate.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { Badge, Collapsible, DescriptionList, GroupedList, GroupedListItem, Link, PageHeader, Section, Segment, SegmentedControl, Text } from '@lostgradient/cinder';
  import { advertisedVersion, capabilityCopy, capabilityHosts, capabilityKind, capabilityReport, localTime, type CapabilityHost } from '../sample-operator';
  import { deepLink, prototype } from '../state.svelte';
  import { href, namespaceHref } from '../links';
  import { connections } from '../sample';
  import { connectionNames } from '../navigation';
  import { doctorChecks, failingCheck, hostViews, profiles, profilesFile, type DoctorStatus, type Profile } from '../sample-observations';

  // `connection.capabilities`: one request checks up to 20 proposed calls and reports each on its own.
  let host = $state<CapabilityHost>((capabilityHosts.find((item) => item.value === deepLink.parameters.host)?.value ?? 'typical') as CapabilityHost);
  const report = $derived(capabilityReport(host, { views: hostViews.configured, receipts: deepLink.parameters.receipts !== 'none' }));
  const capabilityRows = $derived(
    report.checks.map((check) => {
      const kind = capabilityKind(check.entry);
      const feature = check.entry.serverSupport ? (check.entry.serverSupport.state === 'advertised' ? 'Advertises Schedules' : 'Does not advertise Schedules') : '';
      return { id: check.id, action: check.label, where: check.pageLabel, kind, result: capabilityCopy[kind].label, why: capabilityCopy[kind].title, server: feature };
    }),
  );
  // Only what differs from the rest is a row. The actions that are plainly available are counted
  // once and listed under a disclosure, so the table is information, not sixteen copies of it.
  const quietKinds = ['available', 'preview'];
  const exceptionRows = $derived(capabilityRows.filter((row) => !quietKinds.includes(row.kind) || row.kind === 'preview'));
  const availableRows = $derived(capabilityRows.filter((row) => row.kind === 'available'));
  const advertised = $derived([...new Set(capabilityRows.filter((row) => row.server).map((row) => row.server))]);
  const names = connectionNames;
  const rows = profiles.map((profile) => {
    const connection = connections.find((item) => item.id === profile.id);
    const failing = failingCheck(profile.doctor);
    return {
      id: profile.id,
      name: names[profile.id] ?? profile.name,
      nameHref: profile.doctor.ok ? '#namespaces' : '',
      count: profile.doctor.ok ? (connection?.namespaces.length ?? 0) : null,
      address: profile.address,
      health: profile.doctor.ok ? 'Healthy' : 'Failed',
      healthDetail: failing ? `${failing.label} check` : '',
      version: connection?.version ?? 'Not known',
    };
  });
  const tone = (status: DoctorStatus) => (status === 'pass' ? 'success' : status === 'fail' ? 'danger' : 'neutral');
  const word = (status: DoctorStatus) => (status === 'pass' ? 'Pass' : status === 'fail' ? 'Fail' : 'Skipped');
  const checkRows = (profile: Profile) =>
    doctorChecks.map((item) => {
      const check = profile.doctor.checks[item.key];
      return { id: `${profile.id}-${item.key}`, check: item.label, status: check.status, message: check.message, code: check.code ?? '' };
    });
  const detail = (profile: Profile) => {
    const path = (value?: string, none = 'Not set') => (value ? { type: 'code', value } : none);
    return [
      { term: 'Profile', definition: { type: 'code', value: profile.name } },
      { term: 'Address', definition: { type: 'code', value: profile.address } },
      { term: 'Namespace', definition: { type: 'code', value: profile.namespace } },
      { term: 'TLS', definition: profile.tls ? 'On' : 'Off' },
      { term: 'Client certificate', definition: path(profile.tlsCertPath) },
      { term: 'Client key', definition: path(profile.tlsKeyPath) },
      { term: 'Certificate authority', definition: path(profile.tlsCaPath, profile.tls ? 'The system trust store' : 'Not used') },
      { term: 'Server name', definition: profile.tlsServerName ? { type: 'code', value: profile.tlsServerName } : 'The connection address' },
      { term: 'Codec endpoint', definition: profile.codecEndpoint ? { type: 'code', value: profile.codecEndpoint } : 'None, so the operator module supplies the converter' },
      { term: 'Credential', definition: profile.credential ? `${profile.credential.kind}, ${profile.credential.path}. Only the path is shown` : 'None' },
    ];
  };
</script>

<PageHeader headingLevel={1} title="Connections" description="Choose a Temporal server. Most recently used first." />

<Section title="Servers" level={2}>
  <StateGate
    noun="servers"
    shape={{ kind: 'table', labels: ['Server', 'Address', 'Health', 'Temporal', 'Namespaces'], rows: rows.length, row: [37, 146] }}
    empty={{ title: 'No servers yet', description: 'A server appears here once a profile names it.', icon: '<rect x="3" y="4" width="18" height="6" rx="1" /><rect x="3" y="14" width="18" height="6" rx="1" />' }}
  >
  <FitTable
    caption="Servers"
    columns={[
      { key: 'name', label: 'Server', rowHeader: true, width: '26%' },
      { key: 'address', label: 'Address', custom: true, width: '32%' },
      { key: 'health', label: 'Health', custom: true, width: '12%' },
      { key: 'version', label: 'Temporal', custom: true, width: '12%' },
      { key: 'namespaces', label: 'Namespaces', custom: true, width: '18%' },
    ]}
    {rows}
  >
    {#snippet cell({ row, key, value })}
      {#if key === 'address'}
        <Address value={String(value)} label="Copy address" nowrap />
      {:else if key === 'health'}
        <span class="once"><StatusBadge word={String(value)} /></span>
      {:else if key === 'version'}
        {#if value === 'Not known'}<span class="muted once">Not known</span>{:else}<Badge size="sm" monospace>{String(value)}</Badge>{/if}
      {:else if key === 'namespaces'}
        <!-- A count that links to the connection's Namespaces page: the cell is one line however many namespaces there are. -->
        {#if row.count === null}<span class="muted once">Not known</span>{:else}<span class="once"><Link href="#namespaces">{row.count} {row.count === 1 ? 'namespace' : 'namespaces'}</Link></span>{/if}
      {/if}
    {/snippet}
  </FitTable>
  </StateGate>
</Section>

{#if prototype.example !== 'empty'}
<Section title="What this connection can do here" level={2} description="One request checked these proposed calls, each with the exact input its page would send. Installation, your access, runtime evidence and plan policy are separate answers. Examples.">
  <SegmentedControl id="capability-host" label="Example host" bind:value={host}>
    {#each capabilityHosts as item (item.value)}<Segment value={item.value}>{item.label}</Segment>{/each}
  </SegmentedControl>
  <StateGate
    noun="what this connection can do"
    shape={{ kind: 'table', labels: ['Action', 'Where it is used', 'Result', 'What it means'], rows: Math.max(exceptionRows.length, 1), row: [56, 136], footer: 16 }}
    empty={{ title: 'Nothing to check', description: '', icon: '' }}
  >
    {#if exceptionRows.length}
      <FitTable
        caption="Actions that are not plainly available"
        columns={[
          { key: 'action', label: 'Action', rowHeader: true },
          { key: 'where', label: 'Where it is used', custom: true },
          { key: 'result', label: 'Result', custom: true },
          { key: 'why', label: 'What it means', custom: true },
        ]}
        rows={exceptionRows}
      >
        {#snippet cell({ row, key, value })}
          {#if key === 'result'}
            <Badge size="sm" variant={row.kind === 'available' || row.kind === 'preview' ? 'success' : row.kind === 'forbidden' || row.kind === 'unauthenticated' || row.kind === 'runtime-forbidden' ? 'warning' : 'neutral'}>{String(value)}</Badge>
          {:else}
            <span class="wrap">{String(value)}</span>
          {/if}
        {/snippet}
      </FitTable>
    {/if}
    {#if availableRows.length}
      <Collapsible variant="flat" trigger={`${availableRows.length} ${availableRows.length === 1 ? 'action is' : 'actions are'} available`}>
        <FitTable
          caption="Available actions"
          columns={[
            { key: 'action', label: 'Action', rowHeader: true },
            { key: 'where', label: 'Where it is used' },
          ]}
          rows={availableRows}
        />
      </Collapsible>
    {/if}
  </StateGate>
  <Text variant="caption" class="foot">
    {report.checks.length} of at most 20 proposed calls checked at {localTime(report.observedAt, false)}, and nothing was sent.
    {#if advertised.length}Temporal {advertisedVersion} {advertised.map((item) => item.charAt(0).toLowerCase() + item.slice(1)).join(' and ')}, which describes its software, not your access.{/if}
  </Text>
</Section>

<Section title="Doctor and profiles" level={2} description="Each server comes from a named profile. Doctor runs five read-only checks against it, and never reads the files a profile points to.">
  <div class="file">
    <Text variant="caption" as="span">Profiles file</Text>
    <Address value={profilesFile} label="Copy path" />
  </div>
  <Text variant="caption">To read this connection together with its queues and runs, open <Link href={href('project-status')}>project status</Link>.</Text>
  <div class="reports">
    {#each profiles as profile (profile.id)}
      {@const failing = failingCheck(profile.doctor)}
      <Collapsible variant="flat" open={!profile.doctor.ok} trigger={`${names[profile.id] ?? profile.name}: ${profile.doctor.ok ? 'every check passed' : `the ${failing?.key === 'tls' ? 'TLS' : failing?.label.toLowerCase()} check failed`}`}>
        <div class="report">
          <FitTable
            caption={`Doctor checks for ${names[profile.id] ?? profile.name}`}
            columns={[
              { key: 'check', label: 'Check', rowHeader: true },
              { key: 'status', label: 'Result', custom: true },
              { key: 'message', label: 'What it found', custom: true },
              { key: 'code', label: 'Code', custom: true },
            ]}
            rows={checkRows(profile)}
          >
            {#snippet cell({ key, value })}{#if key === 'status'}<StatusBadge word={word(value as DoctorStatus)} tone={tone(value as DoctorStatus)} />{:else if key === 'code'}<code class="wrap">{String(value)}</code>{:else}<span class="wrap">{String(value)}</span>{/if}{/snippet}
          </FitTable>
          {#if !profile.doctor.ok}<Text variant="caption">A failed check also fails the command: <code>temporal doctor --profile {profile.name}</code> exits with status 1. Checks that depend on it are skipped, not failed.</Text>{/if}
          <Collapsible variant="flat" trigger={`Profile ${profile.name}: address, TLS, codec and credential`}>
            <DescriptionList items={detail(profile)} stack />
          </Collapsible>
        </div>
      </Collapsible>
    {/each}
  </div>
  <Text variant="caption" class="foot">Without a profiles file the local defaults apply: <code>127.0.0.1:7233</code>, no TLS, namespace <code>default</code>.</Text>
</Section>

<Section title="Recent namespaces" level={2} description="On the local development server.">
  <GroupedList>
    {#each [{ name: 'default', when: 'Today' }, { name: 'orders', when: 'Yesterday' }] as recent (recent.name)}
      <GroupedListItem href={namespaceHref(recent.name)}>
        {#snippet title()}<code class="name">{recent.name}</code>{/snippet}
        {#snippet trailing()}{recent.when}{/snippet}
      </GroupedListItem>
    {/each}
  </GroupedList>
</Section>
{/if}

<style>
  .inline { display: inline-flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  .reports, .report { display: grid; gap: var(--cinder-space-4); }
  code { font-family: var(--cinder-font-mono); }
  .wrap { overflow-wrap: anywhere; }
  .muted { color: var(--cinder-text-muted); }
  /* A servers row is one line tall: its short cells never wrap. */
  .once { white-space: nowrap; }
  :global(.foot) { margin-block-start: var(--cinder-space-3); }
  .name { font-family: var(--cinder-font-mono); }
  .file { display: flex; flex-wrap: wrap; gap: var(--cinder-space-1) var(--cinder-space-3); align-items: baseline; }
</style>
