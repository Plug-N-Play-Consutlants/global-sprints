# PNPC Global Sprints v1.0.71 — card modal correction

Build: `python build.py --out PlugNPlayConsultants.global-sprints-1.0.71.vsix`. Five Node regression suites run by default. Optional browser tests: `python gs71-browser-test.py` and `python gs70-browser-test.py` (Playwright, BeautifulSoup, Chromium). See release notes and acceptance checklist.

# PNPC Global Sprints v1.0.70 — current corrective release

Build from this directory with `python build.py --out PlugNPlayConsultants.global-sprints-1.0.70.vsix`. Five Node regression suites run by default. Optional Chromium acceptance: `python gs70-browser-test.py` (requires playwright, beautifulsoup4, Chromium; set CHROMIUM_PATH if needed). See release notes and acceptance checklist. Prior recovery notes below are retained as historical records.

## v1.0.68 — immutable storage transport correction (live acceptance pending)

See RELEASE-NOTES-v1.0.68.md, ACCEPTANCE-v1.0.68.md and STORAGE-RECOVERY-v1.0.68.md. Logical schema 2 retained; compact full SHA-256 IDs and canonical JSON wire envelopes. Preserve all original history and verified legacy backups.

# PNPC Global Sprints v1.0.65 — corrective release candidate

This build uses the supplied, installed v1.0.64 VSIX as its authoritative baseline. The sole functional change is retention of the expanded nested Story/PBI Task checklist during Kanban Board redraws. The application modules and all deployment assets are recovered from that VSIX, not the older GitHub branch.

## Build

Python 3.10+ and Node.js 18+ are required. No npm install is required.

```sh
python build.py --out PlugNPlayConsultants.global-sprints-1.0.65.vsix
```

`src/app-main.js` and the other `src/` modules are the recovered source. `app.js` and `gs40-core.js` at the root are generated. The canonical folder name is `PNPC-Global-Sprints-Repository`. Build in a clean directory. The source-first build validates the package versions, extension identity, JavaScript syntax, the focused checklist regression and exact deployed asset parity.

## Source provenance and integration

This is a complete rebuildable source snapshot of the deployed extension, **not** a full archival copy of the original Git repository. Module boundaries were recovered from unique embedded runtime headers and verified by exact reconstruction of the original v1.0.64 bundle. Original repository-only history, project documentation and historical tests were not present in the VSIX; do not replace or discard those in your local repository. Merge the recovered functional edits and version alignment into the authoritative source tree; retain existing documentation and test registration, including the prior suite. `BUILD-PROVENANCE.json` records the baseline and package member hashes.

See `RELEASE-NOTES-v1.0.65.md`, `ACCEPTANCE-v1.0.65.md` and `RELEASE-TEST-OUTPUT-v1.0.65.txt`. Local focused regression is not equivalent to live Azure DevOps acceptance or the unavailable historical regression suite.

## v1.0.67

See RELEASE-NOTES-v1.0.67.md, ACCEPTANCE-v1.0.67.md and STORAGE-RECOVERY-v1.0.67.md. Local tests only; live acceptance pending.

## v1.0.69
See RELEASE-NOTES-v1.0.69.md and ACCEPTANCE-v1.0.69.md.
