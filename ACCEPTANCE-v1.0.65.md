# Acceptance — nested checklist expansion

1. Install the v1.0.65 VSIX in the existing test organization. Verify the displayed version.
2. Open a Story or PBI with at least two nested Tasks on the Kanban Board.
3. Check one Task. Confirm the box remains checked after the save, the checklist stays open and the Board remains at its existing scroll position.
4. Check another Task without reopening the list. Uncheck a Task; confirm the list still stays open and the selected status is accurate.
5. Open a second checklist. Check a Task in the first and confirm the second stays open. Explicitly collapse either list; subsequent redraws must respect that choice.
6. Verify the existing advisory ready indicator when all Tasks are complete. No native ADO state change should be caused by checklist-only actions.
7. Refresh within the running Board and confirm the current list state behaves as expected. Switch sprints: newly rendered checklists default to collapsed, as before.
8. Verify the previously accepted grouped Story/Task movement and Done/Closed behavior remain intact. This release does not change those handlers.

**Status:** focused local regression complete; live tenant acceptance pending.
