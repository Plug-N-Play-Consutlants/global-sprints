const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const app=fs.readFileSync('src/app-main.js','utf8');
const session=fs.readFileSync('src/gs44-session.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const match=app.match(/function gs55SizeBoardGrid\([\s\S]*?\n}\nfunction gs55ResizeBoardColumns/);
assert(match,'Responsive board layout helper is available');
const context={};vm.createContext(context);vm.runInContext(match[0].replace(/\nfunction gs55ResizeBoardColumns$/,''),context);
function sized(width,count,compact=false){const g={style:{setProperty:function(k,v){this[k]=v;}},dataset:{}},b={clientWidth:width};const r=context.gs55SizeBoardGrid(g,b,count,compact);return {g,r};}
let x=sized(1500,4);assert.equal(x.r.visibleCount,4);assert.equal(x.r.columnWidth,341);assert.equal(x.g.style.width,'100%');assert.equal(x.g.style['--gs55-board-width'],'100%');
x=sized(1500,6);assert.equal(x.r.visibleCount,4);assert.equal(x.g.style.width,'max-content');assert.equal(x.g.style['--gs55-board-width'],'max-content');assert.match(x.g.style.gridTemplateColumns,/repeat\(6, 341px\)/);
x=sized(850,4);assert.equal(x.r.visibleCount,3);assert.equal(x.g.style.width,'max-content');
x=sized(1500,3);assert.equal(x.r.visibleCount,3);assert.equal(x.g.style.width,'100%');
assert(!html.includes('grid-auto-columns:230px!important'));
assert(html.includes('id="gsHeaderVersion">v1.0.63'));
assert(app.includes('GS44Session.renewAccessToken(sdk)'));
assert(session.includes('if(renewalInFlight)return renewalInFlight'));
assert(session.includes('renewAccessToken,beginWrite'));
assert(app.includes('if(isWrite)GS44Session.beginWrite()'));
console.log('PASS: responsive board column capacity, four-column fill, overflow navigation basis and single-flight read renewal');
// Exercise real shared-token renewal path using two simultaneous callers.
const marker=session.match(/const GS44Session=\(\(\)=>\{[\s\S]*?\n\}\)\(\);/);
assert(marker,'Session recovery module is present');
const fakeStore={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
let tokenCalls=0;
const runtime={Date,JSON,Error,Promise,setTimeout:()=>0,window:{sessionStorage:fakeStore,addEventListener:()=>{},location:{}},document:{addEventListener:()=>{},visibilityState:'visible'},diagnostic:()=>{}};
vm.createContext(runtime);vm.runInContext(marker[0],runtime);
const renew=vm.runInContext('GS44Session.renewAccessToken',runtime);
const client={getAccessToken:async()=>{tokenCalls++;await Promise.resolve();return 'TOKEN';}};
Promise.all([renew(client),renew(client),renew(client)]).then(results=>{
 assert.deepEqual(results,['TOKEN','TOKEN','TOKEN']);assert.equal(tokenCalls,1,'concurrent stale reads must share one token request');
 console.log('PASS: concurrent token renewals share a single flight');
}).catch(error=>{console.error(error);process.exitCode=1;});
