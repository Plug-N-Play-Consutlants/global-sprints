# Global Sprints v1.0.52 — Work-item queue correction

## Behaviour

- Search results, backlog rows and browsed work items queue immediately on selection, including User Stories and other non-Task types. No work-package modal is required to queue an item.
- Queue supports multiple independently selected items; its **Add to board** button commits only that row; **Add all to board** commits the full queue.
- Queue removal does not alter sprint membership. Successful commits clear only committed entries from the queue.
- The optional work-package preview remains a separate, explicit action for selecting a parent plus linked descendants; it is not an implicit second opt-in for queue operations.
- Queue metadata survives search-result refresh during the current workspace session; workspace switches clear the queue as intended.
- Already-assigned items cannot be queued again; existing multi-sprint membership remains supported. Native Azure DevOps iteration paths and states are untouched.

## Validation

`gs52-queue.test.cjs` asserts source handlers and isolated queue behaviour. All existing tests run through `build.py`. Live Azure DevOps queue workflow and latency require acceptance testing.
