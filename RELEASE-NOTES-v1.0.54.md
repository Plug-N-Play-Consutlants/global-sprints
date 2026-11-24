# Global Sprints v1.0.54 — Board readability, nested execution and session reliability

## Source / boundaries

Canonical source: `src/`; build-generated `app.js`. Baseline v1.0.53. No Azure DevOps work items, native ranks, relations, iteration paths or Outlook meetings were changed by this build. All tests are local/synthetic, **not live ADO acceptance**.

## Board

- Fixed 230 px Kanban columns (185 px in compact mode) with horizontal scrolling rather than content-sized expansion; bounded card widths and two-line truncation of long headings. Full heading appears on hover (`title`) and in the work-item detail dialog.
- Separate bold Project / Type metadata and high-contrast but restrained assignee pill.
- Story/PBI/Requirement cards contain expandable direct children from assigned sprint work; nested items open their existing editable work-item detail popup so individual native state and assignment changes remain possible. Expanded child list does not alter parent state.
- **Configuration → Board Settings → Allow Tasks as Individual Board Cards** defaults OFF. Task cards under a selected Story/PBI/Requirement are suppressed at the *top-level Kanban display* when OFF, without removing their sprint membership or native ADO data. Orphan/standalone Tasks remain visible. ON shows Task cards individually in addition to the parent's child summary. Previously configured workspaces get OFF when no value has been saved.
- The current sprint package importer and historical reporting keep their existing membership semantics. No automatic selection of previously uncommitted descendants was added in this release.

## Reliability

- Azure DevOps read-only calls retry once after either 401 or 203 using a newly requested SDK access token. No mutating POST/PATCH is replayed. Persistent failure still surfaces as an authentication issue.
- Shared sprint-registry reads and initial extension-data storage initialization recreate the SDK extension-data manager once after an authorization failure, with diagnostic events. No scope or permission expansion.
- A successfully committed native ADO state update is no longer misclassified as a failed PATCH because subsequent Board render/report refresh throws. New sanitized `board.post_write_refresh_failed` and `board.post_write_reporting_failed` diagnostics preserve operation stage without leaking error text.
- Diagnostic events distinguish retry attempts and post-write stage.

## What the November 23 v1.0.53 logs showed

- 401 and 203 non-JSON auth responses, a failed initialization, and repeated licensing HTTP 403 errors after a stale session. The exact origin of the `aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa` placeholder principal is **not established** by the logs; the new retry paths reduce a failure mode but do **not** certify resolution.
- Multiple ADO state PATCH responses succeeded before a generic UI failure. This release isolates successful writes from follow-on display errors. The exact secondary exception is still unknown; new diagnostic stage classifications will assist.
- The licensing service returned repeated HTTP 403 errors, which must be independently verified; entitlement policy remains unchanged.

## Acceptance / test limits

Locally validated through 30 automated test files, `node --check`, source-first rebuild, manifest/version equality and zip integrity. Live validation required for long-idle host session renewal, licensing 403 response, authentic multi-project Story + Task hierarchies, parent and child state edits, drag/drop, manual ordering, parent completion reporting, and Outlook operations. No new source work-item mutations or Outlook bookings were made in test runs.
