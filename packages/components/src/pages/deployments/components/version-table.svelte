<script lang="ts">
  // The versions of one deployment: each build, where it stands, who it takes runs from, and, for a
  // drained build, the one action there is. A row is told apart by its badge alone: no row is tinted
  // until one is chosen (a build link followed, or a delete under review), and then only that row.
  import { Badge, Link, Meter, Text } from '@lostgradient/cinder';
  import FitTable from '../../../components/fit-table.svelte';
  import ReviewOpener from '../../../components/review-opener.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import {
    countOf,
    dayText,
    type Count,
    type VersionRow,
  } from '../lib/deployment-facts.js';

  let {
    rows,
    counts,
    now,
    buildHref,
    pinnedHref,
    chosen,
    reviewing,
    held,
    onchoose,
    onreview,
  }: {
    rows: readonly VersionRow[];
    /** Pinned running runs per build, keyed `running:<build>`. */
    counts: Record<string, Count>;
    now: number;
    buildHref: (build: string) => string | undefined;
    pinnedHref: (build: string) => string | undefined;
    /** The build a person chose by following its link, or `undefined` while none was. */
    chosen: string | undefined;
    /** The build whose delete is under review, or `null`. */
    reviewing: string | null;
    /** True when the host holds back deleting a version. */
    held: boolean;
    onchoose: (build: string) => void;
    onreview: (build: string) => void;
  } = $props();

  const tableRows = $derived(
    rows.map((row) => ({
      ...row,
      buildHref: buildHref(row.build),
      created:
        row.createdAt === undefined
          ? 'Not reported'
          : dayText(row.createdAt, now),
    })),
  );
</script>

<div class="stack" data-version-table>
  <FitTable
    caption="Versions"
    columns={[
      {
        key: 'build',
        label: 'Build',
        rowHeader: true,
        monospace: true,
        sizing: 'content',
      },
      { key: 'status', label: 'Status', custom: true, sizing: 'content' },
      { key: 'traffic', label: 'Traffic', custom: true, sizing: 'fill' },
      { key: 'created', label: 'Created', sizing: 'content' },
      {
        key: 'actions',
        label: 'Actions',
        custom: true,
        controls: 'fit',
        sizing: 'content',
      },
    ]}
    rows={tableRows}
    linkedId={chosen}
    reviewId={reviewing}
    onLinkClick={(row) => onchoose(String(row.id))}
  >
    {#snippet cell({ row, key })}
      {@const version = row as unknown as VersionRow}
      {#if key === 'status'}
        <StatusBadge word={version.status} />
      {:else if key === 'traffic'}
        {#if version.share !== undefined}
          <span class="share">
            <Meter
              value={version.share}
              ariaLabel={`Share of new runs on ${version.build}`}
            />
            <Text variant="caption" as="span">{version.share}%</Text>
          </span>
        {:else if version.statusName === 'draining'}
          {@const count = counts[`running:${version.build}`]}
          {@const href = pinnedHref(version.build)}
          {#if href}
            <Link class="pinned" {href}>
              <Badge size="sm" variant="warning">
                {countOf(count) === undefined
                  ? 'Pinned runs not reported'
                  : `${countOf(count)} runs still pinned`}
              </Badge>
            </Link>
          {:else}
            <Badge size="sm" variant="warning">
              {countOf(count) === undefined
                ? 'Pinned runs not reported'
                : `${countOf(count)} runs still pinned`}
            </Badge>
          {/if}
        {:else if version.drainedAt !== undefined}
          <span class="muted">
            No new runs, drained {dayText(version.drainedAt, now)}
          </span>
        {:else}
          <span class="muted">No new runs</span>
        {/if}
      {:else if key === 'actions' && version.statusName === 'drained'}
        <ReviewOpener
          label="Delete"
          ariaLabel={`Review deleting ${version.build}`}
          active={reviewing === version.build}
          activeLabel="Delete under review"
          disabled={held}
          onclick={() => onreview(version.build)}
        />
      {/if}
    {/snippet}
  </FitTable>
  <Text variant="caption" as="p" data-visibility-lag>
    Only a drained version can be deleted. Pinned counts come from Visibility
    and can lag the server by a few seconds.
  </Text>
</div>

<style>
  .stack {
    display: grid;
    gap: var(--cinder-space-5);
  }
  .share {
    display: grid;
    grid-template-columns: minmax(3rem, 6rem) auto;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .muted {
    color: var(--cinder-text-muted);
  }
  @media (pointer: coarse) {
    :global(a.pinned) {
      display: inline-flex;
      align-items: center;
      min-block-size: 44px;
    }
  }
</style>
