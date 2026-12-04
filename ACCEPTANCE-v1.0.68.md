# Live acceptance — v1.0.68

1. Close all Global Sprints sessions for the team. Upload the VSIX and authorize the update in Marketplace if prompted. Open a new session; confirm header 1.0.68.
2. Allow startup migration to complete. Do not uninstall, downgrade, delete partitions, or reset storage. If startup fails, capture exact error including collection and format and export Support diagnostics if accessible. Do not retry mutations blindly.
3. Support → Diagnostics: confirm logical schema 2, wireFormat json-v1, documentIdFormat sha256-base64url, migration active; check storage generation, record counts, and capacity utilization. Export diagnostics and recovery evidence if accessible.
4. Compare workspace membership, current and completed sprints, reports/baselines, snapshots, Board state and meeting schedules against pre-migration expectations. Verify a non-destructive save and reload with another session; check historical records remain unchanged. Confirm nested checklist and scroll behavior, assignee and Preview Package behavior.
5. Confirm concurrent stale save rejection and no repeated TF400813. No live acceptance is claimed by local tests. If an old guard or committed partition cannot be verified, stop and preserve evidence; do not clear it.
