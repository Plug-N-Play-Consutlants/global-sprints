# Global Sprints v1.0.57 — Live acceptance

- [ ] Install v1.0.57 in the same Azure DevOps organization; verify displayed version and installed extension match.
- [ ] In Wendy's project, move an active Story/PBI with sprint-assigned nested Tasks to **Done**. Confirm Story/PBI appears **in Done, not Closed**.
- [ ] In native ADO, verify Story/PBI state selected is the configured legitimate Done/Resolved state, not an unintended Closed/Accepted state. Verify the included Task state mappings separately.
- [ ] Confirm **all included nested Task checkboxes become checked** immediately after a successful group move; refresh and reopen to verify persistence.
- [ ] Move the Story/PBI to **Closed** deliberately and confirm Board placement and applicable native state.
- [ ] Move a Story backwards and confirm it does not automatically uncheck the checklist.
- [ ] On a work-item process that rejects Done/Resolved, confirm Global Sprints does not substitute Closed and performs no group writes when preflight fails.
- [ ] If a package move partially fails, confirm accurate diagnostics and no misleading checkbox completion.

**Acceptance boundary:** Automated tests validate logic but do not establish live ADO process-rule compatibility or concurrent-user persistence. Do not mark accepted without observing the above in the tenant.
