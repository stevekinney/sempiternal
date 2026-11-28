# Decisions deferred to the final review

On 2026-11-28 the owner changed the review process: "I think we should just wait until the very end for my feedback and just try to get all of the milestones completed first." No milestone waits for the owner's sign-off any more. When a choice would have waited for him, the build takes the recommended option, applies it, and records it here for the one consolidated review at the end. Each entry names the decision, what it affects, and the alternative the owner can choose instead.

Decisions the owner made himself are not listed here. They are recorded in `plan.md` beside the work they settle (for example, deferring Executions row R21 to M4-A, and keeping "Select all runs shown" in the phone More menu).

## Cinder

- **A fit table's prose column has no measure cap (COR-2769).** Affects every `fit` table whose last column is prose, including Connection checks on project status. Short columns hug their content, and the prose column takes all the remaining width, even past about 90 characters a line at 1280. Alternative: cap the prose column at a reading measure (65ch or 80ch), which leaves an empty strip inside the table frame at wide widths.
- **A stacked table row keeps 8px of trailing padding (COR-2760).** Affects every stacked table on a phone. Alternative: the design reviewer's symmetric 12px, so timestamps, chevrons and divider lines end on one edge.
- **A sortable fit table reserves its sort control on the first paint (COR-2771).** A new `sortable` setting on Table draws the stacked sort control's row on the server, with a fixed width and disabled until its options arrive, so rows don't move at hydration. Alternatives: draw the control after the rows and lift it with CSS order (keyboard and screen readers then reach it after the rows), or leave it client-only (rows move).
- **Card values in muted ink are fixed, and the control layout's 44px checkbox cell stays (COR-2771).** The muted colour was a cascade accident. The 44px cell was a recorded design decision. Alternative: change the checkbox cell too.

## Executions

- **The height budget applies with no filters.** With filters applied, the phone query box stops at two whole lines and scrolls inside, and the Filter sheet shows the full set. Alternative: hold the 300px budget with filters on as well, which means a one-line box on a phone.
- **The kind switcher's count names its kind.** It reads "N activities" and "N Nexus operations" on those kinds, where the prototype said "0 runs" on every kind. Nexus shows no count when the server doesn't enable it. Alternative: the prototype's wording.
- **First use hides the kind switcher.** A namespace with no workflow runs shows the empty state alone. Alternative: always show the switcher.
- **The empty state's action is centred.** Design row R15 centres it, which conflicts with design rule 5 (no centred actions). R15 was followed. Alternative: start-align it under start-aligned text.
- **The end-of-page overlap check covers only the docked selection bar.** On the two selection states, the check at the bottom of the page asks only what the docked bar covers. No scroll position keeps the sticky header clear of every row. The full check still runs at the top of every page. Alternative: drop the end-of-page check entirely, or restructure the two states.

## Wording the spacing and repetition guards forced

- **The run callout reads "No worker polls this queue".** The Nexus summary no longer names its endpoint, and the Command journal's Accepted, Rejected and Failed lines are reworded, because a sentence after a status badge may not repeat the badge. Alternative: the old wording, with each case exempted from the guard.

## Project status

- **One snapshot button.** The header's "Refresh snapshot" and the failure callout's "Try again" are gone, because each called the same action as "Take a new snapshot" under the picks. The failure callout says "Take a new snapshot below to try again." Alternative: keep a header refresh as well.
- **No shared-status sentence in the run picker.** "All 10 offered are completed." is gone, and a status shows on a picker row only where the offered runs differ. Alternative: bring the sentence back.
- **The Runs table drops the bare workflow type.** Labelling it wrapped on a phone and moved the sections below by 97px. Alternative: show it labelled, and accept the extra line.

## Run and workflow chain pages

- **The run rail drops the Workflow ID and Run rows.** The breadcrumb already names both, and two buttons in the run header ("Copy workflow ID", "Copy run ID") copy the full values. Alternative: keep the rail rows with their copy buttons, and accept the repetition.
- **A chain of one run shows no "Runs" or "Current run" rows.** Each run line carries an "Open run" button instead. Alternative: keep the rail rows.
- **The pending row drops its event number.** "Event #2" appears once, in the list of cited events. Alternative: show it in both places.

