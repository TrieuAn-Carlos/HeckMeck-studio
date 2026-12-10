---
paths:
  - "src/components/**"
  - "src/index.css"
  - "src/lib/markdownMath.ts"
  - "src/lib/canvasGeometry.ts"
---

# Frontend & UI Scoped Rules

- Replace any dropdown with `StudioSelect` (`src/components/ui/StudioSelect.tsx`); never render OS-native `<select>`.
- Pair all Light/Dark Tailwind classes (`@custom-variant dark` in `src/index.css`). Never use `!important` theme inversion hacks.
- Use `useStudioFeedback()` for toasts (with 1-click **Undo** on archive/move) and confirmation dialogs—never `window.alert` or `window.confirm`.
- Keep metadata unboxed (`·` / `/` separators, no pill clusters) and callouts/cards using subtle 1px hairlines (never `border-l-4`).
- Preserve all `data-tour="..."` attributes and ensure `practiceMode === true` never triggers Firestore calls.
- Load `docs/ui-and-notes.md` only when modifying shared editor, outline, motion, or canvas routing internals.
