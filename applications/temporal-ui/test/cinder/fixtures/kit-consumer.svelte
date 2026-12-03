<script lang="ts">
  import '../../../src/app.css';
  import '@lostgradient/cinder';
  import { SideNavigation } from '@lostgradient/cinder';
  import { setTemporalUiHost } from '@temporal-toolkit/components';

  // A kit consumer that renders Cinder components whose parts talk through Svelte context
  // (a navigation group provides context its items read). If the kit and Cinder resolved two
  // Svelte runtimes, the context would not cross the boundary and this would throw or render empty.
  setTemporalUiHost(() => ({
    scope: { connectionId: 'local' },
    links: {},
    navigate: () => {},
    search: new URLSearchParams(),
    setSearch: () => {},
  }));
</script>

<SideNavigation ariaLabel="Fixture pages">
  <SideNavigation.Group label="Group">
    <SideNavigation.Item href="/connections" active>
      Connections
    </SideNavigation.Item>
  </SideNavigation.Group>
</SideNavigation>

<div data-testid="utility" class="cinder-sr-only">Hidden text</div>
<div
  data-testid="override-target"
  class="cinder-sr-only app-override-probe"
></div>
