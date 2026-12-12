# Studio interface

All Studio UI follows this reference. Use shared semantic utilities from `src/index.css` so both themes change together.

## Type and layout
- Plus Jakarta Sans for navigation and headings, Public Sans for body and controls, JetBrains Mono for identifiers, shortcuts and tabular numbers. Weights 400, 500, 600.
- Use 11/16 for compact annotations, 12/16 for metadata, 13/20 for controls and rows, 14/20 for sections, 15/24 for reading, 20/28 for entity titles and 24/32 for page titles. Large presentation titles may use 30/36.
- Base spacing unit 4 px. Use 4, 8, 12, 16, 20, 24 and 32. Half steps are for optical icon alignment. Header height 48, desktop rail 56, mobile rail 48. Desktop reading measure 768 px. Narrow panels stack and toolbars wrap. Keep primary content and actions in view.
- Lucide icons at 14 inline, 16 for controls and 18 for navigation. Every icon-only action needs an accessible name. Use StudioSelect and segmented controls. Preserve keyboard focus and tour targets.

## Color

| Semantic token | Light | Dark |
|---|---|---|
| studio, canvas | #F6F6F4 | #0D0F12 |
| surface | #FFFFFF | #15191F |
| hover | #ECEFEE | #222933 |
| line | #DCDFDB | #303743 |
| ink | #171B22 | #F1F4F8 |
| muted, planned | #576170 | #ABB6C6 |
| accent, in progress | #245BC5 | #8BB7FF |
| selected | #EAF1FE | #1C2D49 |
| review, waiting | #915710 | #F4C472 |
| success, done | #087552 | #63D5AA |
| danger, conflict | #B72D39 | #FFA1A9 |

Pair status color with words or icons. Keep metadata unboxed, separated by · or /. One-pixel borders, no callout stripes or pill clusters. Keep empty states actionable and loading states stable with a status label.

## Shape and movement
Use 6 px corners on small controls, 8 on buttons and rows, 12 on panels. Resting surfaces are flat. Only floating tools and dialogs receive low and high elevation respectively. Use solid fills, no decorative glow. Use the existing studio easing for movement, 110–150 ms for controls, 165–185 ms for panels. Keep motion optional and respect reduced motion.
