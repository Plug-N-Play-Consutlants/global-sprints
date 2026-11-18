'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const js=fs.readFileSync('src/app-main.js','utf8'),html=fs.readFileSync('index.html','utf8');
const part=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i+a.length);assert(i>=0&&j>i,`${a} -> ${b}`);return js.slice(i,j);};
assert.match(html,/id="gs51RolloverSprint"/);
assert.match(html,/id="gs51RolloverExplanation"/);
assert.match(js,/await Promise\.all\(\[\s*loadProjects\(\)/);
assert.match(js,/diagnostic\('startup\.interactive'/);
assert.match(js,/gs51RolloverSourceId=source\.id/);
assert.match(js,/gs51CommitRollover\(\{source,name,start,end,goal,openIds:ids\}\)/);
const rollover=part('async function gs51CommitRollover(', '// Unified sprint creation.');
assert(!rollover.includes('gs40CancelMeetingTargets'));
assert(!rollover.includes('api('));
assert.match(rollover,/previous\.status='Closed'/);
assert.match(rollover,/r\.sprints\.push\(/);
const source={id:'old',workspaceId:'workspace',name:'Sprint 2',status:'Active',itemIds:[101,102],end:'2026-11-09'};
const registry={sprints:[source]};
let commits=0;
const context={Date,Number,Math,String,Set,crypto:{randomUUID:()=> 'new-uuid'},
 activeWorkspaceId:'workspace',registry,diagnostic:()=>{},
 persist:async cb=>{commits++;const next=structuredClone(registry);await cb(next);Object.assign(registry,next);return true;},structuredClone,
};
vm.createContext(context);
vm.runInContext(part('let gs51RolloverSourceId=', '// Unified sprint creation.'),context);
(async()=>{
 assert.equal(vm.runInContext('gs51SuccessorName({name:"Sprint 2"},[{name:"Sprint 3"}])',context),'Sprint 4');
 assert.equal(vm.runInContext('gs51SprintClosed({status:"Closed"})',context),true);
 const id=await context.gs51CommitRollover({source,name:'Sprint 3',start:'2026-11-10',end:'2026-11-23',goal:'Next cycle',openIds:[101,101,102]});
 assert.equal(id,'new-uuid');assert.equal(commits,1,'Both operations must use one registry save');
 assert.equal(registry.sprints[0].status,'Closed');
 assert.deepEqual(Array.from(registry.sprints[0].itemIds),[101,102],'Original membership preserved');
 assert.deepEqual(Array.from(registry.sprints[1].itemIds),[101,102]);
 assert.equal(registry.sprints[1].rolloverHistory[0].sourceSprintId,'old');
 assert.equal(registry.sprints[0].lifecycleEvents[0].destinationSprintId,'new-uuid');
 assert.equal(registry.sprints[1].status,'Planning');
 assert.equal(registry.sprints.length,2);
 console.log('PASS v1.0.51 atomic current-sprint rollover and concurrent startup reads');
})().catch(e=>{console.error(e);process.exitCode=1;});
