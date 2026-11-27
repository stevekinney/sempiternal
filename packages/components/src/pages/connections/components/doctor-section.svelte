<script lang="ts">
  import {
    Callout,
    Collapsible,
    DescriptionList,
    Link,
    Section,
    Text,
  } from '@lostgradient/cinder';
  import Address from '../../../components/address.svelte';
  import ErrorMessage from '../../../components/error-message.svelte';
  import FitTable from '../../../components/fit-table.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { getTemporalUiHost, resolveLink } from '../../../host/index.js';
  import { doctorChecks, failingCheck } from '../operations.js';
  import type { ProfileReads } from '../profile-reads.svelte.js';
  import type { ConnectionProfile } from '../types.js';

  let {
    profiles,
    reads,
    selected,
    profilesFile,
  }: {
    profiles: ConnectionProfile[];
    reads: Map<string, ProfileReads>;
    /** The connection the project status link opens. */
    selected: ConnectionProfile | undefined;
    profilesFile: string | undefined;
  } = $props();

  const host = getTemporalUiHost();
  const statusHref = $derived(
    selected === undefined
      ? undefined
      : resolveLink(host().links, 'project-status', {
          connectionId: selected.id,
          namespace: selected.namespace,
        }),
  );

  type Status = 'pass' | 'fail' | 'skip';
  const tone = (status: Status) =>
    status === 'pass' ? 'success' : status === 'fail' ? 'danger' : 'neutral';
  const word = (status: Status) =>
    status === 'pass' ? 'Pass' : status === 'fail' ? 'Fail' : 'Skipped';

  const path = (value: string | undefined, none = 'Not set') =>
    value ? { type: 'code' as const, value } : none;
  const detail = (profile: ConnectionProfile) => [
    {
      term: 'Profile',
      definition: { type: 'code' as const, value: profile.id },
    },
    {
      term: 'Address',
      definition: { type: 'code' as const, value: profile.address },
    },
    {
      term: 'Namespace',
      definition: { type: 'code' as const, value: profile.namespace },
    },
    { term: 'TLS', definition: profile.tls ? 'On' : 'Off' },
    { term: 'Client certificate', definition: path(profile.tlsCertPath) },
    { term: 'Client key', definition: path(profile.tlsKeyPath) },
    {
      term: 'Certificate authority',
      definition: path(
        profile.tlsCaPath,
        profile.tls ? 'The system trust store' : 'Not used',
      ),
    },
    {
      term: 'Server name',
      definition: profile.tlsServerName
        ? { type: 'code' as const, value: profile.tlsServerName }
        : 'The connection address',
    },
    {
      term: 'Codec endpoint',
      definition: profile.codecEndpoint
        ? { type: 'code' as const, value: profile.codecEndpoint }
        : 'None, so the operator module supplies the converter',
    },
    {
      term: 'Credential',
      definition: profile.credential
        ? `${profile.credential.kind}, ${profile.credential.path}. Only the path is shown`
        : 'None',
    },
  ];

  function triggerOf(profile: ConnectionProfile): string {
    if (profile.error !== undefined)
      return `${profile.id}: the profile could not be read`;
    const doctor = reads.get(profile.id)?.doctor;
    if (doctor?.initialError !== undefined)
      return `${profile.id}: could not be checked`;
    const report = doctor?.result?.data;
    if (report === undefined) return `${profile.id}: checking`;
    const failing = failingCheck(report);
    return `${profile.id}: ${
      report.ok
        ? 'every check passed'
        : `the ${failing?.key === 'tls' ? 'TLS' : failing?.label.toLowerCase()} check failed`
    }`;
  }
</script>

<Section
  title="Doctor and profiles"
  level={2}
  description="Each server comes from a named profile. Doctor runs five read-only checks against it, and never reads the files a profile points to."
