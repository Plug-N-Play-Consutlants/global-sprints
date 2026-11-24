# Global Sprints v1.0.63 — Revision-history activation and reporting provenance

## Corrected

v1.0.62 gated ADO revision history behind an all-assignment check against `reportWork()`. That collection correctly excludes non-counting planning context (Features/Epics) and other non-executable items, so a fully loaded workspace could fail the check and silently continue displaying saved-observation burndown. v1.0.63 gates history on full **source assignment coverage** from `reportCoverage()`, while keeping the filtered effort-counting collection for actual calculations.

Baseline-mode charts no longer silently substitute saved-observation points when ADO history is unavailable. Reports show the selected source, candidate/verified/loading/failed/excluded coverage and appropriate empty-state explanation. Diagnostic events now identify eligibility (`reports.history_eligibility`), coverage (`reports.history_coverage`) and chosen graph source (`reports.burndown_source`), in addition to read-only request success/failure. The reconstruction remains session-only and read-only.

## Preserved

Effort allocation modes (Sprint Baseline, Actual Entry Dates, Approved Snapshot); original stored snapshots; existing 263/141 baseline accounting; Board scrolling; grouped Story/PBI and Task transitions; Done/Closed distinctions; prior sprint velocity handling.

## Verification and limitation

39 automated test files pass. The new regression covers a fully loaded five-item sprint containing Feature, Epic, User Stories and a nested Task, where the old eligibility test would fail but source assignment completeness is true. Unit testing verifies the reporting-source guard and no-silent-fallback source selection. Live revision histories and actual chart appearance require verification in ADO; this release must not be labelled live-accepted before user review.
