# Cinder changes

Cinder is linked from local source (`/Users/stevekinney/Developer/corvidae/components/cinder`) and is changed only when a milestone cannot proceed without it. Every change is recorded here with its path, reason and milestone.

## Changes

None. M0 made no change to Cinder.

## Gaps found

- The workspace pins Svelte 5.58.0 while Cinder's own `node_modules` holds Svelte 5.57.1 (and `@lucide/svelte` links to 5.57.0 and 5.57.1). Through a `link:`, Vite follows the symlink to Cinder's real path, where a second runtime is possible. M0 does not change Cinder for this. It resolves every `svelte` import to the application's copy (`tooling/single-svelte-runtime.ts`) and proves one runtime with `tooling/check-single-svelte.ts`, including a negative control that guarantees a second runtime and must fail.
- `PayloadInspector` cuts its one-line summary (a few short pairs, shown when every value is 36 characters or fewer) at an ellipsis when the card is narrower than the line, so the standalone activity Result card read "URL s3://media-uploads/resized/42.webp, Width…" on desktop and phone with the value cut off. Cinder has no prop to switch the summary off or to wrap it. M2-D adds one rule to the application's override stylesheet that lets the summary wrap (override budget raised from 3 to 4), and the underlying behaviour is for Cinder to change.

## Application overrides

Every rule in `applications/temporal-ui/src/lib/shell/cinder-overrides.css` (inside `@layer app.overrides`, budget 6 in `cinder-overrides.budget.json`) has an entry here. The first four and the stacked-row rule are the prototype's own global overrides (plan.md lists them); the payload summary rule is from M2-D.

- `.cinder-copy-button[data-cinder-icon-only]`: an icon-only copy control that follows a value is quiet and inline (the text's own size, no frame, icon scaled with the text). Prototype v28 override.
- `.cinder-payload-inspector__title`: a payload card's count sits on the label's line, so the header is one line tall. Prototype v28 override.
- `.cinder-description-list__row[data-cinder-linked] dd`: a linked description row keeps its chevron beside a value that wraps. Prototype v28 override.
- `.cinder-spotlight__value`: a spotlight's value is status text, not a link, so it takes the heading colour (`--cinder-text-default`) and the status tone stays on its dot and label. This is prototype v28's own global override (`src/app.svelte` in the design prototype, around line 182), not a defect in the application. Whether Cinder should offer this itself is Cinder's decision.
- `.cinder-payload-inspector__inline`: a payload's one-line summary wraps (`white-space: normal`, `overflow-wrap: anywhere`) instead of cutting at an ellipsis. See the `PayloadInspector` gap above.
- `.cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__row`: a phone's stacked rows take no inset at their start (`padding-inline: 0 var(--cinder-space-2)`), so their text shares the page heading's left edge. This is prototype v28's own global override (`src/app.svelte`, line 187). Cinder insets every card row 16px (`table.css`, the stack-card row rule), which put the Executions run titles at x=32 under a heading at x=16. One rule serves both `DataTable` (Executions) and `FitTable`. This belongs in Cinder, as a prop or a token for the stacked row's inset; it is handed to the Cinder session.
- Stacked detail lists (workflow chain, standalone activity and Nexus rails): each page sets `.rail :global(.cinder-description-list__row) { padding-inline: 0 }` under 1100px in its own style, so a detail row's text shares the page edge (Cinder's default row insets it 12px). It keeps v28's bold term, muted value and row hairlines. This belongs in Cinder with the stacked-row inset above.
- Executions' selection rows: the Executions page's own style gives a stacked row that holds a selection checkbox `--cinder-space-4` at its end, because the checkbox's 44px touch target reaches 13px past its box and the table's `overflow: clip` cut 5px of it under the rule above. It is a page style, not an application override, and it belongs in Cinder with the stacked-row inset.
