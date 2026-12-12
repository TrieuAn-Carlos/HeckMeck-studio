# MCP Server & Security Reference

Read on demand when modifying `server.ts`, `server/*`, `src/components/mcp/*`, or Firestore security rules.

## Security Boundary (Fail-Closed)
- **Owner-Only Access**: Every `/api/mcp` endpoint and MCP UI panel is locked strictly to `AUTHORIZED_MCP_EMAIL` (`trieuan0505@gmail.com`) verified against Firebase ID tokens / OAuth access tokens (`workspace.ownerUid`).
- **Zero Secret Leakage**: Never log tokens, authorization codes, or credentials in audit logs or console output. Secrets live only in server-side `process.env`.
- **Database Rules**: See `security_spec.md` and `firestore.rules` for the 7 data invariants and 12 adversarial payload rules (verified email, max 3 members, `hasOnly`, `request.time`, immutable `createdBy`/`createdAt`, bounded string sizes).

## Backend Modules (`server/`)
- `server.ts` — Mounts Express API routes, OAuth metadata endpoints (RFC 9728 + RFC 8414), DCR + PKCE S256 consent routes, `/api/mcp` Streamable HTTP transport, and Vite dev middleware (or static `dist/` in prod).
- `server/mcpConfig.ts` — Workspace/owner constants, secret derivation, and runtime environment config.
- `server/mcpAuth.ts` — Stateless RFC 7591 Dynamic Client Registration, PKCE S256 verification, RFC 8707 audience enforcement, PAT verification, and owner email check.
- `server/firebaseAuthRest.ts` — Server-side Firebase Auth & Firestore REST helpers.
- `server/mcpServer.ts` — Official `@modelcontextprotocol/sdk` server exposing read tools, architecture validation, and proposal-only changeset creation (never lets an AI self-approve or directly mutate live workspace docs).
- `server/mcpChangesets.ts` — Approval-gated batch changeset lifecycle (`propose` → human review in `OwnerMcpPanel.tsx` / `VisualChangesetPreview.tsx` → atomic `apply` with stale-`rev` rejection → concurrency-safe `rollback` preserving subsequent teammate edits).
- `server/mcpLayoutEngine.ts` — Deterministic UML/diagram layout engine that preserves human-positioned coordinates (`x`, `y`) when updating existing elements.
- `server/mcpValidatorAndContext.ts` — Context builder and architecture validator distinguishing confirmed structural errors from advisory warnings (unlinked drafts, cycles).

## MCP Tool Contract (Keep Context Small)
- **Index → detail**: `get_project_context` returns ids and names only. Full text comes one document at a time from `get_document` (paged by `offset`). Lists return previews and page by item count and size.
- **Bounded output**: results are compact JSON with empty fields omitted; anything over `MAX_RESULT_CHARS` returns `RESULT_TOO_LARGE` with a hint. `validate_architecture` and `preview_changes` return counts and introduced issues, while the Studio review UI keeps the full preview from `/api/mcp-admin/*`.
- **Strict input**: every schema is `z.strictObject`, so a misspelled argument fails instead of being ignored.
- **Nothing invalid is staged**: `findChangesetProblems` rejects unresolved `$ref`, missing or archived targets, duplicate `tempKey`s and repeated updates before a proposal is stored.
- **Firestore quota**: read one collection with `loadCollection`; load the full snapshot only for validation. Snapshots cover `MAX_SNAPSHOT_CANVASES` canvases (Cloudflare subrequest limit) and report what they skipped.
- **OAuth**: only signed DCR `client_id`s are accepted (no unverified CIMD), and authorization codes are single-use through the grant's `lastUsedAt`.

## Verification
- After any change to `server.ts`, `server/*`, or `src/lib/tutorialSandboxStore.ts`, run:
  ```bash
  npx tsx scripts/verify-mcp-and-studio.ts
  ```
- All automated checks (unauthenticated 401, OAuth discovery, DCR/PKCE, tampered/non-owner/audience/self-approve rejections, MCP handshake, validator, stale-rev changesets, atomic apply/rollback, and practice sandbox isolation) must pass.

### Activity
Start with `list_activity` (defaults to a person digest), or set `mode: "day"` for UTC days. Follow `nextCursor` with unchanged filters, even after an empty page. Counts are per page. Drill into `mode: "detail"` by person (UID or exact name), entityId, canvasId, action and ISO [from,to). Entity/time are indexed, person/action filtering scans at most 81 documents per request. Cursor combines exact Firestore timestamp and document ID. Each detail line is capped at 600 characters. Entity context includes up to three lines. Apply and safe rollback append events in the same commit, only for affected entities.
