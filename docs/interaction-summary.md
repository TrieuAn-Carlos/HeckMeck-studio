# Interaction polish · Heckmeck Studio

12 December 2026 · `codex/workspace-redesign` · follows `a2adfe0` · [Interaction audit](interaction-plan.md)

## What changed

- **Overview.** Expand a member’s name to scan all open work, descriptions and related diagrams or classes. Change your own next task from its status menu. The progress bar and dependency labels follow the saved status. A time-limited Undo reverses it. Both writes use the expected task revision so a stale Overview cannot silently replace a newer teammate edit. A conflict refreshes the list. Teammate reassignment stays in Work.
- **Deadline.** Preview the number of days remaining or overdue before saving. Escape cancels the entry. The existing Notebook convention and shared date remain unchanged.
- **Keyboard.** StudioSelect scrolls the active option into view, accepts a label prefix, supports Home, End and arrows, closes on Tab and returns focus on Escape. Work and editor tabs support arrow navigation. Quick Open reports the result count, keeps keyboard focus inside the search and consumes Escape before it reaches a task drawer. Closing the drawer returns focus to the originating card when it still exists.
- **Feedback.** Action toasts show remaining time and pause on hover or keyboard focus. Error actions stay available until dismissed, resolved, displaced by the three-toast cap or cleared on a session change. Save indicators distinguish dirty text, saving, conflict and practice state. Canvas tracks outstanding operations per drawing and keeps a failed write visible through unrelated successes until its retry succeeds. Linked tasks distinguish loading, missing links and read failures for selected classes.
- **Presentation.** Review gaps filters the screen to slides missing an explanation, diagram, linked task or owner. Slide numbers stay stable. Exports still include all slides. Copy and download actions confirm at the button. Escape returns from the story when focus is inside it.
- **Motion and input.** Short reveals, focus outlines, progress transitions, larger touch controls and reduced-motion fallbacks follow the existing visual system. No new framework, production listener, endpoint or database field.

## Verification

A temporary local Vite harness supplied a test user and membership in Chrome, blocked external browser requests, intercepted database operations and opened the actual Practice store. No guarded database operations were attempted during the checked flows. The four simulated core listeners were inactive in Practice and restored after exit.

1. Expanded An’s tasks. Selected Done by typing a prefix and pressing Enter. Completion rose from one to two of four tasks and Minh’s dependency cleared. Held focus on Undo for 6.2 seconds and restored Planned. Tested Tab and Escape.
2. Opened Quick Open above a task drawer, searched TurnEngine, and confirmed Escape closed only search. Switched Work tabs with the keyboard. Enter opened a task and Escape returned to its card.
3. Injected one failed canvas save in the local harness. Checked Save failed, used Retry and verified the moved class position in memory changed from x=88 to x=144. Followed the linked task to Done.
4. Previewed an overdue date, cancelled and set a sample deadline. Filtered to one slide with a gap, copied it, restored all four slides and compared the full clipboard text to the Markdown download. The HTML deck displayed three SVGs and printed as four 16:9 pages.
5. Checked light and dark screenshots, a 390px overview and reduced-motion rendering. Created a story and meeting outline, left Practice and reopened it to verify reset. The recorded walkthrough uses a visible pointer added only for recording. All displayed dates and names are examples.
6. Passed `npm run lint`, `npm run build`, `npm run verify` and `git diff --check`. The suite covers 14 existing local verification checks, 12 draft-sync checks and the team workflow regressions. Vite still warns about large chunks.

## Limits and next priorities

The browser checks used local mocks and a temporary script outside the repository. No live three-person session, production writes, hosted endpoint calls, deployment, physical touch device or screen reader test. Overview remains a snapshot with explicit refresh. An Undo for an Overview status change is scoped to the mounted Overview. A download acknowledgement indicates the browser was asked to download the file.

1. **P1** · Keep the most important keyboard, focus, retry and Undo paths in a portable browser test suite.
2. **P2** · Give small screens a compact Canvas tool dock and a bottom drawer for linked tasks.
3. **P3** · Add a return link from a source document to the slide that opened it, retaining the review filter.
