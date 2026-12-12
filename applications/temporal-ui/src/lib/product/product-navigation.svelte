<script lang="ts">
  // The links between the product pages. The product pages draw it above their content; every other
  // page draws it in the footer, which is how a person finds the product pages at all. It is its own
  // navigation landmark, apart from the shell's "Pages", which lists only the level a person is on.
  import { currentProductPage, productPages } from './content.js';

  let {
    pathname,
    placement,
  }: {
    /** The raw pathname, so the page it opens is marked as the current one. */
    pathname: string;
    placement: 'header' | 'footer';
  } = $props();

  const current = $derived(currentProductPage(pathname));
</script>

<nav
  class="product-navigation"
  data-placement={placement}
  aria-label="Sempiternal"
>
  {#if placement === 'footer'}
    <span class="name">Sempiternal</span>
  {/if}
  <ul>
    {#each productPages as page (page.id)}
      <li>
        <a
          href={page.href}
          aria-current={current?.id === page.id ? 'page' : undefined}
        >
          {page.label}
        </a>
      </li>
    {/each}
  </ul>
</nav>

<style>
  .product-navigation {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: var(--cinder-space-4);
    row-gap: var(--cinder-space-1);
    font-size: var(--cinder-text-sm);
  }
  .product-navigation[data-placement='header'] {
    border-block-end: var(--cinder-border-width) solid
      var(--cinder-border-muted);
  }
  .product-navigation[data-placement='footer'] {
    border-block-start: var(--cinder-border-width) solid
      var(--cinder-border-muted);
    padding-block-start: var(--cinder-space-3);
    color: var(--cinder-text-muted);
  }
  .name {
    font-weight: 600;
    color: var(--cinder-text-default);
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--cinder-space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* Every link is a 44 px touch target, at every width, so the row reads the same everywhere. */
  a {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: 44px;
    min-inline-size: 44px;
    color: inherit;
    text-decoration: none;
    border-block-end: 2px solid transparent;
  }
  a:hover {
    color: var(--cinder-text-default);
    text-decoration: underline;
  }
  a[aria-current='page'] {
    color: var(--cinder-text-default);
    font-weight: 600;
    border-block-end-color: var(--cinder-accent-text);
  }
  .product-navigation[data-placement='header'] a {
    color: var(--cinder-text-muted);
  }
  .product-navigation[data-placement='header'] a[aria-current='page'] {
    color: var(--cinder-text-default);
  }
</style>
