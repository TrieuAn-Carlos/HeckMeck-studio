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

## Verification
- After any change to `server.ts`, `server/*`, or `src/lib/tutorialSandboxStore.ts`, run:
  ```bash
  npx tsx scripts/verify-mcp-and-studio.ts
  ```
- All 9 automated checks (unauthenticated 401, OAuth discovery, DCR/PKCE, tampered/non-owner/audience/self-approve rejections, MCP handshake, validator, stale-rev changesets, atomic apply/rollback, and practice sandbox isolation) must pass.
