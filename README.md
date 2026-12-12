# Heckmeck Studio

Private 3-member collaborative software design workspace for a university Java adaptation of *Heckmeck am Bratwurmeck*.

## Workspace Rooms
- **Overview** — Next tasks, dependencies, shared deadline and [process story export](docs/redesign-summary.md). Try **Explore sample** in Practice.
- **Design Canvas** — StarUML-style UML, sequence, state, and activity diagrams with smart edge routing and live Java class linking.
- **Java Architecture** — Hierarchical package/class tree with drag-and-drop & Move menu, Layer Map, and Markdown Design Notes.
- **Game Design Room** — Categorized specifications, decision statuses, embedded live canvases, and visual references.
- **Work Division** — Team ownership, task statuses, and dependencies linked to architecture and diagrams.
- **Engineering Notebook** — Technical notes, ADRs, LaTeX math, and an on-demand `Alt+M` calculator drawer.

## Quick Commands
```bash
npm run dev                                  # Start Express + Vite dev server (port 3000)
npm run lint                                 # TypeScript typecheck (tsc --noEmit)
npm run build                                # Production frontend build (vite build)
# One-time test prerequisite with Java 21+ on PATH
npx --yes firebase-tools@14.20.0 setup:emulators:firestore
npm run verify                               # Includes local demo-only Firestore rules and SDK tests
```

## Deploying
Order matters when `firestore.rules` changes: rules and indexes first, then the app.
```bash
firebase deploy --only firestore --account trieuan0505@gmail.com   # rules + indexes (firebase.json targets the AI Studio database)
firebase firestore:indexes --pretty --account trieuan0505@gmail.com --database ai-studio-c95d5cac-e3d7-4147-9b61-b72b466c1cfc   # wait until every index is READY
npm run build && npx wrangler deploy                                 # app (Cloudflare Worker)
```

## AI & Developer Documentation (Progressive Disclosure)
This repository uses a lean tiered memory layout designed for low token overhead across both Claude Code and OpenAI Codex:
- `AGENTS.md` / `CLAUDE.md` — Minimal boot memory (< 60 lines): commands, directory map, and strict invariants.
- `server/AGENTS.md` & `.claude/rules/*` — Path-scoped rules loaded only when editing matching directories.
- `docs/architecture-and-data.md` — Rooms, Firestore collections, lazy caching, and Practice Mode sandbox.
- `docs/ui-and-notes.md` — Shared UI primitives, Apple micro-motion, Markdown studio, and StarUML canvas routing.
- `docs/mcp-and-security.md` & `security_spec.md` — Owner-only MCP server, OAuth 2.1/PKCE, changesets, and Firestore security invariants.
