'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync('src/app-main.js','utf8');
const a=src.indexOf('function renderVelocityBurndown(){'),b=src.indexOf('\nasync function captureReportObservation()',a);
assert(a>=0&&b>a);
class Node{constructor(tag,cls='',text=''){this.tag=tag;this.className=cls;this.textContent=String(text);this.children=[];this.style={};this.attrs={};this.classList={add(){}};}append(...v){this.children.push(...v);}replaceChildren(...v){this.children=v;}setAttribute(k,v){this.attrs[k]=v;}}
const burn=new Node('div'),velocity=new Node('div'),observations=[
 {at:'2026-11-24T08:00:00Z',items:[{id:4,type:'User Story',effort:5,state:'Active'}]},
 {at:'2026-11-24T09:00:00Z',items:[{id:4,type:'User Story',effort:5,state:'Done'}]}
],sp={id:'s',name:'Sprint A',start:'2026-11-23',end:'2026-12-04',itemIds:[4],snapshots:observations};
const scope={Number,Date,Array,Map,Set,JSON,Math,String,Error,
 $:id=>id==='reportBurndown'?burn:id==='reportVelocity'?velocity:null,currentSprint:()=>sp,workspaceSprints:()=>[sp],
 reportNode:(tag,cl,t)=>new Node(tag,cl,t),reportVelocityChart:()=>{},reportEmptyChart:(host,title)=>host.append(new Node('empty','',title)),
 reportBurndownProgress:(host,_,title)=>host.append(new Node('progress','',title)),
 reportCoverage:()=>({missing:[],assigned:1}),reportWork:()=>[{id:4,type:'User Story',effort:5,state:'Done'}],
 reportCommittedProgress:(base)=>({total:5,remaining:base[0].state==='Done'?0:5,completed:base[0].state==='Done'?5:0,totalItems:1,completedItems:base[0].state==='Done'?1:0}),
 reportObservationDay:at=>at.slice(0,10),reportSnapshotTimestamp:at=>at,reportToday:()=> '2026-11-24',reportSafeDate:()=>true,reportDay:d=>Date.parse(d+'T12:00:00Z')/86400000,
 document:{createElementNS:(_ns,tag)=>new Node(tag)}
};
vm.createContext(scope);vm.runInContext(src.slice(src.indexOf('function gs61BurndownPoints('),src.indexOf('function reportCompletedState(')),scope);vm.runInContext(src.slice(a,b),scope);vm.runInContext('renderVelocityBurndown()',scope);
assert(burn.children.some(n=>n.tag==='svg'),'same-day real change produces an intraday trend');
assert(burn.children.some(n=>n.textContent.includes('multiple observations on one day')),'same-day trend is clearly marked intraday');
assert(velocity.children.some(n=>n.tag==='progress'),'current sprint effort shown graphically, separate from historical velocity');
sp.snapshots=[observations[0]];burn.replaceChildren();velocity.replaceChildren();vm.runInContext('renderVelocityBurndown()',scope);
assert(burn.children.some(n=>n.tag==='svg'),'one saved observation plus a changed live Board may show a labelled live trend');
assert(burn.children.some(n=>n.textContent.includes('current live Board')),'latest live point is explicitly distinguished from stored history');
assert(burn.children.some(n=>n.tag==='svg'),'a changed live Board provides the second real measured point');
console.log('PASS v1.0.60: live sprint graphic, genuine intraday observations and honest one-point fallback');
