'use strict';
const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const src=fs.readFileSync('src/app-main.js','utf8');
assert.match(src,/const completeLive=coverage\.assigned>0&&!coverage\.missing\.length;/,'coverage is based on all source assignments, not filtered reportWork');
assert.doesNotMatch(src,/every\(id=>live\.some\(/,'filtered effort list must not gate history');
assert.match(src,/reports\.history_eligibility/);
assert.match(src,/reports\.history_coverage/);
assert.match(src,/reports\.burndown_source/);
assert.match(src,/Burndown data source:/);
assert.match(src,/const plotted=mode==='baseline' \? \(historical\?\.points\.length>1\?historical\.points:\[\]\) : observedPlot;/,'baseline must not silently fall back to snapshots');
// Integration-level fixture: a Feature and Epic are loaded from ADO but omitted
// from the effort collection; they must not invalidate complete live coverage.
const assignments=[{id:1,type:'Feature'},{id:2,type:'Epic'},{id:3,type:'User Story',effort:50,deliveryCategory:'Done'},{id:4,type:'Task',effort:0,deliveryCategory:'Done'},{id:5,type:'User Story',effort:213,deliveryCategory:'In Progress'}];
const all=new Map(assignments.map(w=>[w.id,w]));
const sprint={itemIds:assignments.map(w=>w.id)};
const live=assignments.filter(w=>!['Feature','Epic'].includes(w.type));
const coverage={assigned:sprint.itemIds.length,missing:sprint.itemIds.filter(id=>!all.has(id))};
const eligible=coverage.assigned>0&&!coverage.missing.length;
assert.equal(eligible,true);assert.equal(live.length,3);assert.equal(sprint.itemIds.every(id=>live.some(w=>w.id===id)),false,'old faulty guard reproduces');
const segment=src.slice(src.indexOf('// v1.0.62: revision-backed historical completion.'),src.indexOf('\nfunction reportCompletedState(w){'));
const scope={Date,Number,String,Math,Array,Map,Set,Promise,JSON,Error,reportCompletedState:w=>['Done','Closed'].includes(w.deliveryCategory||w.state),reportSnapshotTimestamp:x=>x,diagnostic:()=>{},currentSprint:()=>({id:'s'})};vm.createContext(scope);vm.runInContext(segment,scope);
const candidates=scope.gs62HistoryCandidates(live,[]);
assert.deepEqual(Array.from(candidates,w=>w.id),[3,4]);
console.log('PASS v1.0.63: complete ADO membership with filtered Features/Epics; reporting source diagnostics; no silent baseline fallback');
