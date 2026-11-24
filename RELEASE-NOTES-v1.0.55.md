# Global Sprints v1.0.55 — Responsive workflow Board and coordinated token renewal

## Baseline and source authority

Built from the supplied v1.0.54 source ZIP; `src/` remains canonical. No GitHub changes, ADO mutations or live Outlook operations were performed.

## Board viewport

- Retain the existing 110-pixel swimlane label column and Expedite swimlane behaviour.
- Size up to four workflow columns to share the remaining available Board width; preserve card boundaries and two-line title truncation.
- If additional workflow columns exist, keep a viewport of at most four columns (fewer on narrow screens) with horizontal overflow and the existing left/right navigation. Additional columns remain rendered as true drop targets.
- Recompute geometry on window resize without rebuilding cards; preserve manual ordering, cross-column drag-and-drop, native ADO state synchronization and nested Task rendering.
- Remove the v1.0.54 CSS rule forcing 230px column widths. Numeric widths still provide deterministic minimum on constrained screens.

## Session recovery

- Coordinate token renewal across concurrent failed *read-only* Azure DevOps requests through one in-flight SDK token request.
- Retry read-only requests once on HTTP 401/203 or successful-status non-JSON authentication redirects, then distinguish auth rejection from successful recovery.
- Use the same coordinated renewal on the Azure DevOps identity read and initial/sprint-switch extension-storage access.
- Preserve write safety: no automatic PATCH/POST mutation replay, no scope expansion or entitlement bypass. A validated live timeout/recovery scenario is still required before this can be called a conclusive fix for TF400813 and the unusual placeholder identity.

## Validation

- `python build.py --out <path>` with JavaScript check and 31 local Node regression files, including `gs55-responsive-auth.test.cjs` covering 4-column fill, >4-column scrolling geometry, narrower viewports and single-flight concurrency.
- VSIX package and source ZIP integrity / identity / version checks. These are local and synthetic checks, NOT live Azure DevOps acceptance.

## Remaining observations

- Historical logs included 401/203 authentication expiry, a TF400813 placeholder-identity failure, licensing 403 and repeated UI errors following successful ADO state PATCH. The most recent v1.0.54 session did not reproduce these defects. Production acceptance must still capture an expired host session and subsequent authenticated use.
- Licensing 403 root cause remains unverified. No change was made to licensing authorization.
