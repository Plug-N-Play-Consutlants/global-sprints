# Global Sprints v1.0.62 — Live acceptance

1. Install v1.0.62 in Azure DevOps; open Reports for the 263-point active sprint.
2. Select `Sprint baseline — backfill later-entered estimates`. The panel should indicate read-only ADO completion-history retrieval and then show a revision-backed chart.
3. The ideal dashed line begins at the 263-point reconstructed sprint-start baseline and ends at zero at the sprint end.
4. The actual line descends on verified native Done/Closed transition dates, rather than remaining at 263 until the latest observation. Compare a known completed work item's native ADO History/Changes timestamps with its visible burndown step.
5. Current delivery shows 122 completed / 141 remaining if the current Board state remains unchanged. Where native revision and Board-only Done states differ, the unverified portion must be explicitly labelled and drawn as an orange dotted segment, not falsely assigned to a historical date.
6. Reopened work increases remaining at its recorded ADO state date. Later completion decreases it again. Missing permissions / extremely large histories are called out rather than silently presented as proof of zero historical progress.
7. Confirm Actual Entry Date and Approved Snapshot remain operational and that Board long-scroll movement, Story/PBI grouped Done/Closed and nested Task checkboxes remain correct.

No live ADO tenant acceptance was performed in the source-only test runner. Extension diagnostics should be exported if revision reads fail or the historical points are disputed.
