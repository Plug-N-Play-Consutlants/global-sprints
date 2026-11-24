# Global Sprints v1.0.62 — Read-only ADO revision-backed burndown

## Defect addressed

v1.0.61 could show an artificial flat line at 263 points followed by a sharp drop to 141. Saved observation times indicate when Global Sprints observed the work, not necessarily when it was completed in Azure DevOps. Changing the interpolation alone cannot recover historical completion dates.

## Implemented

- In Sprint Baseline allocation mode, Reports fetches *read-only* Azure DevOps revisions for completed sprint work items (and any items previously recorded as completed) using `/_apis/wit/workitems/{id}/revisions`. Requests are bounded to four concurrent workers and 1,000 revisions per work item; results are cached in memory during the current session.
- Revision timestamps and project/type-specific native ADO workflow mappings determine dated Done/Closed transitions. Reopened work returns effort to remaining until its next completion transition. Original sprint membership and baseline effort accounting are unchanged.
- Revision-derived progress forms a stepwise actual burndown, with the reconstructed baseline fixed at sprint start. The ideal line remains the sprint-baseline-to-zero line.
- Before revision data is loaded, no misleading synthetic flat-then-cliff history is presented. If no dated native completion changes are available in the sprint, the chart explicitly reports this limitation.
- Native revision histories cannot reliably date a purely Global Sprints Board-only Done placement. When verified revision history and current Board totals differ, the difference is visibly represented by an **orange dotted, unverified segment**, not a fabricated historical completion date. Missing or truncated histories are identified.
- All snapshot and work-item data remain untouched. This is a read-only reporting enhancement. The separately configured Actual Entry Date and Approved Snapshot modes remain distinct and unchanged.

## Reference scenario

A sprint with 263 committed points, 122 delivered and 141 remaining should start at 263 and, when ADO revisions support it, decrease on the actual transition dates rather than only at the last saved observation. In the synthetic regression, a 50-point completion on Nov 21 followed by 72 points on Nov 22 produces 263 → 213 → 141. A reopen and subsequent re-completion are tested separately.

## Preserved functionality

v1.0.58 accepted grouped movement and Task checklists; v1.0.59 accepted long-board scroll preservation; v1.0.61 reconstructed baseline, effort allocation modes, and snapshot immutability.

## Validation boundary

38 automated test files passed, including new ADO revision history and reopening tests. No live ADO history was supplied or queried during this build; correctness of the live 263/141 curve awaits end-user acceptance. The tool does not assert unknown historical dates or mutate ADO tickets.
