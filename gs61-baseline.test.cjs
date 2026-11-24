'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),core=require('./src/gs40-core.js');
const src=fs.readFileSync('src/app-main.js','utf8');
const begin=src.indexOf('function gs61BurndownPoints('),end=src.indexOf('\nfunction reportCompletedState',begin);
assert(begin>0&&end>begin);
const items=[{id:100,type:'User Story',parentId:null,effort:200,state:'Active'}, {id:200,type:'User Story',parentId:null,effort:63,state:'Done'}];
const old=[{id:100,type:'User Story',effort:10,state:'Active'}, {id:200,type:'User Story',effort:3,state:'Active'}];
const latest=[{...items[0]}, {...items[1]}];
const snaps=[{at:'2026-11-20T15:00:00Z',items:old},{at:'2026-11-21T15:00:00Z',items:latest}];
const ctx={Number,Date,Map,Set,Array,Math,JSON,String,
 reportSnapshotTimestamp: x=>x,
 reportObservationDay: x=>x.slice(0,10),
 reportCommittedProgress:(baseline,observed)=>core.progress(baseline,observed,w=>w.state==='Done'||w.state==='Closed')};
vm.createContext(ctx);vm.runInContext(src.slice(begin,end),ctx);
const model=ctx.gs61BurndownPoints(snaps,'baseline',[100,200],latest);
assert.equal(model.baseline,263);assert.equal(model.points[0].total,263);
assert.equal(model.points[0].remaining,263);assert.equal(model.points[1].remaining,200);
// Explicitly check the user's 263-point / 141 remaining reference case.
const user=[{id:1,type:'User Story',effort:122,state:'Done'},{id:2,type:'User Story',effort:141,state:'Active'}];
const oldUser=user.map(w=>({...w,effort:0,state:'Active'}));
const m=ctx.gs61BurndownPoints([{at:'2026-11-20T15:00:00Z',items:oldUser},{at:'2026-11-24T15:00:00Z',items:user}],'baseline',[1,2],user);
assert.equal(m.baseline,263);assert.equal(m.points[0].remaining,263);assert.equal(m.points[1].remaining,141);assert.equal(m.points[1].completed,122);
assert.equal(oldUser[0].effort,0,'source observation not mutated');
const actual=ctx.gs61BurndownPoints(snaps,'actual',[100,200],latest);
assert.equal(actual.points[0].total,13,'actual entry dates retain original estimates');
// Historical membership of a current sprint remains at the baseline, but
// missing historical completion must not be assumed.
const added=ctx.gs61BurndownPoints([{at:'2026-11-20T15:00:00Z',items:[old[0]]},{at:'2026-11-21T15:00:00Z',items:latest}],'baseline',[100,200],latest);
assert.equal(added.points[0].remaining,263);
// Render is stepwise and ideal starts from reconstructed baseline.
const render=src.slice(src.indexOf('function renderVelocityBurndown(){'),src.indexOf('\nasync function captureReportObservation()',src.indexOf('function renderVelocityBurndown(){')));
assert(render.includes('const idealBaseline=mode===\'baseline\'||mode===\'snapshot\'?model.baseline'), 'ideal baseline must use reconstructed scope');
assert(render.includes('steps.push([px,steps.at(-1)[1]])'),'actual burndown must use hold-then-step path');
console.log('PASS v1.0.61: fixed 263-point baseline, 141 remaining, accurate observation states, stepwise burndown and immutable historical data');
