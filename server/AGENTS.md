# server/AGENTS.md — Backend & MCP Guardrails

High-priority rules when editing `server.ts` or any file in `server/`:

1. **Fail-Closed Owner Lock**: Every `/api/mcp` route and privileged admin/changeset action must verify the authenticated identity matches `AUTHORIZED_MCP_EMAIL` (`trieuan0505@gmail.com`) and the expected RFC 8707 audience.
2. **No AI Self-Approval**: MCP tools may only *read* workspace state, run validation, or *propose* changesets. Approval, apply, and rollback require an authenticated human owner session.
3. **Preserve Manual Coordinates**: Layout helpers (`mcpLayoutEngine.ts`) must never overwrite existing human-positioned `x`/`y` coordinates on canvas elements.
4. **Optimistic Concurrency & Safe Rollback**: Changeset apply must reject stale `rev` conflicts; rollback must preserve concurrent teammate edits made after apply.
5. **Secret-Free Logging**: Never write tokens, PKCE verifiers, authorization codes, or credentials to audit logs or stdout.
6. **Mandatory Verification**: Run `npx tsx scripts/verify-mcp-and-studio.ts` after any backend edit and confirm all 9 checks pass.
7. **Deep Reference**: See `docs/mcp-and-security.md` and `security_spec.md` when changing OAuth flows or Firestore rules.
