# Live acceptance — v1.0.71

1. Upload and approve the new VSIX, close stale tabs, reopen and verify header v1.0.71.
2. Open a Board card: assigned-to text only, no member list. Click field, type partial name or email, select a member and verify collapse. Verify Escape and outside dismissal, unassigned and current outsider, cross-project membership, no stale list reopening.
3. Edit card title or assignee; click header Save Changes. Both buttons show Saving then Saved after native success. Edit again; both reset. Save with footer and confirm header feedback. Reload and verify persisted fields.
4. On rejected save verify both show Retry and retain edits; do not deliberately create production failures. Verify existing grouped checklist, removal, Board-level filter and scroll remain intact.
5. Report version, observations and diagnostics if needed. No downgrade to pre-schema-2 runtime, no production storage cleanup.
