# Global Sprints v1.0.50 — Sprint Rollover, Board preferences, effort allocation and Danger Zone

**Baseline:** User-supplied canonical v1.0.49 source archive. **Status:** Installable local acceptance candidate, not production-certified.

## Implemented

- **Danger Zone:** Existing workspace Close Out stays in the top toolbar. It is displayed in a red-bordered **Danger Zone** with a red **Close Out Workspace** button. Its existing cancellation, archive and confirmation semantics are unchanged.
- **Complete Sprint…:** Explicit delivery-cycle completion from Planning. Marks selected Global Sprint `Closed`, writes a timestamp and lifecycle event, and retains existing item memberships, past observations, the active workspace and all Outlook bookings. It does **not** call meeting cancellations or native ADO write endpoints.
- **Carry Forward…:** On the selected **destination** sprint, choose a prior sprint and load its member work items live from Azure DevOps. Only current open/in-progress items are offered. Confirmation adds those item IDs to the destination sprint without removing their original membership, modifying native iteration paths, changing source work items, or duplicating existing destination assignments. Requires complete load and state metadata.
- **Per-sprint effort presentation:** Burndown selector supports **Sprint baseline** (backfill the earliest recorded nonzero effort for items present in the first observation, leaving later revisions dated), **Actual entry dates**, and **Approved snapshot** (hold the first observed values fixed). Existing observation history is never modified. The earliest *recorded* observation is used; unavailable dates are never invented.
- **Board preference persistence:** Per-user preferences remain locally cached and additionally synchronize using the ADO extension-data service under a separate per-user document. This improves return/navigation across host contexts without placing preferences in the shared sprint registry.
- **Product wording:** Header and Planning lifecycle explanation reinforce Global Sprints as a flexible Agile delivery approach for one team executing many projects.
- **Diagnostics:** Adds structured runtime diagnostic capture for the literal placeholder `aaaaaaaaaaaa` if it originates as a browser script error. The intermittent error's underlying cause is **not confirmed** and needs a live Support Diagnostics export from Wendy's affected session.

## Boundaries and safety

- Sprint Complete is not Workspace Close Out and is not End Schedule.
- Carry Forward is independent from Complete Sprint and does not implicitly copy uncompleted work. The PM may complete and then carry, or simply carry into a new sprint.
- Completion does not freeze source ADO work items. Historical observations and lifecycle events preserve a record but are not an immutable external audit ledger.
- The effort allocation selector changes burndown visualization only; it does not rewrite velocity data.
- Remote per-user preferences require existing `vso.extension.data` read/write scopes; no additional scope is introduced.
- Avoid interpreting local mock tests as real ADO or Outlook acceptance.

## Validation

Run `python build.py --out PlugNPlayConsultants.global-sprints-1.0.50.vsix`, which performs JavaScript syntax checking and the full retained regression suite plus `gs50-lifecycle.test.cjs`. Live checks: Wendy's Board preference on re-entry, ADO membership carry-forward with cross-process states, meeting schedule continuity after completing a sprint, and each effort reporting mode across dated observations.
