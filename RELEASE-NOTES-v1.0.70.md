# v1.0.70 — Board acceptance corrections

Baseline: delivered v1.0.69 repository ZIP. No storage schema migration or native ADO writes introduced.

- Board minus explicitly uncommits the clicked item or, following the existing confirmation, the included Tasks of a grouped Story/PBI. Context-only grouped parents now have a usable minus. No ADO records or historical observations are deleted.
- A compact optional sprint-owned `boardExcludedIds` list prevents explicitly uncommitted cards being resurrected from cached or subsequently hydrated ADO ancestor context. Committed membership takes precedence and recommitment prunes that ID. Remaining committed children are not hidden by exclusion of their parent. Hierarchy view and cross-client refresh honor the same rule; planning drafts preserve the optional IDs. Existing contextual parents not explicitly removed remain supported. The schema-2 storage adapter is unchanged.
- Assignee search and dropdown trigger stay in the toolbar; the option list is explicitly hidden unless activated. Typing/focus opens, Done, toggle, outside interaction and Escape close it; sprint changes or leaving the Board close it. Existing local per-user/workspace filter selection is preserved. No shared state or reporting changes from filtering.
- Source inspection identified a reproducible contextual-parent reconstruction path; exact cause of every v1.0.69 live report remains unverified. Already-uncommitted contextual packages can be removed using the now-enabled minus; no retroactive exclusions are inferred from historical data.

Local tests: five Node suites and isolated Chromium harness using production render functions, markup and CSS, with mock persistence and localStorage. Independent source rebuild verified separately. Live ADO acceptance pending. All team clients should use v1.0.70 to respect new optional context exclusions. Compact historical storage work remains separate. No GitHub changes authorized or performed.
