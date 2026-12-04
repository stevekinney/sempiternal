<script lang="ts">
  // One version of one worker deployment: where its rollout stands, the evidence for finishing it,
  // and the deployment's builds. The address names the deployment and the build; the page reads
  // both. The only changes are the ramp, which is sent directly, and the deletes of a drained build
  // and of an emptied deployment, which are reviewed first. Promoting a version, creating a
  // deployment or a build, naming a manager and editing a build's metadata are not here: the
  // design draws no control for them.
  import {
    Breadcrumbs,
    Callout,
    Link,
    PageHeader,
    Section,
    Steps,
    Text,
  } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import CapabilityReason from '../../components/capability-reason.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import ReviewOpener from '../../components/review-opener.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { capabilityCopy, type CapabilityKind } from '../../lib/capability.js';
  import { createCapabilityResource } from '../../resources/capability-resource.svelte.js';
  import { createCommandOperation } from '../../resources/command-operation.svelte.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import DeleteReview from './components/delete-review.svelte';
  import RampSection from './components/ramp-section.svelte';
  import VersionTable from './components/version-table.svelte';
  import {
    countLine,
    countOf,
    dayText,
    focusOf,
    pinnedQuery,
    rolloutSteps,
    stepPosition,
    taskTypeOf,
    taskTypeWord,
    versionRows,
  } from './lib/deployment-facts.js';
  import { rampRequest } from './lib/deployment-requests.js';
  import {
    deleteDeployment,
    deleteVersion,
    describeDeployment,
    describeVersion,
    setRamp,
  } from './operations.js';
  import {
    createQueryCounts,
    type CountQuery,
  } from './resources/query-counts.svelte.js';

  let {
    deploymentName,
    buildId,
  }: {
    /** The deployment the address names. */
    deploymentName: string;
    /** The build the address names. */
    buildId: string;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(host().scope.namespace);

  const detail = createReadOperation({
    operation: describeDeployment,
    transport,
    scope,
    readInput: () => ({
      namespace: namespace ?? '',
      deployment: deploymentName,
    }),
    enabled: () => namespace !== undefined,
  });
  $effect(() => detail.activate());

  const description = $derived(detail.result?.data);
  const rows = $derived(
    description === undefined ? [] : versionRows(description),
  );
  const focus = $derived(focusOf(rows, buildId));
  /** A deployment read again after its delete is gone: the page keeps what it showed and says so. */
  const gone = $derived(detail.refreshError?.code === 'NOT_FOUND');
  const notFound = $derived(detail.initialError?.code === 'NOT_FOUND');

  // The version's own read: its status places the stepper, and its task queues say what polls it.
  const version = createReadOperation({
    operation: describeVersion,
    transport,
    scope,
    readInput: () => ({
      namespace: namespace ?? '',
      deployment: deploymentName,
      buildId: focus?.row.build ?? '',
      reportTaskQueueStats: true,
    }),
    enabled: () => namespace !== undefined && focus !== undefined,
  });
  $effect(() => version.activate());
  const versionInfo = $derived(version.result?.data);
  /** The status the version read gives; the deployment's own summary stands in while it is out. */
  const statusName = $derived(
    versionInfo?.workerDeploymentVersionInfo.status ??
      focus?.row.statusName ??
      'unspecified',
  );
  const ramping = $derived(statusName === 'ramping');
  const draining = $derived(statusName === 'draining');

  // Counts from Visibility: what is pinned to each draining build, and, for the build the page is
  // about, what its runs are doing.
  const queries = $derived.by<CountQuery[]>(() => {
    const list: CountQuery[] = [];
    const seen = new Set<string>();
    const add = (key: string, query: string) => {
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ key, query });
    };
    for (const row of rows)
      if (row.statusName === 'draining')
        add(
          `running:${row.build}`,
          pinnedQuery(deploymentName, row.build, 'Running'),
        );
    if (focus !== undefined) {
      add(
        `running:${focus.row.build}`,
        pinnedQuery(deploymentName, focus.row.build, 'Running'),
      );
      add(
        `failed:${focus.row.build}`,
        pinnedQuery(deploymentName, focus.row.build, 'Failed'),
      );
    }
    return list;
  });
  const queryCounts = createQueryCounts({
    transport,
    namespace: () => namespace,
    queries: () => queries,
  });
  // The counts are read once the rows are known, and again whenever the deployment is read again
  // or the builds that need one change. A count already read stays until its new answer arrives.
  const queryKey = $derived(queries.map(({ key }) => key).join('|'));
  $effect(() => {
    void queryKey;
    if (description === undefined) return;
    untrack(() => void queryCounts.load());
    return () => queryCounts.dispose();
  });
  const counts = $derived(queryCounts.counts);
  /** Every count the page needs has been read or has failed, so none is drawn as still coming. */
  const countsSettled = $derived(
    queries.every(({ key }) => {
      const count = counts[key];
      return count !== undefined && count.state !== 'loading';
    }),
  );

  // What `connection.capabilities` reports for the exact calls this page may make. The conflict
  // token and the builds only propose the calls, and they are fixed when the deployment is first
  // read, so the answer is not asked for again (and the controls do not flicker) when a build is
  // chosen or a version is deleted; each ramp and each review makes its own call.
  let proposed:
    | {
        deployment: string;
        token: string;
        build: string;
        drained: string | undefined;
      }
    | undefined;
  const capabilities = createCapabilityResource({
    transport,
    scope,
    calls: () => {
      if (description === undefined || namespace === undefined) return [];
      if (proposed?.deployment !== deploymentName)
        proposed = {
          deployment: deploymentName,
          token: description.conflictToken,
          build: focus?.row.build ?? '',
          drained: rows.find((row) => row.statusName === 'drained')?.build,
        };
      const list: { operation: string; input: unknown }[] = [];
      if (proposed.build !== '')
        list.push({
          operation: setRamp.descriptor.id,
          input: rampRequest({
            namespace,
            deployment: deploymentName,
            buildId: proposed.build,
            conflictToken: proposed.token,
            percentage: 0,
          }),
        });
      if (proposed.drained !== undefined)
        list.push({
          operation: deleteVersion.descriptor.id,
          input: {
            namespace,
            deployment: deploymentName,
            buildId: proposed.drained,
          },
        });
      list.push({
        operation: deleteDeployment.descriptor.id,
        input: { namespace, deployment: deploymentName },
      });
      return list;
    },
  });
  $effect(() => capabilities.resource.activate());
  const kindOf = (id: string): CapabilityKind | undefined =>
    capabilities.verdict(id)?.kind;
  const rampKind = $derived(kindOf(setRamp.descriptor.id));
  const versionKind = $derived(kindOf(deleteVersion.descriptor.id));
  const deploymentKind = $derived(kindOf(deleteDeployment.descriptor.id));
  const blocks = (kind: CapabilityKind | undefined) =>
    kind !== undefined && capabilityCopy[kind].blocks;
  // A delete always starts from a reviewed plan, so a plan-required host holds nothing back from it.
  const blocksDelete = (kind: CapabilityKind | undefined) =>
    blocks(kind) && kind !== 'plan-required';
  const rampHeld = $derived(blocks(rampKind));
  const versionHeld = $derived(blocksDelete(versionKind));
  const deploymentHeld = $derived(blocksDelete(deploymentKind));

  const settled = (read: { result: unknown; initialError: unknown }): boolean =>
    read.result !== undefined || read.initialError !== undefined;
  // The page is drawn once every read it makes has answered or failed, so nothing it says moves
  // when a late answer arrives. Once it is drawn it stays drawn: choosing another build or
  // reading again never brings the placeholder back.
  const pending = $derived(
    namespace !== undefined &&
      (!settled(detail) ||
        (description !== undefined &&
          ((focus !== undefined && !settled(version)) ||
            !settled(capabilities.resource) ||
            !countsSettled))),
  );
  let drawnFor = $state<string | undefined>();
  $effect(() => {
    if (!pending && namespace !== undefined) drawnFor = deploymentName;
  });
  const loading = $derived(pending && drawnFor !== deploymentName);

  const refresh = async () => {
    await Promise.all([
      detail.refresh().catch(() => undefined),
      version.refresh().catch(() => undefined),
    ]);
  };

  const commands = createCommandOperation({
    transport,
    scope,
    invalidate: () => void refresh(),
  });
  $effect(() => () => commands.dispose());

  async function sendRamp(percentage: number) {
    if (description === undefined || focus === undefined) return;
    const request = rampRequest({
      namespace: namespace ?? '',
      deployment: deploymentName,
      buildId: focus.row.build,
      conflictToken: description.conflictToken,
      percentage,
    });
    try {
      await commands.run(
        setRamp,
        request,
        setRamp.reference(request, transport().context),
      );
    } catch (cause) {
      // A stale token is fixed by reading the deployment again, so the next set sends the new one.
      if ((cause as { detail?: { code?: string } }).detail?.code === 'CONFLICT')
        await refresh();
      throw cause;
    }
  }

  /** What is under review, fixed when its opener is pressed, so the review outlives the row it deletes. */
  type Reviewing =
    | { kind: 'deployment' }
    | { kind: 'version'; build: string; drainage: string };
  let reviewing = $state.raw<Reviewing | undefined>();
  let chosen = $state<string | undefined>();
  /** The build whose delete is under review, or `undefined` for none or for the deployment's. */
  const reviewedBuild = $derived(
    reviewing?.kind === 'version' ? reviewing.build : undefined,
  );

  const now = $derived.by(() => {
    void detail.result;
    return untrack(() => Date.now());
  });
  const link = (
    id: 'deployment-list' | 'deployments' | 'task-queue' | 'executions',
    parameters: object,
  ) =>
    resolveLink(host().links, id, {
      connectionId: host().scope.connectionId,
      namespace: namespace ?? '',
      ...parameters,
    } as never);
  const listHref = $derived(link('deployment-list', {}));
  const executionsHref = (query: string) => {
    const base = link('executions', {});
    return base === undefined
      ? undefined
      : `${base}?query=${encodeURIComponent(query)}`;
  };
  const pinnedHref = (
    build: string,
    status: 'Running' | 'Failed' = 'Running',
  ) => executionsHref(pinnedQuery(deploymentName, build, status));
  const buildHref = (build: string) =>
    link('deployments', { deploymentName, buildId: build });

  const serverRamp = $derived(focus?.row.share ?? 0);
  // The server sends a version's queues in no fixed order, so they are listed by name and then by
  // task type, and two reads of one build say them the same way.
  const taskTypeOrder = { workflow: 0, activity: 1, nexus: 2 } as const;
  const queueEntries = $derived(
    (versionInfo?.taskQueues ?? [])
      .map((queue) => ({
        name: queue.name,
        type: taskTypeOf(queue.taskType),
        backlog:
          queue.report.state === 'reported'
            ? Number(queue.report.statistics.approximateBacklogCount)
            : undefined,
      }))
      .sort(
        (a, b) =>
          a.name.localeCompare(b.name, 'en-US') ||
          taskTypeOrder[a.type] - taskTypeOrder[b.type],
      ),
  );
  const queueNames = $derived([
    ...new Set(queueEntries.map((entry) => entry.name)),
  ]);
  const queueHref = (taskQueue: string, taskType = 'workflow') =>
    link('task-queue', { taskQueue, taskType });

  const running = $derived(counts[`running:${focus?.row.build ?? ''}`]);
  const failed = $derived(counts[`failed:${focus?.row.build ?? ''}`]);
  const pinnedCount = $derived(countOf(running));
  const drainedText = (build: string) => {
    const row = rows.find((candidate) => candidate.build === build);
    return row?.drainedAt === undefined
      ? 'Drained'
      : `Drained ${dayText(row.drainedAt, now)}`;
  };
  const stillThere = () =>
    reviewedBuild !== undefined
      ? rows.some((row) => row.build === reviewedBuild)
      : description !== undefined && !gone;
