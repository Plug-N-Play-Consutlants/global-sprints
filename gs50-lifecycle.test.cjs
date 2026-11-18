'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const js=fs.readFileSync('src/app-main.js','utf8'),html=fs.readFileSync('index.html','utf8');
function part(a,b){const start=js.indexOf(a),end=js.indexOf(b,start+a.length);assert(start>=0&&end>start,`${a} / ${b}`);return js.slice(start,end);}
assert.match(html,/gs50-danger-zone[^>]*role="group"/);
assert.match(html,/id="archiveWorkspace" class="gs50-danger-button"/);
assert.match(html,/id="gs50CompleteSprint"/);
assert.match(html,/id="gs50CarryForward"/);
assert.match(html,/id="gs50EffortMode"/);
assert.match(js,/gs50RemotePreferenceId='user-'/);
assert.match(js,/gs50LoadRemoteContext\(\)/);
assert.match(js,/GS50_PREF_COLLECTION='global-sprints-user-preferences-v1'/);
assert.match(js,/target\.status='Closed';target\.completedAt=when/);
assert.match(js,/destination\.itemIds=\[\.\.\.new Set/);
assert(!part('async function gs50CompleteSprint(){','function gs50BindLifecycle(){').includes('gs40CancelMeetingTargets'), 'Completion must not cancel Outlook');
const ctx={GS50_EFFORT_MODES:new Set(['baseline','actual','snapshot']),Number,Map,Set};
vm.createContext(ctx);
vm.runInContext(part('function gs50EffortMode(sprint){','function reportCompletedState(w){'),ctx);
const snapshots=[
 {at:'2026-11-01',items:[{id:1,effort:null},{id:2,effort:2}]},
 {at:'2026-11-03',items:[{id:1,effort:5},{id:2,effort:2}]},
 {at:'2026-11-04',items:[{id:1,effort:8},{id:2,effort:2},{id:3,effort:3}]}
];
const baseline=ctx.gs50DisplayObservations(snapshots,'baseline');
assert.equal(baseline[0].items[0].effort,5,'Later estimate attributed to earliest membership observation');
assert.equal(baseline[2].items[0].effort,8,'Explicit later revision remains dated');
assert.equal(baseline[0].items.length,2,'Never manufacture original membership for later-added item');
assert.equal(snapshots[0].items[0].effort,null,'Immutable source observation');
const actual=ctx.gs50DisplayObservations(snapshots,'actual');
assert.equal(actual[0].items[0].effort,null);
const fixed=ctx.gs50DisplayObservations(snapshots,'snapshot');
assert.equal(fixed[2].items[0].effort,null);
assert.equal(fixed[2].items.length,3,'PM fixed estimate does not delete later scope');
console.log('PASS v1.0.50 lifecycle separation, danger zone, per-user preference persistence, effort modes and snapshot immutability');
