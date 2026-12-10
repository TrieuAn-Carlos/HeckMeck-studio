# CLAUDE.md

@AGENTS.md

## Claude Code Context & Token Rules
- **Progressive Disclosure**: Do not preload `docs/*` on session start. Read only the single doc mapped to the domain you are modifying.
- **Targeted Reads**: Use `grep` to find symbols before opening files. Avoid dumping whole directories or large files into context.
- **Scoped Rules**: Conditional path rules live in `.claude/rules/` (`frontend-ui.md`, `server-mcp.md`).
- **Session Hygiene**: Prefer `/clear` between unrelated tasks; keep edits minimal and always verify with `npm run lint` + `npm run build`.
