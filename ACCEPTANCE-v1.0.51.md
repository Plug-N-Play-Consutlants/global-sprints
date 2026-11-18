# v1.0.51 Live Acceptance — Sprint Rollover and startup

- [ ] Select an active existing sprint (e.g. Sprint 2); click **Complete & Rollover…** from its Planning page. Dialog defaults to the following sprint's name, dates and cadence.
- [ ] Edit name/goal/dates; cancel once and confirm the original sprint is unchanged. Reopen and confirm rollover.
- [ ] Only currently open/in-progress source work transfers. Native ADO iteration and states, Outlook schedules, and old sprint assignments/history remain unchanged.
- [ ] Completed source work is not carried. Existing successor assignments do not duplicate; the operation creates one new sprint record.
- [ ] Reload; selected new sprint and both lifecycle events remain saved. Reports still show the prior sprint.
- [ ] Verify **Complete Only…** and independent **New Sprint…** still work, and manual **Carry Forward…** remains available.
- [ ] Confirm that invalid/missing ADO metadata or a concurrent-registry save conflict does not half-complete the rollover.
- [ ] Measure time to Board interactive from navigation; export Support Diagnostics on a slow session and check `startup.independent_reads`, `startup.interactive`, plus existing startup failure events.
- [ ] Install version, visible header, diagnostics all display 1.0.51; run existing comments/@mentions, Board, Gantt and licensing smoke tests.

No production Azure DevOps or Outlook operations were performed during packaging.
