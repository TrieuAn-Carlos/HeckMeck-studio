---
paths:
  - "server/**"
  - "server.ts"
  - "firestore.rules"
---

# Server, MCP & Security Scoped Rules

- Enforce fail-closed owner-only access (`trieuan0505@gmail.com`) and RFC 8707 audience checks on `/api/mcp`.
- Never allow MCP tools or PAT callers to self-approve or mutate live workspace entities directly—only propose changesets.
- Never log secrets, OAuth codes, or bearer tokens in console output or audit logs.
- Preserve human-positioned canvas coordinates in `mcpLayoutEngine.ts` and enforce `rev` optimistic concurrency in `mcpChangesets.ts`.
- Load `docs/mcp-and-security.md` and `security_spec.md` before changing auth, changesets, or Firestore rules.
- Always run `npx tsx scripts/verify-mcp-and-studio.ts` after edits.
