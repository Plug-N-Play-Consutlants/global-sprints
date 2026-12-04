# v1.0.71 — card-modal acceptance corrections

Baseline: delivered v1.0.70 source ZIP. No schema or Board filter changes.

- Assigned to remains a text field, with no suggestions or membership retrieval until interaction. Click or ArrowDown opens all members; typing filters name/email, preserves configured project membership and existing identity search fallback, direct email and unassign. Selection, outside click, focus departure and Escape dismiss results; stale responses cannot reopen them. Removed redundant Show assignees button.
- Header and footer Save Changes share a ready/saving/saved/failed controller. Both disable while submitting, display confirmation only after native PATCH succeeds, reset on edit, and reject duplicate submission. Card fields and close are temporarily locked while saving. A committed PATCH followed by local refresh failure is distinguished from a failed PATCH; reload before further edits. Existing revision guard, rich-text handling and comment flow retained.
- Five Node suites and two isolated Chromium acceptance harnesses pass; no live tenant testing. Historical repository-only tests unavailable in recovered tree. No GitHub mutation. Compact historical storage work remains pending.
