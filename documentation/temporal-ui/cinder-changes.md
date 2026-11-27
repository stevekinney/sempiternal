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
- A phone's collapsed `Breadcrumbs` trail is a back link and the current page on one line, which read as one string (`order-4f2a Run …000001`). The run frame stacks the two on lines of their own (`.run-crumbs[data-cinder-collapsed]`); Cinder could offer a separator or a stacked form.
- A `Breadcrumbs` list clips its overflow (`overflow: hidden`), so the touch area of a link, which Cinder's own padding extends 12px above and below, is cut to the line's 24px, and the title under the trail paints over it. The shell sets `overflow: clip visible` on the list under a coarse pointer, and the run frame paints the trail over the title.
- A `SegmentedControl` in its `navigation` variant scrolls sideways, which clips the hit area Cinder draws around each option, so the run's tabs reached 34.5px tall under a coarse pointer. The shell gives a navigation segment a 44px height under a coarse pointer (v29.3's own rule for segments).
- A disabled Segment is barely distinct from an idle one, so a page leaves out a kind it cannot offer instead of drawing it disabled.
- Under a coarse pointer Cinder draws a Button, Checkbox and Tab at 44px, but leaves smaller: a small `SegmentedControl` option (the payload inspector's Fields and JSON switch), the payload tree's disclosure rows, a link that stands alone in a table cell or a description value, and the hit area of an icon-only copy button that sits at the edge of a clipped cell. A `CheckboxGroup` also lets its description overlap the last checkbox's hit area, and a table header cell lets the toolbar above it paint over a checkbox's hit area. The application sets all of these once, in one rule (below); Cinder is the place to fix them.
- `Breadcrumbs` and `Table` decide their phone form in script (`useViewportBelow`, which reads `false` on the server), so the server's HTML is always the wide form: the whole trail, and a table that has not stacked. On a phone the run page's trail therefore first paints on one line and collapses to a back link and the current page at hydration, which moves the title down about 26px (`first-paint.spec.ts` holds the title's vertical position to the hydrated one at 1280 only, for this reason). The application cannot choose the collapsed form from CSS, because Cinder leaves the ancestors out of the page in script rather than hiding them. Cinder could render both forms and let a container or viewport query choose, the way the application's shell now lays out its sidebar, rail and menu button. The loading placeholder of a table (`StateGate`'s `table` shape, a Cinder `Table`) is the wide table in the server's HTML, so on a phone its column labels printed over each other (Namespaces: "Namespace" over "State") until hydration; until the app runs, the placeholder is one bar per row at the stacked row's height (`state-gate.svelte`, one `html:not([data-temporal-ui-hydrated])` block under 640px). `FilterBar` has the same fault: its server HTML is the wide form, with the search field squeezed to no width and its input spilling 25px past the page edge at 390px, so the Executions page clips the squeezed field until the app runs (`html:not([data-temporal-ui-hydrated])`, one page rule). A table whose rows the server renders (the Connections page's Servers table, from the profiles file) is laid out as stacked rows by CSS until the app runs (`fit-table.svelte`, one `html:not([data-temporal-ui-hydrated])` block under 640px, with each cell's column label in `data-first-paint-label` because Cinder copies it in script), so its first paint is the stacked shape and not a wide table clipped by its card. The run page's trail is drawn the collapsed way by CSS in the same time (`run-frame.svelte`), so the title does not move when the app hydrates. Cinder rendering both forms, and letting a query choose, would make both unnecessary. A table whose rows arrive after hydration (every other page) first paints its loading shape, which is CSS.

- Timeline marker column: Cinder's `Timeline` insets each entry's text 36-41px from the page's left edge to make room for its marker rail. The application cannot bridge it inside the override budget (full), so it is an accepted departure, `timeline-marker-column-is-cinders-inset` in `packages/components/accepted-departures.json`, and the rhythm guard (`tests/support/page-rhythm.ts`) does not measure R2 inside a Timeline. It belongs in Cinder (a marker-column width token or an option to draw the marker outside the text's edge).
- The rhythm guard no longer exempts any part of a route. The control area above the Executions table was exempt from R1b, R1c, R3, R4 and R6 from 2026-11-26 while the design prototype redesigned it; the redesign is built, the exemption is removed from `exemptions` in `tests/support/page-rhythm.ts`, and R1 to R9 measure the control area like the rest of the page.

### The Executions control area (2026-11-26)

The redesigned control area above the Executions rows (`packages/components/src/pages/executions/components/`) is built from Cinder components and the kit's own classes. These are the places Cinder does not offer what it needs, each with where the stand-in lives. Cinder is untouched. The redesign adds three bridges that restyle a Cinder class, all counted below (`gap:empty-state-action`, `gap:combobox-mono`, `gap:segmented-control-touch-clip`), and retires three (the saved-views bar's two and the filter bar's first-paint rule), so the ceiling stays 112 and no bridge is added to the ones the page had. A fourth, the failed attribute list's divider (`gap:combobox-load-error-rule`), replaces the stacked card's touch-height rule, which the card no longer needs, so the ceiling is still 112. The stacked-card bridges are the ones the page already had.

- `gap-filterbar-composition`: `FilterBar` (`filter-bar.svelte`, `orderedFacets`, `facetControls`) draws an applied chip after every chip waiting for a value, folds the add chips into an icon-only Filter menu in a fixed order, and turns a folded toggle into an accordion that takes two taps. So the page draws its own row: applied chips in query order, the shortcut chips, then Add filter, always last and always visible, and a shortcut that does not fit is hidden by measuring the row. Stand-in: `executions-controls.svelte`, `shortcuts` (line 205) and `fit` (line 218). The chips are the kit's own classes (line 983), the look of FilterBar's chips (`filter-bar.css`, line 137): FilterBar's style is only in the production build when a FilterBar is on the page, and the page no longer draws one, so reusing its class names left every chip unstyled in the built app.
- `gap-phone-applied-chips`: the narrow form of `FilterBar` lists every facet but gives an applied one no remove control and names a custom filter twice. Stand-in: `filter-sheet.svelte`, Cinder's bottom `Drawer` and `Button`s, applied filters first, each once with a 44px line, then the add rows.
- `gap-empty-state-action`: the action row of an `EmptyState` ends at the trailing edge (`empty-state.css`, line 106). Stand-in: `state-gate.svelte`, line 306 (a counted bridge).
- `gap-table-card-selection` and `gap-link-hit-area`: a stacked card puts its selection on a line across the row, and a link in a table cell has no 44px hit area outside `variant="more"`. Stand-ins: the page's existing stacked-card rules in `executions-page.svelte`, and the shell's coarse-pointer set, which already gives a link in a table cell its 44px region. A card selects all from the More menu in the header (`views-controls.svelte`, `selectAll`) because a row of its own put the table over the 300px budget.
- `gap-segmented-control-touch-clip`: see the key under Bridge gaps. Stand-in: `executions-controls.svelte`, the `.kinds` rule above `.area` (a counted bridge).
- `gap-combobox-in-sheet`: `Combobox` inside a `Popover` that has become a phone sheet renders its list below the viewport, so `sheetBelow={false}` anchors it under the field, and the form grows the sheet while a list is open (`add-filter.svelte`, `listing`, line 121, and the `data-listing` rules at the end of its style).
- `gap-combobox-sheet-click`: `Combobox` chooses an option on mousedown, which takes the list away before mouseup, so the browser fires the click on the sheet's own dialog and `handleBackdropClick` (`create-sliding-dialog-state.svelte.ts`, line 388) reads it as a click on the backdrop and closes the sheet with the attribute just chosen. Stand-in: `add-filter.svelte`, line 288, a capture-phase guard that drops a click on the dialog that follows a press on an option.
- `gap-combobox-mono`: see the key under Bridge gaps. The selected value and the placeholder cannot be set in the identifier face at all, so only the listed names are monospace (`add-filter.svelte`, line 590).
- `gap-combobox-escape`: `Combobox` opens its list on focus and owns Escape, so a panel whose first field is a combobox needs two presses to close. Stand-in: `add-filter.svelte`, `keydown` (line 316), closes the panel when Escape comes from a combobox with nothing typed.
- `gap-combobox-option-touch`: under a touch the rows of a `Combobox` list are 33px tall (`combobox.css`, line 319, has no coarse-pointer height), so the attribute list's rows are the one control of the phone flow under 44px. Not worked around: restyling it would be one more bridge, and the fix belongs in Cinder.
- `gap-date-picker-ring`, `gap-field-addons-touch`: the `DatePicker`'s focus ring wraps only its text input, and a `NumberInput` stepper and the `DatePicker`'s calendar button are 36px wide under a touch with the field around them 44px. No stand-in.
- `gap-chip-body`, `gap-chip-error`, `gap-typed-predicate-facet`, `gap-chip-operator`, `gap-query-round-trip`: a `FilterBar` chip is plain `label: value` text with no identifier face, no invalid state, no attribute metadata, no operator and no link to a query string. Stand-in: the page draws every applied chip itself (`executions-controls.svelte`, `appliedChip`), and `lib/query-parts.ts` reads the query into parts and writes it back, keeping the text of a part it did not change.
- `gap-query-field`: there is no auto-growing multi-line query input. Stand-in: `Textarea` with Cinder's own `field-sizing`, capped by its inline `style` (`executions-controls.svelte`, `<Textarea id="visibility-query">`, line 684), at two lines on a phone with filters applied.
- `gap-trailing-slot`, `gap-choice-search`, `gap-type-suggestions`: `FilterBar` has no end-of-bar slot and a `choice` popover has no filter field; Temporal has no call that lists distinct values, so the Type picker lists the types in the rows already read. Status counts are real: one `workflow.count` with `GROUP BY ExecutionStatus` under the other filters, left out when the server cannot group.

## Application overrides

Every rule in `applications/temporal-ui/src/lib/shell/cinder-overrides.css` (inside `@layer app.overrides`, budget 7 in `cinder-overrides.budget.json`) has an entry here. The first four and the stacked-row rule are the prototype's own global overrides (plan.md lists them); the payload summary rule is from M2-D, and the coarse-pointer rule is from the shared run-page rules (budget raised from 6 to 7).

- `.cinder-copy-button[data-cinder-icon-only]`: an icon-only copy control that follows a value is quiet and inline (the text's own size, no frame, icon scaled with the text). Prototype v28 override.
- `.cinder-payload-inspector__title`: a payload card's count sits on the label's line, so the header is one line tall. Prototype v28 override.
- `.cinder-description-list__row[data-cinder-linked] dd`: a linked description row keeps its chevron beside a value that wraps. Prototype v28 override.
- `.cinder-spotlight__value`: a spotlight's value is status text, not a link, so it takes the heading colour (`--cinder-text-default`) and the status tone stays on its dot and label. This is prototype v28's own global override (`src/app.svelte` in the design prototype, around line 182), not a defect in the application. Whether Cinder should offer this itself is Cinder's decision.
- `.cinder-payload-inspector__inline`: a payload's one-line summary wraps (`white-space: normal`, `overflow-wrap: anywhere`) instead of cutting at an ellipsis. See the `PayloadInspector` gap above.
- `.cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__row`: a phone's stacked rows take no inset at their start (`padding-inline: 0 var(--cinder-space-2)`), so their text shares the page heading's left edge. This is prototype v28's own global override (`src/app.svelte`, line 187). Cinder insets every card row 16px (`table.css`, the stack-card row rule), which put the Executions run titles at x=32 under a heading at x=16. One rule serves both `DataTable` (Executions) and `FitTable`. This belongs in Cinder, as a prop or a token for the stacked row's inset; it is handed to the Cinder session.
- Stacked detail lists (workflow chain, standalone activity and Nexus rails): each page sets `.rail :global(.cinder-description-list__row) { padding-inline: 0 }` under 1100px in its own style, so a detail row's text shares the page edge (Cinder's default row insets it 12px). It keeps v28's bold term, muted value and row hairlines. This belongs in Cinder with the stacked-row inset above.
- The run page's "View the whole History" link: `explanation-panel.svelte` gives the paragraph after its GroupedList `margin-block-start: var(--cinder-space-2)` in its own style, so the link sits 8px under the group (no margin on a coarse pointer, where its 13px touch padding already parts it). The link is text outside a surface, so it starts on the page's left edge, like the group's header and footer (see the GroupedList bridge below). It is a page style, not an application override, because the budget is full. Cinder will draw this itself through GroupedList's `more` link (COR-2765); remove the page style when that ships.
- GroupedList header and footer inset: Cinder gives `.cinder-grouped-list__header` and `__footer` `padding-inline: var(--cinder-space-4)` (`grouped-list.css`, line 20) to line up with the row text inside the surface. The owner reads the page edge, so a label above a group shares the heading's left edge (measured: "Needs you" at x=310 against 294). Only the Attention page draws a GroupedList with a header, so `attention-page.svelte` sets both to `padding-inline: 0` in its own style, scoped to the `.needs` wrapper. It is a page style, not an application override, and not a global rule in kit CSS: the override budget (7) is full and a global rule on a Cinder class is what the budget counts, so the rule stays scoped to the one page that needs it. A second page that draws a GroupedList header or footer either repeats the scoped rule or raises the budget to 8 with the owner's agreement. Awaits COR-2768 (draft 1 in the issue drafts); remove the rule when it ships.
- Fit Table column sizing: Cinder's `fit` Table is `table-layout: fixed`, so the width splits into equal thirds (`table.css`, line 402). Project status held one-word Check and Result columns at 298px each while the prose column wrapped. `fit-table.svelte` sets `table-layout: auto` where the table is a table (from 640px, and not stacked) and holds a column whose every value is a short string or number (28 characters or fewer, no `width`, not `prose`, not `controls`) to `white-space: nowrap` and `inline-size: 1%`, so it takes its content's width and the prose column takes the rest. It awaits a column sizing option in Cinder (draft 2); remove the bridge when it ships.
- Stacked table's first row: Cinder's stacked rows carry `padding-block: var(--cinder-space-3)` (`table.css`, line 515), including the first, which put the first stacked row 12px further under the heading or callout above it than a wide table's first line (about 40px against 24px at 390). `fit-table.svelte` sets the first body row's `padding-block-start: 0` where the table is stacked, and in the first-paint stacked layout. It is kit CSS, not an application override. It belongs in Cinder's stacked mode, with the `fit` Table column-sizing issue (draft 2); remove the bridge when it ships.
- Page rhythm: Cinder's `.cinder-section + .cinder-section` margin (`section.css`, line 20) is one section step (`--cinder-space-8`), and a container `gap` stacked on it made 56px between sections. `packages/components/src/page-layout.css` (`.page-layout`, used by the shell's `main`, `StateGate`, the run page's content and rail, and the standalone pages' content) stacks blocks with no gap, one block step (`--cinder-space-6`) between blocks and one section step before a section or a wrapper of sections. It is kit CSS, not an application override. It awaits a Cinder stack primitive (draft 3); replace it with the component when it ships.
- Executions' selection rows: the Executions page's own style gives a stacked row that holds a selection checkbox `--cinder-space-4` at its end, because the checkbox's 44px touch target reaches 13px past its box and the table's `overflow: clip` cut 5px of it under the rule above. It is a page style, not an application override, and it belongs in Cinder with the stacked-row inset.
- `@media (pointer: coarse)` (one rule): a finger needs 44px, measured where a touch lands by `applications/temporal-ui/tests/support/touch-targets.ts` on every route at 390 and 768. It gives a `SegmentedControl` option and a payload tree toggle a 44px minimum (a navigation segment, the run's tabs, 44px tall too, and a breadcrumb list `overflow: clip visible` so its links' touch areas are not clipped), an icon-only copy button a 44px hit area drawn around it (reaching further toward its value than away from it), a link standing alone in a table cell, a description value, a breadcrumb or an empty state a 44px height and width, a table cell or header cell that holds a checkbox the height of the checkbox's hit area, and a checkbox group's items room below the last one. This is prototype v29.3's own coarse-pointer set, applied app-wide in the shell and not per page. Cinder already draws buttons, checkboxes and tabs at 44px, so they are not in it. Proof that the guard bites: with the rule's media query changed to `(pointer: none)` (so it never applies), the 44px checks of the visual project (every route and state, 390 and 768, light and dark) fail 86 times, 54 of them at 390 and 32 at 768. The count differs by route: Executions fails at 768 in light only, because its stacked layout at 390 already clears 44px without the rule. The earlier figure of about 59 failures was not reproduced and is not relied on.

## Bridge gaps

The keys the listed bridges below cite. Each is a place where a Cinder component does not offer what the page needs, so the kit or a page restyles Cinder's own class. None of them is a rule of the budgeted override stylesheet; each is listed so the count of bridges is visible and each can be retired when Cinder ships the piece.

The number of bridges is held, not only listed: `cinder-overrides.budget.json` carries `bridges` (every listed restyle of a Cinder class outside the override stylesheet) and `reachIns` (every `:global` rule that reaches into a child component without naming a Cinder class), and `tooling/check-cinder-overrides.ts` fails when either count is above its ceiling, and when it is below, until the ceiling is lowered. A new bridge therefore needs the owner to raise a ceiling, and a retired one lowers it. None of the gap keys below has a COR issue yet; the primary coordinator files them (the keys are the issue list), and each listing then cites the issue.

- [gap:table-review-row] `Table` has no stronger "current row" tint for a row whose review is open beside the list (Cinder's 8% tint is too faint).
- [gap:table-column-sizing] The `fit` `Table` is a fixed layout that splits the width equally; see "Fit Table column sizing" above. The same bridge drops optional and tablet columns beside a review, keeps a row's whole action label, and keeps the last column's button off the edge.
- [gap:table-row-header-weight] A `Table` row header (an identifier) has no weight option; Cinder draws it bold.
- [gap:table-stacked-label] A stacked card's title has no label, so the application draws the column's header text above it as generated content.
- [gap:table-stacked-row-surface] A stacked row that is marked (linked, under review, holding a selection checkbox) has a surface and a touch target that the flat stacked row's inset and the table's clip do not allow for; see "Stacked table's first row" and the stacked-row inset above.
- [gap:table-stacked-first-row] Cinder's stacked rows carry a top padding on the first row; see "Stacked table's first row" above.
- [gap:table-first-paint-form] `Table`, `Breadcrumbs` and `FilterBar` decide their phone form in script, so the server's HTML is the wide form; see the paragraph on `useViewportBelow` above.
- [gap:table-loading-shape] Cinder offers no layout-shaped loading `Table`; `StateGate` draws the placeholder as a Cinder `Table` and sets its selection column and row heights to the loaded ones.
- [gap:table-hidden-column] `Table` has no way to hide a column that holds one value in every row.
- [gap:empty-state-action] `EmptyState` centres its title and sentence but ends its action row at the trailing edge of the words' measure, so a lone action sits right of centre under centred words (`empty-state.css`, line 106).
- [gap:segmented-control-touch-clip] A `SegmentedControl` scrolls sideways, which clips the 44px hit area Cinder draws around an option to the painted box, so under a touch an option reaches only its painted height (`segmented-control.css`, line 47). The shell's coarse-pointer set widens the option; the Executions kinds make theirs a finger tall.
- [gap:combobox-mono] `Combobox` has no way to draw an option's label in the identifier face: its `code` option draws a second, small identifier after the label, not the label itself (`combobox.svelte`, line 770).
- [gap:combobox-load-error-rule] `Combobox` draws a rule and a margin under its load-error block to part it from the options, and draws them when there are none (`combobox.css`, line 260). The Add filter list has no options while it is failed, so the rule is taken away there. The upstream fix is the coordinator's to file in COR with a native blocked-by relation.
- [gap:combobox-option-touch] `Combobox`'s listed option is its tight row padding around one line, about 33px tall on a phone, with no touch height of its own (`_row-item.css`, line 13). The Add filter list is the longest one a finger meets, so its rows are 44px under 640px, through the one rule listed under `add-filter.svelte`. The upstream issue is the coordinator's to file in COR with a native blocked-by relation.
- [gap:drawer-review-layout] `Drawer` has no sizes for a review beside a list (a panel a little wider than `sm`, a sheet at the viewport width), a header padding that matches its sides, a close control that steps aside for the title's own, or a body that takes focus without a ring and sizes to its content.
- [gap:button-row-layout] A `Button` in a flex row shrinks and its label wraps; the action row and the drawer's close X hold their size.
- [gap:button-current-state] `Button` has no current (selected) appearance for the row's review opener.
- [gap:button-touch-face] A small `Button`'s face is smaller than its 44px hit region, so a touch screen reads the face; see the coarse-pointer paragraph above.
- [gap:link-touch-block] An inline `Link` draws padding that a caption under it paints over; on a touch screen the link is a block of its own height. Retired by COR-2765.
- [gap:section-heading-scale] A `Section` title at level 3 does not read as higher than the bold labels of a `DescriptionList` under it, and a stacked section keeps a margin the rail does not want.
- [gap:section-description-only] A `Section` with only a title and a description keeps the step under its header that is meant for content.
- [gap:section-step] `Section` plus a container gap made 56px between sections; see "Page rhythm" above. A stack primitive (draft 3) retires `page-layout.css`.
- [gap:description-list-row-inset] A `DescriptionList` row insets its text 12px from the page edge; see "Stacked detail lists" above.
- [gap:timeline-item-header] `Timeline` lets an entry's header wrap, sizes the title as the entry's text and has no monospace title, so the time dropped onto its own line; see also the marker column above.
- [gap:skeleton-hold-layout] A `Skeleton` and `SkeletonGroup` have no hold: the page lays a bar over the text it stands for, hides the status dot under it and sets the group's gap to the page's block step.
- [gap:empty-state-alignment] `EmptyState` has no start-aligned form or title-first order; see the `EmptyState` gap above.
- [gap:segmented-control-margin] `SegmentedControl` carries a -3px block margin that pulls it into the step above it.
- [gap:segmented-control-option-padding] `SegmentedControl` options have no compact padding, so six short run tabs do not fit one phone row.
- [gap:breadcrumbs-form] `Breadcrumbs` takes plain-string labels (no monospace identifiers) and its collapsed phone form reads as one string; see the `Breadcrumbs` gaps above.
- [gap:dropdown-trigger-shrink] A `Dropdown` trigger does not give way to an ellipsis when the room runs out, so the scope switcher shrinks it.

## Listed bridges

`tooling/check-cinder-overrides.ts` finds every rule in `packages/components/src` and `applications/temporal-ui/src` (a `:global` rule in a component's style, or a rule in a `.css` file) whose selector names a `.cinder-` class or a `data-cinder` attribute, other than the budgeted stylesheet above, and fails when one is not listed here with its file and selector against a COR issue or a gap key from "Bridge gaps", when a listing matches no rule, and when a listing cites a gap nothing defines. These are bridges, not application overrides: the budget (7) counts only the stylesheet, and every bridge here is a page or kit style scoped to its own component or page. The listing is one line per file and normalized selector (`:global(...)` wrappers removed); the same selector in two media queries is listed once. The check also counts, but does not gate, the `:global` reach-ins that name no Cinder class or attribute (an element type or a class the page passed in, such as `.rail button`, `.more` and `.run-crumbs li a`), because it cannot tell a Cinder element from the page's own child; `node tooling/check-cinder-overrides.ts --list-reach-ins` prints them.

### applications/temporal-ui/src/lib/shell/scope-switcher.svelte

- `.scope .cinder-dropdown-trigger`: On a phone the namespace segment of the scope gives way and ends in an ellipsis, so the scope never runs under the menu button (gap:dropdown-trigger-shrink)

### packages/components/src/components/fit-table.svelte

- `.fit .cinder-table .cinder-table__row[data-reviewing]`: The row under review takes a stronger tint than Cinder's current row, and marks that row only (gap:table-review-row)
- `.fit .cinder-table .cinder-table__row[data-reviewing]:hover`: The row under review takes a stronger tint than Cinder's current row, and marks that row only (gap:table-review-row)
- `.fit .cinder-table td .cinder-button`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `.fit .cinder-table th[scope='row']`: An identifier in a row header is regular weight, as in the prototype (gap:table-row-header-weight)
- `.fit .cinder-table th[scope='row'] a`: An identifier in a row header is regular weight, as in the prototype (gap:table-row-header-weight)
- `.fit .cinder-table-scroll:has(> .cinder-table[data-cinder-stacked])`: A stacked list has no surface, so its first row's own top padding is dropped to sit where a wide table's first line does (gap:table-stacked-first-row)
- `.fit .cinder-table:not([data-cinder-stack-card]) [data-short]`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `.fit .cinder-table:not([data-cinder-stack-card]) [data-tablet]`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `.fit .cinder-table:not([data-cinder-stack-card]) [data-tablet='wide']`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `.fit .cinder-table:not([data-cinder-stack-card]) td:last-child .cinder-button`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `.fit .cinder-table:not([data-cinder-stack-card]) thead [data-short]`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `.fit .cinder-table[data-cinder-fit]:not([data-cinder-stack-card])`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `.fit .cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__cell[data-cinder-stack-title][data-identifier]::before`: A stacked card's identifier title says its kind, in the column's own header text, as generated content (gap:table-stacked-label)
- `.fit .cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__row:is([data-linked], [data-reviewing])`: A marked stacked row has a surface, so it keeps a step of inset at its start that the application's one stacked-row override takes off the flat rows (gap:table-stacked-row-surface)
- `.fit .cinder-table[data-reviewing-table] [data-optional='']`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `.fit .cinder-table[data-reviewing-table] [data-optional='narrow']`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `.fit .cinder-table[data-reviewing-table]:not([data-cinder-stack-card]) .value`: A table that is a table lays its columns out by their content (Cinder's fit Table splits the width equally), drops optional columns beside a review, and keeps a row's action label whole (gap:table-column-sizing)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table__body`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table__body .cinder-table__cell`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table__body .cinder-table__cell[data-first-paint-label]::before`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table__body .cinder-table__row`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .fit .cinder-table-scroll`: Until the app runs, a table whose rows the server renders is drawn as the stacked rows, because Cinder stacks a table in script (gap:table-first-paint-form)

### packages/components/src/components/plan-review.svelte

- `.actions .cinder-button`: The action row stays on one line: the buttons do not shrink and their labels do not wrap (gap:button-row-layout)
- `.actions .cinder-button__label`: The action row stays on one line: the buttons do not shrink and their labels do not wrap (gap:button-row-layout)
- `.head .cinder-button`: The close X keeps its size at the header's end beside a wrapping title (gap:button-row-layout)
- `.plan-review .cinder-drawer__body`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (gap:drawer-review-layout)
- `.plan-review .cinder-drawer__body:focus`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (gap:drawer-review-layout)
- `.plan-review .cinder-drawer__body:focus-visible`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (gap:drawer-review-layout)
- `.plan-review .cinder-drawer__close`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (gap:drawer-review-layout)
- `.plan-review .cinder-drawer__header`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (gap:drawer-review-layout)
- `.plan-review .cinder-drawer__panel .cinder-drawer__header`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (gap:drawer-review-layout)
- `.plan-review .cinder-drawer__panel[data-cinder-placement='bottom']`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (gap:drawer-review-layout)
- `.plan-review .cinder-drawer__panel[data-cinder-placement='right'][data-cinder-size='sm']`: The review drawer takes a panel width, a sheet width, a header padding, a title-end close control, no focus ring on its body and the body's own height (gap:drawer-review-layout)

### packages/components/src/components/review-opener.svelte

- `.current .cinder-button`: The button of the row under review reads as the current one (selected tint, default cursor, no wrap) (gap:button-current-state)
- `.current .cinder-button__label`: The button of the row under review reads as the current one (selected tint, default cursor, no wrap) (gap:button-current-state)

### packages/components/src/components/run/explanation-panel.svelte

- `.more a.cinder-link:only-child`: The History link under the events list is a block of its own height on a touch screen; it goes when GroupedList draws its own more link (COR-2765 gap:link-touch-block)

### packages/components/src/components/run/now-loading.svelte

- `.shape .cinder-skeleton-group`: The loading placeholder's blocks stack at the page's block step (gap:skeleton-hold-layout)

### packages/components/src/components/run/run-body.svelte

- `.rail .cinder-section__title`: A rail group's heading reads as higher than its rows' bold labels (gap:section-heading-scale)

### packages/components/src/components/run/run-details.svelte

- `.group .cinder-description-list__row`: A rail group's rows start where its heading does: the list's own inset is taken off (gap:description-list-row-inset)
- `.rail-groups.stacked .cinder-section`: The rail groups stack as a page's sections do: no section margin and a larger title than the rows' labels (gap:section-heading-scale)
- `.rail-groups.stacked .cinder-section__title`: The rail groups stack as a page's sections do: no section margin and a larger title than the rows' labels (gap:section-heading-scale)

### packages/components/src/components/run/run-frame.svelte

- `.frame > .cinder-segmented-control-container`: Cinder gives the tabs a -3px block margin that pulled them into the step above; they sit on the block step like any block (gap:segmented-control-margin)
- `.run-crumbs .cinder-breadcrumbs__back-label`: The trail's identifiers are monospace and, collapsed on a phone, stack on lines of their own with the current page in the body weight (gap:breadcrumbs-form)
- `.run-crumbs .cinder-breadcrumbs__current`: The trail's identifiers are monospace and, collapsed on a phone, stack on lines of their own with the current page in the body weight (gap:breadcrumbs-form)
- `.run-crumbs[data-cinder-collapsed]`: The trail's identifiers are monospace and, collapsed on a phone, stack on lines of their own with the current page in the body weight (gap:breadcrumbs-form)
- `.run-crumbs[data-cinder-collapsed] .cinder-breadcrumbs__current`: The trail's identifiers are monospace and, collapsed on a phone, stack on lines of their own with the current page in the body weight (gap:breadcrumbs-form)
- `#run-tabs .cinder-segmented-control-option`: Six short tabs fit one row on a phone once their side padding is tighter (gap:segmented-control-option-padding)
- `html:not([data-temporal-ui-hydrated]) .run-crumbs:not([data-cinder-collapsed])`: Until the app runs, the trail is drawn the collapsed way by CSS (a back link and the current page on lines of their own), because Cinder decides the collapsed form in script and the title moved 26px at hydration (gap:table-first-paint-form gap:breadcrumbs-form)
- `html:not([data-temporal-ui-hydrated]) .run-crumbs:not([data-cinder-collapsed]) .cinder-breadcrumbs__current`: Until the app runs, the trail is drawn the collapsed way by CSS (a back link and the current page on lines of their own), because Cinder decides the collapsed form in script and the title moved 26px at hydration (gap:table-first-paint-form gap:breadcrumbs-form)
- `html:not([data-temporal-ui-hydrated]) .run-crumbs:not([data-cinder-collapsed]) .cinder-breadcrumbs__separator`: Until the app runs, the trail is drawn the collapsed way by CSS (a back link and the current page on lines of their own), because Cinder decides the collapsed form in script and the title moved 26px at hydration (gap:table-first-paint-form gap:breadcrumbs-form)
- `html:not([data-temporal-ui-hydrated]) .run-crumbs:not([data-cinder-collapsed]) li:nth-child(-n + 2)`: Until the app runs, the trail is drawn the collapsed way by CSS (a back link and the current page on lines of their own), because Cinder decides the collapsed form in script and the title moved 26px at hydration (gap:table-first-paint-form gap:breadcrumbs-form)
- `html:not([data-temporal-ui-hydrated]) .run-crumbs:not([data-cinder-collapsed]) li:nth-child(3)`: Until the app runs, the trail is drawn the collapsed way by CSS (a back link and the current page on lines of their own), because Cinder decides the collapsed form in script and the title moved 26px at hydration (gap:table-first-paint-form gap:breadcrumbs-form)
- `html:not([data-temporal-ui-hydrated]) .run-crumbs:not([data-cinder-collapsed]) li:nth-child(3) a`: Until the app runs, the trail is drawn the collapsed way by CSS (a back link and the current page on lines of their own), because Cinder decides the collapsed form in script and the title moved 26px at hydration (gap:table-first-paint-form gap:breadcrumbs-form)
- `html:not([data-temporal-ui-hydrated]) .run-crumbs:not([data-cinder-collapsed]) li:nth-child(3)::before`: Until the app runs, the trail is drawn the collapsed way by CSS (a back link and the current page on lines of their own), because Cinder decides the collapsed form in script and the title moved 26px at hydration (gap:table-first-paint-form gap:breadcrumbs-form)
- `html:not([data-temporal-ui-hydrated]) .run-crumbs:not([data-cinder-collapsed]) ol`: Until the app runs, the trail is drawn the collapsed way by CSS (a back link and the current page on lines of their own), because Cinder decides the collapsed form in script and the title moved 26px at hydration (gap:table-first-paint-form gap:breadcrumbs-form)

### packages/components/src/components/state-gate.svelte

- `.gate .cinder-empty-state-action`: An empty state's action is centred under its centred words, as the title and sentence are (gap:empty-state-action)
- `.blocks .cinder-skeleton-group`: A placeholder's blocks hold the loaded page's rhythm (block step, section step) and the loaded pager line's room (gap:skeleton-hold-layout)
- `.blocks.spaced .cinder-skeleton-group`: A placeholder's blocks hold the loaded page's rhythm (block step, section step) and the loaded pager line's room (gap:skeleton-hold-layout)
- `.flush .cinder-table-scroll:has(> .cinder-table[data-cinder-stacked])`: The loading table's selection column and rows hold the room the loaded ones take, so nothing moves when the rows arrive (gap:table-loading-shape)
- `.loading .cinder-table__body .cinder-table__row`: The loading table's selection column and rows hold the room the loaded ones take, so nothing moves when the rows arrive (gap:table-loading-shape)
- `.loading .cinder-table__cell--selection`: The loading table's selection column and rows hold the room the loaded ones take, so nothing moves when the rows arrive (gap:table-loading-shape)
- `.loading .cinder-table__header-cell--selection`: The loading table's selection column and rows hold the room the loaded ones take, so nothing moves when the rows arrive (gap:table-loading-shape)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table-scroll`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table__body`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table__body .cinder-table__row`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table__body .cinder-table__row > :is(td, th)`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .loading .cinder-table__body .cinder-table__row > .cinder-table__cell--selection`: Until the app runs, the loading placeholder of a table is one bar per stacked row, because Cinder's Table is the wide form in the server's HTML (gap:table-first-paint-form)

### packages/components/src/page-layout.css

- `.page-layout > * + :has(> .cinder-section:first-child)`: A column stacks its blocks one block step apart and a section one section step after what is above it; Cinder's own section margin plus a container gap made 56px. The .cinder-drawer selector only excludes a fixed drawer from the step (gap:section-step)
- `.page-layout > * + .cinder-section`: A column stacks its blocks one block step apart and a section one section step after what is above it; Cinder's own section margin plus a container gap made 56px. The .cinder-drawer selector only excludes a fixed drawer from the step (gap:section-step)
- `.page-layout > * + *:not(dialog, [popover], [role='dialog'], .cinder-drawer)`: A column stacks its blocks one block step apart and a section one section step after what is above it; Cinder's own section margin plus a container gap made 56px. The .cinder-drawer selector only excludes a fixed drawer from the step (gap:section-step)

### packages/components/src/pages/attention/attention-page.svelte

- `.needs .cinder-grouped-list__footer`: A label above a GroupedList shares the page heading's left edge, not the row text's inset (COR-2768)
- `.needs .cinder-grouped-list__header`: A label above a GroupedList shares the page heading's left edge, not the row text's inset (COR-2768)

### packages/components/src/pages/command-journal/command-journal-page.svelte

- `.filter .cinder-segmented-control-container`: Cinder gives the control a -3px block margin that pulled it into the step above; it sits on the block step like any block (gap:segmented-control-margin)
- `.journal .cinder-timeline-item__header`: An entry's title is raised a step and semibold, and its time stays beside it on one line at every width (gap:timeline-item-header)
- `.journal .cinder-timeline-item__time`: An entry's title is raised a step and semibold, and its time stays beside it on one line at every width (gap:timeline-item-header)
- `.journal .cinder-timeline-item__title`: An entry's title is raised a step and semibold, and its time stays beside it on one line at every width (gap:timeline-item-header)

### packages/components/src/pages/command-journal/components/journal-entry.svelte

- `.checks .cinder-button`: The follow-up reads are 44px targets on a touch screen, not a small face with a hit region drawn around it (gap:button-touch-face)

### packages/components/src/pages/connections/components/doctor-section.svelte

- `.report .fit .cinder-table-scroll:has(> .cinder-table[data-cinder-stacked])`: A report's table sits under its disclosure's trigger, so it keeps Cinder's first-row inset (and, until the app runs, the stacked layout) (gap:table-stacked-first-row gap:table-first-paint-form)
- `html:not([data-temporal-ui-hydrated]) .report .fit .cinder-table-scroll`: A report's table sits under its disclosure's trigger, so it keeps Cinder's first-row inset (and, until the app runs, the stacked layout) (gap:table-stacked-first-row gap:table-first-paint-form)

### packages/components/src/pages/executions/components/add-filter.svelte

- `[id$='-attribute-listbox'] .cinder-combobox__option-label`: An attribute is an identifier, so each listed name is drawn in the identifier face, and under 640px each row is 44px tall because Cinder's option row has no touch height (gap:combobox-mono gap:combobox-option-touch)
- `.cinder-combobox__content:has([id$='-attribute-listbox']) .cinder-combobox__load-error`: A failed attribute list is a message and a button with no options under it, so the rule Cinder draws under the message has nothing to part it from (gap:combobox-load-error-rule)

### packages/components/src/pages/executions/components/executions-controls.svelte

- `.kinds .cinder-segmented-control-option`: Under a touch each kind is a finger tall, because the control's scroll box clips the hit area Cinder draws around an option (gap:segmented-control-touch-clip)

### packages/components/src/pages/executions/executions-page.svelte

- `.page .cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__cell[data-cinder-stack-title]::before`: A stacked card's Workflow ID title says its kind (gap:table-stacked-label)
- `.page .cinder-table[data-cinder-stack-card] .cinder-table__cell--selection`: A stacked row's selection checkbox sits on the title's line at the trailing edge, and its 44px touch target gets the room the table's clip would cut (gap:table-stacked-row-surface)
- `.page .cinder-table[data-cinder-stack-card] .cinder-table__header-cell--selection`: A stacked row's selection checkbox sits on the title's line at the trailing edge, and its 44px touch target gets the room the table's clip would cut (gap:table-stacked-row-surface)
- `.page .cinder-table[data-cinder-stack-card] .cinder-table__row:has(> .cinder-table__cell--selection)`: A stacked row's selection checkbox sits on the title's line at the trailing edge, and its 44px touch target gets the room the table's clip would cut (gap:table-stacked-row-surface)

### packages/components/src/pages/project-status/project-status-page.svelte

- `.cinder-section.description-only > .cinder-section__header`: A section that is only a title and a description ends where its description ends, with no step under it (gap:section-description-only)

### packages/components/src/pages/standalone-activity/standalone-activity-page.svelte

- `.entries .cinder-timeline-item__header`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (gap:timeline-item-header)
- `.entries .cinder-timeline-item__time`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (gap:timeline-item-header)
- `.entries .cinder-timeline-item__title`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (gap:timeline-item-header)
- `.note-hold .cinder-skeleton`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (gap:skeleton-hold-layout)
- `.rail .cinder-description-list__row`: Under the entries the rail is a plain list on the page's own edge; Cinder's rows inset their text 12px (gap:description-list-row-inset)
- `.status-hold .cinder-skeleton`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (gap:skeleton-hold-layout)
- `.status-hold .cinder-status-dot`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (gap:skeleton-hold-layout)

### packages/components/src/pages/standalone-nexus/standalone-nexus-page.svelte

- `.entries .cinder-timeline-item__header`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (gap:timeline-item-header)
- `.entries .cinder-timeline-item__time`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (gap:timeline-item-header)
- `.entries .cinder-timeline-item__title`: An entry's time stays beside its title on one line, and the title keeps the timeline's size and weight (gap:timeline-item-header)
- `.note-hold .cinder-skeleton`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (gap:skeleton-hold-layout)
- `.rail .cinder-description-list__row`: Under the entries the rail is a plain list on the page's own edge; Cinder's rows inset their text 12px (gap:description-list-row-inset)
- `.status-hold .cinder-skeleton`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (gap:skeleton-hold-layout)
- `.status-hold .cinder-status-dot`: A placeholder bar is laid over the text it stands for, so the line keeps its height when the value arrives (gap:skeleton-hold-layout)

### packages/components/src/pages/workflow-chain/workflow-chain-page.svelte

- `.not-found .cinder-empty-state`: The not-found state is start-aligned under the left-aligned header, title first (gap:empty-state-alignment)
- `.not-found .cinder-empty-state-action`: The not-found state is start-aligned under the left-aligned header, title first (gap:empty-state-alignment)
- `.not-found .cinder-empty-state-details`: The not-found state is start-aligned under the left-aligned header, title first (gap:empty-state-alignment)
- `.not-found .cinder-empty-state-title`: The not-found state is start-aligned under the left-aligned header, title first (gap:empty-state-alignment)
- `.rail .cinder-description-list__row`: Under the runs the rail is a plain list on the page's own edge; Cinder's rows inset their text 12px (gap:description-list-row-inset)
- `.rail .cinder-section__title`: The rail's heading reads as higher than its rows' labels, as on the run page (gap:section-heading-scale)
- `.relations.uniform .cinder-table:not([data-cinder-stack-card]) tr > :first-child`: A relations table whose first column holds one value in every row hides that column (gap:table-hidden-column)
- `.runs .cinder-timeline-item__title`: A run's timeline title is monospace, as the identifier it is (gap:timeline-item-header)
