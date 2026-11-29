# Cinder changes

Cinder is linked from local source (`/Users/stevekinney/Developer/corvidae/components/cinder`) and is changed only when a milestone cannot proceed without it. Every change is recorded here with its path, reason and milestone.

## Changes

None. M0 made no change to Cinder.

## Gaps found

- The workspace pins Svelte 5.58.0 while Cinder's own `node_modules` holds Svelte 5.57.1 (and `@lucide/svelte` links to 5.57.0 and 5.57.1). Through a `link:`, Vite follows the symlink to Cinder's real path, where a second runtime is possible. M0 does not change Cinder for this. It resolves every `svelte` import to the application's copy (`tooling/single-svelte-runtime.ts`) and proves one runtime with `tooling/check-single-svelte.ts`, including a negative control that guarantees a second runtime and must fail.
- `PayloadInspector` cuts its one-line summary (a few short pairs, shown when every value is 36 characters or fewer) at an ellipsis when the card is narrower than the line, so the standalone activity Result card read "URL s3://media-uploads/resized/42.webp, Width…" on desktop and phone with the value cut off. Cinder has no prop to switch the summary off or to wrap it. M2-D adds one rule to the application's override stylesheet that lets the summary wrap (override budget raised from 3 to 4), and the underlying behaviour is for Cinder to change.
- The `info` Badge renders like neutral (COR-2314), so there is no tone for a live state such as Running. The run pages draw Running with the accent tone (`packages/components/src/lib/status-tone.ts`, the shared word-to-tone map, so Executions and the workflow chain say Running the same way) and a stubbed spec measures its text against its tint from the rendered colours, in light and dark (6.8:1 in light and above 4.5:1 in dark; `[run-frame] the Running badge text meets 4.5:1 against its tint in light and dark`). Cinder could offer a live tone.
- `Breadcrumbs` takes plain-string labels, so an identifier in a trail (the namespace, the workflow id, the run) cannot be monospace through the component. The run frame sets them in one `:global` rule in `run-frame.svelte` (a kit component style, not a rule of the application's override stylesheet). `PageHeader` takes a snippet for its title, so the run's title is a real `code` element and needs no override. A `Callout` title is a string too, so no run page puts an identifier in a callout title.
- `EmptyState` has no alignment variant (it is centred on the content column), so the placeholder of a run tab whose page is not built reads centred under the left-aligned header and tabs. The placeholder is temporary, and Cinder's EmptyState is the place to offer a start-aligned form.
- `Section`'s `description` is held to a measure of 60 characters, which wrapped the stack trace's description onto a second line at 768 and 1280. The copy is shortened to fit one line instead of overriding the measure.
- A phone's `Breadcrumbs` trail is a back link and the current page on one line, which read as one string. The run frame stacks the two on lines of their own (`.run-crumbs[data-cinder-phone-below]`, under 640px); COR-2795 asks Cinder for a stacked form. Cinder (COR-2770) now picks the phone form in CSS on the first paint, so the application's own first-paint rules and the `data-cinder-collapsed` rules are gone.
- A `Breadcrumbs` list clips its overflow (`overflow: hidden`), so the touch area of a link, which Cinder's own padding extends 12px above and below, is cut to the line's 24px, and the title under the trail paints over it. The shell sets `overflow: clip visible` on the list under a coarse pointer, and the run frame paints the trail over the title.
- A `SegmentedControl` in its `navigation` variant scrolls sideways, which clips the hit area Cinder draws around each option, so the run's tabs reached 34.5px tall under a coarse pointer. The shell gives a navigation segment a 44px height under a coarse pointer (v29.3's own rule for segments).
- A disabled Segment is barely distinct from an idle one, so a page leaves out a kind it cannot offer instead of drawing it disabled.
- Under a coarse pointer Cinder draws a Button, Checkbox and Tab at 44px, but leaves smaller: a small `SegmentedControl` option (the payload inspector's Fields and JSON switch), the payload tree's disclosure rows, a link that stands alone in a table cell or a description value, and the hit area of an icon-only copy button that sits at the edge of a clipped cell. A `CheckboxGroup` also lets its description overlap the last checkbox's hit area, and a table header cell lets the toolbar above it paint over a checkbox's hit area. The application sets all of these once, in one rule (below); Cinder is the place to fix them.
- `Table` and `FilterBar` decide their phone form in script (`useViewportBelow`, which reads `false` on the server), so the server's HTML of a table is the wide form until the app runs. The kit's first-paint rules in `fit-table.svelte` and `state-gate.svelte` (and `data-first-paint-label`) stand in until COR-2771 and COR-2772 merge. `Breadcrumbs` no longer has the problem (COR-2770): measured on a run page at 390, the title is at y=167.89 with JavaScript off and on, where it moved 26px at hydration before.

- Timeline marker column: Cinder's `Timeline` insets each entry's text 36-41px from the page's left edge to make room for its marker rail. The application cannot bridge it inside the override budget (full), so it is an accepted departure, `timeline-marker-column-is-cinders-inset` in `packages/components/accepted-departures.json`, and the rhythm guard (`tests/support/page-rhythm.ts`) does not measure R2 inside a Timeline. It belongs in Cinder (a marker-column width token or an option to draw the marker outside the text's edge).
- The rhythm guard no longer exempts any part of a route. The control area above the Executions table was exempt from R1b, R1c, R3, R4 and R6 from 2026-11-26 while the design prototype redesigned it; the redesign is built, the exemption is removed from `exemptions` in `tests/support/page-rhythm.ts`, and R1 to R9 measure the control area like the rest of the page.

### The Executions control area (2026-11-26)

