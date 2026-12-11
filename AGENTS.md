# AGENTS.md — Heckmeck Studio

Private 3-member collaborative software design workspace for a Java adaptation of *Heckmeck am Bratwurmeck*.
Stack: React 19, TypeScript, Vite 8, Tailwind CSS v4, Express (`server.ts`), Firebase Auth + Firestore, `@modelcontextprotocol/sdk`.

## Commands
- Typecheck / lint: `npm run lint` (`tsc --noEmit`)
- Production build: `npm run build` (`vite build`)
- Full MCP + security + tutorial verification: `npx tsx scripts/verify-mcp-and-studio.ts`
- Dev server: `npm run dev` (`tsx server.ts` on port `3000`; never launch manually if managed by platform)
- Production start: `npm start` (`NODE_ENV=production node server.ts`)

## Codebase Map (Read Targeted Files, Don't Glob Blindly)
- `server.ts` + `server/` — Express app, Vite dev middleware, owner-only MCP Streamable HTTP server (`/api/mcp`), OAuth 2.1/PKCE, changeset engine, validator.
- `src/App.tsx` — Shell, room router (`overview`, `canvas`, `architecture`, `game-design`, `work`, `notebook`), `Cmd+K` palette, offline banner, theme toggle.
- `src/types/studio.ts` — All TypeScript interfaces, enums, constants (`WORKSPACE_ID = 'heckmeck-main'`, `AUTHORIZED_MCP_EMAIL`).
- `src/lib/` — Firestore CRUD (`workspaceService.ts`), session cache (`studioCache.ts`), practice sandbox (`tutorialSandboxStore.ts`), Markdown/TOC/KaTeX (`markdownMath.ts`), StarUML edge routing (`canvasGeometry.ts`).
- `src/components/ui/` — Shared primitives: `StudioSelect`, `StudioFeedback` (toasts + confirm + Undo), `CommandPalette`, `StudioMarkdownEditor`, `FloatingTocOutline`.
- `src/components/{canvas,architecture,gamedesign,notebook,work,mcp,tutorial}/` — Room views & overlays.
- `firestore.rules` + `firebase-blueprint.json` + `security_spec.md` — Database schema & strict 3-member security rules.

## Non-Negotiable Invariants
1. **No OS-native `<select>`**: Always use `StudioSelect` (`src/components/ui/StudioSelect.tsx`) so dropdowns match Light/Dark studio styling.
2. **Firestore Quota Discipline**: Never attach background listeners for inactive rooms. Rooms subscribe lazily on mount, warm-seed from `studioCache.ts`, and save notes via debounced autosave or blur—never per keystroke.
3. **Practice Mode Isolation**: When `practiceMode === true`, read/write strictly via `tutorialSandboxStore.ts` and bypass Firestore completely. Never mention AI/MCP inside the Vietnamese tutorial.
4. **Owner-Only MCP**: `/api/mcp` and MCP UI panels are locked strictly to `trieuan0505@gmail.com` (`workspace.ownerUid`). Never expose secrets or auto-apply changesets without explicit approval.
5. **Preserve Tour Hooks**: Keep existing `data-tour="..."` attributes (`arch-name-input`, `arch-methods-input`, `notebook-add-btn`, `notebook-create-form`, etc.) intact.
6. **Styling Guardrails**: Tailwind v4 with `@custom-variant dark (&:where(.dark, .dark *));` in `src/index.css`. Pair all Light/Dark classes. Use clean unboxed metadata (`·` / `/`, no pill clusters) and hairline borders (no thick `border-l-4` callout stripes).
7. **Always Verify**: Run `npm run lint` and `npm run build` after edits. Run `npm run verify` (MCP/security/tutorial checks + multiplayer draft-sync checks) after touching `server/`, `tutorialSandboxStore.ts`, `draftSync.ts` or any room's save path.
8. **Multiplayer Saves**: Text fields of notebook pages, game design docs, work items and architecture entities go through `useDraftSync` (`src/lib/draftSync.ts`): per-field merge, one compare-and-set save in flight per doc, local stash. Never reset drafts from a snapshot with `useEffect([doc.rev])`. Firestore rules require every update to raise `rev` by exactly 1; the service writes it (`increment(1)` or CAS `expectedRev + 1`), callers' `rev` values are ignored.

## Progressive Disclosure (Load ONLY When Touching That Domain)
| Task Domain | Read This File On Demand |
| :--- | :--- |
| Rooms, Firestore data model, caching, Practice Mode | `docs/architecture-and-data.md` |
| UI primitives, motion, Markdown studio, StarUML canvas | `docs/ui-and-notes.md` |
| MCP server, OAuth 2.1, changesets, layout engine | `docs/mcp-and-security.md` |
| Firestore security rules & adversarial payload tests | `security_spec.md` |
| Editing backend files inside `server/` | `server/AGENTS.md` |
