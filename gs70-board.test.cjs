'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const s=fs.readFileSync('app.js','utf8');function extract(a,b){const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,`${a} missing`);return s.slice(i,j);}
let sprint={id:'s',itemIds:[11,'21',22,30],snapshots:[{items:[11,21,22,30]}]},saved=true,confirmOK=true,redraws=0,loaded=0;
const parent={id:11,type:'User Story'},task1={id:21,type:'Task',parentId:11},task2={id:22,type:'Task',parentId:12},context={id:12,type:'Product Backlog Item',contextOnly:true},standalone={id:30,type:'Bug'};
const c={console,currentSprint:()=>sprint,ancestorItems:[{...parent,contextOnly:true},context],items:[],assignedItems:[parent,task1,task2,standalone],$:()=>({value:'s'}),get registry(){return {sprints:[sprint]};},activeWorkspace:()=>({}),guardSprint:async()=>true,confirm:()=>confirmOK,persist:async fn=>{if(!saved)return false;const next=JSON.parse(JSON.stringify(sprint));fn({sprints:[next]});c.gs70PruneBoardExclusions({sprints:[next]});sprint=next;return true;},renderBoard:()=>redraws++,renderSprintHealth(){},renderTimeline(){},loadAssignedItems:async()=>loaded++,renderBrowser(){},renderBacklog(){},renderSuggestions(){},notify(){}};
vm.createContext(c);vm.runInContext(extract('function gs54IsTask','function gs56ProjectColor')+extract('function gs69RemoveMembership','async function toggleItem')+extract('function assignedSelection','function workItemLink'),c);
const ids=()=>JSON.stringify(sprint.itemIds.map(Number)),group=()=>c.gs56BoardParents();
(async()=>{
 assert.equal(group().parents.get(11).contextOnly,undefined);assert.equal(group().withChildren.get(12).length,1);
 saved=false;await c.gs69RemoveFromBoard(parent);assert.equal(ids(),'[11,21,22,30]');assert.equal(redraws,0);saved=true;
 confirmOK=false;await c.gs69RemoveFromBoard(context);assert.equal(ids(),'[11,21,22,30]');confirmOK=true;
 await c.gs69RemoveFromBoard(parent);assert.equal(ids(),'[22,30]');assert.equal(group().parents.has(11),false);assert.equal(group().withChildren.has(11),false);assert.equal(c.gs70BoardContextAllowed(parent),false);assert.equal(JSON.stringify(sprint.snapshots),'[{"items":[11,21,22,30]}]');
 await c.gs69RemoveFromBoard(context);assert.equal(ids(),'[30]');assert.equal(group().parents.has(12),false);assert.equal(loaded,2);
 // Simulate a previously uncommitted parent with a remaining child arriving after hierarchy hydration.
 sprint.itemIds.push(21);assert.equal(group().parents.has(11),false);assert.equal(c.gs56BoardParent(task1),null);assert.ok(c.assignedSelection().some(w=>w.id===21));
 // Recommit via any save path: committed membership wins and exclusion is pruned.
 sprint.itemIds.push('11');assert.equal(c.gs70BoardContextAllowed(parent),true);c.gs70PruneBoardExclusions({sprints:[sprint]});assert.equal(group().withChildren.get(11).length,1);assert.ok(!sprint.boardExcludedIds.includes(11));
 await c.gs69RemoveFromBoard(standalone);assert.ok(!c.assignedSelection().some(w=>w.id===30));assert.equal(redraws,3);
 console.log('PASS: real grouping and membership projection, stale ancestor suppression, contextual package removal, cancellation/failed save, late child hydration, recommit and historical preservation');
})().catch(e=>{console.error(e);process.exitCode=1});
