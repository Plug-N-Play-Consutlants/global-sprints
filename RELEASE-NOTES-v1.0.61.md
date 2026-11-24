# Global Sprints v1.0.61 — Sprint baseline and burndown repair

## Changes

- **Sprint baseline reconstruction:** The baseline effort allocation mode attributes the latest known positive estimate for each current sprint member to the sprint-start scope. It leaves saved observation timestamps, states and source data unchanged. This corrects the prior partial backfill where the ideal line started at the earliest observed total rather than the reconstructed sprint commitment.
- **Fixed-scope historical progress:** Historical remaining points are computed against the same baseline commitment while using only the actual recorded work-item completion state of each dated observation. Missing work items in older observations do not count as historically completed.
- **Stepwise actual burndown:** Blue line is constant between observations and steps at the next recorded observation; it no longer draws a smooth diagonal through unobserved periods. The exact completion time between snapshots is unknown and is not inferred.
- **Ideal burndown:** Grey dashed line begins at the reconstructed baseline at sprint start and reaches zero at the sprint end.
- **Live endpoint:** If current loaded Board work differs from the latest saved observation, a clearly labelled, unsaved live endpoint is included in the chart. Historical observations are not modified or fabricated.
- **Allocation modes remain distinct:** Actual entry dates continue to show historically recorded scope; approved snapshot retains initial recorded membership and estimates.
- **No changes to Azure DevOps:** These corrections affect reporting calculations and presentation, not work-item state, effort field updates, sprint assignments or stored snapshots.

## Acceptance reference scenario

An active sprint with 263 points total, 122 completed and 141 remaining must display 263 as the reconstructed sprint-start commitment, an ideal dashed line anchored at 263, and a live completed/remaining progress of 122/141. The observed line changes only on recorded observation dates (or at the explicitly-labelled live endpoint). The final recorded observation may differ from the live endpoint.

## Preserved behaviours

- v1.0.59 long Board scroll position preservation
- v1.0.58 grouped Story/PBI movement and persisted local Task checkboxes
- Sprint process-specific Done and Closed mapping
- Prior-sprint historical velocity and fixed-snapshot reporting

## Validation

37 automated test files passed including a new v1.0.61 fixed-scope 263/141 test. Live workspace reporting requires acceptance; synthetic tests alone do not certify the real sprint data.
