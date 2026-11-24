# Global Sprints v1.0.53 — Issue #1: package hierarchy, Board ordering and Feature card policy

**Baseline:** The source-first v1.0.52 source ZIP supplied in this conversation. This is a **local acceptance candidate**, not an installed Azure DevOps production validation. No Azure DevOps work item, native iteration, workflow state, Outlook meeting or commercial listing was modified during packaging.

## 1. Preview Package: actual relationship tree and sibling sorting

- `src/gs41-runtime.js` now builds the package display from the **actual ADO parent IDs** returned by `gs40FetchPackage`, rather than rendering a flat list with computed visual indentation.
- Parent nodes use expandable/collapsible HTML `details`, with their children physically nested beneath them. Missing parents become roots rather than being invented; cyclic relationships are not manufactured.
- **Work Item ID ascending** is the initial sort. **Creation Date ascending** uses `System.CreatedDate`; dates missing from the payload sort after dated records. Sorting affects siblings only and never relocates children out of their real parent group.
- Existing selection checkboxes, other-sprint warnings, native-iteration warnings and explicit cross-iteration consent are retained. Changing preview sorting preserves the selected checkboxes.

## 2. Board: user-sort modes and persisted shared manual order

- Board view adds **Card order**: `Work Item ID ↑` (new/default), `Creation Date ↑`, or `Manual Order`.
- Native drag-to-change-lane/state remains in place. Dragging above or below another card records its **manual position** and automatically enters Manual Order if needed. Dropping within the same cell into empty space appends at the end.
- Manual lists live under the Global Sprint's `cardOrder` object keyed by the swimlane and workflow column, within its existing workspace-scoped, organization-shared sprint registry. This does not write ADO stack rank, backlog priority, parent links or iteration paths.
- Sorting by ID or creation date **does not modify** stored manual order. Switching back to Manual restores recorded card positions; cards not in the manual list appear afterward in numeric ascending order.
- Sorting mode is a per-user view preference using the existing local/remote user-preference storage path. Manual card positions are shared with teammates using the Board, not different per-user rankings.
- Board visibility permits **existing explicitly committed Feature cards** to remain even after Feature inclusion is disabled; reporting's context/work classification remains separate.

## 3. Configuration > Board Settings: Feature cards

- New workspace setting **Allow Features as Board Cards**, default **OFF**, including when saved data predates this setting.
- All Feature packages retain their structural parent row in the preview; the Feature checkbox is disabled when OFF and unchecked by default even when ON. All eligible descendants remain separately selectable.
- A Feature queued from search/browse is expanded into eligible, non-Feature descendants before bulk/individual Board commit; no implicit Feature card is added. Descendants in a different native ADO iteration are skipped unless explicitly selected through Preview Package, preserving the existing iteration-conflict consent rule. Direct-add on a Feature opens the preview, requiring explicit Feature selection if enabled.
- Feature-only packages with no eligible descendants explain why nothing is automatically added. Turning the setting OFF does not remove existing memberships.
- PMs may identify additional **custom Feature-like work-item type names** in Board Settings to accommodate inherited/custom Azure DevOps process templates. This is an explicit workspace mapping, not a guess based on title or naming of parent relationships.
- Sprint rollover omits Feature cards when the workspace has Feature cards disabled. An existing Feature's membership in the prior sprint remains in history.

## Preserved invariants

- No native ADO state/rank, parent/child relationship or iteration modification for mere ordering or package preview.
- Source ADO state synchronization on cross-column card drag retains the existing implementation.
- Sprint membership uses the same ETag-guarded registry update; cross-sprint membership remains permitted and duplicates within a sprint are prevented.
- Outlook scheduling/meeting records, licensing, Gantt, audit/history, closeout and existing reporting interfaces are not replaced.

## Validation and known limits

The canonical `python build.py` performed `node --check` and ran **29 automated test files**, including `gs53-refinement.test.cjs`. VSIX contents and generated JavaScript were checked for integrity and version parity. Isolated fixture tests cover nested parents, sibling sorting, missing parents, manual rank stability, custom Feature matching, disabled-by-default Feature membership, explicitly enabled Feature selection and the non-destructive policy toggle.

**Live acceptance still required:** actual nested ADO work-item packages from multiple project/process templates; Feature packages with ineligible descendants; drag repositioning and cross-state changes in the hosted Board; shared order across users and browsers; workspace PM permissions; and pre-existing sprint rollover/reporting/Outlook regressions. No live ADO or Outlook writes were performed in local testing.
