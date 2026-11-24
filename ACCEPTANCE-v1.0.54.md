# v1.0.54 live acceptance (not performed locally)

1. Open a large Board with long titles; every column remains consistently narrow, horizontal scrolling works, and card headings use at most two lines while full titles remain accessible.
2. Project/type text is bold, assignee highlighted; cards retain all existing state, blocker and remove controls.
3. Open a Story/PBI card with committed Tasks. Nested Tasks appear in a collapsible section; edit a child task and verify native ADO updates, without automatically changing its parent's state.
4. Default workspace has **Allow Tasks as Individual Board Cards OFF**. Parent-linked Tasks don't duplicate as top-level Kanban cards. Test switching ON and OFF; verify previously committed membership is not deleted and standalone Tasks remain findable.
5. Manual sorting and cross-column/native-state drag/drop still work; verify storage persistence after refresh.
6. Reproduce a stale ADO host session (including the previously reported placeholder-GUID TF400813 error); check one bounded token/storage renewal, safe failure where needed, no automatic PATCH replay, and no reload loop.
7. Re-test a previously successful ADO state transition that generated `ui.operation_failed` afterwards; ensure success is accurately communicated and inspect new `board.post_write_*` diagnostics for follow-on errors.
8. Investigate licensing 403 separately at Product Command and ADO token validation; do not bypass licensing or treat cached verification as new entitlement.
9. Verify Outlook schedules, sprint rollover, report totals and shared manual card order are unchanged.
