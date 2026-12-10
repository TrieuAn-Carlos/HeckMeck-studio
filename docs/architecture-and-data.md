# Architecture & Data Reference

Read on demand when modifying workspace rooms, Firestore collections, caching, or Practice Mode.

## Workspace Rooms (`StudioRoom` in `src/types/studio.ts`)
- `overview` — `OverviewDashboard.tsx`: workspace counts, quick navigation, recent work items.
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
- Driven by `src/lib/tutorialSandboxStore.ts` + `src/components/tutorial/GameTutorialOverlay.tsx`.
- When `practiceMode === true`:
  - Rooms subscribe to `subscribeTutorialSandbox` instead of Firestore `onSnapshot`.
  - `workspaceService.ts` routes mutations to in-memory sandbox state—zero Firestore reads or writes.
- **Required `data-tour` Attributes**: Preserve `arch-name-input`, `arch-methods-input`, `notebook-add-btn`, `notebook-create-form`, and canvas toolbar/explorer hooks so spotlight tutorial steps never break.
