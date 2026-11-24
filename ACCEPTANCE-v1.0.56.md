# v1.0.56 Live Acceptance Checklist

All unchecked pending owner verification in a live Azure DevOps organization.

- [ ] Sprint with Tasks assigned but Story/PBI omitted: parent appears as a contextual Board package with those Tasks nested, with **unchanged sprint membership**.
- [ ] Parent context retrieval failures: Tasks remain visible as standalone fallbacks.
- [ ] Assigned Story/PBI with Tasks: no duplicate task cards in the default Board mode; standalone mode remains explicitly opt-in.
- [ ] Checking/unchecking a nested Task persists through refresh and across permitted collaborators, **without changing any ADO work-item state**.
- [ ] All checked (or complete native Task states): ready indicator appears; parent **does not automatically advance**.
- [ ] Parent move To Do → In Progress: both parent and included Tasks receive valid native process states; Tasks excluded from sprint are untouched.
- [ ] Parent move → Done/Closed: all included checklist boxes check automatically after successful grouped transition; Board-only Done/Closed distinction remains correct.
- [ ] Move with unchecked Tasks: allowed; no implicit completion prerequisite.
- [ ] Parent and Task differing native workflow definitions: validation selects valid states for each work-item type.
- [ ] Rejected or stale-revision preflight: no partial work-item modifications.
- [ ] Unexpected failure during grouped writes: explicit warning identifies already changed work items; no automatic replay; safe manual reconciliation.
- [ ] Source Task changed independently: parent relationship and checklist preserved, actual ADO state displayed.
- [ ] Colours stable per project across rerender/refresh and legible with blocker/status/assignee controls.
- [ ] v1.0.55 responsive four-column Board with navigation, sorting, nested interactions, drag/drop and persisted manual order remain functional.
- [ ] Session timeout / TF400813 and licensing denial behavior monitored separately; not certified by these local tests.
