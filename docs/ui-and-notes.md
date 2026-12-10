# UI System, Notes & Canvas Reference

Read on demand when modifying UI components, styling, Markdown authoring, or the Design Canvas.

## Design System & Motion (`src/index.css`)
- **Fonts (2+1)**: Display `Plus Jakarta Sans`, Body `Public Sans`, Monospace `JetBrains Mono` (`tabular-nums`).
- **Surface Palette**:
  - Canvas: Light `#F6F6F4` / Dark `#0D0F12`
  - Elevated Surface: Light `#FFFFFF` / Dark `#13161B`
  - Hover Fill: Light `#EFEFED` / Dark `#191D24`
  - Hairline Border: Light `#DFE1DC` / Dark `#252A34`
  - Accent: Studio Blue (`#2563EB` / `#3B82F6`)
- **Micro-Motion Primitives**: `--studio-ease: cubic-bezier(0.22, 1, 0.36, 1)` with GPU-composited classes `.studio-backdrop-in`, `.studio-modal-in`, `.studio-popover-in`, `.studio-popover-up-in`, `.studio-drawer-left-in`, `.studio-drawer-right-in`, `.studio-room-in`, `.studio-toast-in`, `.studio-press`, all honoring `prefers-reduced-motion`.
- **Visual Rules**: No OS-native `<select>`; no static metadata pill boxes (use `·` / `/` separators); no thick left accent stripes (`border-l-4`)—use subtle surface tint + all-around 1px hairline border.

## Shared UI Primitives (`src/components/ui/`)
- `StudioSelect.tsx` — Unified frosted popover select with keyboard navigation, badges, and Light/Dark parity.
- `StudioFeedback.tsx` — `StudioFeedbackProvider` + `useStudioFeedback()` (`toast` with optional 1-click `Undo`, `confirm` dialog, `getErrorMessage`).
- `CommandPalette.tsx` — Global `Cmd/Ctrl+K` fuzzy search & jump across rooms, canvases, Java entities, specs, tasks, and notebook pages.
- `StudioMarkdownEditor.tsx` — Shared **Read / Split / Write** Markdown editor used in Game Design, Notebook, and Java Architecture (`compact` + Expand overlay). Includes formatting toolbar, keyboard shortcuts (`Cmd+B/I/E/K/S`, `Tab`, smart list continuation), `/` slash command popover, `[[` entity/canvas link autocomplete, interactive checklist toggling, and 1-click code block copy.
- `FloatingTocOutline.tsx` — `FloatingTocRail` (sticky right rail on `xl+` when `headings.length >= 2`) + `TocOutlineButton` (header popover for smaller viewports & Split mode) with scrollspy tied to the room's scroll container.

## Markdown & KaTeX Pipeline (`src/lib/markdownMath.ts`)
- `extractMarkdownHeadings(md)` — Parses `H1`–`H3` outside fenced code blocks with deterministic deduplicated slugs (`sec-...`).
- `renderStudioMarkdown(md, wikiTargets)` — Renders language-tagged copyable code blocks, KaTeX `$…$` / `$$…$$` math (`katexCache.ts`), clickable `[[Name]]` wiki links, GitHub-style callouts (`> [!NOTE|TIP|IMPORTANT|WARNING]`), and interactive GFM checkboxes (`data-task-index`), strictly sanitized via `DOMPurify`.
- `toggleMarkdownTaskItem(md, idx)` & `getMarkdownStats(md)` — Pure helpers for live checkbox persistence and word/reading-time metadata.

## StarUML-Style Canvas Engine (`src/lib/canvasGeometry.ts` + `src/components/canvas/`)
- Whole-shape magnetic snap when dragging connectors; auto-selects optimal anchor edges (`top`/`right`/`bottom`/`left`), separates parallel edges between the same node pair, and routes orthogonally around obstacle bounding boxes.
- Connecting auto-returns to `select` tool unless holding `Shift` to chain multiple connectors.
- Selected edges expose both a quick inline UML relationship switcher on the canvas and full editing in `CanvasInspector.tsx`.
