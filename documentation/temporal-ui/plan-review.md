# Plan review

Every destructive or plannable action in the Temporal UI is reviewed in one shared component before it is applied: `plan.prepare` reads the current state and seals a plan, `plan.show` displays it, and `plan.apply` sends the digest back as the confirmation. The design is the prototype's plan review (design version 28, approved).

## Shape

A review is a Cinder `Drawer`, never a form expanded inside the list that opened it. At 900px and wider it is a non-modal panel on the right (448px at 1280px and wider, 384px below), and the list stays whole beside it. Below 900px it is a modal sheet from the bottom, full width. The shell leaves the drawer its room, and while a review is open it folds the page rail into the Pages menu below 1500px.

The row under review is marked as Table's current row, at about an 18% tint, and nothing else is tinted. The opener in that row reads "Under review" as a pressed, current button for as long as the review is open. While a review is open the table keeps its columns and hides the ones marked `optional` (`display: none`), so at 1000px it is still a table and never stacks.

## Using it on a page

Render `PlanReview` only while a review is open, outside any table, and pair it with a `ReviewOpener` in the row or page header that opens it. `tooling/check-ui-review-placement.ts` fails the build when a review sits inside `Table`, `Table.Row`, `Table.Cell`, `FitTable` or a plain table, whether it is written there, rendered there through a snippet, or handed to the table as a prop.

```svelte
<FitTable caption="Schedules" {columns} rows={shownRows} reviewId={reviewing} />

{#if reviewing !== null}
  {#key reviewing}
    <PlanReview
      {driver}
      {describe}
      {copy}
      {direct}
      onclose={() => (reviewing = null)}
    />
  {/key}
{/if}
```

Open a review only from a listed row's opener, so an id that is not listed can never open one. Keep the reviewed row's snapshot (`withReviewedRow`) so an apply that removes the row does not unmount the review.

### `PlanReview` props

- `driver`: the `PlanDriver` for the action, with `prepare`, `show` and `apply`. Build it with `operationPlanDriver({ request })` for a plan from `plan.prepare`.
- `describe`: `(plan) => PlanFacts`. Use `describeOperationPlan` and add the facts the title does not already say.
- `copy`: the review's words. `title` is the sentence before the resource ("Delete namespace"), `resource` is the identifier set in monospace after it, `action` is the apply label ("Delete namespace", which draws "Apply plan: Delete namespace"), `operation` is the command id, `effects` is one short sentence per line, `observed` is what Temporal will show afterwards, `nativeRecheck` is true when Temporal itself checks the reviewed version, and `reset` marks a workflow reset.
- `direct`: offers "Run it directly" where the host allows it, as `{ dispatch, run }`. Pass `dispatch: 'review-plan-required'` on a plan-only host, which says so and offers no direct path.
- `onclose`: called when the review closes by its X, its Close button or Escape. Clear what the page was reviewing here.
- `afterApply`: a snippet shown once Temporal shows the effect, such as a link to the new run.
- `autoPrepare`: prepares on mount; the default is true.

### `PlanFacts`

- `items`: one line each, a term and its value (a string, or `{ type: 'code', value }` for an identifier). Never repeat what the title says, never add a row to pad a single target, and never add a pseudo-value.
- `digest`: the plan's digest, drawn as a 32 plus 32 monospace block with a copy control beside its label.
- `limitations`: "What this plan does not cover", each line about 75 characters or fewer, in regular weight.
- `liveQuery`, `guaranteed`, `unknown`: the live-query warning and the reset's two lists.

Say "This cannot be undone." in `copy.effects` when it cannot. Identifiers in a sentence (the resource, the operation, a dotted name) are set in monospace automatically.

### `ReviewOpener` props

- `label` and `ariaLabel`: the opener's words and its full accessible name, such as "Review delete" and "Review delete of orders".
- `active`: true while the review this opener opens is open. The opener then reads `activeLabel` ("Under review" by default, or "Cancel under review" and the like) with `aria-pressed` and `aria-current`.
- `disabled`, `variant`, `size`, `onclick`.

### `FitTable` props for reviews

- `reviewId`: the id of the row under review. That row is Table's current row (`data-reviewing`), and the table stops stacking until 400px.
- A column's `optional`: `true` hides it while a review is open at 900px and wider, and `'narrow'` hides it only below 1100px. A column's `tablet` hides it from 640px to 899px while the table is still a table, review open or not, so a row's action label is never clipped by the table's edge at 768px; `tablet: 'wide'` keeps it hidden up to 1099px, for a column a table has no room for at 1000px either. Mark the low-value columns and keep the first column and the actions.

### Shared state

`reviewPanel.open` (exported from `@temporal-toolkit/components`) is true while a review is open beside the page. `PlanReview` sets and clears it, and the application shell reads it to leave room and fold the rail.
