# Global Sprints v1.0.59 — Preserve Board scroll during lane moves

**Status:** Local build and automated regression passed; live Azure DevOps/long-board acceptance pending.

- **Fixed long-Board scroll reset during moves.** Board rerenders previously replaced the full grid and restored only `#board.scrollLeft`. On long pages, removing the grid temporarily collapses its height and may clamp the document or embedded host scroll position to the top. The Board now captures the document scroll offset plus scroll offsets of any containing ADO host panels before rerendering and restores them after the replacement is complete.
- **Preserve horizontal navigation.** The fix keeps the existing horizontal scroll position while ensuring that normal Board rerenders, drag/drop, group updates, and manual ordering do not unexpectedly reset the vertical viewport.
- **No workflow changes.** Accepted v1.0.58 Done/Closed placement, child checklist persistence, project colours, registry concurrency protection and native ADO state transitions remain unchanged.
- **Automated regression.** `gs59-board-scroll.test.cjs` reproduces loss of document, host, nested panel and Board offsets during redraw and verifies that all are restored. 35 automated JS test files pass; generated VSIX archive integrity validated.

## Live acceptance

1. Scroll well down a long Board with multiple nested Story/PBI packages.
2. Move one Story/PBI card between workflow columns; confirm the viewport does not jump to the top.
3. Repeat while horizontally scrolled on a narrow Board, including a grouped move to Done; confirm both positions remain stable.
4. Verify that parent ADO state, included Task states and Done checklist ticks persist after refresh as in v1.0.58.

**Limit:** If a move materially reduces total document height below the previous scroll coordinate, the browser must clamp the position to the maximum possible scroll height; this cannot be avoided without reserving blank space. Normal long-board moves should not jump to the top.
