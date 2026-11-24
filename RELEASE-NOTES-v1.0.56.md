# Global Sprints v1.0.56 — Story/PBI execution packages

**Status:** Locally built and automated-tested; live Azure DevOps acceptance pending.

## Changes

- **Existing Task-only sprints:** The Kanban Board reconstructs Story/PBI/Requirement package headers from read-only Azure DevOps ancestor records, nesting *assigned* direct Tasks beneath them. A contextual parent is **not silently committed** to the sprint; reports, snapshots, and original work-item memberships remain unchanged. If ADO cannot supply a suitable parent, the Task stays visible as a standalone work item. The PM's existing optional standalone-Task policy remains available for exceptional workflows.
- **Sprint-only checklist:** Nested Tasks carry checkboxes persisted in the selected sprint's organization-scoped registry. Checking/unchecking these boxes writes **no native ADO states**. A ready-to-advance indicator appears when every included Task is locally checked or has an ADO completion status. Unchecked Tasks never prevent movement. Individual Task details still open in the existing work-item editor.
- **Grouped workflow movement:** Dragging a parent Story/PBI to a workflow column preflights each parent/Task native transition using existing process-specific ADO state validation, then updates the parent and included sprint Tasks sequentially with revision checks. A successful move to Done or Closed checks all included checklist items. A preflight failure performs zero writes; an unexpected mid-package failure stops without replaying writes and reports the number and IDs already changed. Do not mistake this multi-work-item sequence for an atomic ADO transaction.
- **Project identity:** Board cards have a consistent project-colour accent on their left border and project label, deterministically derived from the project name. Full-card colouring is avoided to preserve blockers, statuses, and legibility.
- **Explicit non-scope:** No Azure DevOps Test Plans integration or change to native ADO work-item hierarchy, iterations, or backlog ranks.

## Limitations and acceptance

- Group movement operates on **direct Task children included in the Global Sprint**, not all ADO descendants. Context-only parent data is retrieved read-only before an explicit Board move; its ADO state changes only when the user drags that grouped card.
- Direct editing of an individual Task in the work-item editor still changes only that Task's native ADO state, retaining the parent association. Sprint-only checkbox state remains independent of direct ADO edits.
- Group transitions are validated by ADO but **not atomic**. A process rule, race, rev conflict, or transport failure after some updates requires manual reconciliation; the software does not automatically roll back already accepted ADO changes or retry uncertain writes.
- Live acceptance needs real ADO source projects with different Task/Story state vocabularies, existing Task-only sprint memberships, concurrent registry edits, and failed-transition simulation. The local suite cannot certify those integrations.
- v1.0.55 responsive columns, ADO auth renewal, custom swimlanes, manual ordering, Reports, Gantt, Outlook and licensing code remain in place; no claims of live certification.

## Validation

`python build.py --out PlugNPlayConsultants.global-sprints-1.0.56.vsix` passed **32 test files** and compiled/source-checked all nine VSIX assets, including `gs56-story-packages.test.cjs` exercising contextual parents, sprint-only checkboxes, readiness, grouped movement, zero-write preflight failure, and partial update reporting. Source-first build only; packaged `app.js` matches the canonical generated application.
