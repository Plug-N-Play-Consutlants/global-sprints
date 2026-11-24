# Validation — Global Sprints v1.0.53

- Source base: v1.0.52 source archive; `src/` edited, `app.js` generated with `build.py`.
- Automated: Node JavaScript syntax check and 29 CJS test files, all PASS.
- New fixture coverage: correct parent-only hierarchy, numeric ID/date sibling sorting, manual-rank restoration, custom Feature-like types and disabled/enabled Feature selection/commit conditions.
- Built: extension publisher and ID unchanged; VSOM/VSIX manifest/header/diagnostic versions aligned to 1.0.53; nine expected VSIX assets; packaged `app.js` matches generated source.
- Not tested: actual Azure DevOps host UI, accessibility across browsers, Outlook Graph, hosted licensing and team-concurrent persistence.
- Known limitation: custom Feature-like types must be identified by name in workspace settings; automatic process backlog-level discovery was not added. User-specific sort mode and shared manual placement are intentionally separate.
