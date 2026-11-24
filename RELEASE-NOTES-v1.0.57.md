# Global Sprints v1.0.57 — Done-lane fidelity and package checklist consistency

**Status:** Source-first corrective release; local automated validation passed; tenant acceptance pending.

## Fixed

1. **Native Done must not become Closed by fallback.** When a work-item type has a real ADO Done/Resolved state, state resolution no longer substitutes an ADO Closed/Completed state if the intermediate transition is rejected by process rules. The move stops and explains the ADO rejection instead of closing the ticket unexpectedly. For ADO work-item types without an intermediate stage, the existing permitted terminal-state fallback remains available with an explicit Board-only Done placement.
2. **Package Done placement is explicit.** Moving a Story/PBI package into the Global Sprints Done column writes an explicit sprint Board Done override even when the selected native state falls within ADO's Completed category. Moving it to Closed explicitly stores the Closed placement; moving it backward clears the special placement. The user's intended column wins over differing ADO state-category labels.
3. **Nested task checkbox completion persists together.** Following successful native ADO updates for a grouped Story/PBI move to Done or Closed, all included nested Tasks are marked checked in the sprint-local checklist in the **same shared registry transaction** that persists the parent Board placement. Checkbox clicks alone remain local and never modify ADO work-item state.
4. **Failure boundaries.** Failed ADO preflight or a partial ADO write cannot auto-check the local Tasks or change sprint-only Board placement. If ADO updates succeed but registry persistence fails, an explicit reconciliation warning is raised, without retrying uncertain native writes.

## Compatibility and limits

- No Test Plans integration; no native ADO iteration/hierarchy/rank changes.
- Package children are sprint-assigned direct Tasks. No completed state is inferred from checking Tasks alone.
- The standalone-item Done path remains as in v1.0.56. This corrective release focuses on grouped Story/PBI movement and state-selection safety.
- **Live acceptance required:** Wendy moves her Story to Done and checks its Board placement and ADO state, verifies all included checkboxes checked after refresh; validates moving into Closed separately. Confirm mixed ADO process types and a transition rejection. ADO multi-item writes remain non-atomic.

## Local validation

Source-first build passed **33 JS test files**, including new `gs57-done-movement.test.cjs` for Done-state selection, completed-category overrides, checklist persistence, preflight, partial and storage failures. Existing process-agnostic regression updated to refuse a fallback to Closed when the configured Done transition is rejected.