</script>

{#snippet identifier()}<code class="identifier">
    {deploymentName}
  </code>{/snippet}

{#snippet summary()}Worker deployment{#if focus !== undefined && !loading}.
    Version
    <code>{focus.row.build}</code>{/if}{/snippet}

<PageHeader
  headingLevel={1}
  title={identifier as Snippet}
  titleText={deploymentName}
  description={summary as Snippet}
>
  {#snippet breadcrumbs()}
    <Breadcrumbs
      items={[
        {
          label: 'Deployments',
          ...(listHref === undefined ? {} : { href: listHref }),
        },
        { label: deploymentName },
      ]}
    />
  {/snippet}
</PageHeader>

{#if namespace === undefined}
  <Text variant="caption" as="p" role="status">
    This page needs a namespace, and the host gave it none.
  </Text>
{:else if detail.initialError && detail.initialError.code !== 'NOT_FOUND'}
  <ReadFailure
    error={detail.initialError}
    heading="This deployment"
    onretry={() => void detail.refresh().catch(() => undefined)}
  />
{:else}
  {#if gone}
    <div data-deployment-deleted>
      <Callout variant="neutral" title={`${deploymentName} was deleted`}>
        Temporal no longer lists it.
        {#if listHref}<Link href={listHref} underline="always">
            Back to deployments
          </Link>{/if}
      </Callout>
    </div>
  {/if}

  {#if reviewing !== undefined && namespace !== undefined}
    <DeleteReview
      kind={reviewing.kind}
      {namespace}
      deployment={deploymentName}
      build={reviewing.kind === 'version' ? reviewing.build : ''}
      drainage={reviewing.kind === 'version' ? reviewing.drainage : ''}
      {stillThere}
      onclose={() => (reviewing = undefined)}
      onapplied={refresh}
    />
  {/if}

  {#if !gone}
    <StateGate
      state={notFound ? 'empty' : loading ? 'loading' : 'loaded'}
      data-deployment={!notFound && !loading && description !== undefined
        ? deploymentName
        : undefined}
      noun={`${deploymentName} deployment`}
      shape={{
        kind: 'blocks',
        spaced: true,
        blocks: [
          { height: [150, 220], lines: 2, as: 'card' },
          { height: [270, 370], lines: 3, as: 'card' },
          { height: [570, 1082], lines: 4, as: 'card' },
        ],
      }}
      empty={{
        title: 'No deployment by this name',
        description:
          'A deployment appears once a versioned worker polls this namespace.',
        kind: 'not-found',
      }}
    >
      {#if description !== undefined}
        {#if queueNames.length > 0}
          <Text data-deployment-queues>
            Its workers poll the
            {#each queueNames as name, index (name)}{#if index > 0}{index ===
                queueNames.length - 1
                  ? ' and '
                  : ', '}{:else}{' '}{/if}{#if queueHref(name)}<Link
                  href={queueHref(name)}
                  underline="always"
                >
                  <code>{name}</code>
                </Link>{:else}<code>{name}</code>{/if}{/each}
            {queueNames.length === 1 ? 'task queue' : 'task queues'}.
          </Text>
        {/if}

        {#if focus !== undefined && !focus.named}
          <div data-build-not-in-deployment>
            <!-- A callout's title is a string, so the build it could not find is named in the body,
                 in monospace. -->
            <Callout
              variant="neutral"
              title="This build is not in this deployment"
            >
              Temporal does not list <code>{buildId}</code> here, so the page
              shows <code>{focus.row.build}</code> instead.
            </Callout>
          </div>
        {/if}

        {#if focus !== undefined && draining}
          <div data-version-cannot-be-deleted>
            <Callout
              variant="neutral"
              title={`Version ${focus.row.build} cannot be deleted yet`}
            >
              {#if running?.state === 'failed'}
                Pinned runs not reported. A version can be retired only once
                none remain.
              {:else if pinnedCount === undefined}
                Counting the runs still pinned. A version can be retired only
                once none remain.
              {:else if running?.state === 'ready' && running.value === 0}
                No run is pinned to it, but Temporal has not marked it drained
                yet. A version can be retired only once it is.
              {:else}
                {pinnedCount} runs still pinned. A version can be retired only once
                none remain.
              {/if}
              {#if pinnedHref(focus.row.build)}
                <Link href={pinnedHref(focus.row.build)} underline="always">
                  See the pinned runs
                </Link>
              {/if}
            </Callout>
          </div>
        {/if}

        {#if focus !== undefined}
          {@const build = focus.row.build}
          <!-- A step's description takes a snippet, so the build it names is monospace. -->
          {#snippet registered()}<code>{build}</code> registered{/snippet}
          <Section title="Rollout" level={2}>
            <Steps
              steps={rolloutSteps(registered)}
              currentStep={stepPosition(statusName)}
              variant="stepper"
              label={`Rollout of ${focus.row.build}`}
            />
          </Section>

          {#if ramping}
            <!-- The page's subtitle names the build in monospace, so the heading does not repeat it. -->
            <Section
              title="Watch"
              level={2}
              description="What the runs pinned to this build are doing, from Visibility."
            >
              <ul class="watch" data-watch>
                {#each [{ count: running, noun: 'running runs', status: 'Running' }, { count: failed, noun: 'failed runs', status: 'Failed' }] as line (line.status)}
                  {@const said = countLine(line.count, line.noun)}
                  {@const href = pinnedHref(
                    focus.row.build,
                    line.status as 'Running' | 'Failed',
                  )}
                  <li>
                    {#if href}<Link {href} underline="always">
                        {said.label}
                      </Link>{:else}{said.label}{/if}
                    pinned to it{said.note}
                  </li>
                {/each}
                <!-- The task type is part of the link, so the workflow and activity queues of one
                     name are two links with two names. -->
                {#each queueEntries as entry (`${entry.name}:${entry.type}`)}
                  <li>
                    {#if entry.backlog === undefined}Backlog not reported on
                    {:else}{entry.backlog.toLocaleString('en-US')} tasks waiting on
                    {/if}
                    {#if queueHref(entry.name, entry.type)}<Link
                        href={queueHref(entry.name, entry.type)}
                        underline="always"
                      >
                        <code>{entry.name}</code>, {taskTypeWord[entry.type]}
                      </Link>{:else}<code>{entry.name}</code>, {taskTypeWord[
                        entry.type
                      ]}{/if}
                  </li>
                {/each}
              </ul>
            </Section>

            <Section
              title="Ramp"
              level={2}
              description="New runs on this deployment's task queues go to this build at this share."
            >
              <RampSection {serverRamp} held={rampHeld} send={sendRamp}>
                {#snippet reason()}
                  {#if rampKind !== undefined && rampHeld}
                    <CapabilityReason
                      kind={rampKind}
                      operation={setRamp.descriptor.id}
                    />
                  {/if}
                {/snippet}
              </RampSection>
            </Section>
          {:else if versionHeld && versionKind !== undefined}
            <CapabilityReason
              kind={versionKind}
              operation={deleteVersion.descriptor.id}
            />
          {/if}
        {:else if deploymentHeld && deploymentKind !== undefined}
          <CapabilityReason
            kind={deploymentKind}
            operation={deleteDeployment.descriptor.id}
          />
        {/if}

        <Section title="Versions" level={2}>
          {#if rows.length > 0}
            <VersionTable
              {rows}
              {counts}
              {now}
              {buildHref}
              {pinnedHref}
              {chosen}
              reviewing={reviewing?.kind === 'version' ? reviewing.build : null}
              held={versionHeld}
              watching={ramping}
              onchoose={(build) => (chosen = build)}
              onreview={(build) =>
                (reviewing = {
                  kind: 'version',
                  build,
                  drainage: drainedText(build),
                })}
            />
          {:else}
            <Text as="p">This deployment has no versions.</Text>
          {/if}
        </Section>

        <Section title="Delete deployment" level={2}>
          <div class="row">
            <ReviewOpener
              label="Delete deployment"
              ariaLabel={`Review deleting the ${deploymentName} deployment`}
              active={reviewing?.kind === 'deployment'}
              activeLabel="Deletion under review"
              disabled={deploymentHeld || rows.length > 0}
              onclick={() => (reviewing = { kind: 'deployment' })}
            />
            <Text variant="caption" as="span" data-delete-deployment-note>
              {rows.length > 0
                ? `Delete every version first. ${rows.length} ${rows.length === 1 ? 'remains' : 'remain'}.`
                : 'It has no versions left, so nothing is serving.'}
            </Text>
          </div>
        </Section>
      {/if}
    </StateGate>
  {/if}
{/if}

<style>
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    font-weight: inherit;
    overflow-wrap: anywhere;
  }
  /* The facts start on the heading's edge, so the list draws no marker and no indent. */
  .watch {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: var(--cinder-space-2);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: center;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>
