# v1.0.55 — Live Azure DevOps acceptance checklist (not executed locally)

1. At a desktop-width Board with To Do / In Progress / Done / Closed, verify all four columns expand across the available viewport after the narrow swimlane label. Verify Expedite lane layout stays intact.
2. Add at least two custom workflow columns. Check left/right horizontal navigation and touchpad/scroll. Drag a card into a column initially off-screen; ensure native ADO state synchronization remains correct.
3. Resize the browser, switch compact mode, refresh the extension, and re-open. Verify no blank right-side space, unexpected stretched titles or lost saved manual card ordering.
4. Confirm expanded Story/PBI cards still show actionable nested Tasks and the optional standalone Task policy still applies.
5. Leave the ADO iframe open through a normal host timeout, then resume and switch sprints / refresh. Confirm auth renewal does not cascade into TF400813 placeholder-identity errors or reload loops; export diagnostics if failure recurs.
6. After timeout, execute a single native work-item state transition and confirm it writes exactly once. Confirm post-write refresh warnings are distinguishable from PATCH failures.
7. Recheck room entitlement and licensing after timeout, including any recurring HTTP 403 responses; do not interpret cached entitlement as successful live authorization.
8. Run the read-only automated audit and confirm workflow coverage, assignment integrity and reporting snapshots. Outlook delivery/cancellation remains separate live acceptance.
