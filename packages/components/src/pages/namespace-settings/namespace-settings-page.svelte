<script lang="ts">
  // One namespace's settings: how long it keeps closed runs, whether it archives history, the
  // search attributes it knows and the workflow rules it holds. The changes are the retention and
  // the archival switch, which are sent directly (a retention shorter than the one the namespace
  // keeps deletes closed runs, so it is confirmed first), and the removal of a custom search
  // attribute or of a workflow rule, which is reviewed first. Adding a search attribute, creating
  // a rule and triggering a rule by hand are not here: the design draws no control for them.
  import {
    Badge,
    Button,
    Collapsible,
    PageHeader,
    Section,
    Select,
    SettingRow,
    Text,
    Toggle,
  } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import CapabilityReason from '../../components/capability-reason.svelte';
  import ErrorMessage from '../../components/error-message.svelte';
  import FitTable from '../../components/fit-table.svelte';
  import InlineConfirmFlow from '../../components/inline-confirm-flow.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import ReviewOpener from '../../components/review-opener.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { capabilityCopy, type CapabilityKind } from '../../lib/capability.js';
  import { withReviewedRow } from '../../lib/reviewed-row.js';
  import { createCapabilityResource } from '../../resources/capability-resource.svelte.js';
  import { createCommandOperation } from '../../resources/command-operation.svelte.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import RemovalReview from './components/removal-review.svelte';
  import {
    archivalAddress,
    archivalOn,
    archivalRequest,
    attributeRows,
    canSwitchArchival,
    hasUnknownType,
    retentionOptions,
    retentionRequest,
    retentionSeconds,
    shortensRetention,
    type AttributeRow,
    type RuleRow,
  } from './lib/settings-facts.js';
  import {
    deleteRule,
    describeNamespace,
    readSearchAttributes,
    removeSearchAttributes,
    updateNamespace,
  } from './operations.js';
  import { createWorkflowRules } from './resources/workflow-rules.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(host().scope.namespace);

  const detail = createReadOperation({
    operation: describeNamespace,
    transport,
    scope,
    readInput: () => ({ namespace: namespace ?? '' }),
    enabled: () => namespace !== undefined,
  });
  $effect(() => detail.activate());
  const attributes = createReadOperation({
    operation: readSearchAttributes,
    transport,
    scope,
    readInput: () => ({ namespace: namespace ?? '' }),
    enabled: () => namespace !== undefined,
  });
  $effect(() => attributes.activate());
  const rules = createWorkflowRules({ transport, namespace: () => namespace });
  $effect(() => {
    void namespace;
    untrack(() => void rules.load());
    return () => rules.dispose();
  });

  const description = $derived(detail.result?.data);
  const notFound = $derived(detail.initialError?.code === 'NOT_FOUND');
  const customRows = $derived(
    attributes.result === undefined
      ? []
      : attributeRows(attributes.result.data.customAttributes),
  );
  const systemRows = $derived(
    attributes.result === undefined
      ? []
      : attributeRows(attributes.result.data.systemAttributes),
  );
  const ruleRows = $derived(
    rules.state.state === 'ready' ? rules.state.rows : [],
  );

  const settled = (read: { result: unknown; initialError: unknown }): boolean =>
    read.result !== undefined || read.initialError !== undefined;
  const readsSettled = $derived(
    settled(detail) && settled(attributes) && rules.state.state !== 'loading',
  );

  // What `connection.capabilities` reports for the exact calls this page may make. The calls are
  // proposed once the reads have answered and are fixed then, so the controls do not flicker when
  // the archival switch or a removal changes what the page reads again.
  let proposed:
    | {
        namespace: string;
        update: ReturnType<typeof archivalRequest>;
        attribute: string | undefined;
        rule: string | undefined;
      }
    | undefined;
  const capabilities = createCapabilityResource({
    transport,
    scope,
    calls: () => {
      if (description === undefined || namespace === undefined || !readsSettled)
        return [];
      if (proposed?.namespace !== namespace)
        proposed = {
          namespace,
          update: archivalRequest(
            namespace,
            description,
            canSwitchArchival(description) && !archivalOn(description),
          ),
          attribute: customRows[0]?.name,
          rule: ruleRows[0]?.id,
        };
      const list: { operation: string; input: unknown }[] = [
        { operation: updateNamespace.descriptor.id, input: proposed.update },
      ];
      if (proposed.attribute !== undefined)
        list.push({
          operation: removeSearchAttributes.descriptor.id,
          input: { namespace, attributes: [proposed.attribute] },
        });
      if (proposed.rule !== undefined)
        list.push({
          operation: deleteRule.descriptor.id,
          input: { namespace, ruleId: proposed.rule },
        });
      return list;
    },
  });
  $effect(() => capabilities.resource.activate());
  const kindOf = (id: string): CapabilityKind | undefined =>
    capabilities.verdict(id)?.kind;
  const updateKind = $derived(kindOf(updateNamespace.descriptor.id));
  const removeKind = $derived(kindOf(removeSearchAttributes.descriptor.id));
  const ruleKind = $derived(kindOf(deleteRule.descriptor.id));
  const blocks = (kind: CapabilityKind | undefined) =>
    kind !== undefined && capabilityCopy[kind].blocks;
  // `namespace.update` has no plan, so a host that wants a plan holds the switch. A removal always
  // starts from a reviewed plan, so a plan-required host holds nothing back from it.
  const blocksRemoval = (kind: CapabilityKind | undefined) =>
    blocks(kind) && kind !== 'plan-required';
  const updateHeld = $derived(blocks(updateKind));
  const removeHeld = $derived(blocksRemoval(removeKind));
  const ruleHeld = $derived(blocksRemoval(ruleKind));

  // The page is drawn once every read it makes has answered or failed. Once it is drawn it stays
  // drawn: reading again after a change never brings the placeholder back.
  const pending = $derived(
    namespace !== undefined &&
      (!readsSettled ||
        (description !== undefined && !settled(capabilities.resource))),
  );
  let drawnFor = $state<string | undefined>();
  $effect(() => {
    if (!pending && namespace !== undefined) drawnFor = namespace;
  });
  const loading = $derived(pending && drawnFor !== namespace);

  const refresh = async () => {
    await Promise.all([
      detail.refresh().catch(() => undefined),
      attributes.refresh().catch(() => undefined),
      rules.load(),
    ]);
  };

  const commands = createCommandOperation({ transport, scope });
  $effect(() => () => commands.dispose());

  // The archival switch: sent at once, and it shows the server's answer. A refused or failed send
  // puts the switch back where the server has it.
  let archivalShown = $state<boolean | undefined>();
  let archivalSending = $state(false);
  let saved = $state(false);
  let archivalFailure = $state<{ message: string; code: string } | undefined>();
  const serverArchival = $derived(
    description === undefined ? false : archivalOn(description),
  );
  const archivalChecked = $derived(archivalShown ?? serverArchival);
  async function switchArchival(next: boolean) {
    if (description === undefined || namespace === undefined) return;
    saved = false;
    retentionSaved = false;
    archivalFailure = undefined;
    archivalSending = true;
    archivalShown = next;
    const request = archivalRequest(namespace, description, next);
    try {
      await commands.run(updateNamespace, request, {
        kind: 'namespace',
        connectionId: host().scope.connectionId,
        namespace,
      });
      // The switch is released only once the namespace is read again, so it never falls back to
      // the old value for a moment before it follows the new one.
      await detail.refresh().catch(() => undefined);
      saved = true;
    } catch (cause) {
      const detailOfCause = (
        cause as { detail?: { message: string; code: string } }
      ).detail;
      archivalFailure = detailOfCause ?? {
        message: 'The change could not be sent.',
        code: 'INTERNAL',
      };
      archivalShown = undefined;
    } finally {
      archivalSending = false;
    }
  }
  // Once the server's answer agrees, the switch follows it again. An answer that has not caught up
  // leaves the switch where the accepted change put it.
  $effect(() => {
    if (!archivalSending && archivalShown === serverArchival)
      archivalShown = undefined;
  });

  // The retention: a longer one (or the same) is sent at once. A shorter one deletes closed runs, so
  // it waits for a confirmation, and the Select shows the choice until it is applied or dropped.
  // A refused or failed send puts the Select back where the server has it.
  let retentionChosen = $state<string | undefined>();
  let retentionSending = $state(false);
  let retentionSaved = $state(false);
  let retentionFailure = $state<
    { message: string; code: string } | undefined
  >();
  const serverRetention = $derived(
    description === undefined ? '' : retentionSeconds(description),
  );
  const retentionShown = $derived(retentionChosen ?? serverRetention);
  const retentionLabel = $derived(
    description === undefined
      ? ''
      : (retentionOptions(description).find(
          (option) => option.value === retentionShown,
        )?.label ?? ''),
  );
  const shortening = $derived(
    description !== undefined &&
      retentionChosen !== undefined &&
      shortensRetention(description, retentionChosen),
  );
  function chooseRetention(next: string) {
    retentionSaved = false;
    saved = false;
    retentionFailure = undefined;
    if (next === serverRetention) {
      retentionChosen = undefined;
      return;
    }
    retentionChosen = next;
    if (description !== undefined && !shortensRetention(description, next))
      void applyRetention(next);
  }
  async function applyRetention(seconds: string) {
    if (description === undefined || namespace === undefined) return;
    retentionSaved = false;
    retentionFailure = undefined;
    retentionSending = true;
    retentionChosen = seconds;
    try {
      await commands.run(
        updateNamespace,
        retentionRequest(namespace, description, seconds),
        {
          kind: 'namespace',
          connectionId: host().scope.connectionId,
          namespace,
        },
      );
      // The Select is released only once the namespace is read again, so it never falls back to
      // the old value for a moment before it follows the new one.
      await detail.refresh().catch(() => undefined);
      retentionSaved = true;
    } catch (cause) {
      retentionFailure = (
        cause as { detail?: { message: string; code: string } }
      ).detail ?? {
        message: 'The change could not be sent.',
        code: 'INTERNAL',
      };
      retentionChosen = undefined;
    } finally {
      retentionSending = false;
    }
  }
  $effect(() => {
    if (!retentionSending && retentionChosen === serverRetention)
      retentionChosen = undefined;
  });

  /** What is under review, fixed when its opener is pressed. */
  type Reviewing =
    | { kind: 'attribute'; id: string; type: string }
    | { kind: 'rule'; id: string; row: RuleRow };
  let reviewing = $state.raw<Reviewing | undefined>();
  const reviewedAttribute = $derived(
    reviewing?.kind === 'attribute' ? reviewing : undefined,
  );
  const reviewedRule = $derived(
    reviewing?.kind === 'rule' ? reviewing : undefined,
  );
  const stillThere = () =>
    reviewing === undefined
      ? false
      : reviewing.kind === 'attribute'
        ? customRows.some((row) => row.id === reviewing?.id)
        : ruleRows.some((row) => row.id === reviewing?.id);

  const shownRules = $derived(
    withReviewedRow<RuleRow>(ruleRows, reviewedRule?.row),
  );
  const shownAttributes = $derived(
    withReviewedRow<AttributeRow>(
      customRows,
      reviewedAttribute === undefined
        ? undefined
        : {
            id: reviewedAttribute.id,
            name: reviewedAttribute.id,
            type: reviewedAttribute.type,
          },
    ),
  );
