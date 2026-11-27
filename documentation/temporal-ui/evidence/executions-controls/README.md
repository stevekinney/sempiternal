# Executions control area: design review of the build

The owner approved the redesign of the control area above the Executions rows on 2026-11-26 ("Yes, build it"). The design is the prototype under `tmp/temporal-ui-design` (`executions-controls.svelte`, `add-filter.svelte`, `filter-sheet.svelte`, `views-controls.svelte`, `state-gate.svelte`, `pages/executions.svelte` and `pages/batches.svelte`), the specification that run produced, and the two correction rounds' accepted departures. Where the specification and the departures disagree, the departures win.

This is not the recorded review `check-design-review.ts` reads (it is pinned to prototype version 29.3, and this file is not named `design-review.md`). It records what was built against each row, and how each row is held.

Each verdict compares the page captured from the real application (a dev server against a live local Temporal, the `local` connection, namespace `default`, workflow `m3-slice-demo`) at 1280 and 390 on a touch screen with the prototype's own captures (`filters-design/img` and `crop`), and cites the stubbed spec that holds the row at both widths. The captures are in `executions-build/after/`, named `exec-<state>-<width>.png` like the prototype's.

## Rows

| Row | Verdict | Held by |
| --- | --- | --- |
| R01 no Collapsible, saved-views bar or enrichment toggle row | match | `executions.spec.ts` |
| R02 header: title, count as status, Views, More, Start workflow | match | `controls.spec.ts` (header) |
| R03 kinds with counts, zero included | match | `controls.spec.ts` (the kinds) |
| R04 applied chips first in query order, then shortcuts, then Add filter | match | `controls.spec.ts` (order) |
| R05 a shortcut that does not fit drops out, nothing folds | match | `controls.spec.ts` (does not fit) |
| R06 a wide chip is capped with an ellipsis, its remove control and cross keep their size, and Add filter stays on row one at 1280 | match | `controls.spec.ts` (wide chip) |
| R07 monospace query box in both directions | match | `controls.spec.ts` (query box) |
| R08 phone: Filter N beside the box, applied first, 44px remove, then add rows | match | `controls.spec.ts` (Filter button) |
| R09 phone: box capped at two whole lines when filters are applied (no bottom padding while capped, so no third line shows) | match | `controls.spec.ts` (two lines) |
| R10 one Status picker layout and anchor, muted counts | match | `controls.spec.ts` (Status picker) |
| R11 Add filter below the box; mono names with types; loading and failed with Try again | departure: the selected value and the placeholder are proportional (`gap:combobox-mono`) | `controls.spec.ts`, `filters.spec.ts` |
| R12 unreported attribute named in monospace | match | `states.spec.ts` |
| R13 Views menu: human titles; no views directory as a sentence and a suffix | match | `views.spec.ts`, `states.spec.ts` |
| R14 More menu with reasons | match | `states.spec.ts` |
| R15 empty state action centred | match | `controls.spec.ts` (empty state) |
| R16 phone card checkbox on the Workflow ID line | match | `controls.spec.ts` (card) |
| R17 height budget 240 and 300 | match | `controls.spec.ts` (budget, wide and phone) |
| R18 44px touch targets at 390 | departure: the attribute list's option rows are 33px under a touch (Cinder, `gap:combobox-option-touch`) | `controls.spec.ts` and the touch check of every route |
| R19 keyboard | match | `controls.spec.ts` (Escape; Delete) |
| R20 no-JavaScript first paint | match, with the two-line cap applied from the first paint in CSS: a reader without script scrolls the box to read all of it, and the server and hydrated paints are the same height | `controls.spec.ts` (without JavaScript; hydration does not move the page) |
| R21 Batches' Add filter | deferred to M4-A by the owner on 2026-11-27, with a criterion there that Batches' Add filter reuses `add-filter.svelte` with the same markup and behaviour. Open, not met: there is no Batches page in the kit (M4-A), and a page without its design-audit rows fails `check:ui` | the add flow is one component, `components/add-filter.svelte` |
| R22 no horizontal scroll at 320, 390, 768, 1280, 1920 in light and dark | match | `controls.spec.ts` (nothing scrolls sideways) |

## Departures from the prototype

- The count reads what it counts: `42 runs`, `3 of 42 runs match`, and on Activities and Nexus `N activities` and `N Nexus operations`, where the prototype read `0 runs` on every other kind because it had none.
- A phone selects all from the More menu ("Select all runs shown"), not from a row of its own: the row put the table 10px over the 300px budget. The owner approved this departure on 2026-11-27.
- On a touch screen only the rows of a stacked card that hold a link (Run and Type) take 44px; Status and Duration are a line.
- A namespace with no workflow runs shows the empty state alone, as the specification says, so its Activities and Nexus are not reachable from that page until it has a run.
- The visual project captures the popover states on a phone only, where they are a modal sheet, and does not capture the two menus: a non-modal panel drawn over page controls reads as overlapping controls to the overlap check, and the stubbed specs measure where each one opens.
- The two selected-rows states of the visual project use two runs on a phone, because with three or more one card's checkbox lands under the docked bar's Clear button where the page loads.
- The kinds are one switcher at every width; the phone's folded "Show: Workflows" select, and its label, is the switcher's name now.

## Open Cinder gaps

Recorded with their stand-ins and file and line in `documentation/temporal-ui/cinder-changes.md`, under "The Executions control area (2026-11-26)".