## Run history

- **The log shows every event by default, workflow tasks included.** The rendered prototype folds them (10 of 19 events at first). Folding by default would need the placeholder to know how many events are not Workflow tasks before the events are read, and the description gives only the total length, so the placeholder could not hold the loaded height and History would move when its data arrives; the owner rule that data arriving never moves what is on screen outranks the default. They are drawn quiet and a `Workflow tasks` switch folds them away; the prototype folds them. The placeholder draws one row for each event the description's history length gives (up to the first page of 500), which the loaded log then has exactly, so the placeholder holds the loaded height within 3%. Alternative: fold tasks by default and draw the placeholder from an estimate of how many events are not tasks, which cannot hold the 3% rule for runs with a different mix.
- **The first page is 500 events; a closed run reads on through a footer.** The footer (`LoadMore`) says how many have been read of how many, and a link to an event on a later page reads on until it finds it (up to 20 pages). An open run is followed, which brings the rest. Alternative: read every page of a closed run on arrival, which makes the first paint wait for up to 20 requests.
- **The event panel's title leaves out the number beside the log.** The row that opened it is marked and says the number (the rhythm guard's R8 holds an Event number to one place in the view); the timeline's title says it. Alternative: say it in both and exempt the panel from R8.
- **The panel keeps Cinder's surface.** A side `Drawer` paints the inset surface where the master-and-detail rule wants the normal one, and fixing it takes a `:global` rule the override ceiling does not allow. Alternative: the prototype's override, with the ceiling raised (a ratchet that is never raised).
- **A segmented control that offers views is marked `finger-segments`, and is 44px tall under a touch.** The History lens needed it; one selector inside the shell's existing coarse-pointer rule gives the class its height, where the Executions page has its own bridge for the same thing. Giving every segment 44px was tried and dropped, because the payload card's switch is a segmented control and its loaded height is measured against placeholders. Alternative: a per-page reach-in on each page that draws segments.
- **The timeline lens's chart and legend live in a region whose size the page owns: 16rem, 24rem under a touch.** How many lanes a run needs is not known before its events are read, so the placeholder and the loaded chart are given the same region (`--history-chart-region`, set by the page and by the placeholder) and a run that needs more lanes scrolls inside it. A short run leaves a little room under its legend. The placeholder and the loaded timeline are measured against each other at 390, 768 and 1280 (2px at the top, 3% in height). Alternative: size the region from the run's activity and timer counts, which the description does not give.
- **A gap in a closed run is said by the warning and the log's break row, not by the connection line.** The line keeps saying the run closed, which stays true; an open run with a gap reads `Not following new events`. In the timeline lens, which has no break row, the warning also names the missing events. Alternative: say `Stopped following` for a closed run too, which says the gap twice.
- **On a phone the log's type drops the word `execution`.** The title column is narrow, and a clipped type (`Child workflow execution…`) cannot be told from its neighbour; a title that wraps would give rows a height the placeholder cannot know. Alternative: wrap the title to two lines and reserve two lines in every placeholder row.
- **A closed run's connection reads `Closed after <duration>`.** An open run whose follow ended because the run closed reads `The run has closed` until the run is read again. Alternative: say `Closed` for both.

## Connections and the Command journal

- **The Doctor note about defaults sits in the lead-in.** It shows only when no profiles file is in use. Alternative: a note 8px under the profiles file path.
- **An empty Command journal shows no filter.** The filter appears once there are entries. Alternative: always show it, disabled while empty.
- **Start receipts are stored per namespace.** `by-namespace/<digest>/` means a listing reads only its own namespace and any number of receipts lists. Versions of the CLI from before this layout can't read it, so a downgrade loses the journal. Alternative: the flat layout, which had a 2000-entry limit per directory.

## Shell

- **Each scope switcher shows its kind above its name.** "Connection" and "Namespace" sit in small muted type above the monospace name. At 390 the empty namespace switcher reads "Choose one" under its kind, because "Choose a namespace" no longer fits. The prototype shows no kinds, so this goes beyond it. Alternative: the kind beside the name on one line, which costs width at 390.
