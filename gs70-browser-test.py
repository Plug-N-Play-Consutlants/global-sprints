"""Optional Chromium acceptance harness: actual v1.0.70 Board functions/markup/CSS with isolated mocked ADO and persistence. Requires Python playwright and Chromium; no network/tenant writes."""
from pathlib import Path
import os
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parent
src=(root/'app.js').read_text()
html=BeautifulSoup((root/'index.html').read_text(),'html.parser')
def extract(a,b):
    i=src.index(a);return src[i:src.index(b,i+len(a))]
# Use production markup and CSS, isolated from SDK and live startup.
markup='<!DOCTYPE html><html><head>'+''.join(str(x) for x in html.find_all('style'))+'</head><body><main><button id="outside">Outside</button><select id="sprintPicker"><option value="s">Test</option><option value="t">Other</option></select><section class="panel"><div class="board-view-controls">'+str(html.find(id='boardMode'))+str(html.find(id='boardSort'))+str(html.find(id='gs70AssigneeControl'))+'</div><select id="lanePicker"></select><div class="lane-toolbar"></div><div id="kanbanView"><div id="board"></div></div><div id="hierarchyView"></div></section></main></body></html>'
stub=r'''
const $=id=>document.getElementById(id),contextKey='browser-test',activeWorkspaceId='w',WORKFLOW_COLUMNS=['Active'];
const all=[{id:11,type:'User Story',title:'Committed parent',assignee:'Alice',assigneeId:'A',project:'P',state:'Active'},{id:21,type:'Task',parentId:11,title:'Included task',assignee:'Bob',assigneeId:'B',project:'P',state:'Active'},{id:22,type:'Task',parentId:12,title:'Context task',assignee:'Bob',assigneeId:'B',project:'P',state:'Active'},{id:30,type:'Bug',title:'Standalone',assignee:'Unassigned',project:'P',state:'Active'}];
let assignedItems=all.slice(),items=[],ancestorItems=[{id:12,type:'User Story',title:'Context parent',contextOnly:true,assignee:'Alice',assigneeId:'A',project:'P',state:'Active'}],registry={sprints:[{id:'s',itemIds:[11,21,22,30],snapshots:[]},{id:'t',itemIds:[30]}]},fail=false,confirmOK=true,notices=[];
const currentSprint=()=>registry.sprints.find(s=>s.id===$('sprintPicker').value),activeWorkspace=()=>({}),guardSprint=async()=>true;
window.confirm=()=>confirmOK;async function persist(fn){if(fail)return false;const next=structuredClone(registry);fn(next);gs70PruneBoardExclusions(next);registry=next;return true;}
async function loadAssignedItems(){renderBoard();return {status:'complete'};}
const renderSprintHealth=()=>{},renderTimeline=()=>{},renderBrowser=()=>{},renderBacklog=()=>{},renderSuggestions=()=>{},notify=m=>notices.push(m),isPlanningContextType=()=>false,gs53IsFeature=()=>false,isRemoved=()=>false,isSprintBlocked=()=>false,compactMode=()=>false,laneFor=()=> 'Default',laneConfig=()=>null,laneNames=()=>['Default'],boardColumn=()=> 'Active',workflowColumn=()=> 'Active',nativeTerminal=()=>false,boardColumns=x=>x,verticalLanes=()=>[],horizontalLanes=()=>['Default'],gs55SizeBoardGrid=()=>{},gs53SortedCards=x=>x,updateKanbanScrollControls=()=>{},gs56TaskChecked=()=>false,gs56Ready=()=>false;
const gs53CanBoardCard=w=>!w.contextOnly; const gs56ProjectColor=()=> '#123456';
'''
js=stub+'\n'+'\n'.join([extract('function gs54IsTask','function gs56ProjectColor'),extract('function gs56PackageChildren','function gs56TaskChecked'),extract('function gs69RemoveMembership','async function toggleItem'),extract('function assignedSelection','function workItemLink'),extract('function workItemCard','async function dropOnCell'),extract('function gs59CaptureBoardScroll','async function changeState'),extract('function gs40AppendCardChildren','function gs40RenderReportDrilldown')])+"\n$('boardMode').value='kanban';renderBoard();"
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1440,'height':900});errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
    page.set_content(markup);page.add_script_tag(content="const testStorage=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>testStorage.get(k)??null,setItem:(k,v)=>testStorage.set(k,String(v)),removeItem:k=>testStorage.delete(k)}});");page.add_script_tag(content=js)
    panel=page.locator('#gs70AssigneePanel');toggle=page.locator('#gs70AssigneeToggle');search=page.locator('#gs69AssigneeSearch');card=lambda i:page.locator(f'#board [data-work-id="{i}"]')
    expect(panel).to_be_hidden();expect(toggle).to_have_attribute('aria-expanded','false');expect(card(11)).to_be_visible();expect(card(12)).to_be_visible();expect(card(30)).to_be_visible()
    toggle.click();expect(panel).to_be_visible();expect(toggle).to_have_attribute('aria-expanded','true');expect(panel.get_by_text('Bob',exact=True)).to_be_visible()
    page.locator('#outside').click();expect(panel).to_be_hidden();search.fill('bo');expect(panel).to_be_visible();expect(panel.get_by_text('Alice',exact=True)).to_have_count(0)
    panel.get_by_text('Bob',exact=True).click();expect(card(11)).to_be_visible();expect(card(12)).to_be_visible();expect(card(30)).to_have_count(0)
    page.locator('#gs70AssigneeDone').click();expect(panel).to_be_hidden();expect(toggle).to_contain_text('1 selected');expect(card(30)).to_have_count(0)
    page.evaluate('renderBoard()');expect(panel).to_be_hidden();expect(card(30)).to_have_count(0)
    toggle.click();page.locator('#gs69AssigneeClear').click();expect(card(30)).to_be_visible();search.focus();search.press('Escape');expect(panel).to_be_hidden()
    page.evaluate('fail=true');card(11).locator('.sprint-remove').click();expect(card(11)).to_be_visible();assert page.evaluate('currentSprint().itemIds.includes(11)')
    page.evaluate('fail=false;confirmOK=false');card(11).locator('.sprint-remove').click();expect(card(11)).to_be_visible()
    page.evaluate('confirmOK=true');card(11).locator('.sprint-remove').click();expect(card(11)).to_have_count(0);assert not page.evaluate('currentSprint().itemIds.includes(11) || currentSprint().itemIds.includes(21)')
    page.evaluate("ancestorItems.push({...all[0],contextOnly:true});renderBoard()");expect(card(11)).to_have_count(0)
    card(12).locator('.sprint-remove').click();expect(card(12)).to_have_count(0);assert not page.evaluate('currentSprint().itemIds.includes(22)')
    # Rehydration and delayed child arrival do not restore removed parent card; child still visible.
    page.evaluate('currentSprint().itemIds.push(21);renderBoard()');expect(card(11)).to_have_count(0);expect(card(21)).to_be_visible()
    page.evaluate("$('boardMode').value='hierarchy';renderBoard()");expect(page.locator('#hierarchyView [data-work-id="11"]')).to_have_count(0);expect(page.locator('#hierarchyView [data-work-id="21"]')).to_be_visible()
    page.evaluate("$('boardMode').value='kanban';currentSprint().itemIds.push(11);gs70PruneBoardExclusions(registry);renderBoard()");expect(card(11)).to_be_visible();expect(card(21)).to_have_count(0)
    page.evaluate("$('sprintPicker').value='t';renderBoard()");expect(panel).to_be_hidden();expect(card(11)).to_have_count(0);expect(card(30)).to_be_visible()
    card(30).locator('.sprint-remove').click();expect(card(30)).to_have_count(0);assert not page.evaluate('currentSprint().itemIds.includes(30)')
    assert not errors,errors
    browser.close()
print('PASS: actual Chromium Board markup, CSS and event handlers; collapsed on load/redraw/sprint change; click, typing, search, selection, clear, Escape/outside/Done; failed/cancelled removal; standalone/contextual membership, rehydration, hierarchy and recommit. Isolated mocked persistence, no live ADO.')
