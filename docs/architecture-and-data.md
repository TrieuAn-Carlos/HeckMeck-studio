# Architecture & Data Reference

Read on demand when modifying workspace rooms, Firestore collections, caching, or Practice Mode.

## Workspace Rooms (`StudioRoom` in `src/types/studio.ts`)
- `overview` — `OverviewDashboard.tsx`: team priorities, quick navigation, progress, shared deadline and [presentation export](redesign-summary.md).
- `canvas` — `CanvasWorkspace.tsx`: StarUML-style UML/sequence/state/activity diagrams with live `archEntityId` syncing.
- `architecture` — `ArchitectureRoom.tsx`: hierarchical Java tree (`layer` → `module`/`package`/`folder` → `file`/`class`/`interface`/`enum`), Layer Map, cycle-safe reparenting, rich Markdown `designNotes`.
- `game-design` — `GameDesignRoom.tsx`: specs grouped by `GAME_DESIGN_CATEGORIES`, decision status (`unverified-draft` / `in-review` / `confirmed`), drag-and-drop category moves, embedded canvases & visual references.
- `work` — `WorkDivisionRoom.tsx`: task ownership & status tracking linked to architecture nodes and canvases.
- `notebook` — `NotebookRoom.tsx`: technical notes, algorithms, ADRs, and calculations organized by folders + on-demand `Alt+M` `EngineeringCalculatorDrawer`.

## Firestore Collections (`workspaces/heckmeck-main/*`)
- Core doc: `workspaces/heckmeck-main` (strictly `memberUids.size() <= 3`, `allowedEmails.size() <= 3`).
- Subcollections: `members`, `canvases` (with nested `elements`, `edges`), `architectureNodes`, `gameDesignDocs`, `workItems`, `notebookPages`, `snapshots`.
- Invite lookup: `inviteCodes/{code}` (single-doc get only; `list` forbidden).
- **Optimistic Concurrency**: Editable entities carry `rev: number` incremented on every write via `src/lib/workspaceService.ts`.
- **Soft Delete**: Deleting sets `archived: true` and triggers a frosted toast with 1-click **Undo**; Trash restore lives in `WorkspaceSettingsModal.tsx`.

## Quota & Cache Rules
- Active rooms subscribe lazily (`onSnapshot` with `limit(100)`) on mount and unsubscribe on room change.
- `src/lib/studioCache.ts` keeps in-memory warm snapshots per room/canvas so room switches render immediately without flashing empty states.
- `src/lib/userSessionPrefs.ts` stores local-only preferences (`theme`, last room, canvas viewport `panX`/`panY`/`zoom`) in `localStorage`—never sync camera state to Firestore.
- Note fields (`content`, `designNotes`) commit via `1200ms` debounced autosave, `onBlur`, `Cmd/Ctrl+S`, or outgoing document flush—never per keystroke.

## Practice Mode Sandbox (`practiceMode`)
- Driven by `src/lib/tutorialSandboxStore.ts`, `src/lib/practiceProject.ts`, `src/components/tutorial/tutorialSteps.ts`, `src/components/tutorial/useTutorialTarget.ts`, `src/components/tutorial/TutorialTransitionCard.tsx`, and `src/components/tutorial/GameTutorialOverlay.tsx`.
- When `practiceMode === true`:
  - Rooms subscribe to `subscribeTutorialSandbox` instead of Firestore `onSnapshot`.
  - `workspaceService.ts` routes mutations to in-memory sandbox state—zero Firestore reads or writes.
  - Every session has a new `sessionId`; room keys include it so local editors, history, and tools remount cleanly on entry and reset.
  - `prepareTutorialStep` restores missing sample records before a step; completion is measured against a snapshot taken after preparation.
  - `isPracticeId` blocks delayed writes bearing `tut_` IDs after the sandbox stops. Real draft flushes begin before entry; toast actions are cleared before entry and exit.
  - Sample canvas viewport keys are cleared on start, reset, and guided recovery.
- The current chapter is stored locally per user. A session marker lets the next page load offer a manual resume without restoring the in-memory sandbox automatically. Both storage calls tolerate blocked storage.
- **Required `data-tour` Attributes**: Preserve existing hooks including `arch-name-input`, `arch-methods-input`, `notebook-add-btn`, and `notebook-create-form`. The guided flow also uses `canvas-utility-bar`, `data-tour-element`, `arch-linked-canvas`, `gdd-status-group`, `work-view-switch`, `notebook-mode-switch`, `markdown-textarea`, `rail-search-btn`, `rail-room-*`, and `canvas-menu-room-*`.

## Activity
`activity/{eventId}` is a compact append-only companion to design content, including shapes, edges and snapshots. No new listeners. Overview requests 10 events, entity History 20, and optional Process Story evidence 80. Indexes pair entityId or canvasId with descending at. The cursor's final tie-breaker is the document name. A missing collection is empty.

Creates, transitions and deletes travel with the source batch. Pure edits are coalesced per tab and entity after acknowledgement, until 45 seconds of inactivity or two minutes total. Opening history, switching to Practice, signing out or hiding the page can flush early. Abrupt termination can lose a pending edit event. No event can bypass draft revision checks. Practice stores up to 300 events in memory and clears them on reset.

Fields store names. Only status, owner and links have changes. For long lists Δ shows removed → added IDs, up to three per side with an overflow count. Changes fit 1600 characters. Old values use the local Firestore cache and may be stale for non-CAS writes. Missing pre-images use ? and the ID as a fallback title. Revision 0 denotes an unavailable revision, including diagram metadata and checkpoints. Diagram deletion records the parent, not a row per cascaded child. No backfill or log import.
