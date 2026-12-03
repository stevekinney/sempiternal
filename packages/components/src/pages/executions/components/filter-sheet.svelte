<script lang="ts">
  // The phone's Filter sheet. It lists what is applied first, each once with its own remove button,
  // then the ways to add another. It is Cinder's bottom Drawer and Buttons; the page owns what a row
  // does.
  import { Button, Drawer, Text } from '@lostgradient/cinder';

  type Row = {
    key: string;
    label: string;
    shown: string;
    text: string;
    mono: boolean;
    editable: boolean;
  };
  let {
    open = $bindable(false),
    triggerRef = null,
    items,
    hasStatus,
    hasType,
    onedit,
    onremove,
    onadd,
    onexited,
  }: {
    open?: boolean;
    triggerRef?: HTMLElement | null;
    items: Row[];
    hasStatus: boolean;
    hasType: boolean;
    onedit: (key: string) => void;
    onremove: (key: string) => void;
    onadd: (key: string) => void;
    /** The sheet has finished closing, so whatever a row opened can open now. */
    onexited?: () => void;
  } = $props();

  const adds = $derived([
    ...(hasStatus ? [] : [{ key: 'status', label: 'Status' }]),
    ...(hasType ? [] : [{ key: 'type', label: 'Type' }]),
    { key: 'add-started', label: 'Started' },
    { key: 'add-workflow-id', label: 'Workflow ID' },
    { key: 'add-filter', label: 'Add filter' },
  ]);
</script>

<Drawer
  bind:open
  placement="bottom"
  title="Filters"
  closeLabel="Done"
  {triggerRef}
  onExitComplete={onexited}
>
  <div class="sheet">
    {#if items.length}
      <section aria-labelledby="applied-heading">
        <Text variant="h5" as="h3" id="applied-heading">Applied</Text>
        <ul>
          {#each items as item (item.key)}
            <li class="row">
              {#if item.editable}
                <Button
                  variant="ghost"
                  flush
                  aria-label={`Edit filter ${item.text}`}
                  onclick={() => onedit(item.key)}
                >
                  <span class="label" class:identifier={item.mono}>
                    {item.label}:
                  </span>
                  <span class="shown">{item.shown}</span>
                </Button>
              {:else}
                <span class="static">
                  <span class="label">{item.label}:</span>
                  <span class="shown">{item.shown}</span>
                </span>
              {/if}
              <Button
                variant="ghost"
                iconOnly
                aria-label={`Remove filter ${item.text}`}
                onclick={() => onremove(item.key)}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </Button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    <section aria-labelledby="add-heading">
      <Text variant="h5" as="h3" id="add-heading">Add a filter</Text>
      <ul>
        {#each adds as add (add.key)}
          <li>
            <Button
              variant="ghost"
              flush
              label={add.label}
              onclick={() => onadd(add.key)}
            >
              {#snippet leadingIcon()}
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
              {/snippet}
            </Button>
          </li>
        {/each}
      </ul>
    </section>
  </div>
</Drawer>

<style>
  .sheet {
    display: grid;
    gap: var(--cinder-space-4);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
  }
  /* Each line is a finger tall, so the hit areas of two neighbours never overlap: a button reaches 44px
     where a touch lands only when its line is as tall. */
  li {
    display: flex;
    align-items: center;
    min-block-size: var(--cinder-touch-target-min, 2.75rem);
  }
  .row {
    justify-content: space-between;
    gap: var(--cinder-space-2);
  }
  .static {
    overflow-wrap: anywhere;
  }
  .label {
    color: var(--cinder-text-muted);
  }
  .shown {
    font-weight: var(--cinder-font-medium, 500);
    overflow-wrap: anywhere;
  }
  .identifier {
    font-family: var(--cinder-font-mono);
  }
</style>