The redesigned control area above the Executions rows (`packages/components/src/pages/executions/components/`) is built from Cinder components and the kit's own classes. These are the places Cinder does not offer what it needs, each with where the stand-in lives. Cinder is untouched. The redesign adds three bridges that restyle a Cinder class, all counted below (COR-2759, COR-2805, COR-2807), and retires three (the saved-views bar's two and the filter bar's first-paint rule), so the ceiling stays 112 and no bridge is added to the ones the page had. A fourth, the failed attribute list's divider (COR-2805), replaces the stacked card's touch-height rule, which the card no longer needs, so the ceiling is still 112. The stacked-card bridges are the ones the page already had.

- COR-2815, COR-2817 and COR-2819 (`filterbar-composition`; the fold order is already FilterBar's `foldOrder` prop): `FilterBar` (`filter-bar.svelte`, `orderedFacets`, `facetControls`) draws an applied chip after every chip waiting for a value, folds the add chips into an icon-only Filter menu in a fixed order, and turns a folded toggle into an accordion that takes two taps. So the page draws its own row: applied chips in query order, the shortcut chips, then Add filter, always last and always visible, and a shortcut that does not fit is hidden by measuring the row. Stand-in: `executions-controls.svelte`, `shortcuts` (line 205) and `fit` (line 218). The chips are the kit's own classes (line 983), the look of FilterBar's chips (`filter-bar.css`, line 137): FilterBar's style is only in the production build when a FilterBar is on the page, and the page no longer draws one, so reusing its class names left every chip unstyled in the built app.
- COR-2817 (`phone-applied-chips`): the narrow form of `FilterBar` lists every facet but gives an applied one no remove control. Stand-in: `filter-sheet.svelte`, Cinder's bottom `Drawer` and `Button`s, applied filters first, each once with a 44px line, then the add rows.
- COR-2759 (`empty-state-action`): the action row of an `EmptyState` ends at the trailing edge (`empty-state.css`, line 106). Stand-in: `state-gate.svelte`, line 306 (a counted bridge).
- COR-2790 (`table-card-selection`) and COR-2818 (`link-hit-area`): a stacked card puts its selection on a line across the row, and a link in a table cell has no 44px hit area outside `variant="more"`. Stand-ins: the page's existing stacked-card rules in `executions-page.svelte`, and the shell's coarse-pointer set, which already gives a link in a table cell its 44px region. A card selects all from the More menu in the header (`views-controls.svelte`, `selectAll`) because a row of its own put the table over the 300px budget.
- COR-2807 (`segmented-control-touch-clip`): see its entry under Bridge gaps. Stand-in: `executions-controls.svelte`, the `.kinds` rule above `.area` (a counted bridge).
- COR-2816 (`combobox-in-sheet`): `Combobox` inside a `Popover` that has become a phone sheet docks its list over its own field instead of anchoring under it, so `sheetBelow={false}` anchors it under the field, and the form grows the sheet while a list is open (`add-filter.svelte`, `listing`, line 121, and the `data-listing` rules at the end of its style).
- COR-2820 (`combobox-sheet-click`): `Combobox` chooses an option on mousedown, which takes the list away before mouseup, so the browser fires the click on the sheet's own dialog and `handleBackdropClick` (`create-sliding-dialog-state.svelte.ts`, line 388) reads it as a click on the backdrop and closes the sheet with the attribute just chosen. Stand-in: `add-filter.svelte`, line 288, a capture-phase guard that drops a click on the dialog that follows a press on an option.
- `gap-combobox-mono`: see the key under Bridge gaps. The selected value and the placeholder cannot be set in the identifier face at all, so only the listed names are monospace (`add-filter.svelte`, line 590).
- `gap-combobox-escape`: `Combobox` opens its list on focus and owns Escape, so a panel whose first field is a combobox needs two presses to close. Stand-in: `add-filter.svelte`, `keydown` (line 316), closes the panel when Escape comes from a combobox with nothing typed.
- `gap-combobox-option-touch`: under a touch the rows of a `Combobox` list are 33px tall (`combobox.css`, line 319, has no coarse-pointer height), so the attribute list's rows are the one control of the phone flow under 44px. Not worked around: restyling it would be one more bridge, and the fix belongs in Cinder.
- `gap-date-picker-ring`, `gap-field-addons-touch`: the `DatePicker`'s focus ring wraps only its text input, and a `NumberInput` stepper and the `DatePicker`'s calendar button are 36px wide under a touch with the field around them 44px. No stand-in.
- `gap-chip-body`, `gap-chip-error`, `gap-typed-predicate-facet`, `gap-chip-operator`, `gap-query-round-trip`: a `FilterBar` chip is plain `label: value` text with no identifier face, no invalid state, no attribute metadata, no operator and no link to a query string. Stand-in: the page draws every applied chip itself (`executions-controls.svelte`, `appliedChip`), and `lib/query-parts.ts` reads the query into parts and writes it back, keeping the text of a part it did not change.
- `gap-query-field`: there is no auto-growing multi-line query input. Stand-in: `Textarea` with Cinder's own `field-sizing`, capped by its inline `style` (`executions-controls.svelte`, `<Textarea id="visibility-query">`, line 684), at two lines on a phone with filters applied.
- `gap-trailing-slot`, `gap-choice-search`, `gap-type-suggestions`: `FilterBar` has no end-of-bar slot and a `choice` popover has no filter field; Temporal has no call that lists distinct values, so the Type picker lists the types in the rows already read. Status counts are real: one `workflow.count` with `GROUP BY ExecutionStatus` under the other filters, left out when the server cannot group.

### The History page (M3-B)

The History page (`packages/components/src/pages/run-history/`) is built from Cinder's `SegmentedControl`, `Toggle`, `DataTable`, `GroupedList`, `Drawer`, `DescriptionList`, `PayloadInspector`, `ConnectionIndicator` and `LoadMore`, and adds no `:global` rule. Where Cinder does not offer what it needs, with Cinder's file and line:

- `Drawer` takes its `title` as a string only (`drawer.types.ts`, line 47), so an identifier in the panel's title (the event number) cannot be monospace through the prop. The event panel (`event-drawer.svelte`) passes a custom `header` snippet with its own heading and points `ariaLabelledby` at it, which Cinder supports, so the number is a real `code` element and no override is needed. The string `title` still has to be given for the accessible name. Cinder fix: a `title` that takes a snippet, or identifier text in a `title` string.
- A non-modal side `Drawer` paints the panel on the inset surface (`drawer.css`, line 54), where the design rule for master and detail wants the detail on the normal surface. Prototype v29.3's `side-drawer.svelte` overrides it with a `:global` rule; the History panel does not, because the override ceiling is a ratchet, so the panel keeps Cinder's surface. COR-2791 (`drawer-review-layout`) covers the review panel's sizes and header; a surface option belongs with it.
- `ConnectionIndicator` has no state for a connection that stopped because History has a gap, so the page draws `stale` with the label `Not following new events` (an open run only; a closed run keeps `Closed after <duration>`), a warning callout that says a page could not be read, and a break row in the log that names the missing events. `out-of-date` stands in for a follow that failed.
- A `SegmentedControl` scrolls sideways, which clips the hit area Cinder draws around an option (COR-2807, `segmented-control-touch-clip`), so the History lens reached 38.5px tall under a touch. The lens is marked with the class `finger-segments`, and the shell's existing coarse-pointer rule gains one selector (`.cinder-segmented-control.finger-segments .cinder-segmented-control-option`, `min-block-size: 44px`) inside the same media query, so the override budget is unchanged at 6 of 6 and no bridge is added. A first attempt that gave every segment 44px was dropped: the payload card's Fields and JSON switch is a segmented control too, and taller segments there moved the loaded height of Now, standalone activity and standalone Nexus away from their measured placeholders. The Executions kinds rule, which does the same on one page, can use the class and drop its bridge.
- `Frontier` (the kit's chart, `components/run/frontier.svelte`) draws signals, updates and markers as ticks in rows of their own, and packs ticks that fall within 18px (44px under a touch) into further rows. That is the kit's own component, not a Cinder gap; it is listed here because the timeline lens needs it.

### The Failure and Payloads pages (M3-C)

The Failure page (`packages/components/src/pages/run-failure/`) is built from Cinder's `Spotlight`, `Collapsible`, `CodeBlock`, `Section`, `Badge`, `Link`, `Callout` and `Skeleton`; the Payloads page (`packages/components/src/pages/run-payloads/`) from `SelectableRow`, `GroupedList`, `Drawer`, `PayloadInspector`, `InlineLoading`, `EmptyState` and `Button`. Neither adds a `:global` rule or a line to the override stylesheet. Where Cinder does not offer what they need, with Cinder's file and line:

- `Timeline` always draws an entry's time cell, empty or not (`src/components/_timeline-item/timeline-item.svelte`, line 158, the `<time class="cinder-timeline-item__time">` in the entry header), so a chain with no timestamps (a failure's layers have none) leaves an empty cell that pushes each title in from its body. Prototype v29.3 hides it with `.chain :global(.cinder-timeline-item__time:empty)`, which the override ceiling does not allow. The Failure page draws its chain as an ordered list with a rail of its own (a dot at each layer and a line between them), so the chain has no Timeline and no marker-column inset. Cinder fix: an entry with no `timestamp` draws no time cell (and a way to draw the rail without the marker column's inset, see the Timeline marker column above).
- `Link` has a 44px hit area under a coarse pointer only in its `more` form (`src/components/link/link.css`, lines 41 to 77); an inline link in a list that is not a sentence has none, and a list of links such as the events a failure's layers cite is not a sentence. The page draws each cited event as a `more` link (small text and a chevron, which reads as the way out it is) and gives its row 44px under a coarse pointer. The `more` face is `display: inline-flex` (`link.css`, line 47), which drops the spaces between a word, a `code` element and the next word, so the label is wrapped in one `span`. Cinder fix: a link form that keeps running text's face and takes the coarse-pointer hit area.
- `SelectableRow` draws its `meta` slot whenever the snippet is passed, even when it draws nothing (`src/components/selectable-row/selectable-row.svelte`, lines 101 and 123), so a row with no badge that passes an empty slot is a line and a gap (4px, measured: 54.4px against 58.4px) taller than one that passes none. The Payloads page passes the slot only for a row that has a badge. `GroupedListItem` has the same shape for `trailing` (`src/components/grouped-list-item/grouped-list-item.svelte`, line 157, `{#if trailing}`); the phone list passes it only for a row that has a badge too, and its height was not measured both ways. Cinder fix: draw the slot only when it has content.
- `Drawer` takes its `title` as a string only (`drawer.types.ts`, line 47, recorded under the History page), so the payload sheet passes its own `header` snippet with a heading whose identifier (the activity or signal name) is a `code` element, and `ariaLabelledby` points at it.
- `Callout` takes its title as a string only, so a title never holds an identifier; the unreadable child's History names the workflow in the body, in a `code` element, and its code is a suffix after the sentence.

### The Messages page (M3-D)

The Messages page (`packages/components/src/pages/run-messages/`) is built from Cinder's `SegmentedControl`, `SelectableRow`, `FormField`, `Input`, `Textarea`, `Select`, `Steps`, `PayloadInspector`, `DescriptionList`, `Callout`, `Badge`, `Link`, `Section` and `Skeleton`. It adds no `:global` rule and no line to the override ceiling. Five gaps came up:

- `Steps` in its `status` variant has no mark for a step that will not finish (`src/components/steps/steps.svelte`, lines 108 to 124): the first step that is not done always draws `cinder-steps__spinner`, and `skipped` exists only in the stepper variant (lines 66 to 69 of the same file). A signal the History never shows, and an Update whose outcome is unknown, cannot end on a neutral mark with no spinner, so the page drops the step and says so in a caption. The Actions tab's unknown-outcome criterion needs the same mark.
- `Steps` takes a step's `label` and `description` as a string or a `Snippet`, and a snippet held in a value is typed against Cinder's own copy of Svelte's types, which the kit's copy is not assignable to (`src/components/steps/steps.types.ts`, lines 18 to 32). The page passes each description through one cast. The two copies are the version skew recorded under Cinder gaps in the plan.
- An `Input` with an interactive trailing control (`trailingInteractive`) is 42px tall under a touch inside a 44px group (`src/components/input/input.css`, the group at lines 400 to 411 draws the border and the input inside it is the element a touch measures), so the field reaches 42px where a plain `Input` reaches 44. The page puts `Generate an ID` beside the send button instead.
- A condensed `SelectableRow` with no description is 38px tall under a touch (`src/components/selectable-row/selectable-row.css`, lines 20 to 23, which set the padding to `--cinder-space-2` and have no coarse-pointer rule). The page uses the default density for every handler row, because choosing the density from a media query in script is not allowed.
- `Callout` takes its title as a string only (`src/components/callout/callout.types.ts`, line 79), so a refusal's title cannot hold the Update ID in monospace; the ID is in the line under it, in a `code` element, as on the Failure page.

### The Actions page (M3-E)

The Actions page (`packages/components/src/pages/run-actions/`) is built from Cinder's `SelectableRow`, `Select`, `ChoiceGrid`, `FormField`, `Input`, `Button`, `Badge`, `Callout`, `Link`, `Text`, `InlineLoading`, `Skeleton` and `Drawer` (through the shared `PlanReview`). It adds no `:global` rule and no line to the override ceiling. The gaps that came up:

- `Steps` in its `status` variant cannot end on a neutral mark (`src/components/steps/steps.svelte`, line 57 makes the first step that is not `done` the current one, and line 124 draws `cinder-steps__spinner` on it, `cinder-steps__pending` on the rest). Pause, Resume and the version change end in an unknown outcome (and, for a move to a build nobody polls, in a change the page cannot see), and the criterion is a neutral mark with no spinner while the callout carries the meaning, so the page draws its own step list (`pipeline-steps.svelte`) in the status variant's own size, colours and spacing, with a ring that is dashed and not turning for the step that will not finish. Cinder fix: a `state: 'unknown'` (or `stopped`) on a status step that draws no spinner. This is the same gap the Messages page recorded.
- `Link` has its 44px touch area only in the `more` form (`src/components/link/link.css`, lines 41 to 77), so every stand-alone link on the page (the command journal, the new run) is a `more` link, and the deployment on the Now line is not a link at all: a `more` link does not belong in a row of badges, and an inline link there reaches under 44px.
- An `Input` with an interactive trailing control is 42px tall under a touch (`src/components/input/input.css`, lines 400 to 411), so `Check event` is a button under the Event ID field and not inside it. The same gap as `Generate an ID` on Messages.
- A condensed `SelectableRow` with no description is 38px tall under a touch (`src/components/selectable-row/selectable-row.css`, lines 20 to 23), and the density cannot be chosen by a media query in script, so the list of actions uses the default density.
- `Callout` takes its title as a string only (`src/components/callout/callout.types.ts`, line 79), so `No worker on that build is polling` leaves the build out of the title and names it in the body, in a `code` element.

## Application overrides

Every rule in `applications/temporal-ui/src/lib/shell/cinder-overrides.css` (inside `@layer app.overrides`, budget 6 in `cinder-overrides.budget.json`) has an entry here. The first four are the prototype's own global overrides (plan.md lists them); the stacked-row rule is retired (COR-2760); the payload summary rule is from M2-D, and the coarse-pointer rule is from the shared run-page rules (budget raised from 6 to 7, then lowered to 6 when the stacked-row rule went).

- `.cinder-copy-button[data-cinder-icon-only]`: an icon-only copy control that follows a value is quiet and inline (the text's own size, no frame, icon scaled with the text). Prototype v28 override.
- `.cinder-payload-inspector__title`: a payload card's count sits on the label's line, so the header is one line tall. Prototype v28 override.
- `.cinder-description-list__row[data-cinder-linked] dd`: a linked description row keeps its chevron beside a value that wraps. Prototype v28 override.
- `.cinder-spotlight__value`: a spotlight's value is status text, not a link, so it takes the heading colour (`--cinder-text-default`) and the status tone stays on its dot and label. This is prototype v28's own global override (`src/app.svelte` in the design prototype, around line 182), not a defect in the application. Whether Cinder should offer this itself is Cinder's decision.
- `.cinder-payload-inspector__inline`: a payload's one-line summary wraps (`white-space: normal`, `overflow-wrap: anywhere`) instead of cutting at an ellipsis. See the `PayloadInspector` gap above.
- Stacked detail lists (workflow chain, standalone activity and Nexus rails): resolved by COR-2760. Cinder's default `DescriptionList` row has no inline padding, so the four per-page `.rail`/`.group` rules that took the 12px inset off are gone (measured: the rail's rows start on the heading's edge before and after, and the R2 left-edge check holds on every page).
- The run page's "View the whole History" link: resolved by COR-2765. `explanation-panel.svelte` passes `more={{ label: 'View the whole History', href }}` to its `GroupedList`, and the trailing paragraph, its spacing rule and the touch-padding rule are gone.
- GroupedList header and footer inset: resolved by COR-2768. Cinder now puts the header and footer on the group's edge, so the Attention page's `.needs` rule is gone (measured: "Needs you" at x=294 beside the heading at x=294 at 1280, and x=16 at 390, before and after).
- Fit Table column sizing: resolved for the short columns by COR-2769. `fit-table.svelte` passes each column's `sizing` (`content` for a status word, badge, identifier, count or button; `fill` for prose) to Cinder's `Table.HeaderCell`, so the 28-character heuristic, the percentage widths and `table-layout: auto` are gone. The columns that drop beside a review or at tablet width, and a button's whole label, are still the kit's rules (COR-2789 for hiding a column).
- Stacked table's first row: Cinder's stacked rows carry `padding-block: var(--cinder-space-3)` (`table.css`, line 515), including the first, which put the first stacked row 12px further under the heading or callout above it than a wide table's first line (about 40px against 24px at 390). `fit-table.svelte` sets the first body row's `padding-block-start: 0` where the table is stacked, and in the first-paint stacked layout. It is kit CSS, not an application override. It belongs in Cinder's stacked mode, with the `fit` Table column-sizing issue (draft 2); remove the bridge when it ships.
- Page rhythm: Cinder's `.cinder-section + .cinder-section` margin (`section.css`, line 20) is one section step (`--cinder-space-8`), and a container `gap` stacked on it made 56px between sections. `packages/components/src/page-layout.css` (`.page-layout`, used by the shell's `main`, `StateGate`, the run page's content and rail, and the standalone pages' content) stacks blocks with no gap, one block step (`--cinder-space-6`) between blocks and one section step before a section or a wrapper of sections. It is kit CSS, not an application override. It awaits a Cinder stack primitive (draft 3); replace it with the component when it ships.
- Executions' selection rows: the Executions page's own style gives a stacked row that holds a selection checkbox `--cinder-space-4` at its end, because the checkbox's 44px touch target reaches 13px past its box and the table's `overflow: clip` cut 5px of it under the rule above. It is a page style, not an application override, and it belongs in Cinder with the stacked-row inset.
- `@media (pointer: coarse)` (one rule): a finger needs 44px, measured where a touch lands by `applications/temporal-ui/tests/support/touch-targets.ts` on every route at 390 and 768. It gives a `SegmentedControl` option and a payload tree toggle a 44px minimum (a navigation segment, the run's tabs, 44px tall too, and a breadcrumb list `overflow: clip visible` so its links' touch areas are not clipped), an icon-only copy button a 44px hit area drawn around it (reaching further toward its value than away from it), a link standing alone in a table cell, a description value, a breadcrumb or an empty state a 44px height and width, a table cell or header cell that holds a checkbox the height of the checkbox's hit area, and a checkbox group's items room below the last one. This is prototype v29.3's own coarse-pointer set, applied app-wide in the shell and not per page. Cinder already draws buttons, checkboxes and tabs at 44px, so they are not in it. Proof that the guard bites: with the rule's media query changed to `(pointer: none)` (so it never applies), the 44px checks of the visual project (every route and state, 390 and 768, light and dark) fail 86 times, 54 of them at 390 and 32 at 768. The count differs by route: Executions fails at 768 in light only, because its stacked layout at 390 already clears 44px without the rule. The earlier figure of about 59 failures was not reproduced and is not relied on.

## Bridge gaps

The keys the listed bridges below cite. Each is a place where a Cinder component does not offer what the page needs, so the kit or a page restyles Cinder's own class. None of them is a rule of the budgeted override stylesheet; each is listed so the count of bridges is visible and each can be retired when Cinder ships the piece.

The number of bridges is held, not only listed: `cinder-overrides.budget.json` carries `bridges` (every listed restyle of a Cinder class outside the override stylesheet) and `reachIns` (every `:global` rule that reaches into a child component without naming a Cinder class), and `tooling/check-cinder-overrides.ts` fails when either count is above its ceiling, and when it is below, until the ceiling is lowered. A new bridge therefore needs the owner to raise a ceiling, and a retired one lowers it. None of the gap keys below has a COR issue yet; the primary coordinator files them (the keys are the issue list), and each listing then cites the issue.

- COR-2788 (`table-review-row`): `Table` has no stronger "current row" tint for a row whose review is open beside the list (Cinder's 8% tint is too faint).
- COR-2789 (`table-column-sizing`): The `fit` `Table` is a fixed layout that splits the width equally; see "Fit Table column sizing" above. The same bridge drops optional and tablet columns beside a review, keeps a row's whole action label, and keeps the last column's button off the edge.
- COR-2798 (`table-row-header-weight`): A `Table` row header (an identifier) has no weight option; Cinder draws it bold.
- COR-2790 (`table-stacked-label`): A stacked card's title has no label, so the application draws the column's header text above it as generated content.
- COR-2790 (`table-stacked-row-surface`): A stacked row that is marked (linked, under review, holding a selection checkbox) has a surface and a touch target that the flat stacked row's inset and the table's clip do not allow for; see "Stacked table's first row" and the stacked-row inset above.
- COR-2790 (`table-stacked-first-row`): Cinder's stacked rows carry a top padding on the first row; see "Stacked table's first row" above.
- COR-2771 (`table-first-paint-form`): `Table`, `Breadcrumbs` and `FilterBar` decide their phone form in script, so the server's HTML is the wide form; see the paragraph on `useViewportBelow` above.
- COR-2799 (`table-loading-shape`): Cinder offers no layout-shaped loading `Table`; `StateGate` draws the placeholder as a Cinder `Table` and sets its selection column and row heights to the loaded ones.
- COR-2789 (`table-hidden-column`): `Table` has no way to hide a column that holds one value in every row.
- COR-2759 (`empty-state-action`): `EmptyState` centres its title and sentence but ends its action row at the trailing edge of the words' measure, so a lone action sits right of centre under centred words (`empty-state.css`, line 106).
- COR-2807 (`segmented-control-touch-clip`): A `SegmentedControl` scrolls sideways, which clips the 44px hit area Cinder draws around an option to the painted box, so under a touch an option reaches only its painted height (`segmented-control.css`, line 47). The shell's coarse-pointer set widens the option; the Executions kinds make theirs a finger tall. No COR issue covers it yet.
- COR-2805 (`combobox-mono`): `Combobox` has no way to draw an option's label in the identifier face: its `code` option draws a second, small identifier after the label, not the label itself (`combobox.svelte`, line 770).
- COR-2805 (`combobox-load-error-rule`): `Combobox` draws a rule and a margin under its load-error block to part it from the options, and draws them when there are none (`combobox.css`, line 260). The Add filter list has no options while it is failed, so the rule is taken away there. The upstream fix is the coordinator's to file in COR with a native blocked-by relation. No COR issue covers it yet.
- COR-2805 (`combobox-option-touch`): `Combobox`'s listed option is its tight row padding around one line, about 33px tall on a phone, with no touch height of its own (`_row-item.css`, line 13). The Add filter list is the longest one a finger meets, so its rows are 44px under 640px, through the one rule listed under `add-filter.svelte`. The upstream issue is the coordinator's to file in COR with a native blocked-by relation.
- COR-2791 (`drawer-review-layout`): `Drawer` has no sizes for a review beside a list (a panel a little wider than `sm`, a sheet at the viewport width), a header padding that matches its sides, a close control that steps aside for the title's own, or a body that takes focus without a ring and sizes to its content.
- COR-2801 (`button-current-state`): `Button` has no current (selected) appearance for the row's review opener.
- COR-2803 (`button-touch-face`): A small `Button`'s face is smaller than its 44px hit region, so a touch screen reads the face; see the coarse-pointer paragraph above.
- COR-2792 (`section-heading-scale`): A `Section` title at level 3 does not read as higher than the bold labels of a `DescriptionList` under it, and a stacked section keeps a margin the rail does not want.
- COR-2792 (`section-description-only`): A `Section` with only a title and a description keeps the step under its header that is meant for content.
- COR-2797 (`section-step`): `Section` plus a container gap made 56px between sections; see "Page rhythm" above. A stack primitive (draft 3) retires `page-layout.css`.
- COR-2793 (`timeline-item-header`): `Timeline` lets an entry's header wrap, sizes the title as the entry's text and has no monospace title, so the time dropped onto its own line; see also the marker column above.
- COR-2800 (`skeleton-hold-layout`): A `Skeleton` and `SkeletonGroup` have no hold: the page lays a bar over the text it stands for, hides the status dot under it and sets the group's gap to the page's block step.
- COR-2759 (`empty-state-alignment`): `EmptyState` has no start-aligned form or title-first order; see the `EmptyState` gap above.
- COR-2794 (`segmented-control-option-padding`): `SegmentedControl` options have no compact padding, so six short run tabs do not fit one phone row.
- COR-2795 (`breadcrumbs-form`): `Breadcrumbs` takes plain-string labels (no monospace identifiers) and its collapsed phone form reads as one string; see the `Breadcrumbs` gaps above.
- COR-2802 (`dropdown-trigger-shrink`): A `Dropdown` trigger does not give way to an ellipsis when the room runs out, so the scope switcher shrinks it.
- `button-row-layout`: Not a gap, resolved: a wrapper that sets `flex: none` holds a button in a row (`plan-review.svelte`, `inline-confirm-flow.svelte`); Cinder never wraps a label.
- `segmented-control-margin`: Not a gap, resolved: Cinder's -3px margin cancels its own 3px focus-ring padding, so the pill sits on the block step; the page rules that zeroed it added 3px above and below (measured on the run tabs: 24px with Cinder's margin, 27px with the rule).
- `select-field-reading-width`: Not a gap, resolved: a field that needs a reading width goes in `Container` with `maxWidth="prose"`, `centered={false}` and `padded={false}`. No rule of the kit needed it at d1072f4, so nothing was converted.
- COR-2760 (`description-list-row-inset`) and COR-2765 (`link-touch-block`) are resolved in Cinder and their bridges are gone. COR-2768 (a GroupedList header on the group's edge) and COR-2769 (column sizing for the short columns) are resolved too. COR-2805 covers `combobox-mono` and `combobox-option-touch`.

## Listed bridges

`tooling/check-cinder-overrides.ts` finds every rule in `packages/components/src` and `applications/temporal-ui/src` (a `:global` rule in a component's style, or a rule in a `.css` file) whose selector names a `.cinder-` class or a `data-cinder` attribute, other than the budgeted stylesheet above, and fails when one is not listed here with its file and selector against a COR issue or a gap key from "Bridge gaps", when a listing matches no rule, and when a listing cites a gap nothing defines. These are bridges, not application overrides: the budget (7) counts only the stylesheet, and every bridge here is a page or kit style scoped to its own component or page. The listing is one line per file and normalized selector (`:global(...)` wrappers removed); the same selector in two media queries is listed once. The check also counts, but does not gate, the `:global` reach-ins that name no Cinder class or attribute (an element type or a class the page passed in, such as `.rail button`, `.more` and `.run-crumbs li a`), because it cannot tell a Cinder element from the page's own child; `node tooling/check-cinder-overrides.ts --list-reach-ins` prints them.

### applications/temporal-ui/src/lib/shell/scope-switcher.svelte

- `.scope .cinder-dropdown-trigger`: On a phone the namespace segment of the scope gives way and ends in an ellipsis, so the scope never runs under the menu button (COR-2802)

### packages/components/src/components/fit-table.svelte

- `.fit .cinder-table:not([data-cinder-stack-card]) .cinder-table__row[data-reviewing]`: The row under review takes a stronger tint than Cinder's current row where the table is a table; a stacked row keeps Cinder's own tint (COR-2788)
- `.fit .cinder-table:not([data-cinder-stack-card]) .cinder-table__row[data-reviewing]:hover`: The row under review takes a stronger tint than Cinder's current row where the table is a table; a stacked row keeps Cinder's own tint (COR-2788)

- `.fit .cinder-table td .cinder-button`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (COR-2789)
- `.fit .cinder-table th[scope='row']`: An identifier in a row header is regular weight, as in the prototype (COR-2798)
- `.fit .cinder-table th[scope='row'] a`: An identifier in a row header is regular weight, as in the prototype (COR-2798)
- `.fit .cinder-table-scroll:has(> .cinder-table[data-cinder-stacked])`: A stacked list has no surface, so its first row's own top padding is dropped to sit where a wide table's first line does (COR-2790)
- `.fit .cinder-table:not([data-cinder-stack-card]) [data-tablet]`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (COR-2789)
- `.fit .cinder-table:not([data-cinder-stack-card]) [data-tablet='wide']`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (COR-2789)
- `.fit .cinder-table:not([data-cinder-stack-card]) td:last-child .cinder-button`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (COR-2789)
- `.fit .cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__cell[data-cinder-stack-title][data-identifier]::before`: A stacked card's identifier title says its kind, in the column's own header text, as generated content (COR-2790)
- `.fit .cinder-table[data-reviewing-table] [data-optional='']`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (COR-2789)
- `.fit .cinder-table[data-reviewing-table] [data-optional='narrow']`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (COR-2789)
- `.fit .cinder-table[data-reviewing-table]:not([data-cinder-stack-card]) .value`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (COR-2789)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table__body`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table__body .cinder-table__cell`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table__body .cinder-table__cell[data-first-paint-label]::before`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table__body .cinder-table__row`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table-scroll`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (COR-2771)

### packages/components/src/components/plan-review.svelte

- `.plan-review .cinder-drawer__body`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (COR-2791)
- `.plan-review .cinder-drawer__close`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (COR-2791)
- `.plan-review .cinder-drawer__header`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (COR-2791)
- `.plan-review .cinder-drawer__panel .cinder-drawer__header`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (COR-2791)
- `.plan-review .cinder-drawer__panel[data-cinder-placement='right'][data-cinder-size='sm']`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (COR-2791)

### packages/components/src/components/review-opener.svelte

- `.current .cinder-button`: The button of the row under review reads as the current one (selected tint, default cursor, no wrap) (COR-2801)
- `.current .cinder-button__label`: The button of the row under review reads as the current one (selected tint, default cursor, no wrap) (COR-2801)

### packages/components/src/components/run/explanation-panel.svelte

### packages/components/src/components/run/now-loading.svelte

- `.shape .cinder-skeleton-group`: The loading placeholder's blocks stack at the page's block step (COR-2800)

### packages/components/src/components/run/run-body.svelte

- `.rail .cinder-section__title`: A rail group's heading reads as higher than its rows' bold labels (COR-2792)

### packages/components/src/components/run/run-details.svelte

- `.rail-groups.stacked .cinder-section`: The rail groups stack as a page's sections do: no section margin and a larger title than the rows' labels (COR-2792)
- `.rail-groups.stacked .cinder-section__title`: The rail groups stack as a page's sections do: no section margin and a larger title than the rows' labels (COR-2792)

### packages/components/src/components/run/run-frame.svelte

- `.run-crumbs[data-cinder-phone-below]`: On a phone the trail's back link and the current page sit on lines of their own, with the current page in the body weight (COR-2795)
- `.run-crumbs[data-cinder-phone-below] .cinder-breadcrumbs__current`: On a phone the trail's back link and the current page sit on lines of their own, with the current page in the body weight (COR-2795)

- `.run-crumbs .cinder-breadcrumbs__back-label`: The trail's identifiers are monospace and, collapsed on a phone, stack on lines of their own with the current page in the body weight (COR-2795)
- `.run-crumbs .cinder-breadcrumbs__current`: The trail's identifiers are monospace and, collapsed on a phone, stack on lines of their own with the current page in the body weight (COR-2795)
- `#run-tabs .cinder-segmented-control-option`: Six short tabs fit one row on a phone once their side padding is tighter (COR-2794)

### packages/components/src/components/state-gate.svelte

- `.gate .cinder-empty-state-action`: An empty state's action is centred under its centred words, as the title and sentence are (COR-2759)
- `.blocks .cinder-skeleton-group`: A placeholder's blocks hold the loaded page's rhythm (block step, section step) and the loaded pager line's room (COR-2800)
- `.blocks.spaced .cinder-skeleton-group`: A placeholder's blocks hold the loaded page's rhythm (block step, section step) and the loaded pager line's room (COR-2800)
- `.flush .cinder-table-scroll:has(> .cinder-table[data-cinder-stacked])`: The loading table's selection column and rows hold the room the loaded ones take, so nothing moves when the rows arrive (COR-2799)
- `.loading .cinder-table__body .cinder-table__row`: The loading table's selection column and rows hold the room the loaded ones take, so nothing moves when the rows arrive (COR-2799)
- `.loading .cinder-table__cell--selection`: The loading table's selection column and rows hold the room the loaded ones take, so nothing moves when the rows arrive (COR-2799)
- `.loading .cinder-table__header-cell--selection`: The loading table's selection column and rows hold the room the loaded ones take, so nothing moves when the rows arrive (COR-2799)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table-scroll`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table__body`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table__body .cinder-table__row`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table__body .cinder-table__row > :is(td, th)`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (COR-2771)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table__body .cinder-table__row > .cinder-table__cell--selection`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (COR-2771)

### packages/components/src/page-layout.css

- `.page-layout > * + :has(> .cinder-section:first-child)`: A column stacks its blocks one block step apart and a section one section step after what is above it; Cinder's own section margin plus a container gap made 56px. The .cinder-drawer selector only excludes a fixed drawer from the step (COR-2797)
- `.page-layout > * + .cinder-section`: A column stacks its blocks one block step apart and a section one section step after what is above it; Cinder's own section margin plus a container gap made 56px. The .cinder-drawer selector only excludes a fixed drawer from the step (COR-2797)
- `.page-layout > * + *:not(dialog, [popover], [role='dialog'], .cinder-drawer)`: A column stacks its blocks one block step apart and a section one section step after what is above it; Cinder's own section margin plus a container gap made 56px. The .cinder-drawer selector only excludes a fixed drawer from the step (COR-2797)

### packages/components/src/pages/attention/attention-page.svelte

### packages/components/src/pages/command-journal/command-journal-page.svelte

- `.journal .cinder-timeline-item__header`: An entry's title is raised a step and semibold, and its time stays beside it on one line at every width (COR-2793)
- `.journal .cinder-timeline-item__time`: An entry's title is raised a step and semibold, and its time stays beside it on one line at every width (COR-2793)
- `.journal .cinder-timeline-item__title`: An entry's title is raised a step and semibold, and its time stays beside it on one line at every width (COR-2793)

### packages/components/src/pages/command-journal/components/journal-entry.svelte

- `.checks .cinder-button`: The follow-up reads are 44px targets on a touch screen, not a small face with a hit region drawn around it (COR-2803)

### packages/components/src/pages/connections/components/doctor-section.svelte

- `.report .fit .cinder-table-scroll:has(> .cinder-table[data-cinder-stacked])`: A report's table sits under its disclosure's trigger, so it keeps Cinder's first-row inset (and, until the app runs, the stacked layout) (COR-2790 COR-2771)
- `html:not([data-temporal-ui-hydrated]) .report .fit .cinder-table-scroll`: A report's table sits under its disclosure's trigger, so it keeps Cinder's first-row inset (and, until the app runs, the stacked layout) (COR-2790 COR-2771)

### packages/components/src/pages/executions/components/add-filter.svelte

- `[id$='-attribute-listbox'] .cinder-combobox__option-label`: An attribute is an identifier, so each listed name is drawn in the identifier face, and under 640px each row is 44px tall because Cinder's option row has no touch height (COR-2805 COR-2805)
- `.cinder-combobox__content:has([id$='-attribute-listbox']) .cinder-combobox__load-error`: A failed attribute list is a message and a button with no options under it, so the rule Cinder draws under the message has nothing to part it from (COR-2805)

### packages/components/src/pages/executions/components/executions-controls.svelte

- `.kinds .cinder-segmented-control-option`: Under a touch each kind is a finger tall, because the control's scroll box clips the hit area Cinder draws around an option (COR-2807)

### packages/components/src/pages/executions/executions-page.svelte

- `.page .cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__cell[data-cinder-stack-title]::before`: A stacked card's Workflow ID title says its kind (COR-2790)
- `.page .cinder-table[data-cinder-stack-card] .cinder-table__cell--selection`: A stacked row's selection checkbox sits on the title's line at the trailing edge, and its 44px touch target gets the room the table's clip would cut (COR-2790)
- `.page .cinder-table[data-cinder-stack-card] .cinder-table__header-cell--selection`: A stacked row's selection checkbox sits on the title's line at the trailing edge, and its 44px touch target gets the room the table's clip would cut (COR-2790)
- `.page .cinder-table[data-cinder-stack-card] .cinder-table__row:has(> .cinder-table__cell--selection)`: A stacked row's selection checkbox sits on the title's line at the trailing edge, and its 44px touch target gets the room the table's clip would cut (COR-2790)

### packages/components/src/pages/project-status/project-status-page.svelte

- `.cinder-section.description-only > .cinder-section__header`: A section that is only a title and a description ends where its description ends, with no step under it (COR-2792)

### packages/components/src/pages/standalone-activity/standalone-activity-page.svelte

- `.entries .cinder-timeline-item__header`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (COR-2793)
- `.entries .cinder-timeline-item__time`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (COR-2793)
- `.entries .cinder-timeline-item__title`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (COR-2793)
- `.note-hold .cinder-skeleton`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (COR-2800)
- `.status-hold .cinder-skeleton`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (COR-2800)
- `.status-hold .cinder-status-dot`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (COR-2800)

### packages/components/src/pages/standalone-nexus/standalone-nexus-page.svelte

- `.entries .cinder-timeline-item__header`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (COR-2793)
- `.entries .cinder-timeline-item__time`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (COR-2793)
- `.entries .cinder-timeline-item__title`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (COR-2793)
- `.note-hold .cinder-skeleton`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (COR-2800)
- `.status-hold .cinder-skeleton`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (COR-2800)
- `.status-hold .cinder-status-dot`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (COR-2800)

### packages/components/src/pages/workflow-chain/workflow-chain-page.svelte

- `.not-found .cinder-empty-state`: The not-found state is start-aligned under the left-aligned header, title first (COR-2759)
- `.not-found .cinder-empty-state-action`: The not-found state is start-aligned under the left-aligned header, title first (COR-2759)
- `.not-found .cinder-empty-state-details`: The not-found state is start-aligned under the left-aligned header, title first (COR-2759)
- `.not-found .cinder-empty-state-title`: The not-found state is start-aligned under the left-aligned header, title first (COR-2759)
- `.rail .cinder-section__title`: The rail's heading reads as higher than its rows' labels, as on the run page (COR-2792)
- `.relations.uniform .cinder-table:not([data-cinder-stack-card]) tr > :first-child`: A relations table whose first column holds one value in every row hides that column (COR-2789)
- `.runs .cinder-timeline-item__title`: A run's timeline title is monospace, as the identifier it is (COR-2793)
