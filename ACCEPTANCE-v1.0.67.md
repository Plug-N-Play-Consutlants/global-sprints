# Live acceptance

1. Close older Global Sprints tabs; install v1.0.67 and approve Marketplace authorization if requested. Reopen and verify header v1.0.67.
2. Allow initialization to finish. Do not uninstall, remove registry documents, or open a pre-v1.0.66 session after cutover.
3. Verify existing workspaces, sprint history, assignments, reports and meetings. Support > Diagnostics should show schema 2, migration active, generation and partition utilization. Export diagnostics on failure; preserve all stored records.
4. Make one reversible ordinary sprint edit and verify persistence on reload. Check second user's access and stale ETag rejection. Verify Board checklist expansion, scrolling, assignees and standalone/nested backlog selection.
5. If initialization still fails, record exact message and diagnostic export if accessible. Do not downgrade to v1.0.65 after cutover. Recovery requires verified original/current/previous generations and ETag-protected maintenance; do not manually replace registry.
