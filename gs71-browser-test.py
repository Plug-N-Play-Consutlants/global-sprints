"""Actual modal function, CSS and identity helper with mocked ADO; no tenant writes."""
from pathlib import Path
import os
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parent
src=(root/'app.js').read_text();html=BeautifulSoup((root/'index.html').read_text(),'html.parser')
def extract(a,b):
    i=src.index(a);return src[i:src.index(b,i+len(a))]
markup='<!DOCTYPE html><html><head>'+''.join(str(x) for x in html.find_all('style'))+'</head><body><button id="open">Open card</button></body></html>'
stub=r'''
const alice={id:'00000001-0000-4000-8000-000000000000',name:'Alice',email:'alice@test.example'},bob={id:'00000002-0000-4000-8000-000000000000',name:'Bob',email:'bob@test.example'};
let w={id:1,rev:1,project:'P',type:'User Story',title:'Original title',state:'Active',assignee:'Alice',assigneeId:alice.id,assigneeIdentity:alice.email,effort:3,effortField:'Microsoft.VSTS.Scheduling.StoryPoints',description:'',acceptanceCriteria:''},items=[w],assignedItems=[],ancestorItems=[],reads=0,patches=0,fail=false,renderFail=false,lastPatch=null;
const organizationApiBase=()=> 'https://example.invalid',gs66BoardAssignees=async()=>{reads++;await new Promise(r=>setTimeout(r,120));return {users:[alice,bob],failures:0};},searchMentionIdentities=async()=>{await new Promise(r=>setTimeout(r,120));return [];},gs66MergeIdentities=(...xs)=>xs.flat(),normalizedMentionIdentity=x=>x,GS44Session={setCardProvider(){},restoreCard(){return null;}},GS45Mentions={prune:()=>new Map(),active:()=>null,serialize:()=>({html:'',unresolved:[]})};
const getStates=async()=>['Active','Closed'],currentSprint=()=>({}),renderBoard=()=>{if(renderFail)throw Error('refresh error');},renderSprintHealth=()=>{},renderTimeline=()=>{},autoReportObservation=async()=>{},reportWork=()=>[],setDoneDisplay=async()=>{},diagnostic=()=>{};
const normalizeItem=r=>r;
async function api(path,options){if(options?.method==='PATCH'){patches++;lastPatch=JSON.parse(options.body);await new Promise(r=>setTimeout(r,250));if(fail)throw Error('mock rejection');const result={...w,rev:w.rev+1};for(const c of lastPatch){if(c.path==='/fields/System.Title')result.title=c.value;if(c.path==='/fields/System.AssignedTo'){const chosen=c.value===bob.email?bob:c.value===alice.email?alice:null;result.assignee=chosen?.name||'Unassigned';result.assigneeId=chosen?.id||'';result.assigneeIdentity=chosen?.email||'';}}return result;}if(path.includes('/comments'))return {comments:[]};return {fieldInstances:[{referenceName:'Microsoft.VSTS.Common.AcceptanceCriteria'}]};}
'''
js=stub+'\n'+extract('function gs66FilterIdentities','async function gs66Paged')+'\n'+extract('function assignmentPatchValue','const isPlanningContextType')+'\n'+extract('async function openBoardItemDetail','function workItemCard')+"\ndocument.getElementById('open').onclick=()=>openBoardItemDetail(w);"
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1440,'height':900});errors=[];page.on('pageerror',lambda error:errors.append(str(error)));page.set_content(markup);page.add_script_tag(content=js)
    page.locator('#open').click();d=page.locator('#gs-board-item-dialog');a=d.get_by_role('combobox',name='Assigned to');panel=d.locator('#gs71-card-assignee-options');top=d.locator('.gs-ticket-top-save');bottom=d.locator('button[type=submit]');title=d.get_by_label('Title',exact=True)
    expect(top).to_be_enabled();expect(panel).to_be_hidden();expect(a).to_have_value('alice@test.example');assert page.evaluate('reads')==0
    a.click();expect(panel.get_by_role('option',name='Bob · bob@test.example')).to_be_visible();a.fill('bo');expect(panel.get_by_role('option',name='Alice · alice@test.example')).to_have_count(0);expect(panel.get_by_role('option',name='Bob · bob@test.example')).to_be_visible();panel.get_by_role('option',name='Bob · bob@test.example').click();expect(panel).to_be_hidden();expect(a).to_have_value('Bob <bob@test.example>');expect(top).to_have_text('Save Changes')
    a.click();a.press('Escape');expect(panel).to_be_hidden();expect(d).to_be_visible();a.click();title.click();expect(panel).to_be_hidden();page.wait_for_timeout(450);expect(panel).to_be_hidden()
    top.click();expect(top).to_have_text('Saving…');expect(bottom).to_have_text('Saving…');expect(top).to_be_disabled();expect(bottom).to_be_disabled();page.evaluate("document.querySelector('.gs-ticket-form').requestSubmit()");expect(top).to_have_text('✓ Saved');expect(bottom).to_have_text('✓ Saved');assert page.evaluate('patches')==1;assert page.evaluate("lastPatch.some(c=>c.path==='/fields/System.AssignedTo'&&c.value===bob.email)")
    title.fill('New title');expect(top).to_have_text('Save Changes');expect(bottom).to_have_text('Save Changes');page.evaluate('fail=true');bottom.click();expect(top).to_have_text('Save failed — Retry');expect(bottom).to_have_text('Save failed — Retry');expect(title).to_have_value('New title');page.evaluate('fail=false');bottom.click();expect(top).to_have_text('✓ Saved');expect(bottom).to_have_text('✓ Saved');assert page.evaluate('w.title')=='New title'
    title.fill('Refresh test');page.evaluate('renderFail=true');top.click();expect(top).to_have_text('✓ Saved');expect(top).to_be_disabled();expect(d.locator('.gs-ticket-feedback')).to_contain_text('Board refresh failed');assert page.evaluate('w.title')=='Refresh test'
    d.get_by_role('button',name='Close',exact=True).click();page.locator('#open').click();expect(panel).to_be_hidden();expect(top).to_have_text('Save Changes');assert not errors,errors
    browser.close()
print('PASS: actual Chromium card modal; no initial member request/list; click/type/filter/select; Escape/outside and stale async dismissal; synchronized save progress/success/failure, edit reset, revisioned assignment, duplicate-submit guard, committed refresh failure and reopen. Mock ADO only.')
