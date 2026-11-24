# Global Sprints v1.0.58 — Grouped movement persistence and contextual-card contrast

Status: corrective candidate, local automated validation; live ADO acceptance required.

- **Fix grouped package persistence race.** ADO native state writes previously started report snapshots after each child transition, competing with sprint registry persistence for the Board Done override and local Task checklist. While a package move is active, intermediate report saves are suspended; one final report observation is taken when movement finishes. Drain pre-existing report saves before making any native writes.
- **Preserve deliberate Done vs Closed placement.** Board Done/Closed override and all associated Task checkboxes persist in the same shared registry write after every ADO item update succeeds. An error after the native writes is explicitly reported, without retrying native mutations.
- **Diagnostic improvement.** Registry refresh/save failures now emit a classified failure stage and sanitized reason so the next live report can identify the actual persistence cause. Does not pretend successful ADO PATCH implies a successful local Board save.
- **Visual change.** Contextual Story/PBI cards with nested sprint Tasks retain full opacity and solid borders with pale-yellow background instead of a washed-out, dashed treatment. Project-colour accent is retained.
- **Safety.** No native hierarchy/iteration changes, and no Test Plans integration. Child checklist ticks remain sprint-only. Multi-item native ADO writes remain non-atomic.

Verify in a live tenant: (1) move Story with multiple nested Tasks to Done, (2) inspect native ADO states and Board Done lane, (3) verify every nested checkbox checked immediately and after refresh, (4) move to Closed separately, (5) inspect diagnostics for any registry failure.
