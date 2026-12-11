# Heckmeck Studio redesign plan

Branch `codex/workspace-redesign` · written before implementation

## 1. Audit

- Overview puts aggregate counts and resume controls ahead of the next task. A warm task cache can stay stale indefinitely and read failures look like an empty board. Finding the other two people takes a trip to Work.
- Work already supports owners, dependencies, links, board and member views. The links only go one way. Selecting a UML class can't answer who needs it or which task to open.
- Game Design and Notebook already hold decisions, diagrams and class IDs. There is no chronological view connecting the rationale to people. A backup or a last-edited timestamp is poor slide material.
- The guided sandbox hides Overview, has one partial class drawing, and leaves the third member without work. The core workspace listeners also stay mounted in practice. No shared deadline field exists.
- Keep the existing six rooms, light/dark palette, editor, keyboard controls, resume history, and tutorial. Use stronger type hierarchy, concise English actions, and less scrolling in the first viewport.

## 2. Screens and workflow

1. Put the signed-in member's next actionable task and both teammates on Overview. Rank unfinished tasks by readiness and status. Show a direct jump to the diagram or class and back to the task. Keep progress, quick creation, recent canvases and shortcuts.
2. **Handoff radar** shows who is waiting on a prerequisite and links to the work that would unblock them. Derive it from task IDs. In Canvas show work for the selected class with owner and status, distinguishing diagram-wide links.
3. Share a calendar deadline through an ordinary Notebook note with an ISO date on line one. Create it from Overview and edit through the existing synced editor. Leave it unset until supplied. Show time remaining next to completed work. No new schema or service.
4. **Presentation rehearsal** opens from Overview. Read specs and decision notes on demand. Order by creation date and connect exact diagram/class links to current tasks and named owners. Flag missing evidence, distinguish drafts and unknown dates, support copying text and downloading Markdown for slides. This is a snapshot, not an audit log.
5. Offer free exploration of the same isolated Practice store alongside the Vietnamese guided tour. Add a connected example with rules, user story, meeting note, design rationale, editable class, sequence and state drawings, and three owners. Do not seed live records.
6. Verify with a local browser in Practice as both a member and a presenter, plus focused logic checks, lint, build and the repository's offline verification suite. No live writes, real MCP calls, publishing, Java implementation or paid services.
