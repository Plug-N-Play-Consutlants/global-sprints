# PNPC Global Sprints v1.0.51 — Source-initiated rollover and startup diagnostics

**Baseline:** Supplied v1.0.50 source ZIP. **Status:** Locally tested installable acceptance candidate; not live Azure DevOps or Outlook certified.

## Sprint progression

- In **Planning → Global Sprint Rollover**, **Complete & Rollover…** starts from the *currently selected sprint* instead of requiring the destination sprint first.
- The existing new-sprint dialog is reused. It proposes the next numbered name (skipping existing names), start date immediately after the selected sprint's end, and a matching duration. The PM can edit name, objective, dates and schedule method.
- On final confirmation, the extension reads every current source work item and verifies its workflow categories. It then performs **one ETag-guarded extension registry save** to: mark the old sprint Closed with completion history; create a new Planning sprint; carry the currently unfinished work-item IDs forward; record source/destination rollover history. Prior sprint memberships and historical observations remain unchanged.
- If item loading, workflow discovery, user confirmation, shared registry validation or the save fails, **neither sprint is changed**. The dialog stays open for correction/retry.
- Existing **Complete Only…** and **New Sprint…** actions remain separate and operational. Manual **Carry Forward…** continues to support independently created sprints.
- The operation does not cancel, change or create Outlook meetings and does not change native ADO iterations, work-item states, or parent-child links.

## Startup

- Organization project discovery and user-scoped remote preference restoration now run concurrently, after obtaining the registry and user context. Workspace migration still runs only after project discovery. Initial interactive rendering retains the previously established dependency order.
- Adds sanitized performance diagnostics: `startup.independent_reads` and `startup.interactive` (elapsed milliseconds). Existing licensing and Microsoft 365 background restoration remain independent of initial hub readiness.
- This reduces avoidable serialized latency **but is not a verified fix** for the observed long-loading warning. Azure DevOps host/SDK responsiveness, registry reads, network, and source-work-item hydration can still affect startup. Gather Support Diagnostics from a slow session to isolate bottlenecks.

## Validation and limitations

`python build.py` passes node syntax, the 26 retained test files, and `gs51-rollover.test.cjs` (27 test files total). Tests cover single-registry-save rollover, preserved original membership/history, duplicate-safe numbering, independent source-new sprint paths and concurrent startup reads by source inspection/synthetic execution.

**Live acceptance:** Open Sprint 2, Complete & Rollover; edit the suggested Sprint 3 name, objective, dates; confirm that only unfinished items were carried to Sprint 3, Sprint 2 is Closed and its history unchanged, and Outlook bookings/native iterations are preserved. Also test Complete Only and standalone New Sprint. Export Support Diagnostics if a long loading message persists.
