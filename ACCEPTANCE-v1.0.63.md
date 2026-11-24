# Acceptance v1.0.63 — Sprint Burndown

1. Install v1.0.63 and open **Reports** for the live sprint with **Sprint Baseline** selected.
2. Confirm **Burndown data source** initially reports revision history loading (if uncached), then **ADO revisions**, or a visible explanatory limitation. It must not silently render saved-observation baseline as a verified timeline.
3. Check logs for `reports.history_eligibility`, `reports.history_coverage`, `reports.burndown_source`, and `reports.revision_history_loaded` when revision requests are made.
4. Confirm a fully loaded sprint containing context Features/Epics is eligible for history even when such context is excluded from counted effort.
5. Check 263 starting points, current live 141 remaining (when unchanged in ADO), and dated steps supported by native transition history. A purely Board-local completion may remain flagged as unverified.
6. Verify long Board scrolling, grouped Task checklist movement and distinct Done/Closed behaviour remain intact.

**Status**: automated verification complete; live reporting acceptance pending.
