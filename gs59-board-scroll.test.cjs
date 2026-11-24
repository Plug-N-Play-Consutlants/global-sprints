'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/src/app-main.js','utf8');
const begin=src.indexOf('function gs59CaptureBoardScroll(board){');
const end=src.indexOf('function renderHybridBoard(){',begin);
assert(begin>0&&end>begin,'Scroll preservation helper is required');
const elem=(top,left,parentElement=null)=>({scrollTop:top,scrollLeft:left,parentElement});
const documentRoot=elem(1340,0);
const host=elem(640,0);const parent=elem(125,0,host);const board=elem(0,315,parent);
const scrollCalls=[];
const scope={Number,Set,document:{scrollingElement:documentRoot},window:{scrollX:0,scrollY:1340,scrollTo(value){scrollCalls.push(value);documentRoot.scrollTop=value.top;}}};
vm.createContext(scope);vm.runInContext(src.slice(begin,end),scope);
const restore=vm.runInContext('gs59CaptureBoardScroll',scope)(board);
// A full Board replace shrinks the page and drops its viewport to the top.
for(const item of [board,parent,host,documentRoot]){item.scrollTop=0;item.scrollLeft=0;}
restore();
assert.equal(documentRoot.scrollTop,1340,'Document stays at original vertical location');
assert.equal(host.scrollTop,640,'Embedded scroll host stays at original vertical location');
assert.equal(parent.scrollTop,125,'Nested scroll panel stays at original location');
assert.equal(board.scrollLeft,315,'Board stays at original horizontal location');
assert.equal(scrollCalls.length,1);
assert.match(src,/function renderHybridBoard\(\)\{\s*const board=\$\('board'\);const restoreViewport=gs59CaptureBoardScroll\(board\)/);
assert.match(src,/updateKanbanScrollControls\(\);\s*\/\/ Restore after every synchronous redraw[\s\S]*?restoreViewport\(\);\s*\}\s*function renderBoard/);
console.log('PASS v1.0.59: long Board rerender preserves document, host, panel and horizontal offsets');
