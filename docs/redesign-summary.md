# Heckmeck Studio · Team workflow

11 December 2026 · `codex/workspace-redesign` · [Audit and plan](redesign-plan.md)

## Try it in two minutes

Open **Overview** with Alt+0 and choose **Explore sample**. Practice uses local, disposable data. The Vietnamese tutorial remains available separately.

1. Open **Define when a turn ends**. Return to Overview and choose **Turn classes**. Move TurnEngine, then select its linked task in the lower left. Change its status to **Done**. Back on Overview, Minh no longer has to wait on that task.
2. Choose **Set team deadline** to try a date. Clicking the saved date opens Notebook. Edit the first line using YYYY-MM-DD. Leave the page title **Project deadline** unchanged.
3. Choose **Process story**. Follow the links to the original spec, decision, class or task. Use **Copy slide**, **Copy all**, **Download Markdown** or **Download slides**. Open the HTML locally to present, or print to PDF with browser headers and footers off. Review the content before sharing.
4. **Thoát** exits Practice. A new session starts with the original examples.

## Design choices

- All six rooms remain. Overview now ranks the current user's work first, shows one next task per person and reports open counts. A task with fewer unresolved dependencies comes first. Status and title break ties. Work retains all tasks and its existing board, member and dependency views. Resume, quick creation, recent canvases and shortcuts remain available.
- **Handoffs** show who needs the next task and which prerequisite to open. Selecting a diagram element separates class-specific work from tasks linked to the drawing as a whole. Straight, automatically anchored sequence messages now meet both lifelines at the same height.
- Game Design offers an optional user story outline. Notebook offers meeting and architecture decision outlines. Further edits still use the existing multiplayer drafts. The practice project has three owners, a claim rule, a player story, a meeting note, a decision record and three editable diagrams in addition to the guided exercise. The [English rulebook](https://pakufuda.store/wp-content/uploads/2023/07/Pick-omino_pravyla-anhliyskoiu.pdf#page=6) informed the example. It is an excerpt for design discussion, not a full rules specification.
- **Presentation rehearsal** flags missing explanations, diagrams, assignments and work links. The timeline includes active specs, decision records and ordinary notes linked to a canvas or architecture node. It uses exact shared IDs. A match through both class and diagram is shown once. A shared ID shows a relationship and does not prove causation. The first substantial line works best as a short rationale. The HTML captures the lead diagrams via the existing SVG exporter and contains no scripts.
- The guided tutorial, keyboard hooks, themes, command palette, owner controls, soft delete and draft sync remain. Practice now suspends the four core listeners and exposes Overview. No changes to the backend, security rules, hosting, MCP contract, billing or dependencies.

## Assumptions and limits

- No actual due date was provided. The countdown uses local calendar days. A team shares one standard Notebook note. If two people create one simultaneously, Overview lists both for manual resolution. Renaming or archiving the note removes it from the countdown. No new schema or background timer writes.
- Practice dates, people and assignments are examples. The live timeline uses source creation dates with undated sources last. The tasks and owners are current, not a revision history. Review labels remain visible. Projects with very long titles, notes or many linked tasks may need shorter text for printing.
- Overview shows cached tasks during a one-time refresh on entry. Refresh again for remote changes or use Work for live updates. Canvas fetches tasks once on first selection and offers refresh on linked results. Deadline lookup is by title on entry. The timeline reads at most 100 records per source collection when opened. The HTML export reads up to three distinct lead diagrams on request, up to 250 shapes and 250 edges per diagram plus one overflow check. Additional diagrams remain named. If a drawing cannot be loaded completely, text export remains available.
- No production access, deployment or push. No live three-person session, production authentication, live data migration or hosted endpoint test. All checks used local fixtures. The existing Vite chunk size warning remains.

## Verification

- **Member** · Ran Vite with a temporary local test harness and headless Chrome. Mocked sign-in and initial membership, intercepted database calls, blocked external browser traffic and exercised the actual Practice store and room components. During the scenario the four mocked core listeners dropped to zero. No attempted guarded database operations or browser exceptions were observed. Moved TurnEngine from x=88 to x=144, opened its linked task, changed Planned to Done and checked the sandbox state. Set a sample deadline, opened the corresponding note, created a user story and meeting outline, and checked a fresh session restored positions, statuses and an unset deadline.
- **Presenter** · Checked the timeline after the status change. Clipboard text matched downloaded Markdown, including An's Done task. Opened the offline deck in Chrome and checked all three SVG images rendered. Printing produced four 16:9 PDF pages. Reviewed light and dark views and a 390px overview.
- **Repository checks** · `npm run lint`, `npm run build` and `npm run verify` passed. Verification runs 14 existing local security, runtime and tutorial checks, 12 draft-sync checks, and [the new workflow regression suite](../scripts/verify-redesign.ts). The security suite uses local mocks. No real proposals or applies were sent.

## Next priorities

1. **P1** · Let the presenter select, reorder and shorten individual slides without changing source documents.
2. **P2** · Offer a one-click task draft from a selected class, prefilled with links and confirmed in Work.
3. **P3** · Add an optional milestone comparison for the presentation if the team needs historical evidence beyond source dates.

## Interaction follow-up

See [Interaction polish](interaction-summary.md) for Overview status editing, keyboard navigation, save and retry feedback, presentation gap review and the second Practice walkthrough.
