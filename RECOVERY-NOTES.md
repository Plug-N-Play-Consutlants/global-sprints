# Source recovery and release handoff

The user supplied `PlugNPlayConsultants.global-sprints-1.0.64(1).vsix`. It contains the actual v1.0.64 bundled JavaScript, UI and all deployment assets. The older accessible GitHub baseline is not used to build this release. No GitHub updates were made during recovery.

Source was recovered by splitting the generated runtime block at its existing module headers and removing only the generated wrapper. Recombining the recovered modules before edits reproduced the original bundled JavaScript exactly. The v1.0.65 bundle differs only in the nested checklist redraw handling and version markers. Five of the nine VSIX entries are byte-for-byte identical to the baseline; four are changed (app.js, index.html, and the two manifests). All other release assets are unchanged.

Repository-only material such as the original PROJECT.md, historical acceptance records and the historical test suite is not included in the supplied VSIX. This recovered source ZIP includes a source-first builder, the focused new regression test, release notes, acceptance instructions and package provenance. Preserve and merge original project documents and tests from the existing authoritative repository. Do not overwrite the existing repository wholesale with this recovery snapshot.
