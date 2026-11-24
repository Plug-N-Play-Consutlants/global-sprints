"use strict";
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/src/app-main.js','utf8');
assert(source.includes("observationQueuedSprintId=s.id;return;"));
assert.match(source,/if\(!gs58PackageMoveActive\)void autoReportObservation/);
const grouping=source.slice(source.indexOf('function gs54IsTask(w){'),source.indexOf('function gs53FeatureTypes(){'));
const parent={id:1,type:'User Story',project:'A',state:'Active'};
const task={id:2,parentId:1,type:'Task',project:'A',state:'Active'};
const sprint={itemIds:[1,2],doneDisplayIds:{},taskChecks:{}};
const observations=[],writes=[];
const scope={Map,Set,String,Number,Math,Error,Date,Promise,setTimeout,console,
 assignedSelection:()=>[parent,task],ancestorItems:[],activeWorkspace:()=>({}),currentSprint:()=>sprint,
 diagnostic(){},notify(){},renderBoard(){},nativeTerminal:()=>false,
 workflowColumn:w=>w.state==='Closed'?'Closed':'In Progress',
 destinationState:async w=>w.type==='Task'?'Done':'Resolved',
 updateWorkItemState:async(w,state)=>{writes.push([w.id,state]);w.state=state;return true;},
 saveLanes:async fn=>{fn(sprint);return true;},
 autoReportObservation:async()=>{observations.push({...sprint.doneDisplayIds});},reportWork:()=>[parent,task]};
vm.createContext(scope);vm.runInContext(grouping,scope);
(async()=>{assert.equal(await vm.runInContext('gs56MovePackage',scope)(parent,'Done'),true);
 assert.equal(sprint.doneDisplayIds[1],true);assert.equal(sprint.taskChecks['2'],true);
 assert.deepEqual(writes,[[1,'Resolved'],[2,'Done']]);
 assert.equal(observations.length,1,'Only a final observation should be invoked');
 console.log('PASS v1.0.58: single final package observation, paired Done placement and checklist');
})().catch(e=>{console.error(e);process.exitCode=1});
