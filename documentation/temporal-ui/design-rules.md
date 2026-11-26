# Temporal UI design rules

The owner's standing rules for the Temporal UI, from his live review on 2026-11-25 (items 1 to 23), stated as what should be true. A design review of the Temporal UI judges against these, the design-review rubric's general sections, and the identifier rule, not Interborough's own rules (see the skill's "Reviewing another application").

## Navigation

- The navigation shows only what applies at the current level: pages that can't open yet are left out, not listed as disabled rows (item 2).
- A reason that applies to several rows is stated once, never under every row (item 1).
- A row that shows a tooltip on hover shows a hover state, and the tooltip anchors beside the row, never over the page far from it (item 21).

## Loading, empty and changing data

- A page loads with a placeholder that holds the shape of what's coming, never a bare line of text (item 3).
- The shared state gate (`packages/components/src/components/state-gate.svelte`) draws the placeholder. A `table` shape may say it is `selectable`, how its columns are `align`ed, the `widths` each column takes and whether it has a `footer`, so the placeholder holds the room the loaded table takes (item 3). A table without those leaves them out.
- Data arriving never moves what's already on screen: rows don't grow and sections don't push others down (item 4).
- An empty state sits on the page's left edge like everything else, framed as an empty list with a next step, never floating centred (item 5).

## Edges, gaps and alignment

- Callouts and alerts share the left and right edges of the heading and table around them (items 6 and 7).
- A caption or footnote after a table, list or card sits one consistent gap from the spacing scale below it, the same everywhere (item 17).
- A glyph or chevron centres on its row, including two-line rows (item 19).
- A focus ring or hover fill never touches a neighbouring separator (item 9).

## Menus and controls

- A dropdown has no reserved check-mark gutter on every item, no dividers between items, and a hover fill that's plainly visible (item 8).
- A panel closes with an X, not a text button (item 14).
- While a view is open, the action that opened it isn't offered again as if it were closed: the same place reads as pressed and current, such as "Under review" (plan review, v28).
- The primary action is the heaviest thing in its region; a destructive primary is a solid danger face, never lighter than the secondary beside it (items 10 and 23).

## Master and detail

- When a list opens a detail view, the selected row is highlighted and the detail reads as its child; a horizontal rule is not enough (items 11 and 15).
- A list's detail opens beside the list, in a drawer or sheet, or on its own page, never as a form expanded inside a table row (plan review, v28).
- Selection marks a row, never a region: the row is marked as the table's current row, and the detail view sits on the normal surface, not in a tinted region (plan review, v28).
- A label and value that fit on one line use one (item 13).
- Children of a row (namespaces of a server) are a count or a link to their own list, never stacked inside a table cell (item 16).

## Identifiers and copy

- Every identifier the UI prints (profile names, namespaces, addresses, operation ids, paths) is monospace, with its role clear from context, such as "Profile `local`" (items 12 and 18).
- A file path sits on its own line in monospace, breaks only at "/", and shortens the home directory to ~ (item 20).
- Titles read as plain sentences ("Delete namespace `default`", not "Review: Delete namespace default") (item 12).
- Say each caveat once and keep it short; no walls of caveats under a table or in a section description (items 17 and 20).
- Don't repeat the same value on every row of a list (item 19).
