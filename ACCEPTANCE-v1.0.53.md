# Global Sprints v1.0.53 — Azure DevOps live acceptance checklist (NOT YET EXECUTED)

Use disposable work items or a non-production sprint where practical. Record the host project, native process, work-item IDs, user identity, observed result and diagnostics for any failure.

- [ ] Preview a Feature containing >=2 User Stories/PBIs and children: check actual ADO parent links, sibling ID ascending and nested expand/collapse.
- [ ] Switch preview to Creation Date ↑: confirm sibling reordering and retained nesting/check selections. Test an item without a fetched parent.
- [ ] Default Board Card order is numeric ascending for a new sprint/workspace; refresh and reopen.
- [ ] Drag a card up/down in an existing swimlane; reload, navigate away and back, and verify its manual position.
- [ ] Switch from Manual to ID/date and back: manual arrangement is still present; new cards append beneath existing manual positions.
- [ ] Drag an item between To Do, In Progress, Done and project-specific states. Verify native ADO state validation/update and Global Sprints placement remain correct.
- [ ] With no `allowFeatureCards` saved (older workspace), confirm **OFF** in Configuration > Board Settings and that a Feature preview cannot select its Feature card.
- [ ] Queue a Feature from Search Work Items, commit individually or with Add All; confirm eligible children appear but Feature does not. Confirm duplicates are not created, and cross-iteration descendants require explicit Preview Package consent.
- [ ] Enable Feature cards; reopen preview and **explicitly** select the Feature card. Confirm it is never preselected. Disable setting again and confirm already committed Feature remains visible.
- [ ] Test a Feature with no eligible descendants; verify explanatory message. Test custom Feature work-item type mapping and mixed Agile/Scrum/Basic/inherited projects.
- [ ] Confirm rollover with Feature cards OFF does not newly carry Feature cards; prior sprint history remains intact.
- [ ] Confirm effort/velocity/burndown, sprint completion, Outlook bookings, audit history, licensing, @mentions and Gantt remain usable.

No item above is marked accepted solely from the local source and test run.