</script>

<PageHeader headingLevel={1} title="Namespace settings">
  {#snippet description()}Namespace <code>{namespace ?? ''}</code>{/snippet}
</PageHeader>

{#if namespace === undefined}
  <Text variant="caption" as="p" role="status">
    This page needs a namespace, and the host gave it none.
  </Text>
{:else if detail.initialError && detail.initialError.code !== 'NOT_FOUND'}
  <ReadFailure
    error={detail.initialError}
    heading="Namespace settings"
    onretry={() => void detail.refresh().catch(() => undefined)}
  />
{:else}
  <StateGate
    state={notFound ? 'empty' : loading ? 'loading' : 'loaded'}
    data-namespace-settings={!notFound && !loading && description !== undefined
      ? namespace
      : undefined}
    noun="namespace settings"
    shape={{
      kind: 'blocks',
      spaced: true,
      blocks: [
        { height: [200, 300], lines: 3, as: 'grouped' },
        { height: [480, 820], lines: 4, as: 'card' },
        { height: [186, 380], lines: 3, as: 'card' },
      ],
    }}
    empty={{
      title: 'No settings to show',
      description: 'The namespace could not be read.',
      kind: 'not-found',
    }}
  >
    {#if description !== undefined}
      <Section title="Retention and archival" level={2}>
        {#if updateHeld && updateKind !== undefined}
          <div class="held">
            <CapabilityReason
              kind={updateKind}
              operation={updateNamespace.descriptor.id}
            />
          </div>
        {/if}
        <div class="settings">
          <div class="setting">
            <SettingRow
              id="retention"
              label="Retention"
              description="How long closed runs are kept before they are deleted or archived."
            >
              {#snippet control()}
                <div class="control">
                  <Select
                    id="retention"
                    disabled={updateHeld || retentionSending}
                    value={retentionShown}
                    onValueChange={chooseRetention}
                    options={retentionOptions(description)}
                  />
                  {#if retentionSaved}<StatusBadge
                      word="Saved"
                      tone="success"
                    />{/if}
                </div>
              {/snippet}
            </SettingRow>
            {#if shortening && !retentionSending}
              <div class="confirm" data-retention-confirm>
                <Text as="p">
                  Closed runs older than {retentionLabel} will be deleted.
                </Text>
                <div class="buttons">
                  <InlineConfirmFlow
                    label={`Apply ${retentionLabel}`}
                    armedLabel="Press again to apply"
                    armedHint="Deletes the closed runs older than this"
                    requestKey={`retention-${retentionShown}`}
                    destructive
                    onConfirm={() => void applyRetention(retentionShown)}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    label="Keep it"
                    onclick={() => (retentionChosen = undefined)}
                  />
                </div>
              </div>
            {/if}
            {#if retentionFailure}
              <Text as="p" role="status" data-retention-failure>
                <ErrorMessage
                  message={retentionFailure.message}
                  code={retentionFailure.code}
                />
              </Text>
            {/if}
          </div>
          <div class="setting">
            <SettingRow
              id="archival-setting"
              label="History archival"
              description="Keep histories after retention, where the cluster enables it."
            >
              {#snippet control()}
                <div class="control">
                  <Toggle
                    id="archival"
                    label="History archival"
                    labelVisible={false}
                    disabled={updateHeld || !canSwitchArchival(description)}
                    pending={archivalSending}
                    checked={archivalChecked}
                    onValueChange={(next) => void switchArchival(next)}
                  />
                  {#if saved}<StatusBadge word="Saved" tone="success" />{/if}
                </div>
              {/snippet}
            </SettingRow>
            {#if !canSwitchArchival(description)}
              <Text variant="caption" as="p" data-archival-needs-address>
                Turning archival on needs an archive address, and this namespace
                reports none. This page does not take one.
              </Text>
            {:else if archivalAddress(description) !== undefined && archivalChecked}
              <Text variant="caption" as="p">
                Archives to <code>{archivalAddress(description)}</code>
              </Text>
            {/if}
            {#if archivalFailure}
              <Text as="p" role="status" data-archival-failure>
                <ErrorMessage
                  message={archivalFailure.message}
                  code={archivalFailure.code}
                />
              </Text>
            {/if}
          </div>
        </div>
      </Section>

      <Section title="Search attributes" level={2}>
        {#if removeHeld && removeKind !== undefined}
          <div class="held">
            <CapabilityReason
              kind={removeKind}
              operation={removeSearchAttributes.descriptor.id}
            />
          </div>
        {/if}
        {#if attributes.initialError}
          <ReadFailure
            error={attributes.initialError}
            heading="Search attributes"
            onretry={() => void attributes.refresh().catch(() => undefined)}
          />
        {:else}
          <div class="stack">
            {#if shownAttributes.length > 0}
              <FitTable
                caption="Custom search attributes"
                columns={[
                  {
                    key: 'name',
                    label: 'Name',
                    rowHeader: true,
                    monospace: true,
                    sizing: 'content',
                  },
                  {
                    key: 'type',
                    label: 'Type',
                    custom: true,
                  },
                  {
                    key: 'actions',
                    label: 'Actions',
                    hiddenLabel: true,
                    custom: true,
                    sizing: 'content',
                  },
                ]}
                rows={shownAttributes}
                reviewId={reviewedAttribute?.id ?? null}
              >
                {#snippet cell({ row, key, value })}
                  {#if key === 'type'}
                    <Badge
                      size="sm"
                      monospace
                      variant={value === 'unknown' ? 'warning' : 'neutral'}
                    >
                      {String(value)}
                    </Badge>
                  {:else if key === 'actions'}
                    {#if row.ghost}
                      <span class="muted">No longer listed</span>
                    {:else}
                      <ReviewOpener
                        variant="secondary"
                        label="Remove"
                        ariaLabel={`Remove ${row.name}`}
                        active={reviewedAttribute?.id === row.name}
                        activeLabel="Removal under review"
                        disabled={removeHeld}
                        onclick={() =>
                          (reviewing = {
                            kind: 'attribute',
                            id: String(row.name),
                            type: String(row.type),
                          })}
                      />
                    {/if}
                  {/if}
                {/snippet}
              </FitTable>
            {:else}
              <Text as="p">No custom search attributes in this namespace.</Text>
            {/if}
            {#if hasUnknownType(customRows)}
              <Text variant="caption" as="p" data-unknown-type-note>
                A type of <code>unknown</code> means the server reports a type this
                toolkit does not name.
              </Text>
            {/if}
            <Collapsible
              variant="flat"
              trigger={`System attributes (${systemRows.length})`}
            >
              <div class="built-in">
                <Text variant="caption" as="p" data-built-in>
                  Built in. The server defines these, so none can be removed.
                </Text>
                <FitTable
                  caption="System search attributes"
                  columns={[
                    {
                      key: 'name',
                      label: 'Name',
                      rowHeader: true,
                      monospace: true,
                      sizing: 'content',
                    },
                    { key: 'type', label: 'Type', custom: true },
                  ]}
                  rows={systemRows}
                >
                  {#snippet cell({ value })}
                    <Badge size="sm" monospace variant="neutral">
                      {String(value)}
                    </Badge>
                  {/snippet}
                </FitTable>
              </div>
            </Collapsible>
          </div>
        {/if}
        {#if reviewedAttribute !== undefined}
          <RemovalReview
            kind="attribute"
            {namespace}
            id={reviewedAttribute.id}
            type={reviewedAttribute.type}
            {stillThere}
            onclose={() => (reviewing = undefined)}
            onapplied={refresh}
          />
        {/if}
      </Section>

      <Section title="Workflow rules" level={2}>
        {#if ruleHeld && ruleKind !== undefined}
          <div class="held">
            <CapabilityReason
              kind={ruleKind}
              operation={deleteRule.descriptor.id}
            />
          </div>
        {/if}
        {#if rules.state.state === 'off'}
          <Text as="p" data-rules-off>
            Turned off for this connection. Whoever runs the host or the server
            decides whether it is enabled. This page cannot change it.
            <code class="error-code">workflow-rule.list</code>
          </Text>
        {:else if rules.state.state === 'failed'}
          <ReadFailure
            error={rules.state.error}
            heading="Workflow rules"
            onretry={() => void rules.load()}
          />
        {:else if ruleRows.length === 0 && reviewedRule === undefined}
          <Text as="p">No workflow rules in this namespace.</Text>
        {:else}
          <FitTable
            caption="Workflow rules"
            columns={[
              {
                key: 'id',
                label: 'Rule',
                rowHeader: true,
                monospace: true,
                sizing: 'content',
              },
              { key: 'when', label: 'When', custom: true },
              { key: 'effect', label: 'Then' },
              { key: 'expires', label: 'Expires' },
              {
                key: 'actions',
                label: 'Actions',
                hiddenLabel: true,
                custom: true,
                sizing: 'content',
              },
            ]}
            rows={shownRules}
            reviewId={reviewedRule?.id ?? null}
          >
            {#snippet cell({ row, key })}
              {#if key === 'when'}
                {@const when = row.when as (typeof ruleRows)[number]['when']}
                {#if when.kind === 'activity-start'}
                  <span class="trigger" data-rule-when>
                    Activity starts where <code>{when.predicate}</code>
                  </span>
                {:else if when.kind === 'unread'}
                  <span class="muted" data-rule-when>
                    Not reported <code class="error-code">{when.code}</code>
                  </span>
                {:else}
                  <span class="muted" data-rule-when>
                    A trigger this toolkit does not name
                  </span>
                {/if}
              {:else if key === 'actions'}
                {#if row.ghost}
                  <span class="muted">No longer listed</span>
                {:else}
                  <ReviewOpener
                    variant="secondary"
                    label="Remove"
                    ariaLabel={`Remove ${row.id}`}
                    active={reviewedRule?.id === row.id}
                    activeLabel="Removal under review"
                    disabled={ruleHeld}
                    onclick={() =>
                      (reviewing = {
                        kind: 'rule',
                        id: String(row.id),
                        row: row as unknown as RuleRow,
                      })}
                  />
                {/if}
              {/if}
            {/snippet}
          </FitTable>
        {/if}
        {#if reviewedRule !== undefined}
          <RemovalReview
            kind="rule"
            {namespace}
            id={reviewedRule.id}
            type=""
            {stillThere}
            onclose={() => (reviewing = undefined)}
            onapplied={refresh}
          />
        {/if}
      </Section>
    {/if}
  </StateGate>
{/if}

<style>
  code {
    font-family: var(--cinder-font-mono);
  }
  .settings {
    display: grid;
    gap: var(--cinder-space-4);
  }
  .setting {
    display: grid;
    gap: var(--cinder-space-3);
    padding-block-end: var(--cinder-space-4);
    border-block-end: 1px solid var(--cinder-border-faint);
  }
  .setting:last-child {
    border-block-end: 0;
    padding-block-end: 0;
  }
  .control {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: center;
  }
  .confirm {
    display: grid;
    gap: var(--cinder-space-2);
    justify-items: start;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: center;
  }
  .stack {
    display: grid;
    gap: var(--cinder-space-5);
  }
  /* A section's held-back reason is its first sub-block, so what it holds back sits one sub-block
     gap under it, as the blocks of `.stack` do, and never flush against the callout's edge. */
  .held {
    margin-block-end: var(--cinder-space-5);
  }
  /* Inside the flat disclosure the caption and its table are siblings the `.stack` gap does not
     reach, so they get the step the shared footnote keeps between a table and its caption. */
  .built-in {
    display: grid;
    gap: var(--cinder-space-3);
  }
  .muted {
    color: var(--cinder-text-muted);
  }
  /* A trigger's condition is a whole expression, not an identifier, so it wraps at its spaces and,
     where one word is wider than the card, inside it: it is never cut by the card's edge. */
  .trigger {
    display: inline;
  }
  .trigger code {
    white-space: normal;
    overflow-wrap: anywhere;
  }
</style>
