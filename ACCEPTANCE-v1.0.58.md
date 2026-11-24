# v1.0.58 Live acceptance

- [ ] Moving an eligible Story/PBI with included sprint Tasks to Done leaves the parent in Done, not Closed.
- [ ] All included nested checklist boxes are checked after the successful move and still checked after refresh.
- [ ] Native ADO state for each included Task and Story matches its configured workflow.
- [ ] Moving to Closed remains a distinct operation.
- [ ] Contextual Story cards appear pale yellow with solid borders and full-opacity content; project accent retained.
- [ ] No `board.package.placement_failed` events; if any occur, capture the new failure diagnostic.
- [ ] Audit/read-only checks remain healthy. No production writes were made by automated tests.
