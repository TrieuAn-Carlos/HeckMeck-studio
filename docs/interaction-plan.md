# Interaction audit and plan

Follow-up to the team redesign on the same branch. Retain the six rooms, Vietnamese tour, private access, existing draft protocol, light and dark themes and session-local Practice data.

## Friction observed

- Overview shows status as plain text. A quick change means leaving the team view. The link to the next task does not explain the work until you open it.
- StudioSelect lets Tab escape without closing and the highlighted item can disappear outside a long list. Keyboard events from nested Work controls also reach the card.
- Canvas reports Saved even after a failed write. Draft information is inconsistent between editors. Toast actions can expire while a keyboard user is reaching them.
- The deadline form lacks an immediate countdown preview and keyboard cancellation. Copying a slide produces a distant toast. Canvas selection can show an empty corner indistinguishable from a pending task lookup.
- Reduced-motion handling does not cover every interaction. The team needs accessible focus, touch targets and meaningful status changes across both themes.

## Priorities

1. Improve shared keyboard and pointer behavior. Keep the existing StudioSelect, focus model, Undo and shortcuts.
2. Let users preview a task and change their own status from Overview with revision checks. Make the effect on teammates visible.
3. Clarify editor, canvas and export feedback. Add deadline preview, cancel and retry states. Keep animations short and optional.
4. Verify with a local, network-blocked Practice browser, repeat the earlier member and presentation flows, capture a visual walkthrough, run lint, build and verify. No live writes or deployment.
