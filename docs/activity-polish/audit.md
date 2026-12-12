# Visual audit

[Baseline captures](before/) use c204caa, after adding history and before styling. Chrome, Practice fixtures, both themes, 1440 × 900 and 390 × 844. Filename pattern is room-theme-width. No production session. The desktop reads as a precise editor, but the eye follows the blue avatar, selected row and action buttons before the task. Repeated small gray text makes secondary actions hard to scan.

| Area | Observed baseline | Correction |
|---|---|---|
| [Overview](before/overview-dark-1440.png) | Three different column gutters, fractional 11.5 px labels, faded navigation and redundant progress counts. Mobile stacks diagram links below each assignment. | Align sections and progress, keep task titles primary, compact small-screen rows. |
| [Shell](before/overview-light-390.png) | Rail has a heavy edge marker plus inset highlight. Quick Open uses several secondary grays and 12.5/13.5 px rows. Room loading has three pulsing blocks with no announcement. | Single tinted selection, readable text and static labeled loading state. |
| [Work](before/work-light-390.png) | The board measures 860 px inside 342 px. View tabs cover New Task, filters truncate. The 160 px empty column repeats “No items” without guidance. | Two header rows, fluid columns and a brief cue for the existing plus button. |
| [Canvas](before/canvas-dark-390.png) | Top actions cover the name, zoom covers drawing tools, first diagram is cropped. Floating surfaces have stronger shadows than the diagram. | Separate control rows, reserve space for zoom, fit first narrow view and soften elevation. |
| [Architecture](before/architecture-light-390.png) | A resized tree leaves 66 px for the form. Name and archive collide. | Stack the browser above the form and wrap metadata. |
| [Game Design](before/game-design-dark-390.png) | 78 px editor, one word per line, history blocked by mode buttons. Decision group crowds category. | Give content full width and wrap controls. |
| [Notebook](before/notebook-light-390.png) | Same 78 px editor plus hidden calculator. Folder and type compete with title. | Match spec editor toolbar, title rhythm and metadata. |

Loading behavior was checked in source because warm practice data renders immediately. Quick wins are removing the board minimum, reserving separate tool rows and harmonizing secondary contrast.

## Recheck

[Paired gallery](index.html) · [Task transition in the feed](activity-390.png)

Both themes were verified against the rendered root class at each width. The 390 px Work layout exposes New Task, all three tabs and the status controls. The diagram fits at 49% on a new narrow viewport, with separate zoom and drawing tools. Document panels now have 342 px available. Open the tree toggle for more vertical space. All five History buttons opened at 390 px. Escape closed task history without losing the underlying drawer. Completing a Practice task updated Overview and showed the expected transition. Quick Open and the no-history state were checked. These are Chrome fixture checks with reduced motion, not physical device or production acceptance tests.