>
  <div class="stack">
    <div class="lead">
      {#if profilesFile !== undefined}
        <div class="file">
          <Text variant="caption" as="span">Profiles file</Text>
          <Address value={profilesFile} label="Copy path" path />
        </div>
      {:else}
        <!-- It qualifies the profiles file, so it sits with that line and only when no file is read. -->
        <Text variant="caption">
          Without a profiles file the local defaults apply: <code>
            127.0.0.1:7233
          </code>, no TLS, namespace <code>default</code>.
        </Text>
      {/if}
      <Text variant="caption">
        To read this connection together with the queues and runs you care
        about, open
        {#if statusHref}<Link href={statusHref}>
            project status
          </Link>{:else}project status{/if}.
      </Text>
    </div>
    <div class="reports">
      {#each profiles as profile (profile.id)}
        {@const doctor = reads.get(profile.id)?.doctor}
        {@const report = doctor?.result?.data}
        <Collapsible
          variant="flat"
          open={profile.error !== undefined ||
            doctor?.initialError !== undefined ||
            report?.ok === false}
          trigger={triggerOf(profile)}
        >
          <div class="report">
            {#if profile.error !== undefined}
              <Callout variant="warning" title="This profile could not be read">
                {profile.error}
              </Callout>
            {:else if doctor?.initialError !== undefined}
              <Callout
                variant="warning"
                title="The doctor could not run its checks"
              >
                <ErrorMessage
                  message={doctor.initialError.message}
                  code={doctor.initialError.code}
                />
              </Callout>
            {:else}
              <StateGate
                state={report === undefined ? 'loading' : 'loaded'}
                noun="the five checks"
                shape={{
                  kind: 'table',
                  labels: ['Check', 'Result', 'What it found', 'Code'],
                  rows: 5,
                  row: [51, 130],
                }}
              >
                {#if report !== undefined}<FitTable
                    caption={`Doctor checks for ${profile.id}`}
                    columns={[
                      {
                        key: 'check',
                        label: 'Check',
                        rowHeader: true,
                        sizing: 'content',
                      },
                      {
                        key: 'status',
                        label: 'Result',
                        custom: true,
                        sizing: 'content',
                      },
                      {
                        key: 'message',
                        label: 'What it found',
                        custom: true,
                        sizing: 'fill',
                      },
                      {
                        key: 'code',
                        label: 'Code',
                        custom: true,
                        sizing: 'content',
                      },
                    ]}
                    rows={doctorChecks.map((check) => ({
                      id: `${profile.id}-${check.key}`,
                      check: check.label,
                      status: report.checks[check.key].status,
                      message: report.checks[check.key].message,
                      code: report.checks[check.key].code ?? '',
                    }))}
                  >
                    {#snippet cell({ key, value })}
                      {#if key === 'status'}
                        <StatusBadge
                          word={word(value as Status)}
                          tone={tone(value as Status)}
                        />
                      {:else if key === 'code'}
                        {#if value}<code class="wrap">
                            {String(value)}
                          </code>{:else}<span class="muted">None</span>{/if}
                      {:else}
                        <span class="wrap">{String(value)}</span>
                      {/if}
                    {/snippet}
                  </FitTable>
                  {#if !report.ok}
                    <Text variant="caption">
                      A failed check also fails the command: <code
                        class="command"
                      >
                        <span>temporal doctor</span> <span>--profile</span>
                        <span>{profile.id}</span>
                      </code> exits with status 1. Checks that depend on it are skipped,
                      not failed.
                    </Text>
                  {/if}{/if}
              </StateGate>
            {/if}
            <Collapsible
              variant="flat"
              trigger={`Profile ${profile.id}: address, TLS, codec and credential`}
            >
              <DescriptionList items={detail(profile)} stack />
            </Collapsible>
          </div>
        </Collapsible>
      {/each}
    </div>
  </div>
</Section>

<style>
  /* Each profile's report keeps 16px between its callout, its table and its details. The closing
     line is the shared footnote, the same step under the reports as under every other table. */
  .reports,
  .report {
    display: grid;
    gap: var(--cinder-space-4);
  }
  /* A report's table sits right under its disclosure's trigger, so it keeps Cinder's own first-row
     inset (see `fit-table.svelte`): pulling it up would put it over the trigger's touch area. */
  .report
    :global(
      .fit .cinder-table-scroll:has(> .cinder-table[data-cinder-stacked])
    ),
  :global(html:not([data-temporal-ui-hydrated]))
    .report
    :global(.fit .cinder-table-scroll) {
    margin-block-start: 0;
  }
  /* The profiles file and the line about project status are one lead-in, a small step apart, and
     the reports start a whole sub-block step after it, so the file path does not read as part of
     the reports under it. */
  .stack {
    display: grid;
    gap: var(--cinder-space-5);
  }
  .lead {
    display: grid;
    gap: var(--cinder-space-2);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  /* A command breaks between its words, never inside `--profile` at its hyphens. */
  .command span {
    white-space: nowrap;
  }
  .wrap {
    overflow-wrap: anywhere;
  }
  .file {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-1) var(--cinder-space-3);
    align-items: baseline;
  }
  .muted {
    color: var(--cinder-text-muted);
  }
</style>
