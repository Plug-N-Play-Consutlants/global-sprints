# v1.0.60 — Reporting Visibility Corrective Build

- **Burndown:** When at least two distinct persisted observations occur on the same day and there are not yet multiple observation days, plot their actual timestamped changes as an explicitly labeled **intraday trend**. This does not manufacture historical points or claim to be a multi-day burndown. The normal multi-day chart remains based on the last observation per day.
- **Single observation:** Show a completed-versus-remaining measured progress bar and explain that a line trend needs more actual records.
- **Velocity:** Continue showing ended-sprint observations exclusively as historical velocity; additionally present the current sprint's live completed/remaining effort as a distinct graphic, not a historical velocity bar.
- **Preservation:** Existing stored snapshots, effort attribution, sprint membership, Board scroll restoration from v1.0.59, and grouped Story/Task movement from v1.0.58 remain unchanged.
- **Validation:** 36 automated test files including new same-day reporting visibility regression; source-first build and VSIX archive verified.

## Limitation
Live customer data and v1.0.59 support/audit exports were not provided for this specific report defect. This change corrects two demonstrated source-level visibility gaps; it is not confirmation of the user's particular live report symptoms. Verify in Azure DevOps before acceptance.
