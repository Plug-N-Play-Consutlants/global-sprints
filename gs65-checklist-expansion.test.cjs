const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'app.js'),'utf8');
// Exercise the deployed render, card, checklist event and save functions, with a
// minimal DOM and mock shared-registry boundary; no native ADO calls are made.
function extract(start,end) {
  const a=source.indexOf(start),b=source.indexOf(end,a+start.length);
  assert.ok(a>=0 && b>a,`Cannot locate ${start}`);
  return source.slice(a,b);
}
class Node {
  constructor(tag='div') {
    this.tagName=tag; this.children=[]; this.dataset={};this.className='';
    this.scrollTop=0;this.scrollLeft=0;this.parentElement=null;this.value='';
    this.style={setProperty(){}};this.open=false;this.checked=false;this.disabled=false;
    this.classList={
      add:(...names)=>{this.className=[...new Set([...this.className.split(/\s+/).filter(Boolean),...names])].join(' ');},
      remove:(...names)=>{this.className=this.className.split(/\s+/).filter(x=>!names.includes(x)).join(' ');},
      contains:name=>this.className.split(/\s+/).includes(name),
      toggle:(name,on)=>{const enabled=on===undefined?!this.classList.contains(name):on;enabled?this.classList.add(name):this.classList.remove(name);return enabled;}
    };
  }
  append(...nodes){for(const node of nodes){if(node instanceof Node){node.parentElement=this;this.children.push(node);}}}
  prepend(...nodes){for(const node of nodes.reverse()){if(node instanceof Node){node.parentElement=this;this.children.unshift(node);}}}
  add(node){this.append(node);}
  replaceChildren(...nodes){for(const child of this.children)child.parentElement=null;this.children=[];this.scrollTop=0;this.scrollLeft=0;this.append(...nodes);}
  setAttribute(){}
  addEventListener(){}
  matches(selector){
    if(selector==='[data-work-id]')return this.dataset.workId!==undefined;
    if(selector.startsWith('.'))return this.classList.contains(selector.slice(1));
    const [tag,cls]=selector.split('.');return this.tagName===tag&&(!cls||this.classList.contains(cls));
  }
  querySelectorAll(selector){return this.children.flatMap(child=>[...(child.matches(selector)?[child]:[]),...child.querySelectorAll(selector)]);}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
}
class Option extends Node {constructor(text,value){super('option');this.textContent=text;this.value=value;}}
const board=new Node(),host=new Node(),docRoot=new Node(),toolbar=new Node();host.append(board);docRoot.append(host);
const controls={board,lanePicker:new Node('select'),boardMode:new Node('select'),kanbanView:new Node(),hierarchyView:new Node(),boardSort:new Node('select')};
controls.boardMode.value='kanban';
const document={createElement:tag=>new Node(tag),createTextNode:text=>{const n=new Node('#text');n.textContent=text;return n;},querySelector:()=>toolbar,scrollingElement:docRoot};
const parents=[101,102,103].map(id=>({id,type:'User Story',title:`Story ${id}`,project:'Test',state:'Active'}));
const tasks=[201,202,203,204].map((id,i)=>({id,parentId:i<2?101:i===2?102:103,type:'Task',title:`Task ${id}`,project:'Test',state:'Active'}));
const assignedItems=[...parents,...tasks];
const sprintA={id:'sprint-a',itemIds:assignedItems.map(w=>w.id),taskChecks:{}},sprintB={id:'sprint-b',itemIds:[...sprintA.itemIds],taskChecks:{}};
let sprint=sprintA,fail=false,saveCount=0;
const ctx={console,document,Option,assignedItems,ancestorItems:[],WORKFLOW_COLUMNS:['Active'],
  $:id=>controls[id], currentSprint:()=>sprint,assignedSelection:()=>assignedItems,
  gs56BoardParents:()=>({withChildren:new Map(parents.map(w=>[w.id,tasks.filter(t=>t.parentId===w.id)])),parents:new Map(parents.map(w=>[w.id,w])),members:new Set(assignedItems.map(w=>w.id))}),
  gs56BoardParent:w=>parents.find(p=>p.id===w.parentId),
  gs56PackageChildren:w=>tasks.filter(t=>t.parentId===w.id),
  gs54IsTask:w=>w.type==='Task',gs54IsStory:w=>w.type==='User Story',gs54AllowIndividualTasks:()=>false,
  gs53CanBoardCard:()=>true,gs53IsFeature:()=>false,isPlanningContextType:()=>false,isRemoved:()=>false,
  gs56ProjectColor:()=> '#123456',isSprintBlocked:()=>false,compactMode:()=>false,laneFor:()=> 'Default',laneConfig:()=>null,laneNames:()=>['Default'],
  boardColumn:()=> 'Active',workflowColumn:()=> 'Active',nativeTerminal:()=>false,boardColumns:x=>x,
  verticalLanes:()=>[],horizontalLanes:()=>['Default'],gs55SizeBoardGrid:()=>{},gs53SortedCards:x=>x,
  renderHierarchy:()=>{},updateKanbanScrollControls:()=>{},
  saveLanes:async change=>{await Promise.resolve();if(fail)return false;change(sprint);saveCount++;ctx.renderBoard();return true;}
};
vm.createContext(ctx);
const code=[
  extract('function gs56TaskChecked(', ' // Safe, explicit, sequential ADO execution.'.trimStart()),
  extract('function workItemCard(', 'function renderHierarchy('),
  extract('function gs59CaptureBoardScroll(', 'async function changeState('),
  extract('function gs40AppendCardChildren(', 'function gs40RenderReportDrilldown(')
].join('\n');
vm.runInContext(code,ctx);
const card=id=>board.querySelectorAll('[data-work-id]').find(c=>c.dataset.workId===String(id));
const detail=id=>card(id).querySelector('.gs54-nested-tasks');
const checks=id=>detail(id).querySelectorAll('.gs56-task-check');
const checked=async(id,index,value)=>{const box=checks(id)[index];box.checked=value;await box.onchange();};
(async()=>{
  ctx.renderBoard();
  assert.equal(detail(101).open,false);assert.equal(detail(102).open,false);assert.equal(detail(103).open,false);
  detail(101).open=true;detail(102).open=true;board.scrollTop=90;board.scrollLeft=33;host.scrollTop=200;docRoot.scrollTop=410;
  await checked(101,0,true);
  assert.equal(sprintA.taskChecks['201'],true);assert.equal(checks(101)[0].checked,true);
  assert.equal(detail(101).open,true);assert.equal(detail(102).open,true);assert.equal(detail(103).open,false);
  assert.equal(board.scrollTop,90);assert.equal(board.scrollLeft,33);assert.equal(host.scrollTop,200);assert.equal(docRoot.scrollTop,410);
  await checked(101,1,true);assert.equal(detail(101).open,true);assert.ok(card(101).querySelector('.gs56-ready'));assert.equal(saveCount,2);
  await checked(101,0,false);assert.equal(detail(101).open,true);assert.equal(checks(101)[0].checked,false);assert.equal(sprintA.taskChecks['201'],undefined);assert.equal(card(101).querySelector('.gs56-ready'),null);
  detail(102).open=false;
  const pending=checked(101,0,true);detail(101).open=false;await pending;
  assert.equal(detail(101).open,false);assert.equal(detail(102).open,false);assert.equal(checks(101)[0].checked,true);
  detail(101).open=true;fail=true;await checked(101,0,false);
  assert.equal(detail(101).open,true);assert.equal(checks(101)[0].checked,true);assert.equal(checks(101)[0].disabled,false);assert.equal(sprintA.taskChecks['201'],true);fail=false;
  sprint=sprintB;ctx.renderBoard();assert.equal(detail(101).open,false);assert.equal(checks(101)[0].checked,false);
  sprint=sprintA;ctx.renderBoard();assert.equal(detail(101).open,false);assert.equal(checks(101)[0].checked,true);
  assert.equal(saveCount,4);assert.equal(sprintA.taskChecks['202'],true);
  console.log('PASS: actual Board/card/checklist render path; consecutive check/uncheck; multiple expanded cards; manual collapse during save; failed save rollback; sprint isolation; scroll; ready indicator. Mock DOM and registry only.');
})().catch(error=>{console.error(error);process.exitCode=1;});
