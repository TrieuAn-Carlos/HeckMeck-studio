# Activity and polish

Work locally on `codex/activity-and-polish`. Never deploy, push or connect tests to the live database. Preserve owner-only approvals, CAS drafts, lazy room reads, isolated practice sessions, tour hooks and English UI.

1. Trace mutation paths. Define a shared, bounded event for design entities. Coalesce consecutive edits while keeping transitions distinct. Use server timestamps and member-only rules, with adversarial tests against a local demo emulator.
2. Record human and sandbox actions, approved changesets and rollback. Add a bounded read tool shared by Node and Worker, digest and recent entity context. Exercise it with fixtures.
3. Add on-demand Overview activity, entity history and optional dated story evidence. An empty log must work without migration.
4. Before visual changes capture six rooms at 1440 and 390 in both themes using local fixtures. Document findings and write DESIGN.md, then implement tokens, shell and Overview, Work, Canvas and remaining rooms in order.
5. Repeat captures, check interactions, run lint, build and verify. Summarize decisions, quota assumptions, limitations, rollout order and ranked follow-ups with links to evidence.

Assume history covers collaborative design content, not credentials, invitations or private preferences. Treat the feed as collaboration evidence, not a tamper-proof compliance ledger.
