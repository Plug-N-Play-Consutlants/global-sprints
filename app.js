import * as sdkModule from './vendor/SDK.min.js';
'use strict';
window.addEventListener('error',event=>{
 const raw=String(event.message||'');
 if(/^a{8,}$/i.test(raw.trim())){
  const evidence={source:String(event.filename||'').split('/').pop(),line:Number(event.lineno||0),column:Number(event.colno||0),stack:String(event.error?.stack||'').slice(0,300)};
  console.error('[Global Sprints] intermittent placeholder error',evidence);
  if(typeof diagnostic==='function')diagnostic('runtime.placeholder_error',evidence,'error');
 }
 if(/ResizeObserver loop (limit exceeded|completed with undelivered notifications)/i.test(String(event.message||''))){event.preventDefault();return;}const el=document.getElementById('message');if(el){el.textContent='Extension script error: '+(event.message||'Unknown error');el.className='message error';}});
window.addEventListener('unhandledrejection',event=>{const el=document.getElementById('message');if(el){el.textContent='Extension startup error: '+String(event.reason?.message||event.reason||'Unknown rejection');el.className='message error';}});
/* Organization-scoped extension data. No PAT, passwords, or browser-local sprint store. */
const $=id=>document.getElementById(id);
// PNPC Global Sprints / Product Command Azure DevOps room client.
// Browser token is passed only to the configured HTTPS Product Command endpoint.
// Product Command verifies identity and issues entitlement decisions.
// Never cache bearer tokens or license keys.
const ROOM_API='https://plugnplayconsultants.com/wp-json/pnpc-product-command/v1';
const ALLOWED=new Set(['licensed','trial_active','trial_expired','unlicensed','expired','suspended','revoked']);
const ROOM_ENFORCE_PREVIEW=true; // Client UI gate only. Product Command remains authoritative; client code is not tamper-resistant.
function normalizeRoomResponse(raw){
 if(!raw||typeof raw!=='object'||!ALLOWED.has(raw.status)||typeof raw.allowed!=='boolean')throw Error('Unexpected licensing service response.');
 if(raw.allowed!==['licensed','trial_active'].includes(raw.status))throw Error('Inconsistent licensing decision.');
 const parseDate=(value,label)=>{
  if(value===null||value===undefined||value==='')return null;
  if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))throw Error('Invalid licensing '+label+' date.');
  return value;
 };
 const startedAt=parseDate(raw.started_at,'start'),expiresAt=parseDate(raw.expires_at,'expiry');
 if(raw.status==='trial_active'&&!expiresAt)throw Error('Active trial requires a verified expiry date.');
 // Paid entitlements without an explicit expiry retain the agreed outage-tolerant policy.
 return {status:raw.status,allowed:raw.allowed,startedAt,expiresAt};
}
async function roomRequest({operation,organization,token,licenseKey,signal}){
 if(!['entitlement','trial','activate'].includes(operation))throw Error('Unsupported licensing operation.');
 if(!/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/.test(organization||''))throw Error('Invalid Azure DevOps organization name.');
 if(!token||typeof token!=='string')throw Error('Azure DevOps authentication is required.');
 if(operation==='activate'&&(!licenseKey||typeof licenseKey!=='string'))throw Error('A license key is required.');
 const body={organization};
 if(operation==='activate')body.license_key=licenseKey;
 const response=await fetch(`${ROOM_API}/ado/${operation}`,{method:'POST',mode:'cors',cache:'no-store',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body),signal});
 const payload=await response.json().catch(()=>null);
 if(!response.ok){
  const reason=typeof payload?.data?.reason==='string'&&/^[a-z0-9_]{1,80}$/.test(payload.data.reason)?payload.data.reason:null;
  const base=response.status===503?'Licensing service temporarily unavailable.':response.status===401?'Azure DevOps authentication was not accepted.':response.status===403?'Organization authorization was denied.':(payload?.message||`Licensing request failed (${response.status}).`);
  const error=new Error(reason?`${base} Diagnostic: ${reason}.`:base);
  error.status=response.status;error.code=typeof payload?.code==='string'&&/^[a-z0-9_]{1,80}$/.test(payload.code)?payload.code:null;throw error;
 }
 return normalizeRoomResponse(payload);
}

const COLLECTION='global-sprints-v1';
const ROOT='registry';
const DEFAULT_WORKSPACE_ID='default-workspace';
const MAX_ITEMS=200;
const DEFAULT_PROJECTS=['Serve It Up Safe','SIUS - Page Generator'];
const ENABLE_WORK_ITEM_WRITES=true; // Safety gate until verified in a test organization.
let sdk,context,token,storage,registry,items=[],projects=[],busy=false;
let projectVisibility=[];
let activeWorkspaceId=DEFAULT_WORKSPACE_ID;
function activeWorkspace(){return registry?.workspaces?.find(w=>w.id===activeWorkspaceId);}
function workspaceSprints(){return (registry?.sprints||[]).filter(s=>s.workspaceId===activeWorkspaceId);}
function workspaceProjectIds(){return activeWorkspace()?.projectIds||[];}
// Access is restricted until the licensing service returns a verified entitlement.
// A transient error retains only the last decision verified during this page session.
let roomStatus=null,roomBusy=false,roomCheckPending=false;
const ROOM_CACHE_PREFIX='pnpc-gs-verified-entitlement-v1:';
const ROOM_REQUEST_TIMEOUT_MS=12000;
const ROOM_RETRY_MIN_MS=60000;
const ROOM_RETRY_MAX_MS=15*60000;
let roomRetryTimer=null,roomRetryDelay=ROOM_RETRY_MIN_MS;
function roomCacheKey(){
 const host=sdk?.getHost?.();
 const id=String(host?.id||'').toLowerCase();
 const name=roomOrganization().toLowerCase();
 // The stable host GUID prevents reusing a cached decision for a renamed or unrelated organization.
 if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/.test(id)||!name)return null;
 return ROOM_CACHE_PREFIX+id+':'+name;
}
function roomStoreVerified(result){
 const key=roomCacheKey();if(!key)return;
 try{localStorage.setItem(key,JSON.stringify({schema:1,organizationId:String(sdk.getHost().id).toLowerCase(),organization:roomOrganization().toLowerCase(),decision:result,verifiedAt:new Date().toISOString()}));}
 catch(error){diagnostic('licensing.cache.write_failed',{reason:String(error?.name||'storage')},'warn');}
}
// Cached decisions are already normalized. Never parse them as raw API responses.
function normalizeCachedRoomDecision(raw){
 if(!raw||typeof raw!=='object'||!ALLOWED.has(raw.status)||typeof raw.allowed!=='boolean'||raw.allowed!==['licensed','trial_active'].includes(raw.status))throw Error('Invalid cached entitlement.');
 const date=value=>value===null||value===undefined?null:(typeof value==='string'&&Number.isFinite(Date.parse(value))?value:(()=>{throw Error('Invalid cached entitlement date.');})());
 const startedAt=date(raw.startedAt??raw.started_at),expiresAt=date(raw.expiresAt??raw.expires_at);
 if(raw.status==='trial_active'&&!expiresAt)throw Error('Verified trial expiry missing.');
 return {status:raw.status,allowed:raw.allowed,startedAt,expiresAt};
}
function roomRestoreVerified(){
 const key=roomCacheKey();if(!key)return false;
 try{
  const raw=localStorage.getItem(key);if(!raw)return false;
  const saved=JSON.parse(raw);
  if(saved.schema!==1||saved.organizationId!==String(sdk.getHost().id).toLowerCase()||saved.organization!==roomOrganization().toLowerCase())return false;
  const result=normalizeCachedRoomDecision(saved.decision);
  // Honour an explicit verified expiry (trial or paid) even when Product Command is offline.
  // No arbitrary offline TTL for an unexpired paid entitlement; preserve outage tolerance.
  if(result.expiresAt&&Date.parse(result.expiresAt)<=Date.now()){
   roomStatus={...result,status:result.status==='trial_active'?'trial_expired':'expired',allowed:false};
  }else roomStatus=result;
  diagnostic('licensing.cache.restored',{status:roomStatus.status,allowed:roomStatus.allowed});
  return true;
 }catch(error){diagnostic('licensing.cache.invalid',{reason:String(error?.name||'invalid')},'warn');return false;}
}
function roomScheduleRetry(){
 if(roomRetryTimer)return;
 roomRetryTimer=setTimeout(()=>{roomRetryTimer=null;if(!roomBusy&&token&&roomOrganization())void checkRoom('entitlement');},roomRetryDelay);
 roomRetryDelay=Math.min(roomRetryDelay*2,ROOM_RETRY_MAX_MS);
}
function roomClearRetry(){if(roomRetryTimer){clearTimeout(roomRetryTimer);roomRetryTimer=null;}roomRetryDelay=ROOM_RETRY_MIN_MS;}
function roomAccessAllowed(){
 if(!roomStatus?.allowed)return false;
 return !(roomStatus.expiresAt&&Date.parse(roomStatus.expiresAt)<=Date.now());
}
function roomReadableStatus(){
 if(!roomStatus)return 'Entitlement not checked';
 const names={licensed:'Licensed',trial_active:'Trial active',trial_expired:'Trial expired',unlicensed:'Not licensed',expired:'License expired',suspended:'License suspended',revoked:'License revoked'};
 const when=roomStatus.expiresAt?` · Ends ${new Date(roomStatus.expiresAt).toLocaleString()}`:'';
 return `${names[roomStatus.status]||roomStatus.status}${when}`;
}
function renderRoomAccess(){
 const denied=ROOM_ENFORCE_PREVIEW&&!!roomStatus&&!roomAccessAllowed();
 const pending=ROOM_ENFORCE_PREVIEW&&!roomStatus;
 const banner=$('licenseAccessNotice');if(banner){banner.classList.toggle('hidden',!denied);banner.textContent=denied?`${roomReadableStatus()}. Global Sprints work areas are unavailable until a trial or paid license is active. Existing sprint data is retained. Open Configuration to manage licensing.`:'';}
 for(const name of ['board','planning','reports','demo']){
  const panel=$('tab-'+name);if(panel){panel.inert=!!(denied||pending);panel.setAttribute('aria-disabled',String(!!(denied||pending)));}
 }
 const ctx=document.querySelector('.gs-context');if(ctx)ctx.inert=!!(denied||pending);
 for(const b of document.querySelectorAll('.gs-tab')){
  const restricted=['board','planning','reports','demo'].includes(b.dataset.tab);
  b.disabled=!!denied&&restricted;
 }
 // Access checks update the current panels' interactivity and notice only.
 // They must never navigate, change the selected tab, or alter the remembered tab.
}

function roomOrganization(){
 const host=sdk?.getHost?.();
 const name=host?.name||'';
 return /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/.test(name)?name:'';
}
function renderRoomStatus(message){
 const trialButton=$('licenseRoomTrial');
 if(trialButton){
  const trialAvailable=roomStatus?.status==='unlicensed';
  trialButton.classList.toggle('hidden',!trialAvailable);
  trialButton.setAttribute('aria-hidden',String(!trialAvailable));
 }
 const node=$('licenseRoomStatus');if(!node)return;
 node.textContent=message||(roomStatus?`Organization entitlement: ${roomReadableStatus()}.`:'Entitlement has not yet been checked.');
 renderRoomAccess();
}
async function checkRoom(operation='entitlement'){
 if(roomBusy)return;
 const organization=roomOrganization();
 if(!organization)return renderRoomStatus('Azure DevOps organization could not be identified. Licensing request not sent.');
 if(!token)return renderRoomStatus('Azure DevOps access token unavailable.');
 const key=operation==='activate'?$('licenseRoomKey')?.value.trim():undefined;
 if(operation==='activate'&&!key)return renderRoomStatus('Enter a license key to activate.');
 if(operation==='trial'&&roomStatus&&roomStatus.status!=='unlicensed')return renderRoomStatus('A trial cannot be started from the current entitlement state. '+roomReadableStatus()+'.');
 if(operation==='trial'&&!confirm('Start the 14-day organization-wide Global Sprints trial? This cannot be restarted.'))return;
 roomBusy=true;
 for(const id of ['licenseRoomCheck','licenseRoomTrial','licenseRoomActivate'])if($(id))$(id).disabled=true;
 renderRoomStatus('Contacting Product Command licensing service…');
 try{
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),ROOM_REQUEST_TIMEOUT_MS);
  let result;
  try{result=await roomRequest({operation,organization,token,licenseKey:key,signal:controller.signal});}
  finally{clearTimeout(timeout);}
  roomClearRetry();
  roomStatus=result;
  roomStoreVerified(result);
  // An explicit denial may be a short-lived administrator simulation. Recheck without blocking the UI.
  if(operation==='entitlement'&&!result.allowed)roomScheduleRetry();
  if($('licenseRoomKey'))$('licenseRoomKey').value='';
  renderRoomStatus();
  diagnostic('licensing.room.checked',{operation,status:result.status,allowed:result.allowed});
 }catch(error){
  // A transient service failure must not be confused with an unlicensed decision.
  // Retain the last verified decision, if one exists.
  renderRoomStatus(`Licensing check failed: ${error.name==='AbortError'?'Request timed out.':error.message} ${roomStatus?'Last verified status: '+roomReadableStatus()+'. Service will retry automatically.':'No verified entitlement is available. Work areas remain restricted until verification succeeds.'}`);
  if(operation==='entitlement')roomScheduleRetry();
  if(error.status===403)diagnostic('licensing.transport_denied',{operation:'license',status:403,errorCode:'licensing_transport_denied'},'error');
  else diagnostic('licensing.room.unavailable',{operation:'license',status:Number(error.status)||0,errorCode:'unknown'},'warn');
 }finally{
  roomBusy=false;
  for(const id of ['licenseRoomCheck','licenseRoomTrial','licenseRoomActivate'])if($(id))$(id).disabled=false;
 }
}
// Opportunistic recovery in addition to bounded backoff; no blocking startup request.
window.addEventListener('online',()=>{if(token&&!roomBusy)void checkRoom('entitlement');});
window.addEventListener('focus',()=>{if(token&&!roomBusy&&roomRetryTimer)void checkRoom('entitlement');});
function workspaceLabel(){const w=activeWorkspace();return w?`${w.projectIds.length} project(s) · ${workspaceSprints().length} sprint(s)`:'';}
function renderWorkspacePicker(preferred){
 const picker=$('workspacePicker');const selected=preferred||activeWorkspaceId;
 picker.replaceChildren();for(const w of registry.workspaces||[])if(!w.archived)picker.add(new Option(w.name,w.id));
 activeWorkspaceId=(registry.workspaces||[]).some(w=>w.id===selected&&!w.archived)?selected:(registry.workspaces||[]).find(w=>!w.archived)?.id||DEFAULT_WORKSPACE_ID;
 picker.value=activeWorkspaceId;$('workspaceSummary').textContent=workspaceLabel();
}
function syncWorkspaceProjects(){
 projectVisibility=workspaceProjectIds().filter(id=>projects.some(p=>p.id===id));
 savedProjectVisibility=projectForm();renderProjectSelectors();updateDirty();
}
async function migrateWorkspaces(){
 const hasWorkspace=Array.isArray(registry.workspaces)&&registry.workspaces.length&&registry.sprints.every(s=>s.workspaceId&&registry.workspaces.some(w=>w.id===s.workspaceId));
 if(hasWorkspace)return;
 const existingIds=Array.isArray(registry.includedProjectIds)?registry.includedProjectIds:projects.map(p=>p.id);
 const ok=await persist(r=>{
  r.workspaces ||= [];
  if(!r.workspaces.some(w=>w.id===DEFAULT_WORKSPACE_ID))r.workspaces.unshift({id:DEFAULT_WORKSPACE_ID,name:'Default Workspace',description:'Existing Global Sprints',projectIds:existingIds,createdAt:new Date().toISOString()});
  for(const sprint of r.sprints||[])if(!sprint.workspaceId||!r.workspaces.some(w=>w.id===sprint.workspaceId))sprint.workspaceId=DEFAULT_WORKSPACE_ID;
 },false);
 if(!ok)throw Error('Workspace migration could not be saved. Existing sprint data was not modified.');
}
async function createWorkspace(){
 if(!(await guardSprint())||!(await guardProjects()))return;
 const name=prompt('Workspace name');if(name===null)return;
 if(!name.trim()||name.trim().length>120)return notify('Enter a workspace name up to 120 characters.',true);
 const ids=[...$('workspaceProjects').selectedOptions].map(o=>o.value);
 if(!ids.length)return notify('Select at least one project in Workspace Configuration before creating a workspace.',true);
 const id=crypto.randomUUID();const ok=await persist(r=>{r.workspaces.push({id,name:name.trim(),description:'',projectIds:ids,createdAt:new Date().toISOString()});},false);
 if(ok){activeWorkspaceId=id;renderWorkspacePicker(id);syncWorkspaceProjects();renderSprintPicker('');clearWorkspaceViews();rememberContext();notify('Workspace created. Create its first sprint in Planning.');}
}
async function renameWorkspace(){const w=activeWorkspace();if(!w)return;
 const name=prompt('Rename workspace',w.name);if(name===null)return;
 if(!name.trim()||name.trim().length>120)return notify('Enter a valid workspace name.',true);
 const ok=await persist(r=>{r.workspaces.find(x=>x.id===w.id).name=name.trim();},false);
 if(ok){renderWorkspacePicker(w.id);notify('Workspace renamed.');}
}
async function archiveWorkspace(){return gs40CloseWorkspace();}

function clearWorkspaceViews(){items=[];assignedItems=[];ancestorItems=[];browserItems=[];browserSelection.clear();gs52QueueDetails.clear();nearbyResults=[];++browserSequence;++assignedLoadSequence;renderBrowser();renderBacklog();renderBoard();renderSprintHealth();}
async function switchWorkspace(){
 const destination=$('workspacePicker').value;
 $('workspacePicker').value=activeWorkspaceId;
 if(!(await guardSprint())||!(await guardProjects()))return;
 activeWorkspaceId=destination;renderWorkspacePicker(destination);syncWorkspaceProjects();
 const last=activeWorkspace()?.planningRequired?'':(readContext().workspaceSprints?.[destination]||'');
 renderSprintPicker(last);clearWorkspaceViews();rememberContext();await loadAssignedItems();notify('Workspace opened.');
}
function renderWorkspaceConfiguration(){
 const select=$('workspaceProjects');if(!select)return;
 const w=activeWorkspace();select.replaceChildren();
 for(const p of projects.slice().sort((a,b)=>a.name.localeCompare(b.name))){const o=new Option(p.name,p.id);o.selected=!!w?.projectIds.includes(p.id);select.add(o);}
 gs53RenderFeatureSettings();$('workspaceConfigurationStatus').textContent=w?`Editing ${w.name}. Select one or more participating projects.`:'Select a workspace.';
}
async function saveWorkspaceProjects(){const w=activeWorkspace();if(!w)return;
 if(!(await guardProjects()))return;
 const ids=[...$('workspaceProjects').selectedOptions].map(o=>o.value);
 if(!ids.length)return notify('A workspace must include at least one project.',true);
 const ok=await persist(r=>{r.workspaces.find(x=>x.id===w.id).projectIds=ids;},false);
 if(ok){syncWorkspaceProjects();renderWorkspacePicker(w.id);clearWorkspaceViews();rememberContext();notify('Workspace project membership saved. Existing sprint assignments were preserved.');}
}
function showArchivedWorkspaces(){const archived=(registry.workspaces||[]).filter(w=>w.archived);
 if(!archived.length)return notify('No archived workspaces.');
 const name=prompt('Restore archived workspace by entering its exact name:\n'+archived.map(w=>w.name).join('\n'));if(name===null)return;
 const match=archived.find(w=>w.name===name);if(!match)return notify('No matching archived workspace.',true);
 void persist(r=>{const selected=r.workspaces.find(w=>w.id===match.id);selected.archived=false;selected.restoredAt=new Date().toISOString();selected.planningRequired=true;},false).then(ok=>{if(ok){activeWorkspaceId=match.id;renderWorkspacePicker(match.id);syncWorkspaceProjects();renderSprintPicker('');clearWorkspaceViews();rememberContext();notify('Workspace restored. Historical records remain; create a new sprint and schedule meetings again.');}});
}

let assignedItems=[];
let assignedLoadSequence=0;
let ancestorItems=[];const workflowStates=new Map();const workflowCategories=new Map();const workflowNativeTerminal=new Map();const workflowStateDetails=new Map();
let searchTimer,searchSequence=0,nearbyResults=[];
let savedSprintForm='',savedProjectVisibility='',activeSprintId='',switchingSprint=false;
const sprintForm=()=>JSON.stringify(['sprintName','start','end','goal','status'].map(id=>$(id).value));
const projectForm=()=>JSON.stringify([...projectVisibility].sort());
const sprintDirty=()=>sprintForm()!==savedSprintForm;
const projectsDirty=()=>projectForm()!==savedProjectVisibility;
function updateDirty(){
 $('sprintDirty').textContent=sprintDirty()?'● Unsaved sprint changes':'All sprint changes saved';
 $('projectPreferencesStatus').textContent=projectsDirty()?'● Unsaved project selection':'Project selection saved';
}
function acknowledge(label){notify(label);}
function askUnsaved(kind){return new Promise(resolve=>{
 const dialog=$('unsavedDialog');$('unsavedTitle').textContent=`Unsaved ${kind} changes`;
 $('unsavedDescription').textContent=`Your ${kind} changes have not been saved. What would you like to do?`;
 dialog.classList.remove('hidden');
 const finish=answer=>{dialog.classList.add('hidden');resolve(answer);};
 $('unsavedSave').onclick=()=>finish('save');$('unsavedDiscard').onclick=()=>finish('discard');$('unsavedCancel').onclick=()=>finish('cancel');
 });}
async function guardSprint(){if(!sprintDirty())return true;const choice=await askUnsaved('sprint');if(choice==='cancel')return false;if(choice==='save')return await saveSprint();return true;}
async function guardProjects(){if(!projectsDirty())return true;const choice=await askUnsaved('project selection');if(choice==='cancel')return false;if(choice==='save')return await saveProjectPreferences();projectVisibility=JSON.parse(savedProjectVisibility);renderProjectSelectors();updateDirty();return true;}
window.addEventListener('beforeunload',e=>{if(sprintDirty()||projectsDirty()){e.preventDefault();e.returnValue='';}});

const escapeHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let lastActionTarget=null;
document.addEventListener('click',e=>{const target=e.target.closest('button,[role=button]');if(target)lastActionTarget=target;},true);
function contextualMessage(target,message,error){
 const card=target?.closest('.ceremony-record,.schedule-meetings .row,.work-item-popup,[role=dialog]');
 const field=target?.closest('.fields > div');
 const container=card||field;
 if(!container)return false;
 let status=container.querySelector(':scope > .gs-action-feedback');
 if(!status){status=document.createElement('p');status.className='gs-action-feedback';status.setAttribute('role','status');status.setAttribute('aria-live','polite');container.append(status);}
 status.textContent=message;status.classList.toggle('error',!!error);return true;
}
function notify(message,error=false){
 if(error){const targetId=String(lastActionTarget?.id||'');
  const operation=/board|lane|card/i.test(targetId)?'transition':/refresh/i.test(targetId)?'refresh':/license|room/i.test(targetId)?'license':/queue|browse|package|sprint/i.test(targetId)?'membership':'update';
  const errorCode=/concurrent|revision|precondition|\b412\b/i.test(message)?'revision_conflict':/401|authenticat|session/i.test(message)?'auth_required':/403|permission/i.test(message)?'permission_denied':/member|assigned.*sprint/i.test(message)?'membership_conflict':'unknown';
  diagnostic('ui.operation_failed',{operation,errorCode,stage:'unknown'},'error');
 }
 // System messages remain in the global notification area. Action-specific failures
 // are displayed at the initiating component, without a competing page banner.
 if(error&&contextualMessage(lastActionTarget,message,true))return;
 $('message').textContent=message;$('message').className='message'+(error?' error':'');$('message').setAttribute('role','status');$('message').setAttribute('aria-live','polite');
}
function requireSprint(){const id=$('sprintPicker').value;const s=registry.sprints.find(x=>x.id===id);if(!s)throw Error('Create or select a global sprint first.');return s;}
function organizationApiBase(){
  const web=sdk.getWebContext?.() || sdk.getPageContext?.()?.webContext || {};
  const page=sdk.getPageContext?.() || {};
  const host=sdk.getHost?.() || {};
  const candidates=[web.collection?.uri,web.collection?.url,web.host?.uri,web.host?.url,
    page.webContext?.collection?.uri,page.webContext?.collection?.url,
    page.webContext?.host?.uri,page.webContext?.host?.url,
    host.serviceHost?.uri,host.serviceHost?.url];
  const parseOrgUrl=value=>{
    if(typeof value!=='string')return null;
    try{
      const u=new URL(value);
      if(u.protocol!=='https:')return null;
      if(u.hostname==='dev.azure.com'){
        const org=u.pathname.split('/').filter(Boolean)[0];
        return org?`https://dev.azure.com/${encodeURIComponent(org)}`:null;
      }
      if(/^[a-z0-9-]+\.visualstudio\.com$/i.test(u.hostname))return u.origin;
    }catch{}
    return null;
  };
  for(const value of candidates){const result=parseOrgUrl(value);if(result)return result;}
  // In some project hub contexts Azure DevOps exposes the organization name, not a URI.
  const names=[web.collection?.name,page.webContext?.collection?.name,
    web.host?.name,page.webContext?.host?.name,host.name];
  const referrers=[document.referrer,...Array.from(window.location.ancestorOrigins||[])];
  for(const value of referrers){const result=parseOrgUrl(value);if(result)return result;}
  const name=names.find(v=>typeof v==='string'&&/^[a-z0-9][a-z0-9-]{0,99}$/i.test(v));
  if(name)return `https://dev.azure.com/${encodeURIComponent(name)}`;
  throw Error('Azure DevOps organization context is incomplete (no collection URL or name). Please report this message and the project URL.');
}
function serviceHttpError(service,status){
 const category=status===401?'Authentication required':status===403?'Permission denied':status===404?'Resource not found':status===409||status===412?'Precondition failed (possible stale work-item revision or transition rule)':status===429?'Request throttled':status>=500?'Service temporarily unavailable':'Request failed';
 const error=Error(`${service}: ${category} (HTTP ${Number(status)||0}). Check Extension Health or contact support if this persists.`);
 error.status=Number(status)||0;return error;
}
async function api(path,options={}){
 const started=Date.now(),method=String(options.method||'GET').toUpperCase();
 // WIQL and workitemsbatch use POST but only read. Safe to refresh token and retry a failed read.
 const readOnly=method==='GET'||options.readOnly===true||/\/_apis\/wit\/(workitemsbatch|wiql)(?:[/?]|$)/i.test(path);
 const isWrite=!readOnly;
 const {readOnly:ignoredReadOnly,...fetchOptions}=options;
 const request=async accessToken=>fetch(`${organizationApiBase()}${path}`,{...fetchOptions,headers:{Authorization:`Bearer ${accessToken}`,Accept:'application/json',...fetchOptions.headers}});
 if(isWrite)GS44Session.beginWrite();
 try{
  let response=await request(token);
  // ADO access tokens can expire while an extension iframe remains mounted. Only
  // GETs are retried after SDK renewal; writes are never automatically replayed.
  if(readOnly&&((response.status===401||response.status===203)||
      (response.ok&&response.status!==204&&!/\bjson\b|\+json\b/i.test(response.headers?.get('content-type')||'')))){
   diagnostic('ado.auth.read_retry',{status:response.status,method,authRetry:true},'warn');
   const fresh=await GS44Session.renewAccessToken(sdk);
   if(fresh){token=fresh;response=await request(token);}
  }
  if(!response.ok){diagnostic('ado.api_failure',{status:response.status,method,durationMs:Date.now()-started},'error');
   if(response.status===401||response.status===203)GS44Session.markAuthenticationFailure(response.status);
   throw serviceHttpError('Azure DevOps',response.status);
  }
  diagnostic(isWrite?'ado.api_write':'ado.api_read',{status:response.status,method,durationMs:Date.now()-started,readOnly});
  if(response.status===204)return null;
  const type=response.headers?.get('content-type')||'';
  if(!/\bjson\b|\+json\b/i.test(type)){
   diagnostic('ado.api_non_json',{method,status:response.status,contentType:type.slice(0,90),path:path.split('?')[0]},'error');
   if(response.status===203||/html/i.test(type))GS44Session.markAuthenticationFailure(response.status);
   throw Error('Azure DevOps returned a non-JSON response. The host session may need refreshing; unsaved card edits will be preserved.');
  }
  return response.json();
 }finally{if(isWrite)GS44Session.endWrite();}
}

// Azure DevOps identity/Graph APIs are served by vssps.dev.azure.com, NOT dev.azure.com.
// Graph descriptors and AAD originId values are not valid comment mention IDs. Only
// verified Azure DevOps storage-key GUIDs (VSIDs) can be used in mention anchors.
const MENTION_ID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mentionCache=new Map();
function normalizedMentionIdentity(entry){
 const e=entry?.identity||entry;
 if(!e||typeof e!=='object')return null;
 // A host people-picker entityId may be a directory identifier, not an ADO VSID.
 const id=[e.id,e.storageKey].map(x=>String(x||'').trim()).find(x=>MENTION_ID_RE.test(x));
 if(!id)return null;
 const name=String(e.displayName||e.providerDisplayName||e.customDisplayName||e.name||e.properties?.DisplayName?.$value||'').trim();
 if(!name)return null;
 const email=String(e.mailAddress||e.uniqueName||e.email||e.properties?.Mail?.$value||'').trim();
 return {id,name,email};
}
function knownMentionIdentities(term){
 // Every Work Item Tracking IdentityRef is resolved by ADO and carries a real
 // VSID. Work item assignees provide a reliable local fallback for team users.
 const matching=[];
 for(const group of [items,assignedItems,ancestorItems,browserItems,nearbyResults]){
  if(!Array.isArray(group))continue;
  for(const w of group){
   const candidate=normalizedMentionIdentity({id:w.assigneeId,name:w.assignee,email:w.assigneeEmail||w.assigneeIdentity});
   if(candidate)matching.push(candidate);
  }
 }
 return matching.filter(x=>(x.name+' '+x.email).toLowerCase().includes(term.toLowerCase()));
}
function identityApiBase(){
 const organization=new URL(organizationApiBase());
 const name=organization.hostname==='dev.azure.com'?organization.pathname.split('/').filter(Boolean)[0]:organization.hostname.split('.')[0];
 if(!name||!/^[a-z0-9-]+$/i.test(decodeURIComponent(name)))throw Error('Azure DevOps organization context unavailable for identity search');
 return `https://vssps.dev.azure.com/${encodeURIComponent(decodeURIComponent(name))}`;
}
async function identityApi(path,options={}){
 const method=String(options.method||'GET').toUpperCase();
 const {readOnly,...fetchOptions}=options;
 const request=accessToken=>fetch(identityApiBase()+path,{...fetchOptions,headers:{Authorization:`Bearer ${accessToken}`,Accept:'application/json',...fetchOptions.headers}});
 let response=await request(token);
 if((response.status===401||response.status===203)&&(method==='GET'||readOnly)){
  const renewed=await GS44Session.renewAccessToken(sdk);
  if(renewed){token=renewed;response=await request(token);}
 }
 if(!response.ok){if(response.status===401||response.status===203)GS44Session.markAuthenticationFailure(response.status);throw serviceHttpError('Azure DevOps identity service',response.status);}
 const type=response.headers?.get('content-type')||'';
 if(!/\bjson\b|\+json\b/i.test(type)){
  if(response.status===203||/html/i.test(type))GS44Session.markAuthenticationFailure(response.status);
  throw Error('Identity service returned a non-JSON response. Reload Global Sprints if the session has expired.');
 }
 return response.json();
}

function uniqueMentionCandidates(candidates){
 const byId=new Map();for(const entry of candidates){const item=normalizedMentionIdentity(entry);if(item&&!byId.has(item.id))byId.set(item.id,item);}return [...byId.values()];
}
async function searchMentionIdentities(term){
 const query=String(term||'').trim();if(query.length<2)return [];
 const key=query.toLowerCase(),cached=mentionCache.get(key);
 if(cached&&Date.now()-cached.at<120000)return cached.users;
 const matching=entries=>uniqueMentionCandidates(entries).filter(x=>(x.name+' '+x.email).toLowerCase().includes(key)).slice(0,15);
 const finish=users=>{if(users.length)mentionCache.set(key,{at:Date.now(),users});else mentionCache.delete(key);return users;};
 // Work item assignees are already authenticated IdentityRef records from ADO,
 // so common project team members resolve immediately even if vssps is blocked.
 const local=matching(knownMentionIdentities(query));
 if(local.length){diagnostic('ado.mentions.search',{path:'work_item_identities',resolved:local.length});return finish(local);}
 const errors=[];let hostUsers=[];
 try{
  const service=await sdk.getService('ms.vss-features.identity-service');
  if(typeof service?.searchIdentitiesAsync!=='function')throw Error('Host identity search method unavailable');
  hostUsers=await service.searchIdentitiesAsync(query,['user'],['ims','source']);
  if(!Array.isArray(hostUsers))throw Error('Unexpected host identity result');
  const found=matching(hostUsers);
  diagnostic('ado.mentions.host',{matches:hostUsers.length,resolved:found.length});
  if(found.length)return finish(found);
 }catch(e){errors.push('host: '+String(e?.message||e));}
 // Host people picker entries may have entityId but no display name. Resolve
 // those IDs using the IMS service on vssps.dev.azure.com.
 const ids=hostUsers.map(x=>x?.entityId).filter(x=>MENTION_ID_RE.test(String(x||''))).slice(0,20);
 if(ids.length){
  try{
   const result=await identityApi(`/_apis/identities?identityIds=${ids.map(encodeURIComponent).join(',')}&queryMembership=None&api-version=7.1`);
   const found=matching(Array.isArray(result?.value)?result.value:[]);
   if(found.length){diagnostic('ado.mentions.search',{path:'host_vsid_resolution',resolved:found.length});return finish(found);}
  }catch(e){errors.push('host resolution: '+String(e?.message||e));}
 }
 try{
  const result=await identityApi(`/_apis/identities?searchFilter=General&filterValue=${encodeURIComponent(query)}&queryMembership=None&api-version=7.1`);
  const found=matching(Array.isArray(result?.value)?result.value:[]);
  if(found.length){diagnostic('ado.mentions.search',{path:'ims',resolved:found.length});return finish(found);}
 }catch(e){errors.push('IMS: '+String(e?.message||e));}
 // Graph query results provide descriptors, which must be resolved to VSIDs.
 try{
  const result=await identityApi('/_apis/graph/subjectquery?api-version=7.1-preview.1',{
   method:'POST',readOnly:true,headers:{'Content-Type':'application/json'},body:JSON.stringify({query,subjectKind:['User']})});
  const users=(Array.isArray(result)?result:Array.isArray(result?.value)?result.value:[])
   .filter(x=>String(x?.subjectKind||'user').toLowerCase()==='user').slice(0,12);
  const converted=await Promise.all(users.map(async user=>{
   try{
    if(!user.descriptor)return null;
    const storageKey=await identityApi(`/_apis/graph/storagekeys/${encodeURIComponent(user.descriptor)}?api-version=7.1-preview.1`);
    return normalizedMentionIdentity({id:storageKey?.value,name:user.displayName,email:user.mailAddress||user.principalName});
   }catch(e){diagnostic('ado.mentions.graph_key_failure',{reason:String(e?.message||e)},'warn');return null;}
  }));
  const found=matching(converted.filter(Boolean));
  if(found.length){diagnostic('ado.mentions.search',{path:'graph_storage_key',resolved:found.length});return finish(found);}
 }catch(e){errors.push('Graph: '+String(e?.message||e));}
 diagnostic('ado.mentions.search_failed',{hostResultCount:hostUsers.length,reason:errors.join('; ').slice(0,400)},'warn');
 if(errors.length>=2)throw Error('Unable to resolve team identities. '+errors.join('; '));
 return [];
}
// Local UI preferences are scoped to the Azure DevOps user and organization.
let browserItems=[],browserSequence=0,contextKey='',browserBusy=false,contextHydrating=false;
const GS50_PREF_COLLECTION='global-sprints-user-preferences-v1';
let gs50RemotePreferenceId='',gs50RemotePreferenceTimer=null,gs50RemotePreferenceBusy=false,gs50PreferencePending=false;
async function gs50LoadRemoteContext(){
 if(!storage||!gs50RemotePreferenceId)return;
 try {
  const remote=await storage.getDocument(GS50_PREF_COLLECTION,gs50RemotePreferenceId);
  const local=readContext();
  if(remote?.settings && Number(remote.updatedAt||0)>Number(local.updatedAt||0)){
   localStorage.setItem(contextKey,JSON.stringify(remote.settings));
   diagnostic('ui.preferences.restored',{source:'extension_data',userScoped:true});
  }
 }catch(e){
  if(e?.status!==404&&!/404|not found/i.test(String(e?.message||'')))diagnostic('ui.preferences.restore_failed',{reason:String(e?.message||e).slice(0,120)},'warn');
 }
}
async function gs50SaveRemoteContext(){
 if(gs50RemotePreferenceBusy){gs50PreferencePending=true;return;}
 if(!storage||!gs50RemotePreferenceId)return;
 gs50RemotePreferenceBusy=true;
 try{
  const settings=readContext();
  let previous=null;
  try{previous=await storage.getDocument(GS50_PREF_COLLECTION,gs50RemotePreferenceId);}
  catch(e){if(e?.status!==404&&!/404|not found/i.test(String(e?.message||'')))throw e;}
  const doc={id:gs50RemotePreferenceId,updatedAt:settings.updatedAt||Date.now(),settings};
  if(previous?.__etag)doc.__etag=previous.__etag;
  await storage.setDocument(GS50_PREF_COLLECTION,doc);
 }catch(e){diagnostic('ui.preferences.save_failed',{reason:String(e?.message||e).slice(0,160)},'warn');}
 finally{
  gs50RemotePreferenceBusy=false;
  if(gs50PreferencePending){gs50PreferencePending=false;gs50ScheduleRemoteContext();}
 }
}
function gs50ScheduleRemoteContext(){
 if(!gs50RemotePreferenceId)return;
 clearTimeout(gs50RemotePreferenceTimer);
 gs50RemotePreferenceTimer=setTimeout(()=>void gs50SaveRemoteContext(),700);
}

function gs54IsTask(w){return /^(task|sub-task|subtask)$/i.test(String(w?.type||'').trim());}
function gs54IsStory(w){return /^(user story|product backlog item|requirement)$/i.test(String(w?.type||'').trim());}
function gs54AllowIndividualTasks(){return activeWorkspace()?.allowIndividualTaskCards===true;}
// Explicit uncommit must win over subsequently hydrated ADO context. A small
// sprint-owned ID list is sufficient; committed membership always wins on re-add.
function gs70BoardContextAllowed(w,sprint=currentSprint()){
 const id=Number(w.id);return (sprint?.itemIds||[]).some(x=>Number(x)===id)||!(sprint?.boardExcludedIds||[]).some(x=>Number(x)===id);
}
function gs70PruneBoardExclusions(reg){
 for(const sp of reg.sprints||[]){if(!Array.isArray(sp.boardExcludedIds))continue;
  const members=new Set((sp.itemIds||[]).map(Number));const remaining=[...new Set(sp.boardExcludedIds.map(Number))].filter(id=>Number.isSafeInteger(id)&&!members.has(id));
  if(remaining.length)sp.boardExcludedIds=remaining;else delete sp.boardExcludedIds;
 }
}
function gs56BoardParents(){
 const assigned=assignedSelection(),sprint=currentSprint(),parents=new Map([...ancestorItems.filter(w=>gs70BoardContextAllowed(w,sprint)),...assigned].filter(gs54IsStory).map(w=>[Number(w.id),w]));
 const members=new Set(assigned.map(w=>Number(w.id)));
 const withChildren=new Map();for(const w of assigned){if(!gs54IsTask(w))continue;const parent=parents.get(Number(w.parentId));if(parent&&Number(parent.id)!==Number(w.id)){if(!withChildren.has(Number(parent.id)))withChildren.set(Number(parent.id),[]);withChildren.get(Number(parent.id)).push(w);}}
 return {parents,members,withChildren};
}
function gs56BoardParent(w,group=gs56BoardParents()){return gs54IsTask(w)?group.parents.get(Number(w.parentId))||null:null;}
function gs54NestedParent(w){return !gs54AllowIndividualTasks()&&gs56BoardParent(w)||null;}
function gs56ProjectColor(name){let hash=2166136261;for(const char of String(name||'')){hash=Math.imul(hash^char.charCodeAt(0),16777619)>>>0;}return `hsl(${hash%360} 59% 39%)`;}
function gs56PackageChildren(parent){return gs56BoardParents().withChildren.get(Number(parent.id))||[];}
function gs56TaskChecked(id){return currentSprint()?.taskChecks?.[String(id)]===true;}
async function gs56ToggleTaskCheck(id,checked){
 const sprint=currentSprint();if(!sprint)return false;
 const ok=await saveLanes(target=>{target.taskChecks||={};if(checked)target.taskChecks[String(id)]=true;else delete target.taskChecks[String(id)];},`Updated sprint checklist for #${id}; Azure DevOps state unchanged.`);
 if(ok)renderBoard();return ok;
}
function gs56Ready(parent){const children=gs56PackageChildren(parent);return children.length>0&&children.every(k=>gs56TaskChecked(k.id)||nativeTerminal(k)||workflowColumn(k)==='Done'||workflowColumn(k)==='Closed');}
// Safe, explicit, sequential ADO execution. Never retry uncertain writes, never silently overwrite failed members.
let gs58PackageMoveActive=false;
// A previous asynchronous report observation may own the single registry writer.
// Drain that benign writer before beginning irreversible ADO state updates.
async function gs58WaitForRegistryWriter(){
 const deadline=Date.now()+6000;
 while(((typeof busy!=='undefined'&&busy)||(typeof observationInFlight!=='undefined'&&observationInFlight))&&Date.now()<deadline)await new Promise(r=>setTimeout(r,45));
 if((typeof busy!=='undefined'&&busy)||(typeof observationInFlight!=='undefined'&&observationInFlight))throw Error('Board package move blocked: a shared-registry save is still active. No Azure DevOps updates were made.');
}
async function gs56MovePackage(parent,column){
 if(gs58PackageMoveActive){notify("A grouped Board move is already in progress. Finish it before moving another package.",true);return false;}
 gs58PackageMoveActive=true;
 try{
 await gs58WaitForRegistryWriter();
 const children=gs56PackageChildren(parent),members=[parent,...children];
 const plans=[];try{
  for(const member of members){
   const state=column==='Closed'&&nativeTerminal(member)?member.state:await destinationState(member,column);
   plans.push({member,state});
  }
 }catch(error){diagnostic('board.package.preflight_failed',{parentId:parent.id,count:members.length},'warn');notify(`Package #${parent.id} not moved: ${error.message}. No ADO work items updated.`,true);return false;}
 const updated=[];
 for(const {member,state} of plans){
  if(state!==member.state&&!await updateWorkItemState(member,state)){
   diagnostic('board.package.partial_failure',{parentId:parent.id,updated:updated.length,total:members.length,failedWorkItemId:member.id},'error');
   notify(`Package #${parent.id} partially updated (${updated.length}/${members.length}). Updated: ${updated.join(', ')||'none'}. Refresh and reconcile before trying again; no writes were retried.`,true);return false;
  }
  updated.push(member.id);
 }
 // One shared-registry save for Board placement AND checklist. The destination
 // lane is authoritative even if the project's native state belongs to ADO's
 // Completed category (for example a custom state literally named "Done").
 // ADO writes have already completed; never replay them on storage failure.
 const completed=column==='Done'||column==='Closed';
 const saved=await saveLanes(target=>{
  target.doneDisplayIds||={};
  if(column==='Done')target.doneDisplayIds[parent.id]=true;
  else if(column==='Closed')target.doneDisplayIds[parent.id]=false;
  else delete target.doneDisplayIds[parent.id];
  if(completed){target.taskChecks||={};for(const kid of children)target.taskChecks[String(kid.id)]=true;}
 },`Moved Story #${parent.id} to ${column}${completed?` and checked ${children.length} Tasks`:''}.`);
 if(!saved){
  diagnostic('board.package.placement_failed',{parentId:parent.id,updated:updated.length,column,reason:(typeof gs58LastSaveFailure!=='undefined'&&gs58LastSaveFailure)||'unknown'},'error');
  notify(`All ${members.length} native ADO items updated, but Board placement and checklist could not be saved for #${parent.id}. Refresh and reconcile; do not repeat the ADO move blindly.`,true);
  return false;
 }
 diagnostic('board.package.moved',{parentId:parent.id,updated:updated.length,column});return true;
 }finally{gs58PackageMoveActive=false;if(typeof autoReportObservation==='function'&&typeof reportWork==='function')void autoReportObservation(currentSprint(),reportWork());}
}
function gs53FeatureTypes(){return activeWorkspace()?.featureCardTypes||[];}
function gs53IsFeature(w){return GS53.feature(w,gs53FeatureTypes());}
function gs53CanBoardCard(w){return !w.contextOnly&&(!isPlanningContextType(w)||gs53IsFeature(w));}
function gs53LaneKey(lane,column){return JSON.stringify([String(lane),String(column)]);}
function gs53CardIds(lane,column){return currentSprint()?.cardOrder?.[gs53LaneKey(lane,column)]||[];}
function gs53SortedCards(cards,lane,column){return GS53.sortLane(cards,$('boardSort')?.value||'id',gs53CardIds(lane,column));}
async function gs53SavePosition(itemId,lane,column,anchorId,before){
 const sprint=currentSprint();if(!sprint)return false;
 const key=gs53LaneKey(lane,column),existing=gs53CardIds(lane,column);
 const visible=[...assignedSelection(),...ancestorItems.filter(w=>gs54IsStory(w)&&gs56PackageChildren(w).length)].filter(w=>!isRemoved(w)&&laneFor(w.id)===lane&&boardColumn(w)===column&&(gs53CanBoardCard(w)||gs56PackageChildren(w).length)&&!gs54NestedParent(w));
 const ordered=GS53.sortLane(visible,$('boardSort')?.value||'id',existing).map(w=>Number(w.id));
 const ids=GS53.place(ordered,itemId,anchorId,before);
 // Do not touch ADO ranking, iteration, relations or workflow state.
 try{await refreshSharedRegistryForExecution();}catch(e){notify('Cannot save card order: '+e.message,true);return false;}
 const ok=await persist(r=>{const target=r.sprints.find(s=>s.id===sprint.id&&s.workspaceId===activeWorkspaceId);if(!target)throw Error('Sprint changed.');target.cardOrder||={};target.cardOrder[key]=ids;},false);
 if(ok){$('boardSort').value='manual';rememberContext();diagnostic('board.card_order_saved',{sprintId:sprint.id,workItemId:itemId,lane,column});renderBoard();}
 return ok;
}
function gs53RenderFeatureSettings(){
 const w=activeWorkspace(),checkbox=$('gs53AllowFeatures'),types=$('gs53FeatureTypes');if(!checkbox||!types)return;
 checkbox.checked=w?.allowFeatureCards===true;if($('gs54AllowIndividualTasks'))$('gs54AllowIndividualTasks').checked=w?.allowIndividualTaskCards===true;types.value=(w?.featureCardTypes||[]).join(', ');
 $('gs53FeatureSettingsStatus').textContent=w?'Feature card inclusion is disabled by default; existing Board memberships will not be removed.':'Select a workspace first.';
}
async function gs53SaveFeatureSettings(){
 const w=activeWorkspace();if(!w)return notify('Select a workspace first.',true);
 if(!(await guardProjects()))return;
 const allow=$('gs53AllowFeatures').checked;
 const types=[...new Set($('gs53FeatureTypes').value.split(',').map(x=>x.trim()).filter(Boolean))].filter(x=>x.toLowerCase()!=='feature');
 const ok=await persist(r=>{const target=r.workspaces.find(x=>x.id===w.id);if(!target)throw Error('Workspace changed.');target.allowFeatureCards=allow;target.featureCardTypes=types;target.allowIndividualTaskCards=$('gs54AllowIndividualTasks')?.checked===true;},false);
 if(ok){gs53RenderFeatureSettings();renderBoard();notify('Board card policy saved. Sprint membership and Azure DevOps records are unchanged.');}
}
const browserSelection=new Set();const gs52QueueDetails=new Map();let bulkBusy=false;
function gs52QueueWork(item){
 if(!item||!currentSprint())return false;
 const id=Number(item.id);if(!Number.isSafeInteger(id)||id<=0)return false;
 if((currentSprint().itemIds||[]).some(value=>Number(value)===id))return false;
 gs52QueueDetails.set(id,item);browserSelection.add(id);return true;
}
function gs52UnqueueWork(id){id=Number(id);browserSelection.delete(id);gs52QueueDetails.delete(id);}
function gs52RefreshQueue(){renderBacklog();renderBrowser();renderSuggestions();updateBulkToolbar();}

function readContext(){try{return JSON.parse(localStorage.getItem(contextKey)||'{}');}catch{return {};}}
function rememberContext(){if(!contextKey||contextHydrating)return;try{localStorage.setItem(contextKey,JSON.stringify({
 workspace:activeWorkspaceId,workspaceSprints:{...(readContext().workspaceSprints||{}),[activeWorkspaceId]:$('sprintPicker').value},sprint:$('sprintPicker').value,boardMode:$('boardMode').value,boardDensity:$('boardDensity').value,boardSort:$('boardSort').value,
 activeTab:requestedTab,project:$('project').value,browseProject:$('browseProject').value,browseMode:$('browseMode').value,updatedAt:Date.now()
}));gs50ScheduleRemoteContext();}catch(e){console.warn('Unable to save local view preferences',e);}}
function restoreContext(){
 const saved=readContext();
 for(const [id,key] of [['boardMode','boardMode'],['boardDensity','boardDensity'],['boardSort','boardSort'],['project','project'],['browseProject','browseProject'],['browseMode','browseMode']]){
  if(saved[key]&&[...$(id).options].some(o=>o.value===saved[key]))$(id).value=saved[key];
 }
 return activeWorkspace()?.planningRequired?'':workspaceSprints().some(s=>s.id===(saved.workspaceSprints?.[activeWorkspaceId]||saved.sprint))?(saved.workspaceSprints?.[activeWorkspaceId]||saved.sprint):'';
}
function populateBrowseProjects(){
 const select=$('browseProject'),old=select.value;
 select.replaceChildren(new Option('Choose a project',''));
 projects.filter(x=>projectVisibility.includes(x.id)).sort((a,b)=>a.name.localeCompare(b.name)).forEach(x=>select.add(new Option(x.name,x.name)));
 if([...select.options].some(x=>x.value===old))select.value=old;
 updateBrowseProjectLinks();
}
function updateBrowseProjectLinks(){
 const name=$('browseProject').value;
 const base=organizationApiBase();
 for(const [id,suffix] of [['browseOpenBacklog','_backlogs/backlog'],['browseOpenWorkItems','_workitems/recentlyupdated']]){
  const link=$(id);if(!link)continue;
  const valid=!!(name&&base);
  link.setAttribute('aria-disabled',String(!valid));
  if(valid)link.href=base+'/'+encodeURIComponent(name)+'/'+suffix;
  else link.removeAttribute('href');
 }
}
function browseNotice(message,error=false){$('browseStatus').textContent=message;$('browseStatus').style.color=error?'var(--pn-error,#b42318)':'';}
async function browseBacklog(){
 const project=$('browseProject').value,sequence=++browserSequence;
 if(!project){browseNotice('Choose an included project.',true);return;}
 if(browserBusy)return;
 browserBusy=true;$('browseLoad').disabled=true;browserNoticeReset();
 try{
  const escaped=project.replace(/'/g,"''");
  const wiql={query:`SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${escaped}' AND [System.State] <> 'Removed' ORDER BY [System.ChangedDate] DESC`};
  const result=await api(`/${encodeURIComponent(project)}/_apis/wit/wiql?$top=${MAX_ITEMS}&api-version=7.1`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(wiql)});
  const ids=(result.workItems||[]).slice(0,MAX_ITEMS).map(x=>x.id),found=[];
  for(let i=0;i<ids.length;i+=100){
   const result=await api('/_apis/wit/workitemsbatch?api-version=7.1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:ids.slice(i,i+100),$expand:'Relations',errorPolicy:'Omit'})});
   for(const x of result.value||[]){
    const item=normalizeItem(x);gs66RecordHierarchy(x,true);
    const parent=(x.relations||[]).find(r=>r.rel==='System.LinkTypes.Hierarchy-Reverse');
    const match=parent?.url?.match(/\/(\d+)(?:\?.*)?$/);
    item.parentId=match?Number(match[1]):null;
    found.push(item);
   }
  }
  if(sequence!==browserSequence)return;
  browserItems=await gs40EnrichBrowseParents(found,sequence);if(sequence!==browserSequence)return;renderBrowser();renderSuggestions();
  browseNotice(`Showing ${found.length} recently changed work items from ${project}${(result.workItems||[]).length>=MAX_ITEMS?' (first 200; refine using search for older items)':''}. Add and Remove save immediately.`);
 }catch(e){browseNotice('Unable to browse backlog: '+e.message,true);}
 finally{browserBusy=false;$('browseLoad').disabled=false;}
}
function browserNoticeReset(){browseNotice('Loading project backlog and parent-child relationships…');$('browseResults').replaceChildren();}
function renderBrowser(){
 const root=$('browseResults');root.replaceChildren();
 if(!browserItems.length){root.textContent='No items loaded. Select a project and choose Browse backlog.';return;}
 updateBulkToolbar();
 const sprint=currentSprint(),tree=$('browseMode').value==='hierarchy',map=new Map(browserItems.map(x=>[x.id,x]));
 const children=new Map(),roots=[];
 for(const item of browserItems){
  if(tree&&item.parentId&&item.parentId!==item.id&&map.has(item.parentId)){
   if(!children.has(item.parentId))children.set(item.parentId,[]);
   children.get(item.parentId).push(item);
  }else roots.push(item);
 }
 const makeEntry=item=>{
  const row=document.createElement('div');row.className='browse-entry';
  const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.className='browse-select';checkbox.setAttribute('aria-label',`Select work item ${item.id}`);checkbox.checked=browserSelection.has(item.id);checkbox.disabled=!sprint||bulkBusy;checkbox.onchange=()=>{if(checkbox.checked)gs52QueueWork(item);else gs52UnqueueWork(item.id);gs52RefreshQueue();};
  const title=document.createElement('span');title.className='browse-title';
  const a=document.createElement('a');a.textContent=`#${item.id}`;a.href=item.url||`${organizationApiBase()}/${encodeURIComponent(item.project)}/_workitems/edit/${item.id}`;a.target='_blank';a.rel='noopener noreferrer';
  title.append(a,document.createTextNode(` ${item.title} `));
  const meta=document.createElement('span');meta.className='muted';meta.textContent=`${item.type} · ${item.state}`;
  const btn=document.createElement('button');btn.className='secondary';
  const included=!!sprint?.itemIds.some(id=>Number(id)===Number(item.id));btn.textContent=included?'Already on sprint':browserSelection.has(item.id)?'Remove from queue':gs53IsFeature(item)?'Queue feature':gs66HierarchyState(item,browserItems)==='standalone'?'Queue item':'Queue item only';btn.disabled=!sprint||included||bulkBusy;
  btn.onclick=()=>{if(browserSelection.has(item.id))gs52UnqueueWork(item.id);else gs52QueueWork(item);gs52RefreshQueue();};
  row.append(checkbox,title,meta,btn);
  const packageControl=gs66PackageControl(item,!sprint||bulkBusy,browserItems);if(packageControl)row.append(packageControl);
  return row;
 };
 const build=(item,depth,seen)=>{
  if(seen.has(item.id)||depth>25)return document.createTextNode('');
  const next=new Set(seen);next.add(item.id);
  const kids=children.get(item.id)||[];
  if(!kids.length)return makeEntry(item);
  const details=document.createElement('details');details.open=depth<2;
  const summary=document.createElement('summary');summary.append(makeEntry(item));
  details.append(summary);
  for(const kid of kids)details.append(build(kid,depth+1,next));
  return details;
 };
 if(tree)root.classList.add('browse-tree');else root.classList.remove('browse-tree');
 for(const item of roots)root.append(tree?build(item,0,new Set()):makeEntry(item));
}

function updateBulkToolbar(){
 const bar=$('browseBulkToolbar');if(!bar)return;
 const n=browserSelection.size,s=currentSprint();
 $('browseSelectedCount').textContent=`${n} selected`;
 for(const id of ['browseBulkAdd','browseBulkRemove','browseClearSelection'])$(id).disabled=bulkBusy||!n||(id!=='browseClearSelection'&&!s);
 $('browseSelectAll').disabled=bulkBusy||!s||!browserItems.length;const queue=document.getElementById('gs-search-queue');if(queue)queue.textContent=n+' queued for sprint assignment';const allButton=document.getElementById('gs-add-queued');if(allButton)allButton.disabled=bulkBusy||!n||!s;renderQueuedList();
 bar.setAttribute('aria-busy',String(bulkBusy));
}
function renderQueuedList(){
 const host=document.getElementById('gs-queued-list');if(!host)return;host.replaceChildren();
 const all=new Map([...items,...browserItems,...nearbyResults,...assignedItems,...gs52QueueDetails.values()].map(w=>[Number(w.id),w]));
 for(const id of browserSelection){const row=document.createElement('div');row.className='row';const item=all.get(Number(id));const label=document.createElement('span');label.textContent='#'+id+(item?' · '+item.title:'');const add=document.createElement('button');add.type='button';add.textContent='Add to board';add.disabled=bulkBusy;add.onclick=()=>bulkAssign(true,[id]);const remove=document.createElement('button');remove.type='button';remove.className='secondary';remove.textContent='Remove from queue';remove.onclick=()=>{gs52UnqueueWork(id);gs52RefreshQueue();};row.append(label,add,remove);host.append(row);}
}
async function bulkAssign(add,onlyIds=null){
 if(bulkBusy||!browserSelection.size)return;
 let sprint;try{sprint=requireSprint();}catch(e){return notify(e.message,true);}
 if(!(await guardSprint()))return;
 const ids=onlyIds||[...browserSelection];bulkBusy=true;updateBulkToolbar();
 try{
  const catalog=new Map([...items,...browserItems,...nearbyResults,...assignedItems,...gs52QueueDetails.values()].map(w=>[Number(w.id),w]));
  const proposed=[];let noChildren=0,skippedNativeIterations=0;
  for(const id of ids){const item=catalog.get(Number(id));if(add&&gs53IsFeature(item)){
    const pack=await gs40FetchPackage(Number(id));
    const root=pack.items[0];
    const eligible=pack.items.filter(w=>{
     if(pack.items.length===1&&!pack.excluded&&gs53IsFeature(w)&&gs41FeatureEnabled())return isAvailableForPlanning(w);
     if(gs53IsFeature(w)||/^epic$/i.test(w.type||'')||!isAvailableForPlanning(w))return false;
     // Preserve Preview Package's explicit consent for a different native iteration.
     if(root.iterationPath&&w.iterationPath&&root.iterationPath!==w.iterationPath){skippedNativeIterations++;return false;}
     return true;
    });
    if(!eligible.length)noChildren++;
    proposed.push(...eligible.map(w=>Number(w.id)));for(const w of pack.items)catalog.set(Number(w.id),w);
   }else if(!add||!gs53IsFeature(item))proposed.push(Number(id));
  }
  const changed=[...new Set(proposed)].filter(id=>add?!sprint.itemIds.some(x=>Number(x)===id):sprint.itemIds.some(x=>Number(x)===id));
  if(noChildren&&!changed.length){notify('Feature has no eligible descendant items for automatic import. Use Preview Package to review excluded states or native iterations.',true);return;}
  if(!changed.length){if(add){for(const id of ids)gs52UnqueueWork(id);gs52RefreshQueue();}notify('All selected items already have the requested sprint membership.');return;}
  const selected=new Set(changed);
  const ok=await persist(r=>{
   const target=r.sprints.find(x=>x.id===sprint.id);
   if(!target)throw Error('Selected sprint is no longer available.');
   if(add)target.itemIds=[...new Set([...target.itemIds.map(Number),...changed])];else gs69RemoveMembership(target,changed,changed);
  });
  if(ok){for(const id of ids)gs52UnqueueWork(id);await loadAssignedItems();renderBacklog();renderSuggestions();renderBoard();notify(`${changed.length} work item(s) ${add?'added to':'removed from'} the sprint.${add&&skippedNativeIterations?' '+skippedNativeIterations+' descendant(s) in other native ADO iterations were not automatically added; use Preview Package to include them explicitly.':''}`);}
 }catch(e){notify('Unable to update selected work items: '+e.message,true);}
 finally{bulkBusy=false;renderBrowser();}
}
function initBulkControls(){
 $('browseSelectAll').onclick=()=>{for(const item of browserItems)gs52QueueWork(item);gs52RefreshQueue();};
 $('browseClearSelection').onclick=()=>{browserSelection.clear();gs52QueueDetails.clear();gs52RefreshQueue();};
 $('browseBulkAdd').onclick=()=>bulkAssign(true);const queueButton=document.getElementById('gs-add-queued');if(queueButton)queueButton.onclick=()=>bulkAssign(true);
 $('browseBulkRemove').onclick=()=>bulkAssign(false);
 updateBulkToolbar();
}
initBulkControls();
gs50BindLifecycle();
gs50BindEffort();
async function init(){const gs51StartupAt=performance.now();try{
 // Module evaluation has completed; no tab renderers run in the temporal dead zone.
 const startupNavigationGeneration=navigationGeneration;
 const startupTab=readStartupTab();
 requestedTab=startupTab||'board';
  sdk=sdkModule;diagnostic('startup.sdk_begin',{});
  await Promise.race([Promise.resolve(sdk.init({loaded:false,applyTheme:true})).then(()=>sdk.ready()),new Promise((_,reject)=>setTimeout(()=>reject(new Error('Azure DevOps extension SDK did not become ready within 15 seconds. Check the extension host and reload.')),15000))]);context=sdk.getHost();
  diagnostic('startup.sdk_ready',{success:true});
  try{await gs66HostIdentity(sdk);}catch(e){diagnostic('startup.placeholder_identity',{authRetry:true},'error');throw e;}
  diagnostic('startup.host_identity_ready',{success:true});
  const installedVersion=String(sdk.getExtensionContext()?.version||'');
  const versionLabel=$('gsHeaderVersion');
  if(versionLabel){versionLabel.textContent='v'+DIAG_VERSION;versionLabel.title='Loaded application: '+DIAG_VERSION+'; installed extension: '+(installedVersion||'unavailable');}
  if(installedVersion&&installedVersion!==DIAG_VERSION){
   diagnostic('extension.version_mismatch',{loaded:DIAG_VERSION,installed:installedVersion},'error');
   throw Error(`Extension version mismatch: loaded application ${DIAG_VERSION} but Azure DevOps reports installed version ${installedVersion}. Reload after the Marketplace update is active.`);
  }
  m365Identity();
  // ADO hub readiness must not depend on organization queries or board restoration.
  sdk.notifyLoadSucceeded();notify('Connecting to organization data…');
  // Session recovery is independent of Azure DevOps data initialization.
  void m365RestoreSession();
  token=await GS44Session.renewAccessToken(sdk);if(!token)throw Error('Azure DevOps did not provide an access token.');diagnostic('startup.token_ready',{success:true});roomRestoreVerified();renderRoomStatus();void checkRoom('entitlement');
  const service=await sdk.getService('ms.vss-features.extension-data-service');storage=GS66Storage.wrap(await service.getExtensionDataManager(sdk.getExtensionContext().id,token));
  try{registry=await storage.getDocument(COLLECTION,ROOT);}catch(e){
   if(e.status===401||e.status===203||/TF400813|not authorized|unauthorized/i.test(String(e.message||''))){
    diagnostic('startup.storage_auth_retry',{status:Number(e.status)||0,authRetry:true},'warn');
    const fresh=await GS44Session.renewAccessToken(sdk);if(!fresh)throw e;
    token=fresh;storage=GS66Storage.wrap(await service.getExtensionDataManager(sdk.getExtensionContext().id,token));
    registry=await storage.getDocument(COLLECTION,ROOT);
   }else throw e;
  }
  diagnostic('startup.storage_verified',{success:true});
  // These independent reads previously serialized startup. Keep migration after project discovery.
  contextKey='pnpc-gs-ui:'+encodeURIComponent(organizationApiBase())+':'+encodeURIComponent(sdk.getUser?.()?.id||'anonymous');
  gs50RemotePreferenceId='user-'+String(sdk.getUser?.()?.id||'anonymous').replace(/[^a-z0-9-]/gi,'-');
  const gs51ReadsAt=performance.now();
  await Promise.all([
   loadProjects().catch(error=>{diagnostic('startup.projects_unavailable',{reason:String(error?.name||'api')},'error');notify('Project list unavailable: '+error.message,true);projects=[];}),
   gs50LoadRemoteContext()
  ]);
  diagnostic('startup.independent_reads',{elapsedMs:Math.round(performance.now()-gs51ReadsAt)});
  await migrateWorkspaces();
  const savedContext=readContext();const savedWorkspace=savedContext.workspace;
  contextHydrating=true;
  try{renderWorkspacePicker(savedWorkspace);syncWorkspaceProjects();renderWorkspaceConfiguration();populateBrowseProjects();const lastSprint=restoreContext();renderSprintPicker(lastSprint);syncPlanScope();renderWorkspaceSchedules();renderDeletionAudit();renderBoard();renderHistory();gs40ReadRetro();}
  finally{contextHydrating=false;}
  // One initial application, after all declarations and workspace/sprint context are ready.
  // A deliberate user navigation during an asynchronous startup always wins.
  const selected=navigationGeneration!==startupNavigationGeneration?requestedTab:(startupTab|| (GS_VALID_TABS.includes(savedContext.activeTab)?savedContext.activeTab:'board'));
  requestedTab=selected;
  let initialTabRendered=false;
  try{showTab(selected,false);initialTabRendered=true;}
  catch(error){diagnostic('ui.tab.initial_render_failed',{tab:selected,reason:String(error?.name||'render')},'error');notify('Unable to render '+selected+': '+error.message,true);}
  // Reveal the navigation and its selected panel together; never expose the default Board first.
  startupTabReady=true;
  document.body.classList.remove('gs-initializing');
  diagnostic('startup.interactive',{elapsedMs:Math.round(performance.now()-gs51StartupAt),tab:selected});
  if(!initialTabRendered)diagnostic('ui.tab.initial_render_incomplete',{tab:selected},'error');
  rememberContext();if(initialTabRendered)notify('Connected. Restoring assigned work items…');
  // Work-item hydration is independent of the extension host load handshake.
  void loadAssignedItems().catch(e=>{diagnostic('startup.board_restore_failed',{message:String(e.message||e)},'error');notify('Board restoration failed: '+e.message,true);});
}catch(e){startupTabReady=true;document.body.classList.remove('gs-initializing');diagnostic('startup.failed',{message:String(e.message||e),elapsedMs:Math.round(performance.now()-gs51StartupAt)},'error');notify('Global Sprints initialization failed: '+e.message,true);try{sdk?.notifyLoadFailed(e.message);}catch{}}}
async function loadProjects(){
 const data=await api('/_apis/projects?stateFilter=wellFormed&$top=200&api-version=7.1');
 projects=data.value||[];
 // Persist organization-wide project inclusion without changing source projects.
 // New projects are included by default; an explicit empty list remains valid.
 const saved=registry.includedProjectIds;
 projectVisibility=Array.isArray(saved)?saved.filter(id=>projects.some(p=>p.id===id)):projects.map(p=>p.id);
 savedProjectVisibility=projectForm();renderProjectSelectors();updateDirty();
}
function renderProjectSelectors(){
 const selector=$('project'),selected=selector.value;
 selector.replaceChildren(new Option('All included projects',''));
 projects.filter(p=>projectVisibility.includes(p.id)).sort((a,b)=>a.name.localeCompare(b.name)).forEach(p=>selector.add(new Option(p.name,p.name)));
 selector.value=[...selector.options].some(o=>o.value===selected)?selected:'';
 const included=$('includedProjects'),excluded=$('excludedProjects');
 included.replaceChildren();excluded.replaceChildren();
 projects.slice().sort((a,b)=>a.name.localeCompare(b.name)).forEach(p=>{
   (projectVisibility.includes(p.id)?included:excluded).add(new Option(p.name,p.id));
 });
 populateBrowseProjects();
 renderWorkspaceConfiguration();
 $('projectCount').textContent=`${projectVisibility.length} included · ${projects.length-projectVisibility.length} excluded`;
}
function moveProjects(include){
 const from=$(include?'excludedProjects':'includedProjects');
 const ids=new Set([...from.selectedOptions].map(o=>o.value));
 if(!ids.size){notify('Select one or more projects to move.');return;}
 const next=include?[...new Set([...projectVisibility,...ids])]:projectVisibility.filter(id=>!ids.has(id));
 projectVisibility=next;
 renderProjectSelectors();
 updateDirty();notify('Project selection changed. Save to keep these changes.');
}
async function saveProjectPreferences(){
 const nextIds=[...projectVisibility];
 if(!projectsDirty()){notify('Project selection is already saved.');return true;}
 const ok=await persist(r=>{r.workspaces.find(w=>w.id===activeWorkspaceId).projectIds=nextIds;},false);
 if(ok){savedProjectVisibility=projectForm();updateDirty();renderWorkspaceConfiguration();renderWorkspacePicker(activeWorkspaceId);notify('Workspace project selection saved.');}
 return ok;
}
function renderSprintPicker(preferred){const p=$('sprintPicker');const selected=preferred||p.value;p.replaceChildren(new Option('Select a sprint',''));workspaceSprints().forEach(s=>p.add(new Option(s.name,s.id)));p.value=workspaceSprints().some(s=>s.id===selected)?selected:'';activeSprintId=p.value;renderSprintFields();if($('planScope'))syncPlanScope();rememberContext();}
function renderSprintFields(){const s=registry.sprints.find(x=>x.id===$('sprintPicker').value);$('sprintName').value=s?.name||'';$('start').value=s?.start||'';$('end').value=s?.end||'';$('goal').value=s?.goal||'';$('status').value=s?.status||'Planning';savedSprintForm=sprintForm();updateDirty();renderGuidance();renderBacklog();renderBrowser();renderBoard();renderHistory();renderCeremonies();renderWorkspaceSchedules();renderSprintHealth();renderPmAssistance();renderDeletionAudit();renderBoardDrafts();gs50RenderLifecycle();}
async function persist(change,render=true,announce=true,localFeedback=null){
 if(busy){gs58LastSaveFailure='another save in progress';if(localFeedback)localFeedback('An operation is already in progress. Please wait.',true);else notify('An operation is already in progress. Please wait.',true);return false;}
 busy=true;if(localFeedback)localFeedback('Saving changes…');else notify('Saving changes…');
 try{
  // Reject stale edits rather than silently replacing another user's registry changes.
  // The extension-data service ETag on setDocument provides the final atomic check.
  let latest;
  try{latest=await storage.getDocument(COLLECTION,ROOT);}catch(e){
   if(e.status===401||e.status===403||/TF400813|not authorized|unauthorized/i.test(String(e.message||''))){
    // Retry only the read, before any mutation. Never blindly replay setDocument.
    diagnostic('registry.save_auth_refresh',{status:e.status||0},'warn');
    const freshToken=await GS44Session.renewAccessToken(sdk);if(!freshToken)throw e;
    token=freshToken;
    const service=await sdk.getService('ms.vss-features.extension-data-service');
    storage=GS66Storage.wrap(await service.getExtensionDataManager(sdk.getExtensionContext().id,token));
    latest=await storage.getDocument(COLLECTION,ROOT);
   }else throw e;
  }
  if(latest&&registry.__etag!==latest.__etag){
   if(GS66Storage)GS66Storage.stats.conflicts++;diagnostic('storage.etag_conflict',{conflict:true},'warn');throw Error('Another team member saved changes since you loaded this page. Refresh Global Sprints to load their changes before saving yours.');
  }
  if(!latest&&registry.__etag!==undefined)throw Error('The shared registry changed or was removed. Refresh before saving.');
  const next=structuredClone(registry);await change(next);gs70PruneBoardExclusions(next);if(registry.__etag!==undefined)next.__etag=registry.__etag;
  if(JSON.stringify(next)===JSON.stringify(registry))return true;
  const saved=await storage.setDocument(COLLECTION,next);registry=saved;
 if(render)renderSprintPicker($('sprintPicker').value);
 if(announce)notify('Changes saved successfully.');return true;
 }catch(e){gs58LastSaveFailure=String(e?.message||e).slice(0,180);const message='Save failed: '+e.message+' Reload before retrying if another user changed this record.';if(localFeedback){diagnostic('ui.operation_failed',{message},'error');localFeedback(message,true);}else notify(message,true);return false;}
 finally{busy=false;if(typeof GS44Session!=='undefined')GS44Session.resumeDeferred();}
}
async function newSprint(){openNewSprintDialog();}
async function saveSprint(){
 const name=$('sprintName').value.trim(),start=$('start').value,end=$('end').value,goal=$('goal').value.trim(),status=$('status').value;
 if(!name){notify('Sprint name is required.',true);return false;}
 if(start&&end&&start>end){notify('End date must not precede start date.',true);return false;}
 const selected=$('sprintPicker').value;
 const existing=registry.sprints.find(x=>x.id===selected);
 if(existing&&!sprintDirty()){notify('Sprint is already saved. No changes needed.');return true;}
 const id=existing?.id||crypto.randomUUID();
 const ok=await persist(r=>{const target=r.sprints.find(x=>x.id===id);
 if(target)Object.assign(target,{name,start,end,goal,status});
 else r.sprints.push({id,workspaceId:activeWorkspaceId,name,start,end,goal,status,itemIds:[],snapshots:[]});
 },false);
 if(ok){renderSprintPicker(id);syncPlanScope();await loadAssignedItems();notify(`Sprint "${name}" saved successfully.`);}
 return ok;
}

// v1.0.52 Global Sprint lifecycle: explicitly separate delivery cycles from workspace archives.
function gs50IsOpenWorkItem(w){
 const category=workflowCategory(w);
 // ADO-defined categories are authoritative. A Done/Closed lane override is also completion.
 const native=String(category||'').toLowerCase(),board=boardColumn(w);
 return !isRemoved(w)&&board!=='Done'&&board!=='Closed'&&
  !['done','closed','completed','removed'].includes(native);
}
function gs50RolloverSource(){
 const target=currentSprint();
 return workspaceSprints().filter(x=>x.id!==target?.id&&
  (x.itemIds||[]).length&&(!target?.start||!x.start||x.start<=target.start))
 .sort((a,b)=>String(b.end||b.start||'').localeCompare(String(a.end||a.start||'')));
}
function gs50RenderLifecycle(){
 const selector=$('gs50SourceSprint'),status=$('gs50LifecycleStatus'),done=$('gs50CompleteSprint'),roll=$('gs51RolloverSprint'),carry=$('gs50CarryForward');
 if(!selector||!status)return;
 const selected=selector.value,sp=currentSprint();
 selector.replaceChildren(new Option('Select prior sprint',''));
 gs50RolloverSource().forEach(source=>selector.add(new Option(source.name+' · '+source.status,source.id)));
 if([...selector.options].some(o=>o.value===selected))selector.value=selected;
 else if(selector.options.length===2)selector.selectedIndex=1;
 done.disabled=!sp||/^(closed|completed|complete)$/i.test(String(sp.status||''));
 if(roll)roll.disabled=done.disabled;
 carry.disabled=!sp||!selector.value;
 status.textContent=!sp?'Select a Global Sprint to manage its delivery cycle.':
 /^(closed|completed|complete)$/i.test(String(sp.status||''))?
 'This sprint is complete. History stays available; select another sprint to continue delivery.':
 'Complete Sprint finalizes this cycle. Carry Forward adds open work to the selected sprint without removing historical membership.';
}
async function gs50ReadOpenItems(source){
 const ids=[...new Set((source.itemIds||[]).map(Number).filter(Number.isSafeInteger))];
 const result=[];
 for(let i=0;i<ids.length;i+=100){
  const batch=await api('/_apis/wit/workitemsbatch?api-version=7.1',{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({ids:ids.slice(i,i+100),errorPolicy:'Omit'})});
  result.push(...(batch.value||[]).map(normalizeItem));
 }
 if(result.length!==ids.length)throw Error(`${ids.length-result.length} source work item(s) could not be loaded. No changes were made.`);
 const types=[...new Map(result.filter(w=>w.project&&w.type).map(w=>[workflowKey(w),w])).values()];
 const metadata=await Promise.allSettled(types.map(w=>getStates(w)));
 if(metadata.some(x=>x.status==='rejected'))throw Error('Source workflow categories could not be verified. Refresh and try again.');
 return result.filter(gs50IsOpenWorkItem);
}
async function gs50CarryForward(){
 const target=currentSprint(),source=registry.sprints.find(x=>x.id===$('gs50SourceSprint')?.value);
 if(!target||!source||source.id===target.id)return notify('Select the new sprint and a distinct prior sprint.',true);
 if(!(await guardSprint()))return;
 let open;
 try{open=await gs50ReadOpenItems(source);}
 catch(e){diagnostic('sprint.carry_forward.lookup_failed',{reason:String(e.message).slice(0,160)},'error');return notify(e.message,true);}
 const available=open.filter(w=>!(target.itemIds||[]).some(id=>Number(id)===Number(w.id)));
 if(!available.length)return notify('No additional open or in-progress work to carry forward.');
 if(!confirm(`Carry ${available.length} open or in-progress item(s) from "${source.name}" to "${target.name}"? Previous sprint history and native Azure DevOps iterations remain unchanged.`))return;
 const changed=available.map(w=>Number(w.id));
 const ok=await persist(r=>{
  const destination=r.sprints.find(x=>x.id===target.id);
  if(!destination||destination.workspaceId!==source.workspaceId)throw Error('Target sprint changed.');
  destination.itemIds=[...new Set([...(destination.itemIds||[]),...changed])];
  destination.rolloverHistory||=[];
  destination.rolloverHistory.push({at:new Date().toISOString(),sourceSprintId:source.id,itemIds:changed,action:'carry-forward'});
 },false);
 if(ok){
  diagnostic('sprint.carry_forward',{source:source.id,destination:target.id,count:changed.length});
  await loadAssignedItems();gs50RenderLifecycle();renderHistory();renderSprintHealth();
  notify(`Carried forward ${changed.length} item(s). Original sprint memberships remain in history.`);
 }
}
async function gs50CompleteSprint(){
 const sp=currentSprint();if(!sp)return notify('Select a sprint.',true);
 if(/^(closed|completed|complete)$/i.test(String(sp.status||'')))return notify('This sprint is already complete.');
 if(!(await guardSprint()))return;
 // Unlike workspace closeout, this action never interacts with Outlook.
 if(!confirm(`Complete "${sp.name}"? This marks the Global Sprint complete and preserves its assignments, history, workspace and all Outlook meetings. Use Carry Forward separately to move unfinished work.`))return;
 const when=new Date().toISOString();
 const ok=await persist(r=>{
  const target=r.sprints.find(x=>x.id===sp.id);
  if(!target||target.workspaceId!==activeWorkspaceId)throw Error('Sprint changed during closeout.');
  if(/^(closed|completed|complete)$/i.test(String(target.status||'')))throw Error('Sprint already completed.');
  target.status='Closed';target.completedAt=when;
  target.lifecycleEvents||=[];target.lifecycleEvents.push({at:when,action:'complete-sprint'});
 },false);
 if(ok){
  diagnostic('sprint.completed',{sprintId:sp.id,at:when});
  renderSprintPicker(sp.id);gs50RenderLifecycle();renderVelocityBurndown();
  notify('Sprint completed. Workspace and Outlook schedules are unchanged. Select or create the next sprint; use Carry Forward for unfinished work.');
 }
}
function gs50BindLifecycle(){
 $('gs50CompleteSprint')?.addEventListener('click',()=>void gs50CompleteSprint());
 $('gs51RolloverSprint')?.addEventListener('click',()=>void gs51StartRollover());
 $('gs50CarryForward')?.addEventListener('click',()=>void gs50CarryForward());
 $('gs50SourceSprint')?.addEventListener('change',gs50RenderLifecycle);
 gs50RenderLifecycle();
}

// Sprint selection is personal UI context; sprint membership and execution are shared.
// Always reload the organization registry before switching to another member's sprint.
async function refreshSharedRegistryForExecution(){
 let latest;
 try{latest=await storage.getDocument(COLLECTION,ROOT);}
 catch(error){
  // Only refresh the extension-data manager for an explicit authorization failure.
  // Do not broaden scopes or retry a real access denial indefinitely.
  const authFailure=error?.status===401||error?.status===403||error?.status===203||/TF400813|not authorized|unauthorized/i.test(String(error?.message||''));
  if(!authFailure)throw error;
  diagnostic('sprint.switch_auth_retry',{status:error?.status||0},'warn');
  const refreshed=await GS44Session.renewAccessToken(sdk);
  if(!refreshed)throw error;
  token=refreshed;
  const service=await sdk.getService('ms.vss-features.extension-data-service');
  storage=GS66Storage.wrap(await service.getExtensionDataManager(sdk.getExtensionContext().id,token));
  latest=await storage.getDocument(COLLECTION,ROOT);
 }
 if(!latest||!Array.isArray(latest.sprints)||!Array.isArray(latest.workspaces))throw Error('Shared workspace data is unavailable. No local assignments were changed.');
 registry=latest;
 return latest;
}
async function switchSprint(){
 if(switchingSprint)return;switchingSprint=true;
 const destination=$('sprintPicker').value;
 $('sprintPicker').value=activeSprintId;
 try{if(!(await guardSprint())){notify('Sprint switch cancelled.');return;}
 await refreshSharedRegistryForExecution();
 if(destination&&!workspaceSprints().some(s=>s.id===destination))throw Error('That sprint is no longer available in this workspace. Refresh the workspace selection.');
 $('sprintPicker').value=destination;activeSprintId=destination;renderSprintFields();syncPlanScope();rememberContext();await loadAssignedItems();notify(destination?'Sprint opened with current shared assignments.':'Sprint selection cleared.');
 }catch(e){$('sprintPicker').value=activeSprintId;notify('Unable to open shared sprint: '+e.message,true);}
 finally{switchingSprint=false;}
}
async function toggleProjectManager(){
 const panel=$('projectManager'),opened=panel.classList.contains('hidden');
 if(!opened&&!(await guardProjects())){notify('Project configuration remains open.');return;}
 panel.classList.toggle('hidden',!opened);
 $('manageProjects').setAttribute('aria-expanded',String(opened));
 $('manageProjects').textContent=opened?'Hide project configuration ▴':'Configure included / excluded projects ▾';
 notify(opened?'Project configuration opened.':'Project configuration closed.');
}
async function loadItems(){try{if(!workspaceSprints().length)throw Error('Create a sprint in this workspace first.');notify('Loading work items…');const names=$('project').value?[$('project').value]:projects.filter(p=>projectVisibility.includes(p.id)).map(p=>p.name);if(!names.length)throw Error('No included projects. Open Manage projects to include at least one.');const collected=[];for(const name of names){const escaped=name.replace(/'/g,"''");const state=$('stateFilter').value==='active'?" AND [System.State] NOT IN ('Closed','Removed','Completed','Done','Resolved','Accepted','Cut','Cancelled','Canceled','Tested and Approved','Development Complete')":'';const wiql={query:`SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${escaped}'${state} ORDER BY [System.ChangedDate] DESC`};const r=await api(`/${encodeURIComponent(name)}/_apis/wit/wiql?$top=${MAX_ITEMS}&api-version=7.1`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(wiql)});const ids=(r.workItems||[]).slice(0,MAX_ITEMS).map(x=>x.id);for(let i=0;i<ids.length;i+=200){const detail=await api('/_apis/wit/workitemsbatch?api-version=7.1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:ids.slice(i,i+200),$expand:'Relations',errorPolicy:'Omit'})});collected.push(...(detail.value||[]).map(x=>{gs66RecordHierarchy(x,true);const item=normalizeItem(x);item.parentId=GS40Core.relationIds(x,'System.LinkTypes.Hierarchy-Reverse')[0]||null;return item;}));}}
// Filter after retrieval as well: inherited/custom project processes can define
// terminal states with names not covered by the WIQL fast-path exclusion.
if($('stateFilter').value==='active'){
 const sample=[...new Map(collected.filter(w=>w.project&&w.type).map(w=>[workflowKey(w),w])).values()];
 await Promise.allSettled(sample.map(w=>getStates(w)));
}
items=$('stateFilter').value==='active'?collected.filter(isAvailableForPlanning):collected;renderBacklog();renderSuggestions();renderBoard();rememberContext();notify(`Loaded ${items.length} work items across ${names.length} project(s).`);
}catch(e){notify(e.message,true);}}
// Finished/removed work is available only through an explicit All states selection.
// The queue is intentionally not filtered: a queued ticket stays visible until
// the user removes it or assigns it, even if Azure DevOps changes meanwhile.
function isAvailableForPlanning(w){
 const name=String(w.state||'').trim().toLowerCase();
 if(['removed','cut','cancelled','canceled','closed','completed','done','resolved','accepted','tested and approved','development complete'].includes(name))return false;
 const category=workflowCategory(w);
 return category!=='Done'&&category!=='Closed';
}
function searchCandidates(){
 const query=$('search').value.trim().toLowerCase();
 if(!query)return [];
 const digits=/^#?(\d+)$/.exec(query)?.[1];
 const all=new Map([...items,...browserItems,...nearbyResults].map(w=>[w.id,w]));const committed=new Set((currentSprint()?.itemIds||[]).map(Number));
 return [...all.values()].filter(w=>(!committed.has(Number(w.id))||!GS40Core.isTask(w))&&($('stateFilter').value==='all'||isAvailableForPlanning(w))).map(w=>{
  const title=w.title.toLowerCase(), id=String(w.id);
  const exact=id===digits?0:title===query?1:title.startsWith(query)?2:title.includes(query)?3:id.includes(query)?4:10;
  const distance=digits?Math.abs(w.id-Number(digits)):0;
  return {w,rank:digits?(distance<=12?(w.id>=Number(digits)?distance:distance+12):exact+30):exact};
 }).filter(x=>x.rank<30).sort((a,b)=>a.rank-b.rank||a.w.id-b.w.id).slice(0,20).map(x=>x.w);
}
function renderSuggestions(){
 const target=$('searchSuggestions'),query=$('search').value.trim();target.replaceChildren();
 if(!query){target.classList.add('hidden');$('search').setAttribute('aria-expanded','false');return;}
 const matches=searchCandidates();
 for(const w of matches){
  const b=document.createElement('button');b.type='button';b.setAttribute('role','option');
  const main=document.createElement('span');const parent=[...browserItems,...items,...assignedItems].find(x=>Number(x.id)===Number(w.parentId));main.textContent=`${parent?'↳ ':''}#${w.id} · ${w.title}${parent?' (under #'+parent.id+')':''}`;if(parent)main.style.paddingLeft='14px';
  const sub=document.createElement('span');sub.className='muted';sub.textContent=`${w.type||'Work Item'} · ${w.project} · ${w.state}`;
  b.append(main,sub);const included=(currentSprint()?.itemIds||[]).some(id=>Number(id)===Number(w.id));b.disabled=!currentSprint()||included||browserSelection.has(w.id);b.title=included?'Already on this sprint':browserSelection.has(w.id)?'Already queued':gs53IsFeature(w)?'Queue feature for existing feature import rules':'Queue this item only; descendants require explicit review';b.onclick=()=>{if(!gs52QueueWork(w))return;gs52RefreshQueue();};target.append(b);
  const packageControl=gs66PackageControl(w,!currentSprint(),[...browserItems,...items,...assignedItems]);if(packageControl)target.append(packageControl);

 }
 if(!matches.length){const hint=document.createElement('div');hint.className='hint';hint.textContent='No matches yet. Load work items or try another term.';target.append(hint);}
 target.classList.remove('hidden');$('search').setAttribute('aria-expanded','true');
}
async function lookupNearbyIds(value){
 const match=/^#?(\d{2,8})$/.exec(value.trim());if(!match){nearbyResults=[];renderSuggestions();return;}
 const n=Number(match[1]),sequence=++searchSequence;
 const ids=[];for(let id=Math.max(1,n-5);id<=n+12;id++)ids.push(id);
 try{
  const response=await api('/_apis/wit/workitemsbatch?api-version=7.1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids,$expand:'Relations',errorPolicy:'Omit'})});
  if(sequence!==searchSequence)return;
  const allowed=new Set(projects.filter(p=>projectVisibility.includes(p.id)).map(p=>p.name));
  nearbyResults=(response.value||[]).filter(x=>allowed.has(x.fields['System.TeamProject'])).map(x=>{gs66RecordHierarchy(x,true);const item=normalizeItem(x);item.parentId=GS40Core.relationIds(x,'System.LinkTypes.Hierarchy-Reverse')[0]||null;return item;});
 }catch{if(sequence!==searchSequence)return;nearbyResults=[];}
 renderSuggestions();
}
function handleSearch(){
 clearTimeout(searchTimer);searchSequence++;nearbyResults=[];renderBacklog();renderSuggestions();
 if(/^#?\d{2,8}$/.test($('search').value.trim()))searchTimer=setTimeout(()=>lookupNearbyIds($('search').value),350);
}
function renderBacklog(){
 const body=$('backlog');body.replaceChildren();const q=$('search').value.toLowerCase().replace(/^#/,'');
 const sprint=currentSprint();const candidates=items.filter(x=>($('stateFilter').value==='all'||isAvailableForPlanning(x))&&`${x.id} ${x.title} ${x.project} ${x.assignee}`.toLowerCase().includes(q));
 const ids=new Map(items.map(w=>[Number(w.id),w]));
 candidates.sort((a,b)=>{
  const ap=ids.has(Number(a.parentId))?Number(a.parentId):Number(a.id),bp=ids.has(Number(b.parentId))?Number(b.parentId):Number(b.id);
  return a.project.localeCompare(b.project)||ap-bp||(a.parentId?1:0)-(b.parentId?1:0)||a.id-b.id;
 });
 for(const w of candidates){
  const tr=document.createElement('tr');
  const title=document.createElement('td');
  const parent=ids.get(Number(w.parentId));
  if(parent){title.className='gs41-backlog-child';const marker=document.createElement('span');marker.textContent='↳ ';marker.title='Child of #'+parent.id;title.append(marker);}
  const link=document.createElement('a');link.href=w.url||`${organizationApiBase()}/${encodeURIComponent(w.project)}/_workitems/edit/${w.id}`;
  link.target='_blank';link.rel='noopener noreferrer';link.textContent='#'+w.id;
  title.append(link,document.createTextNode(' '+w.title));
  for(const content of [title,w.project,w.assignee,w.state]){const td=typeof content==='string'?document.createElement('td'):content;if(typeof content==='string')td.textContent=content;tr.append(td);}
  const actions=document.createElement('td');
  const included=!!sprint?.itemIds.some(id=>Number(id)===Number(w.id));
  const button=document.createElement('button');button.className='secondary';button.type='button';
  button.textContent=included?'Already on sprint':browserSelection.has(w.id)?'Remove from queue':gs53IsFeature(w)?'Queue feature':gs66HierarchyState(w,items)==='standalone'?'Queue item':'Queue item only';
  button.disabled=!sprint||included||bulkBusy;
  button.onclick=()=>{
   if(browserSelection.has(w.id))gs52UnqueueWork(w.id);else gs52QueueWork(w);
   gs52RefreshQueue();
  };
  actions.append(button);const packageControl=gs66PackageControl(w,!sprint||bulkBusy,items);if(packageControl)actions.append(packageControl);tr.append(actions);body.append(tr);
 }
 if(!body.children.length){const tr=document.createElement('tr');tr.innerHTML='<td colspan="5">No matching loaded work items.</td>';body.append(tr);}
 updateBulkToolbar();
}
function gs69RemoveMembership(target,ids,contextIds=[]){
 const removing=new Set(ids.map(Number));target.itemIds=(target.itemIds||[]).filter(id=>!removing.has(Number(id)));
 // Only explicitly removed parent/card IDs need a context exclusion; children
 // leave through membership. Do not store copies of work items or snapshots.
 const excluded=[...new Set([...(target.boardExcludedIds||[]).map(Number),...contextIds.map(Number)])].filter(id=>Number.isSafeInteger(id));
 if(excluded.length)target.boardExcludedIds=excluded;
 for(const id of contextIds)removing.add(Number(id));
 for(const key of ['itemLanes','blockedItems','doneDisplayIds','taskChecks'])for(const id of removing)if(target[key])delete target[key][id];
 for(const [key,list] of Object.entries(target.cardOrder||{}))if(Array.isArray(list))target.cardOrder[key]=list.filter(id=>!removing.has(Number(id)));
}
async function gs69RemoveFromBoard(w){
 const sprint=currentSprint();if(!sprint)return;
 if(!(await guardSprint())||currentSprint()?.id!==sprint.id)return;
 const group=gs56BoardParents(),cardId=Number(w.id),members=new Set((currentSprint().itemIds||[]).map(Number));
 const children=gs54IsStory(w)?(group.withChildren.get(cardId)||[]).map(k=>Number(k.id)).filter(id=>members.has(id)):[];
 const ids=[...new Set([cardId,...children])].filter(id=>members.has(id));
 if(!ids.length)return notify('This card is not assigned to this sprint.',true);
 if(children.length&&!confirm(`Remove this work package and its ${children.length} assigned Task(s) from the sprint? Azure DevOps is unchanged.`))return;
 const contextIds=gs54IsTask(w)?[]:[cardId];
 const ok=await persist(r=>{const t=r.sprints.find(x=>x.id===sprint.id);if(!t)throw Error('Sprint no longer exists');gs69RemoveMembership(t,ids,contextIds);},false);
 if(!ok||currentSprint()?.id!==sprint.id)return;
 if(ids.some(id=>(currentSprint().itemIds||[]).some(x=>Number(x)===id)))return notify('Sprint removal could not be verified. Refresh before retrying.',true);
 renderBoard();renderSprintHealth();renderTimeline();await loadAssignedItems();if(currentSprint()?.id!==sprint.id)return;renderBrowser();renderBacklog();renderSuggestions();notify(`${ids.length} work item(s) removed from the sprint.`);
}
async function toggleItem(id){id=Number(id);let s;try{s=requireSprint();}catch(e){return notify(e.message,true);}if(!(await guardSprint())||currentSprint()?.id!==s.id)return;const wasIncluded=(s.itemIds||[]).some(x=>Number(x)===id);
 if(!wasIncluded){const item=[...items,...browserItems,...nearbyResults,...assignedItems].find(w=>Number(w.id)===id);if(gs53IsFeature(item))return gs41OpenPackagePreview(id);}
 const ok=await persist(r=>{const t=r.sprints.find(x=>x.id===s.id);if(!t)throw Error('Sprint no longer exists');if(wasIncluded)gs69RemoveMembership(t,[id],[id]);else if(!t.itemIds.some(x=>Number(x)===id))t.itemIds.push(id);},false);if(ok){renderBoard();await loadAssignedItems();renderBrowser();renderBacklog();renderSuggestions();if(!wasIncluded&&/^#?\d+$/.test($('search').value.trim()))void lookupNearbyIds(String(id));notify(`Work item #${id} ${wasIncluded?'removed from':'added to'} the sprint.`);}}
async function loadAssignedItems(){
 const seq=++assignedLoadSequence;
 const s=registry?.sprints.find(x=>x.id===$('sprintPicker').value);
 const ids=[...new Set(s?.itemIds||[])];
 const priorAssigned=assignedItems,priorAncestors=ancestorItems;
 if(!ids.length){assignedItems=[];ancestorItems=[];}renderGuidance();
 if(!ids.length){renderBoard();renderSprintHealth();renderTimeline();renderPmAssistance();return {status:'complete',loaded:0};}
 notify(`Restoring ${ids.length} assigned work item(s)…`);
 try{
  const found=[];
  for(let i=0;i<ids.length;i+=200){
   const response=await api('/_apis/wit/workitemsbatch?api-version=7.1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:ids.slice(i,i+200),errorPolicy:'Omit'})});
   found.push(...(response.value||[]).map(normalizeItem));
  }
  if(seq!==assignedLoadSequence)return {status:'superseded'};
  // State metadata is needed for accurate custom-process reporting without opening a card.
  const distinct=[...new Map(found.filter(w=>w.project&&w.type).map(w=>[workflowKey(w),w])).values()];
  const metadata=await Promise.allSettled(distinct.map(w=>getStates(w)));
  if(seq!==assignedLoadSequence)return {status:'superseded'};
  metadata.forEach((result,i)=>{if(result.status==='rejected')diagnostic('ado.workflow.metadata_unavailable',{project:distinct[i].project,workItemType:distinct[i].type},'warn');});
  assignedItems=found;diagnostic('ado.items_loaded',{assigned:ids.length,loaded:found.length,unavailable:ids.length-found.length,operation:'restore_assigned'});renderGuidance();
  await enrichHierarchy(found,seq);
  if(seq!==assignedLoadSequence)return {status:'superseded'};
  renderBoard();renderSprintHealth();renderTimeline();renderPmAssistance();diagnosticCoverage();
  void autoReportObservation(s,found);
  const missing=ids.length-found.length;
  if(missing)notify(`Restored ${found.length} board item(s); ${missing} could not be retrieved.`,true);
  else notify(`Restored ${found.length} assigned board item(s).`);
  return {status:missing?'partial':'complete',loaded:found.length,missing};
 }catch(e){if(seq!==assignedLoadSequence)return {status:'superseded'};assignedItems=priorAssigned;ancestorItems=priorAncestors;notify('Unable to restore assigned board items. Previous data may be stale: '+e.message,true);renderBoard();return {status:'failed',error:e};}

}

// Parent-child relations are read from ADO, never inferred from names or local sprint structure.
// Read-only hierarchy hydration: bounded concurrency avoids one-request-at-a-time
// latency without flooding Azure DevOps. Ancestors are deduplicated per depth.
async function hierarchyMapBounded(values,worker,limit=6){
 const output=new Array(values.length);let cursor=0;
 await Promise.all(Array.from({length:Math.min(limit,values.length)},async()=>{
  while(cursor<values.length){const index=cursor++;output[index]=await worker(values[index]);}
 }));return output;
}
async function enrichHierarchy(found,sequence){
 const seen=new Map(found.map(w=>[w.id,w])),contextual=[];
 let frontier=[...found];
 for(let depth=0;depth<12&&frontier.length;depth++){
  if(sequence!==assignedLoadSequence)return;
  const parentIds=await hierarchyMapBounded(frontier,async w=>{
   try{
    const record=await api(`/_apis/wit/workitems/${w.id}?$expand=Relations&api-version=7.1`);
    gs66RecordHierarchy(record,true);
    const relation=(record.relations||[]).find(r=>r.rel==='System.LinkTypes.Hierarchy-Reverse');
    const match=relation?.url?.match(/\/(\d+)(?:\?.*)?$/);
    w.parentId=match?Number(match[1]):null;return w.parentId;
   }catch(e){console.warn('Unable to resolve parent for work item',w.id,e);return null;}
  });
  if(sequence!==assignedLoadSequence)return;
  const ids=[...new Set(parentIds.filter(id=>id&&!seen.has(id)))];
  if(!ids.length)break;
  const parents=await hierarchyMapBounded(ids,async id=>{
   try{const record=await api(`/_apis/wit/workitems/${id}?api-version=7.1`);return normalizeItem(record);}
   catch(e){console.warn('Unable to load ancestor',id,e);return null;}
  });
  if(sequence!==assignedLoadSequence)return;
  frontier=[];
  for(const w of parents){if(!w||seen.has(w.id))continue;w.contextOnly=true;seen.set(w.id,w);contextual.push(w);frontier.push(w);}
 }
 ancestorItems=contextual;
}

function normalizeItem(x){const f=x.fields||{};return {id:x.id,rev:x.rev,project:f['System.TeamProject'],title:f['System.Title']||'',state:f['System.State']||'',type:f['System.WorkItemType']||'',assignee:f['System.AssignedTo']?.displayName||'Unassigned',assigneeIdentity:f['System.AssignedTo']?.uniqueName||'',assigneeId:f['System.AssignedTo']?.id||'',assigneeEmail:f['System.AssignedTo']?.uniqueName||'',priority:f['Microsoft.VSTS.Common.Priority']??null,effort:f['Microsoft.VSTS.Scheduling.StoryPoints']??f['Microsoft.VSTS.Scheduling.Effort']??null,storyPoints:f['Microsoft.VSTS.Scheduling.StoryPoints']??null,effortField:f['Microsoft.VSTS.Scheduling.StoryPoints']!==undefined?'Microsoft.VSTS.Scheduling.StoryPoints':f['Microsoft.VSTS.Scheduling.Effort']!==undefined?'Microsoft.VSTS.Scheduling.Effort':null,startDate:String(f['Microsoft.VSTS.Scheduling.StartDate']||'').slice(0,10),targetDate:String(f['Microsoft.VSTS.Scheduling.TargetDate']||'').slice(0,10),dueDate:String(f['Microsoft.VSTS.Scheduling.DueDate']||'').slice(0,10),description:f['System.Description']||'',acceptanceCriteria:f['Microsoft.VSTS.Common.AcceptanceCriteria']??null,changedDate:f['System.ChangedDate']||'',createdDate:f['System.CreatedDate']||'',iterationPath:f['System.IterationPath']||'',remainingWork:f['Microsoft.VSTS.Scheduling.RemainingWork']??null,originalEstimate:f['Microsoft.VSTS.Scheduling.OriginalEstimate']??null,completedWork:f['Microsoft.VSTS.Scheduling.CompletedWork']??null,url:x._links?.html?.href||''};}
function currentSprint(){return registry?.sprints.find(x=>x.id===$('sprintPicker').value);}
// Planning drafts are workspace-owned snapshots of Global Sprints coordination only.
// They never write work item states or iteration paths back to Azure DevOps.
function boardDrafts(){return activeWorkspace()?.boardDrafts||[];}
function renderBoardDrafts(){
 const selector=$('boardDraftPicker');if(!selector)return;
 const previous=selector.value;selector.replaceChildren(new Option('Choose saved draft',''));
 boardDrafts().forEach(d=>selector.add(new Option(`${d.name} · ${new Date(d.savedAt).toLocaleDateString()} · ${d.itemIds.length} items`,d.id)));
 selector.value=boardDrafts().some(d=>d.id===previous)?previous:'';
 $('boardDraftCount').textContent=`${boardDrafts().length}/10 workspace drafts`;
}
async function saveBoardDraft(){
 const sp=currentSprint(),w=activeWorkspace();if(!sp||!w)return notify('Select a sprint first.',true);
 const drafts=boardDrafts();if(drafts.length>=10)return notify('This workspace already has 10 drafts. Delete a draft to save another.',true);
 const name=prompt('Name this planning draft:',`${sp.name} · Draft ${drafts.length+1}`)?.trim();if(!name)return;
 const now=new Date().toISOString(),draft={id:crypto.randomUUID(),name:name.slice(0,120),savedAt:now,sourceSprintId:sp.id,itemIds:[...(sp.itemIds||[])],...(sp.boardExcludedIds?.length?{boardExcludedIds:[...sp.boardExcludedIds]}:{}),itemLanes:structuredClone(sp.itemLanes||{}),blockedItems:structuredClone(sp.blockedItems||{}),customLanes:structuredClone(sp.customLanes||[]),laneMappings:structuredClone(sp.laneMappings||{})};
 const ok=await persist(r=>{const target=r.workspaces.find(x=>x.id===w.id);target.boardDrafts||=[];if(target.boardDrafts.length>=10)throw Error('Draft limit reached.');target.boardDrafts.push(draft);},false);
 if(ok){renderBoardDrafts();$('boardDraftPicker').value=draft.id;try{const stored=await storage.getDocument(COLLECTION,ROOT);if(!stored.workspaces?.find(x=>x.id===w.id)?.boardDrafts?.some(x=>x.id===draft.id))throw Error('Draft was not found in saved registry.');registry=stored;renderBoardDrafts();$('boardDraftPicker').value=draft.id;notify('Planning draft saved and verified. Azure DevOps work items were not changed.');}catch(e){notify('Draft save could not be verified: '+e.message,true);}}
}
async function resetSprintBoard(){
 const sp=currentSprint();if(!sp)return notify('Select a sprint first.',true);
 if(!confirm(`Reset the board for "${sp.name}"?\n\nThis removes ${sp.itemIds?.length||0} sprint assignments, blocked flags and card lane overrides. Azure DevOps work items and their workflow states remain unchanged.\n\nSave a planning draft first if you want to revisit this arrangement.`))return;
 const ok=await persist(r=>{const target=r.sprints.find(x=>x.id===sp.id);target.itemIds=[];target.itemLanes={};target.blockedItems={};delete target.boardExcludedIds;},false);
 if(ok){assignedItems=[];renderSprintFields();renderBoardDrafts();notify('Sprint board reset. Host-project work items were not changed.');}
}
async function restoreBoardDraft(){
 const sp=currentSprint(),d=boardDrafts().find(x=>x.id===$('boardDraftPicker').value);if(!sp||!d)return notify('Select a sprint and a draft.',true);
 if(!confirm(`Restore "${d.name}" into "${sp.name}"?\n\nThis replaces the sprint's ${sp.itemIds?.length||0} current assignments with ${d.itemIds.length} saved assignments and restores card lanes and blockers. Azure DevOps workflow states remain unchanged.`))return;
 const ok=await persist(r=>{const t=r.sprints.find(x=>x.id===sp.id);t.itemIds=[...d.itemIds];if(d.boardExcludedIds?.length)t.boardExcludedIds=[...d.boardExcludedIds];else delete t.boardExcludedIds;t.itemLanes=structuredClone(d.itemLanes||{});t.blockedItems=structuredClone(d.blockedItems||{});t.customLanes=structuredClone(d.customLanes||[]);t.laneMappings=structuredClone(d.laneMappings||{});},false);
 if(ok){await loadAssignedItems();renderSprintFields();renderBoardDrafts();notify('Planning draft restored. No Azure DevOps states changed.');}
}
// Draft deletion must be confirmed against the organization-scoped persisted registry.
// Do not report success solely because setDocument returned without throwing.
async function deleteBoardDraft(){
 const selectedId=$('boardDraftPicker').value;
 const w=activeWorkspace(),d=boardDrafts().find(x=>x.id===selectedId);
 if(!d||!w)return notify('Choose a draft to delete.',true);
 const workspaceId=w.id;
 if(!confirm(`Delete planning draft "${d.name}"? This does not change any sprint.`))return;
 const ok=await persist(r=>{
  const target=r.workspaces?.find(x=>x.id===workspaceId);
  if(!target)throw Error('The workspace no longer exists.');
  const before=target.boardDrafts||[];
  if(!before.some(x=>x.id===selectedId))throw Error('The selected draft no longer exists. Refresh the page.');
  target.boardDrafts=before.filter(x=>x.id!==selectedId);
  if(target.boardDrafts.length!==before.length-1)throw Error('Draft deletion did not remove exactly one record.');
 },false);
 if(!ok)return;
 // Successful setDocument updates the local registry. Refresh the picker immediately.
 renderBoardDrafts();
 $('boardDraftPicker').value='';
 try{
  // Fetch the authoritative stored record instead of relying on the in-memory array.
  const persisted=await storage.getDocument(COLLECTION,ROOT);
  const storedWorkspace=persisted?.workspaces?.find(x=>x.id===workspaceId);
  if(!storedWorkspace)throw Error('Workspace not found in saved registry.');
  registry=persisted;
  if((storedWorkspace.boardDrafts||[]).some(x=>x.id===selectedId)){
   renderBoardDrafts();
   notify('The draft is still present in saved organization data. Deletion could not be confirmed; refresh and retry.',true);
   return;
  }
  // Rebuild the actual options immediately, without waiting for a page refresh.
  renderBoardDrafts();
  $('boardDraftPicker').value='';
  $('boardDraftCount').textContent=`${(storedWorkspace.boardDrafts||[]).length}/10 workspace drafts`;
  notify(`Planning draft "${d.name}" deleted and verified in saved organization data.`);
 }catch(e){
  notify('Draft deletion could not be verified against saved organization data: '+e.message+'. Refresh to check its status.',true);
 }
}

const LANE_PRESETS={'Backlog / Planned':'To Do','Ready to Start':'To Do','Active Work':'In Progress','Blocked':'In Progress','Waiting on Client':'In Progress','Review / Testing':'In Progress','Completed':'Done','Closed / Archived':'Closed'};
const LANE_CATEGORIES=['To Do','In Progress','Done','Closed'];
let diagnosticEvents=[];const DIAG_KEY='pnpc-global-sprints-diagnostics-v2';
const DIAG_LIMIT=600;
const DIAG_VERSION='1.0.71';
let diagnosticSessionId='';
// Production diagnostic payloads are deliberately numeric/boolean or finite enums.
// Free-form strings (including messages and exception text) must never be exported.
const DIAGNOSTIC_SAFE_FIELDS=new Set(['status','method','durationMs','assigned','unavailable','loaded','missing','count','checkCount','failed','warnings','version','projectCount','itemCount','snapshotCount','success','connected','enabled','state','errorCode','operation','attempt','retryable','conflict','recordCount','itemId','otherSprintCount','currentRevision','expectedRevision','readOnly','changed','deferred','stage','authRetry']);
const DIAGNOSTIC_ENUMS={method:new Set(['GET','POST','PUT','PATCH','DELETE']),state:new Set(['connected','disconnected','pending','active','inactive','expired','unknown']),errorCode:new Set(['storage_unavailable','registry_conflict','graph_failed','graph_uncertain','validation_failed','revision_conflict','auth_required','permission_denied','licensing_transport_denied','refresh_failed','membership_conflict','unknown']),stage:new Set(['ado_write','board_persistence','render','reporting','unknown']),operation:new Set(['load','save','create','update','cancel','reconcile','delete','render','restore','refresh','transition','license','membership','comment'])};
function safeDiagnosticDetails(details){
 const out={};
 for(const [key,value] of Object.entries(details||{})){
  if(!DIAGNOSTIC_SAFE_FIELDS.has(key))continue;
  if(typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value)))out[key]=value;
  else if(typeof value==='string'&&DIAGNOSTIC_ENUMS[key]?.has(value))out[key]=value;
  else if(key==='version'&&typeof value==='string'&&/^\d+\.\d+\.\d+$/.test(value))out[key]=value;
 }
 return out;
}
// Revalidate historical browser records before displaying or exporting them.
// Older releases permitted arbitrary free text in diagnostic details.
function sanitizedDiagnosticEvent(raw){
 if(!raw||typeof raw!=='object')return null;
 const kind=typeof raw.kind==='string'&&/^[a-z][a-z0-9._-]{0,89}$/.test(raw.kind)?raw.kind:'legacy.event';
 const severity=['info','warn','error'].includes(raw.severity)?raw.severity:'info';
 const at=typeof raw.at==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(raw.at)&&!Number.isNaN(Date.parse(raw.at))?new Date(raw.at).toISOString():null;
 return {at,kind,severity,details:safeDiagnosticDetails(raw.details)};
}
function diagnostic(kind,details={},severity='info'){
 const event={at:new Date().toISOString(),session:diagnosticSessionId,kind:/^[a-z][a-z0-9._-]{0,89}$/.test(String(kind))?String(kind):'app.event',severity:['info','warn','error'].includes(severity)?severity:'info',details:safeDiagnosticDetails(details)};
 diagnosticEvents.push(event);diagnosticEvents=diagnosticEvents.slice(-DIAG_LIMIT);
 try{localStorage.setItem(DIAG_KEY,JSON.stringify(diagnosticEvents));}catch(_){}renderDiagnostics();
}
function diagnosticAcceptance(){
 const events=diagnosticEvents.filter(e=>e.session===diagnosticSessionId);
 const kinds=new Set(events.map(e=>e.kind));
 const coverage=events.filter(e=>e.kind==='reports.coverage').at(-1)?.details||{};
 const has=(kind)=>kinds.has(kind);
 const checks=[
  {name:'ADO assigned-item loading',status:has('ado.items_loaded')?'observed':'not tested'},
  {name:'Full sprint coverage',status:coverage.assigned!==undefined?(coverage.unavailable===0?'pass':'needs attention'):'not tested'},
  {name:'Live state write',status:has('ado.state_update.success')?'observed':has('ado.state_update.failure')?'failed':'not tested'},
  {name:'Live date write',status:has('ado.timeline_update_success')?'observed':has('ado.timeline_update_failure')?'failed':'not tested'},
  {name:'Inbound ADO refresh',status:has('ado.refresh.failed')?'failed':has('ado.refresh.completed')?'observed':'not tested'},
  {name:'Automatic observation',status:has('reports.observation.failed')?'failed':has('reports.observation.saved')?'observed':has('reports.observation.already_recorded')?'previously captured':'not tested'},
  {name:'Demo edit/recalculation',status:has('demo.ticket.saved')?'observed':'not tested'},
  {name:'Demo scenario load',status:has('demo.scenario.loaded')?'observed':'not tested'}
 ];
 return {checks,counts:{events:events.length,warnings:events.filter(e=>e.severity==='warn').length,errors:events.filter(e=>e.severity==='error').length},coverage};
}
function diagnosticCoverage(){
 const s=currentSprint();if(!s)return;
 const ids=new Set(s.itemIds||[]),loaded=new Set(assignedItems.map(x=>x.id));
 const executable=assignedItems.filter(x=>!['Epic','Feature'].includes(x.type));
 const counts={assigned:ids.size,loaded:loaded.size,unavailable:[...ids].filter(id=>!loaded.has(id)).length,executable:executable.length,planningContext:assignedItems.length-executable.length,closed:executable.filter(x=>String(x.state).toLowerCase()==='closed').length,done:executable.filter(x=>String(x.state).toLowerCase()==='done').length,unscheduled:executable.filter(x=>!x.startDate&&!x.targetDate&&!x.dueDate).length};
 diagnostic('reports.coverage',counts,counts.unavailable?'warn':'info');
}
function renderDiagnostics(){
 const node=$('diagnosticStatus');if(node)node.textContent=`${diagnosticEvents.length} events (max ${DIAG_LIMIT}) · SDK ${sdk?'ready':'unavailable'} · Storage ${storage?'connected':'unavailable'} · ADO ${token?'authenticated':'unavailable'}`;
 const summary=$('diagnosticAcceptance');if(summary){const a=diagnosticAcceptance();summary.textContent='Current session · '+a.counts.events+' events · '+a.counts.warnings+' warnings · '+a.counts.errors+' errors\n'+a.checks.map(c=>c.status.toUpperCase()+' · '+c.name).join('\n');}
 const storageSummary=$('gs66StorageSummary');if(storageSummary)storageSummary.textContent=GS66Storage?JSON.stringify(GS66Storage.stats,null,2):'Storage initialization pending.';
 const view=$('diagnosticRecent');if(view)view.textContent=diagnosticEvents.slice(-20).reverse().map(sanitizedDiagnosticEvent).filter(Boolean).map(e=>`${e.at||'Unknown time'}  ${e.severity.toUpperCase()}  ${e.kind}  ${JSON.stringify(e.details)}`).join('\n')||'No events captured yet.';
}
function downloadDiagnostics(){
 diagnosticCoverage();diagnostic('diagnostics.export',{eventCount:diagnosticEvents.length});
 const payload={schema:'pnpc.diagnostics.v4',product:'global-sprints',version:DIAG_VERSION,generatedAt:new Date().toISOString(),capabilities:{sdk:!!sdk,extensionStorage:!!storage,workItemApi:!!token},storage:GS66Storage?structuredClone(GS66Storage.stats):null,events:diagnosticEvents.map(sanitizedDiagnosticEvent).filter(Boolean)};
 const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=`global-sprints-support-diagnostics-${DIAG_VERSION}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function clearDiagnostics(){diagnosticEvents=[];try{localStorage.removeItem(DIAG_KEY);}catch(_){}diagnostic('diagnostics.cleared');}
function startDiagnosticSession(){diagnosticSessionId='session-'+Date.now().toString(36);diagnostic('diagnostics.session_started',{version:DIAG_VERSION});diagnosticCoverage();}

// One-click, read-only live trace plus isolated synthetic assertions. No mutation API calls.
let auditLastRun=null,auditRunning=false;

// v0.7.0: consistent action help. Native titles work on hover and accessible labels on focus.
function installActionHelp(){
 const help={
  wizardReset:'Discard the unsaved proposal and reset its form. Saved schedules and Outlook meetings stay intact.',
  wizardNext:'Continue to the next meeting proposal step. Nothing is saved yet.',wizardBack:'Return to the previous proposal step.',
  previewCeremonies:'Rebuild the unsaved meeting proposal from your current selections.',
  confirmCeremonies:'Save approved meetings as internal records. This does not send Outlook invitations.',
  capture:'Save a dated baseline of sprint commitments for future scope and progress comparisons.',
  reportRefresh:'Read current source work items from Azure DevOps and update reports.',
  reportObserve:'Save a dated progress observation. Burndown needs observations on different days.',
  reportExport:'Download the currently displayed report data as CSV.',
  resetSprintBoard:'Remove all assignments from this global sprint, not source work items or their states.',
  saveBoardDraft:'Save a recoverable copy of the current global sprint board.',
  restoreBoardDraft:'Restore a previously saved global sprint board draft.',
  auditRunButton:'Check extension health using read-only Azure DevOps checks and isolated synthetic calculations.',
  auditExportButton:'Export the most recent health check with evidence and coverage limitations.'
 };
 for(const button of document.querySelectorAll('button')){
  if(button.title||button.classList.contains('hidden'))continue;
  const label=(button.textContent||'').trim().replace(/\s+/g,' ');
  const explanation=help[button.id]|| (label?`${label}. This action applies to the current section; review any confirmation before changes are saved.`:'');
  if(explanation)button.title=explanation;
 }
}

function auditCheck(results,id,status,observed,expected='',detail=''){
 results.push({id,status,expected,observed,detail});
 diagnostic('audit.check',{checkId:id,status,detail:detail.slice(0,90)},status==='FAIL'?'error':status==='WARNING'?'warn':'info');
}
function auditRender(){
 const status=$('auditRunStatus'),output=$('auditRunResults');if(!status||!output)return;
 if(auditRunning){status.textContent='Diagnostic running. Read-only checks may take a few seconds.';return;}
 if(!auditLastRun){status.textContent='Not run yet. Live checks are read-only; synthetic checks are isolated.';output.textContent='';return;}
 const counts={};for(const c of auditLastRun.checks)counts[c.status]=(counts[c.status]||0)+1;
 const health=(counts.FAIL||0)?'ACTION REQUIRED':(counts.WARNING||0)?'REVIEW NEEDED':'CHECKS HEALTHY';
 status.textContent=`${health} · Completed ${auditLastRun.finishedAt} · ${auditLastRun.checks.length} checks · ${counts.PASS||0} PASS · ${counts.FAIL||0} FAIL · ${counts.WARNING||0} WARNING · ${counts.NOT_TESTED||0} NOT TESTED`;
 output.textContent=auditLastRun.checks.map(c=>`${c.status} · ${c.id}\n  Expected: ${c.expected||'N/A'}\n  Observed: ${c.observed}${c.detail?'\n  Note: '+c.detail:''}`).join('\n\n');
}

// Outlook-familiar meeting time picker: readable 12-hour options, canonical HH:mm values.
function populateMeetingTimePicker(input,selected='09:30'){
 // Native time input supports any minute; datalist provides quick quarter-hour choices.
 const value=String(selected||'09:30');
 input.value=/^([01]\d|2[0-3]):[0-5]\d$/.test(value)?value:'09:30';
}
function initializeMeetingTimePickers(){
 for(const id of ['planTime','ceremonyTime']){
  const input=$(id);if(input)populateMeetingTimePicker(input,input.value||'09:30');
 }
}

async function runAutomatedAudit(){
 installActionHelp();
 if(auditRunning)return;
 auditRunning=true;const button=$('auditRunButton');if(button)button.disabled=true;auditRender();
 const checks=[],startedAt=new Date().toISOString();diagnostic('audit.run.started',{version:DIAG_VERSION});
 try{
  auditCheck(checks,'extension.capabilities',sdk&&storage&&token?'PASS':'WARNING',`SDK ${!!sdk}, storage ${!!storage}, ADO token ${!!token}`,'All capabilities available');
  const tooltipTargets=[...document.querySelectorAll('#tab-board button,#tab-planning button,#tab-reports button,#tab-gantt button')].filter(b=>!b.classList.contains('hidden')); // Audit inactive tabs too; tab panels are intentionally hidden until selected.
  const missingTooltips=tooltipTargets.filter(b=>!b.title&&!b.getAttribute('aria-label')&&!b.getAttribute('aria-describedby'));
  auditCheck(checks,'ui.action_help',!tooltipTargets.length?'NOT TESTED':missingTooltips.length?'WARNING':'PASS',`${tooltipTargets.length} controls checked; ${missingTooltips.length} missing explanations`,'Visible Board, Planning and Reports buttons have accessible help','Read-only DOM inspection; does not prove tooltip positioning or clarity.');
  const wizardControls=['wizardReset','wizardResetStatus','wizardStepHelp','workspaceSchedules','ceremonyPreview'];
  auditCheck(checks,'ui.meeting_setup_guidance',wizardControls.every(id=>!!$(id))?'PASS':'FAIL',`${wizardControls.filter(id=>!!$(id)).length}/${wizardControls.length} required guidance and proposal elements present`,'Proposal clearing and saved schedules have distinct guidance','Does not execute destructive or persisted operations.');
  const scheduleRecords=(activeScheduleWorkspace()?.meetingSchedules||[]);
  auditCheck(checks,'live.schedule_record_integrity',!scheduleRecords.length?'NOT TESTED':scheduleRecords.every(sc=>Array.isArray(sc.meetings))?'PASS':'WARNING',`${scheduleRecords.length} saved workspace schedules; ${scheduleRecords.filter(sc=>!Array.isArray(sc.meetings)).length} invalid meeting arrays`,'Saved schedules retain a meeting list','Read-only; no Outlook changes.');
  const historyReady=!!$('historyToggle')&&!!$('historyPanel')&&!!$('history');auditCheck(checks,'ui.history_record',historyReady?'PASS':'FAIL',historyReady?'Capture history controls present':'History Record controls missing','History Record access and detail container exist','Does not exercise export or persistence.');const demoReady=!!document.querySelector('[data-tab=demo]')&&!!$('tab-demo')&&!!$('demoWorkspace');auditCheck(checks,'ui.demo_entry',demoReady?'PASS':'FAIL',demoReady?'Demo tab and isolated workspace present':'Demo entry incomplete','Dedicated demo entry points exist','Does not execute synthetic scenarios.');const baselineHelp=$('commitmentHelp');auditCheck(checks,'ui.baseline_explanation',baselineHelp?.textContent.toLowerCase().includes('commitment')?'PASS':'WARNING',baselineHelp?'Read-only commitment record explanation present':'No baseline explanation found','Explain why commitment snapshots differ from current sprint summary');

  const s=currentSprint();
  if(!s){auditCheck(checks,'live.sprint_selection','NOT_TESTED','No selected sprint','A selected sprint');}
  else{
   const ids=[...new Set((s.itemIds||[]).map(Number))].filter(Number.isFinite);
   const local=new Map([...items,...assignedItems].map(w=>[Number(w.id),w]));
   const missing=ids.filter(id=>!local.has(id));
   auditCheck(checks,'live.assignment_coverage',missing.length?'WARNING':'PASS',`${ids.length} assigned, ${missing.length} not locally loaded`,'Every assigned item loaded','Read-only; no automatic refresh or changes');
   const loaded=ids.map(id=>local.get(id)).filter(Boolean);
   const uniqueProjects=new Set(loaded.map(w=>w.project));
   auditCheck(checks,'live.project_coverage',loaded.length?'PASS':'NOT_TESTED',`${uniqueProjects.size} source projects, ${loaded.length} loaded items`,'Work items retain source project metadata');
   const bad=loaded.filter(w=>!w.id||!w.project||!w.type||!w.state);
   auditCheck(checks,'live.item_integrity',bad.length?'WARNING':'PASS',`${bad.length} incomplete records among ${loaded.length}`,'ID, project, type and state on every item');
   const snapshots=s.snapshots||[];
   const invalid=snapshots.filter(x=>!x.at||!Array.isArray(x.items));
   auditCheck(checks,'live.snapshot_structure',invalid.length?'WARNING':'PASS',`${snapshots.length} snapshots, ${invalid.length} malformed`,'Timestamp and item array in every observation');
   const uniqueDays=new Set(snapshots.map(x=>String(x.at||'').slice(0,10)).filter(Boolean));
   auditCheck(checks,'live.burndown_history',uniqueDays.size>=2?'PASS':'NOT_TESTED',`${uniqueDays.size} distinct observation days`,'At least two dated observations','Cannot manufacture historical observations');
   const activeIds=new Set(ids);
   auditCheck(checks,'live.assignment_duplicates',ids.length===(s.itemIds||[]).length?'PASS':'WARNING',`${(s.itemIds||[]).length-ids.length} duplicate sprint assignments`,'No duplicate IDs');
   // State metadata is retrieved through GET only, using source project and work-item type.
   if(token&&loaded.length){
    const samples=[...new Map(loaded.map(w=>[workflowKey(w),w])).values()].slice(0,12);
    for(const w of samples){
     const key=workflowKey(w);
     try{
      const metadata=await api(`/${encodeURIComponent(w.project)}/_apis/wit/workitemtypes/${encodeURIComponent(w.type)}/states?api-version=7.1`);
      const states=metadata.value||[];
      const present=states.some(x=>x.name===w.state);
      const unmapped=states.filter(x=>!['proposed','inprogress','resolved','completed','removed'].includes(String(x.category||'').toLowerCase())&&!WORKFLOW_MAP[String(x.name||'').toLowerCase()]);
      auditCheck(checks,'live.workflow.'+checks.length,present?'PASS':'WARNING',`${w.project} / ${w.type}: ${states.length} states; current state ${present?'recognized':'not recognized'}; ${unmapped.length} unmapped`,'Source state appears in its work-item-type metadata');
      if(unmapped.length)auditCheck(checks,'live.workflow_unmapped.'+checks.length,'WARNING',`${unmapped.length} unmapped states for ${w.type}`,'Every state can be classified safely','Names intentionally excluded from diagnostic export');
     }catch(e){auditCheck(checks,'live.workflow.'+checks.length,'WARNING',`Metadata GET failed (${String(e.message||e).slice(0,110)})`,'Readable workflow state metadata');}
    }
    auditCheck(checks,'live.process_ancestry','NOT_TESTED','Work-item-type state metadata is not proof of Agile/Scrum ancestry','Agile/Scrum or inherited process verified','Requires authoritative project/process ancestry mapping');
    // Read-only parent-link verification for loaded tickets. No mutation or hierarchy inference.
    try{
     const relationshipIds=loaded.map(w=>Number(w.id)).filter(Number.isFinite);
     const relationshipRecords=[];
     for(let offset=0;offset<relationshipIds.length;offset+=100){
      const batch=relationshipIds.slice(offset,offset+100);
      const response=await api(`/_apis/wit/workitems?ids=${batch.join(',')}&$expand=relations&api-version=7.1`);
      relationshipRecords.push(...(response.value||[]));
     }
     const byId=new Map(relationshipRecords.map(w=>[Number(w.id),w]));
     const absent=relationshipIds.filter(id=>!byId.has(id));
     const parents=relationshipRecords.filter(w=>(w.relations||[]).some(r=>r.rel==='System.LinkTypes.Hierarchy-Reverse'));
     const invalid=relationshipRecords.filter(w=>(w.relations||[]).filter(r=>r.rel==='System.LinkTypes.Hierarchy-Reverse').length>1);
     auditCheck(checks,'live.parent_relationships',absent.length||invalid.length?'WARNING':'PASS',`${relationshipRecords.length} source records; ${parents.length} parent-linked; ${absent.length} missing; ${invalid.length} multiple-parent anomalies`,'Source parent links readable; no work item has multiple parents','Read-only snapshot. Does not prove links remain unchanged after future edits.');
    }catch(e){auditCheck(checks,'live.parent_relationships','WARNING',`Relationship GET failed: ${String(e.message||e).slice(0,120)}`,'Source parent links readable');}
   }else auditCheck(checks,'live.workflow_metadata','NOT_TESTED','No authenticated loaded work items','At least one source work item');
   try{
    const selected=loaded.slice(0,100),fresh=[];
    for(let offset=0;offset<selected.length;offset+=100){const batch=selected.slice(offset,offset+100);if(!batch.length)continue;const response=await api(`/_apis/wit/workitems?ids=${batch.map(w=>w.id).join(',')}&fields=System.Id,System.State,System.Rev&api-version=7.1`);fresh.push(...(response.value||[]));}
    const freshById=new Map(fresh.map(w=>[Number(w.id),w]));
    const mismatches=selected.filter(w=>freshById.has(Number(w.id))&&freshById.get(Number(w.id)).fields?.['System.State']!==w.state);
    const absent=selected.filter(w=>!freshById.has(Number(w.id)));
    auditCheck(checks,'live.source_freshness',absent.length?'WARNING':mismatches.length?'WARNING':'PASS',`${selected.length} compared; ${mismatches.length} state differences; ${absent.length} unavailable`,'Local state matches a fresh read-only ADO GET','Differences indicate refresh is needed; no production tickets modified.');
   }catch(e){auditCheck(checks,'live.source_freshness','WARNING',String(e.message||e).slice(0,120),'Fresh source work-item read');}
   auditCheck(checks,'live.inbound_roundtrip','NOT_TESTED','No external source mutation performed','External change reflected after refresh','Read-only freshness comparison does not prove a full mutation-and-refresh roundtrip');
  }
  // Pure synthetic tests: do not switch Demo Mode or save to browser/organization storage.
  const sample=demoSeed('risk');const active=sample.work.filter(w=>w.inSprint&&w.type!=='Feature');
  const before=active.filter(w=>w.state==='Closed').length;
  const candidate=active.find(w=>w.state==='New'||w.state==='Active');
  if(candidate){candidate.state='Closed';const after=active.filter(w=>w.state==='Closed').length;
   auditCheck(checks,'synthetic.state_recalculation',after===before+1?'PASS':'FAIL',`${before} -> ${after} closed`,'Exactly one additional Closed item');
  }else auditCheck(checks,'synthetic.state_recalculation','FAIL','No open candidate','At least one open sample');
  const block=sample.work.find(w=>w.inSprint&&!['Closed','Done'].includes(w.state));
  if(block){block.blocked=false;const beforeBlocked=sample.work.filter(w=>w.inSprint&&w.blocked).length;block.blocked=true;const afterBlocked=sample.work.filter(w=>w.inSprint&&w.blocked).length;
   auditCheck(checks,'synthetic.blocker_recalculation',afterBlocked===beforeBlocked+1?'PASS':'FAIL',`${beforeBlocked} -> ${afterBlocked} blocked`,'One additional blocker');
  }
  const excluded=sample.work.find(w=>w.inSprint);if(excluded){const beforeCount=sample.work.filter(w=>w.inSprint).length;excluded.inSprint=false;const afterCount=sample.work.filter(w=>w.inSprint).length;
   auditCheck(checks,'synthetic.membership_recalculation',afterCount===beforeCount-1?'PASS':'FAIL',`${beforeCount} -> ${afterCount} included`,'One fewer sprint member');}
  auditCheck(checks,'synthetic.history',sample.observations.length>=2?'PASS':'FAIL',`${sample.observations.length} dated observations`,'At least two synthetic observations');
  auditCheck(checks,'outlook.delivery','NOT_TESTED','No Graph write or invitation issued','Actual attendee invitation delivery','Read-only runner cannot validate external email delivery');
 }catch(e){auditCheck(checks,'audit.unexpected_error','FAIL',String(e.message||e).slice(0,180),'Audit completes without uncaught error');}
 finally{auditLastRun={schema:'pnpc.audit.v1',version:DIAG_VERSION,startedAt,finishedAt:new Date().toISOString(),mode:'read-only-live-and-isolated-synthetic',checks};auditRunning=false;if(button)button.disabled=false;diagnostic('audit.run.completed',{checkCount:checks.length,failed:checks.filter(x=>x.status==='FAIL').length,warnings:checks.filter(x=>x.status==='WARNING').length});auditRender();}
}
function exportAutomatedAudit(){if(!auditLastRun)return notify('Run the automated diagnostic first.',true);
 const url=URL.createObjectURL(new Blob([JSON.stringify(auditLastRun,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`global-sprints-automated-audit-${DIAG_VERSION}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

// Resolve lane membership from the current sprint; default is never a workflow mutation.
function laneFor(id){return currentSprint()?.itemLanes?.[id] || 'Default';}
function isSprintBlocked(id){return !!currentSprint()?.blockedItems?.[id];}
async function setSprintBlocked(id,blocked){
 const sprintId=currentSprint()?.id;if(!sprintId)return false;
 const ok=await persist(r=>{const sprint=r.sprints.find(x=>x.id===sprintId);if(!sprint)throw Error('Sprint no longer exists.');sprint.blockedItems ||= {};if(blocked)sprint.blockedItems[id]={since:new Date().toISOString()};else delete sprint.blockedItems[id];},false);
 if(ok){diagnostic('sprint-blocker-changed',{sprintId,workItemId:id,blocked});renderBoard();renderPmAssistance();notify(`#${id} ${blocked?'marked blocked':'unblocked'} in this global sprint.`);}
 return ok;
}
// Persist lane edits through the existing organization-scoped storage mechanism.
let gs58LastSaveFailure="";
async function saveLanes(change,message){
 gs58LastSaveFailure="";
 const id=currentSprint()?.id;
 if(!id){notify('Select a sprint before changing lanes.',true);return false;}
 // Refresh only the shared registry, not the board's current selection or scroll position.
 // This prevents a colleague's unrelated save from blocking a normal execution move.
 try{await refreshSharedRegistryForExecution();}
 catch(e){gs58LastSaveFailure='registry refresh: '+String(e.message||e).slice(0,180);diagnostic('board.registry_write_failure',{stage:'refresh',reason:gs58LastSaveFailure},'error');notify('Cannot update shared swimlane: '+e.message,true);return false;}
 if(!registry.sprints.some(s=>s.id===id&&s.workspaceId===activeWorkspaceId)){
  notify('This sprint is no longer available in the selected workspace.',true);return false;
 }
 const ok=await persist(r=>{
  const sprint=r.sprints.find(s=>s.id===id);
  if(!sprint)throw new Error('Sprint no longer exists.');
  sprint.customLanes ||= [];
  sprint.laneMappings ||= {};
  sprint.itemLanes ||= {};
  change(sprint);
 },false);
 if(!ok){gs58LastSaveFailure=gs58LastSaveFailure||'shared registry rejected save';diagnostic('board.registry_write_failure',{stage:'persist',reason:gs58LastSaveFailure},'error');}
 if(ok){notify(message||'Swimlanes saved.');renderBoard();}
 return ok;
}

function laneConfig(name){return currentSprint()?.laneMappings?.[name]||null;}
let laneEditing=null;
function addLane(){if(!currentSprint()){notify('Select a sprint before adding a lane.',true);return;}openLaneEditor();}
function closeLaneDialog(){$('laneDialog').classList.add('hidden');laneEditing=null;}
function openLaneEditor(name=null){
 laneEditing=name;$('laneDialog').classList.remove('hidden');$('laneEditor').classList.remove('hidden');$('laneMappingList').classList.add('hidden');
 $('laneDialogTitle').textContent=name?`Edit mapping: ${name}`:'Add swimlane';$('laneSave').textContent=name?'Save mapping':'Create swimlane';
 const purpose=$('lanePurpose');purpose.replaceChildren();for(const n of [...Object.keys(LANE_PRESETS),'Custom'])purpose.add(new Option(n,n));
 const existing=name?laneConfig(name):null;purpose.value=existing?.purpose|| (name?'Custom':'Backlog / Planned');
 $('laneCustomName').value=name||'';$('laneCustomNameWrap').classList.toggle('hidden',!!name||purpose.value!=='Custom');
 $('laneOrientation').value=existing?.orientation||'horizontal';$('laneCategory').value=existing?.category||LANE_PRESETS[purpose.value]||'In Progress';$('laneOverrideAccept').checked=false;
 purpose.disabled=!!name;refreshLaneOverride();
}
function refreshLaneOverride(){const purpose=$('lanePurpose').value;const standard=LANE_PRESETS[purpose];if(!laneEditing)$('laneCustomNameWrap').classList.toggle('hidden',purpose!=='Custom');
 const overridden=!!standard&&$('laneCategory').value!==standard;$('laneOverrideWrap').classList.toggle('hidden',!overridden);
 $('laneOverrideNote').textContent=overridden?`Nonstandard mapping: ${purpose} normally maps to ${standard}. This affects Global Sprints only, not Azure DevOps states.`:'Mapping affects Global Sprints organization only; Azure DevOps workflow states are unchanged.';
}
function openLaneMappingList(){
 $('laneDialog').classList.remove('hidden');$('laneEditor').classList.add('hidden');$('laneMappingList').classList.remove('hidden');$('laneDialogTitle').textContent='Custom swimlane mappings';
 const list=$('laneMappingList');list.replaceChildren();const lanes=currentSprint()?.customLanes||[];
 if(!lanes.length){const p=document.createElement('p');p.textContent='No custom swimlanes yet.';list.append(p);}
 for(const name of lanes){const row=document.createElement('div');row.className='row';row.style.margin='10px 0';const text=document.createElement('span');text.textContent=`${name} — ${laneOrientation(name)} — ${laneConfig(name)?.category||'Unmapped'}`;const btn=document.createElement('button');btn.textContent='Edit mapping';btn.onclick=()=>openLaneEditor(name);row.append(text,btn);list.append(row);}
 const close=document.createElement('button');close.className='secondary';close.textContent='Close';close.onclick=closeLaneDialog;list.append(close);
}
async function commitLaneEditor(){
 const purpose=$('lanePurpose').value,category=$('laneCategory').value,standard=LANE_PRESETS[purpose],override=!!standard&&category!==standard;
 if(override&&!$('laneOverrideAccept').checked)return notify('Accept the nonstandard mapping before saving.',true);
 const name=laneEditing|| (purpose==='Custom'?$('laneCustomName').value.trim():purpose);
 if(!name)return notify('Enter a swimlane name.',true);
 if(!laneEditing&&laneNames().some(n=>n.toLowerCase()===name.toLowerCase()))return notify('That swimlane already exists.',true);
 const config={purpose,category,orientation:$('laneOrientation').value,override,acknowledgedAt:override?new Date().toISOString():null};
 const old=laneEditing;const ok=await saveLanes(s=>{if(!old)s.customLanes.push(name);s.laneMappings[name]=config;},old?`Mapping saved for ${name}.`:`Swimlane "${name}" added.`);
 if(ok){diagnostic(old?'swimlane.mapping':'swimlane.created',{name,...config});closeLaneDialog();$('lanePicker').value=name;renderBoard();$('lanePicker').value=name;}
}
function laneOrientation(name){return laneConfig(name)?.orientation==='vertical'?'vertical':'horizontal';}
function horizontalLanes(){return laneNames().filter(n=>laneOrientation(n)==='horizontal');}
function verticalLanes(){return laneNames().filter(n=>laneOrientation(n)==='vertical');}
function laneNames(){const s=currentSprint();return [...new Set(['Default','Expedite',...(s?.customLanes||[])])];}
function boardColumns(base){
 const vertical=verticalLanes();const ordered=[...base];
 for(const name of vertical){const config=laneConfig(name)||{};const position=Number.isInteger(config.position)?config.position:Math.max(0,ordered.indexOf(config.category)+1);
 ordered.splice(Math.max(0,Math.min(position,ordered.length)),0,name);
 }
 return ordered;
}
async function reorderNamedLane(name,direction){
 const sprint=currentSprint();if(!sprint?.customLanes?.includes(name))return;
 const vertical=laneOrientation(name)==='vertical';
 if(vertical){
  const base=[...WORKFLOW_COLUMNS];if(assignedSelection().some(w=>workflowColumn(w)==='Other'))base.push('Other');
  const order=boardColumns(base),index=order.indexOf(name),next=index+direction;
  if(next<0||next>=order.length)return;
  [order[index],order[next]]=[order[next],order[index]];
  const ok=await saveLanes(target=>{for(const [i,n] of order.entries())if(target.customLanes.includes(n)&&target.laneMappings[n]?.orientation==='vertical')target.laneMappings[n].position=i;},'Column position saved.');
  if(ok)diagnostic('swimlane.reordered',{lane:name,direction,orientation:'vertical'});return;
 }
 const same=sprint.customLanes.filter(n=>laneOrientation(n)==='horizontal'),i=same.indexOf(name),neighbor=same[i+direction];
 if(!neighbor)return;
 const ok=await saveLanes(target=>{const a=target.customLanes.indexOf(name),b=target.customLanes.indexOf(neighbor);[target.customLanes[a],target.customLanes[b]]=[target.customLanes[b],target.customLanes[a]];},'Swimlane order saved.');
 if(ok)diagnostic('swimlane.reordered',{lane:name,direction,orientation:'horizontal'});
}
let selectedLane=null;
function attachLaneActions(label,name,orientation){
 label.classList.add('selectable-lane');label.tabIndex=0;label.setAttribute('role','button');label.setAttribute('aria-label','Select lane '+name);
 const bar=document.createElement('div');bar.className='lane-inline-actions';bar.hidden=selectedLane!==name;
 label.classList.toggle('selected-lane',selectedLane===name);
 const select=()=>{selectedLane=selectedLane===name?null:name;renderBoard();};
 label.addEventListener('click',e=>{if(!e.target.closest('button'))select();});
 label.addEventListener('keydown',e=>{if(e.target===label&&(e.key==='Enter'||e.key===' ')){e.preventDefault();select();}});
 const horizontal=orientation==='horizontal';const same=(currentSprint()?.customLanes||[]).filter(n=>laneOrientation(n)==='horizontal');const i=same.indexOf(name);
 const base=[...WORKFLOW_COLUMNS];if(assignedSelection().some(w=>workflowColumn(w)==='Other'))base.push('Other');const columns=boardColumns(base);const vi=columns.indexOf(name);
 for(const [caption,dir] of [[horizontal?'↑':'←',-1],[horizontal?'↓':'→',1]]){
  const b=document.createElement('button');b.type='button';b.className='lane-mini';b.textContent=caption;b.title='Move '+name;
  b.disabled=horizontal?(dir<0?i===0:i===same.length-1):(dir<0?vi===0:vi===columns.length-1);
  b.onclick=e=>{e.stopPropagation();void reorderNamedLane(name,dir);};bar.append(b);
 }
 const edit=document.createElement('button');edit.type='button';edit.className='lane-mini';edit.textContent='⚙';edit.title='Configure '+name;edit.onclick=e=>{e.stopPropagation();openLaneEditor(name);};bar.append(edit);
 const remove=document.createElement('button');remove.type='button';remove.className='lane-mini';remove.textContent='×';remove.title='Remove '+name;remove.onclick=e=>{e.stopPropagation();void removeNamedLane(name);};bar.append(remove);label.append(bar);
}
async function renameLane(){const old=$('lanePicker').value;if(!old||old==='Default'||old==='Expedite')return notify('Only custom swimlanes can be renamed.',true);const value=prompt('Rename swimlane:',old)?.trim();if(!value||value===old)return;if(laneNames().some(n=>n.toLowerCase()===value.toLowerCase()))return notify('That swimlane already exists.',true);await saveLanes(s=>{s.customLanes=s.customLanes.map(n=>n===old?value:n);if(s.laneMappings?.[old]){s.laneMappings[value]=s.laneMappings[old];delete s.laneMappings[old];}for(const [id,n] of Object.entries(s.itemLanes))if(n===old)s.itemLanes[id]=value;},`Swimlane renamed to "${value}".`);diagnostic("swimlane.renamed",{from:old,to:value});}
async function removeNamedLane(old){if(!currentSprint()?.customLanes?.includes(old))return;if(!confirm(`Remove lane "${old}"? Its cards will move to Default.`))return;const ok=await saveLanes(s=>{s.customLanes=s.customLanes.filter(n=>n!==old);delete s.laneMappings[old];for(const [id,n] of Object.entries(s.itemLanes))if(n===old)s.itemLanes[id]='Default';},`Lane "${old}" removed; its cards moved to Default.`);if(ok)diagnostic('swimlane.removed',{name:old});}
function removeLane(){const lanes=currentSprint()?.customLanes||[];if(!lanes.length)return notify('No custom lanes to remove.');$('laneDialog').classList.remove('hidden');$('laneEditor').classList.add('hidden');$('laneMappingList').classList.remove('hidden');$('laneDialogTitle').textContent='Remove custom lane';const list=$('laneMappingList');list.replaceChildren();for(const name of lanes){const b=document.createElement('button');b.type='button';b.textContent='Remove '+name;b.className='secondary';b.onclick=async()=>{await removeNamedLane(name);closeLaneDialog();};list.append(b);}const close=document.createElement('button');close.textContent='Cancel';close.onclick=closeLaneDialog;list.append(close);}
async function moveLaneItem(id,lane){await saveLanes(s=>{s.itemLanes[id]=lane;},`Work item #${id} moved to ${lane}.`);}
// Workflow metadata is scoped by project AND work-item type. Never mutate a global
// state-name map from an individual project's inherited/custom process.
function workflowKey(w){return `${w.project}::${w.type}`;}
// Azure DevOps state CATEGORIES (not project process labels) are authoritative.
// Project name + work-item type isolates inherited processes and custom subtypes.
function nativeStateCategory(category){
 const key=String(category||'').replace(/[\s_-]/g,'').toLowerCase();
 return ({proposed:'To Do',inprogress:'In Progress',resolved:'Done',completed:'Closed',removed:'Removed'})[key]||null;
}
function workflowCategory(w,state=w.state){
 const name=String(state||'').trim().toLowerCase();
 const scoped=workflowCategories.get(workflowKey(w));
 return scoped?.get(name)||WORKFLOW_MAP[name]||'Other';
}
function nativeTerminal(w,state=w.state){
 const name=String(state||'').trim().toLowerCase();
 const details=workflowStateDetails.get(workflowKey(w))?.get(name);
 if(details?.category)return details.category==='Closed';
 return workflowNativeTerminal.get(workflowKey(w))?.has(name)||false;
}
async function getStates(w,refresh=false){
 const key=workflowKey(w);
 if(!refresh&&workflowStates.has(key))return workflowStates.get(key);
 const result=await api(`/${encodeURIComponent(w.project)}/_apis/wit/workitemtypes/${encodeURIComponent(w.type)}/states?api-version=7.1`);
 const entries=Array.isArray(result.value)?result.value:[];
 if(!entries.length)throw Error(`Azure DevOps returned no states for ${w.project} / ${w.type}.`);
 const states=[],mapping=new Map(),details=new Map(),terminal=new Set();
 for(const [order,entry] of entries.entries()){
  const label=String(entry.name||'').trim(),name=label.toLowerCase();
  if(!name)continue;
  const category=nativeStateCategory(entry.category??entry.stateCategory);
  // A state called Done in the ADO Completed category represents work ready
  // for the Global Sprints Done column, not acceptance into Completed.
  // Never override an explicit category for Resolved, Complete, Closed, etc.
  const display=category==='Closed'&&name==='done'?'Done':(category||WORKFLOW_MAP[name]||'Other');
  states.push(label);mapping.set(name,display);
  details.set(name,{name:label,category,order});
  if(category==='Closed'||(!category&&['done','complete','completed','closed','accepted','finished'].includes(name)))terminal.add(name);
 }
 if(!states.length)throw Error(`Azure DevOps returned no named states for ${w.project} / ${w.type}.`);
 workflowCategories.set(key,mapping);
 workflowStateDetails.set(key,details);
 workflowNativeTerminal.set(key,terminal);
 workflowStates.set(key,states);
 diagnostic('ado.workflow.states_loaded',{project:w.project,workItemType:w.type,stateCount:states.length,terminalCount:terminal.size,refresh,hasCompletedCategory:[...details.values()].some(d=>d.category==='Closed')});
 return states;
}
function assignedSelection(){
  const sprint=registry?.sprints.find(x=>x.id===$('sprintPicker').value);
  const available=new Map([...items,...assignedItems].map(w=>[Number(w.id),w]));
  return [...new Set((sprint?.itemIds||[]).map(Number))].map(id=>available.get(id)).filter(Boolean);
}
function workItemLink(w){
  const link=document.createElement('a');link.textContent=`#${w.id} · ${w.title}`;
  // Prefer the canonical organization route; API work items may omit _links.html.
  link.href=w.url||`${organizationApiBase()}/${encodeURIComponent(w.project)}/_workitems/edit/${w.id}`;
  link.target='_blank';link.rel='noopener noreferrer';return link;
}
const WORKFLOW_COLUMNS=['To Do','In Progress','Done','Closed'];
const WORKFLOW_MAP={
 'to do':'To Do','new':'To Do','proposed':'To Do','approved':'To Do',
 'in progress':'In Progress','active':'In Progress','committed':'In Progress','doing':'In Progress',
 'done':'Done','resolved':'Done','complete':'Closed','completed':'Closed','finished':'Closed','development complete':'Done',
 'closed':'Closed','accepted':'Closed','tested and approved':'Closed'
};
function isRemoved(w){return ['removed','cut','cancelled','canceled'].includes((w.state||'').toLowerCase());}
function workflowColumn(w){return workflowCategory(w);}
// Presentation-only exception: an ADO Closed item may be displayed in Done.
// Never rewrite the underlying terminal ADO state or report it as awaiting validation.
function boardColumn(w){
 const native=workflowColumn(w);
 const override=currentSprint()?.doneDisplayIds?.[w.id];
 // A Board-only Done placement is independent from native ADO workflow state.
 if(override===true)return 'Done';
 if(override===false&&native==='Done')return 'Closed';
 if(native==='Closed'&&/^done$/i.test(String(w.state||'').trim()))return override===false?'Closed':'Done';
 return native;
}
async function setDoneDisplay(w,enabled){
 const id=currentSprint()?.id;if(!id)return false;
 // Re-read the shared registry before saving: Board state and report snapshots
 // may have updated the registry since this card was last rendered.
 const ok=await saveLanes(sp=>{
  sp.doneDisplayIds ||= {};
  if(enabled===true)sp.doneDisplayIds[w.id]=true;
  else if(enabled===false)sp.doneDisplayIds[w.id]=false;
  else delete sp.doneDisplayIds[w.id];
 },`Saved Board placement for #${w.id}.`);
 if(ok){renderBoard();renderSprintHealth();
  notify(enabled===true?`#${w.id} assigned to Done on the Board (ADO state: ${w.state}).`:
   enabled===false?`#${w.id} displayed in Completed; Azure DevOps state remains ${w.state}.`:
   `#${w.id} restored to its Azure DevOps workflow column (${w.state}).`);
 }
 return ok;
}
function compactMode(){return $('boardDensity')?.value==='compact';}
async function updateWorkItemState(w,next){
 if(next===w.state)return true;
 if(!ENABLE_WORK_ITEM_WRITES){notify('State changes are disabled.',true);return false;}
 try{
  const revisionBefore=w.rev;
  diagnostic('ado.state_update.attempt',{workItemId:w.id,revision:revisionBefore,fromState:w.state,toState:next});
  const result=await api(`/_apis/wit/workitems/${w.id}?api-version=7.1`,{
   method:'PATCH',headers:{'Content-Type':'application/json-patch+json'},
   body:JSON.stringify([{op:'test',path:'/rev',value:w.rev},{op:'add',path:'/fields/System.State',value:next}])
  });
  for(const item of [w,...assignedItems,...items])if(item.id===w.id){item.state=result.fields['System.State'];item.rev=result.rev;}
  diagnostic('ado.state_update.success',{workItemId:w.id,revisionBefore,revisionAfter:result.rev,toState:result.fields['System.State'],revisionAdvanced:Number(result.rev)>Number(revisionBefore)});
  // ADO has committed. A later UI/reporting exception MUST NOT be reported as a rejected native write.
  for(const [stage,refresh] of [['render',()=>{renderBoard();renderSprintHealth();renderTimeline();}],['reporting',()=>{if(!gs58PackageMoveActive)void autoReportObservation(currentSprint(),reportWork()).catch(error=>diagnostic('board.post_write_reporting_failed',{stage:'reporting',errorCode:'unknown'},'warn'));}]]){
   try{refresh();}catch(error){diagnostic('board.post_write_refresh_failed',{stage,errorCode:'unknown'},'warn');}
  }
  notify(`Updated #${w.id} to ${result.fields['System.State']} in Azure DevOps.`);
  return true;
 }catch(e){diagnostic('ado.state_update.failure',{workItemId:w.id,reason:String(e.message||e)},'error');notify(`State update rejected for #${w.id}: ${e.message}`,true);return false;}
}
// Pick an actual native state for this project AND work-item subtype.
// Validate candidate transitions with ADO's no-write validateOnly endpoint so
// inherited process rules can disallow transitions without changing the ticket.
function stateCandidates(w,column,states){
 const details=workflowStateDetails.get(workflowKey(w))||new Map();
 const info=name=>details.get(String(name).toLowerCase())||{};
 const rankLabel=name=>{
  const rank={
   'To Do':['new','to do','proposed','approved'],
   'In Progress':['active','in progress','doing','committed'],
   Done:['resolved','done','development complete','complete','completed','closed','accepted','finished'],
   Closed:['closed','accepted','completed','complete','done','finished']
  }[column]||[];
  const idx=rank.indexOf(String(name).toLowerCase());return idx<0?100:idx;
 };
 const entries=states.map((name,index)=>({name,category:info(name).category,display:workflowCategory(w,name),index}));
 // Separate Done (ready for review) from Closed (accepted/terminal). If a
 // native Resolved/Done stage exists, a rejected transition must not silently
 // fall through to Closed merely because that state is also valid in ADO.
 const hasDoneStage=entries.some(e=>e.category==='Done'||e.display==='Done');
 const proposed=entries.filter(e=>e.category!=='Removed'&&(
  column==='To Do'?e.display==='To Do':
  column==='In Progress'?e.display==='In Progress':
  column==='Done'? (hasDoneStage?(e.category==='Done'||e.display==='Done'):(e.category==='Closed'||(!e.category&&['complete','completed','closed','accepted','finished'].includes(e.name.toLowerCase())))):
  column==='Closed'?(e.category==='Closed'||nativeTerminal(w,e.name)):false
 ));
 if(column==='Done'&&!proposed.length){
  // Some custom processes have a state named Complete configured under
  // InProgress, not Completed. Allow the named state as a fallback, but do NOT
  // falsely classify it as a terminal state in Sprint Health.
  proposed.push(...entries.filter(e=>['done','resolved','complete','completed','development complete','finished'].includes(e.name.toLowerCase())&&e.category==='In Progress'));
 }
 const priority=e=>{
  if(column==='Done'){
   if(e.category==='Done')return 0;
   if(e.display==='Done')return 1;
   if(e.category==='Closed')return 2;
   return 3;
  }
  if(column==='Closed'&&e.category==='Closed')return 0;
  return 1;
 };
 proposed.sort((a,b)=>priority(a)-priority(b)||rankLabel(a.name)-rankLabel(b.name)||a.index-b.index);
 return proposed.map(e=>e.name);
}
async function validateStateTransition(w,next){
 if(String(w.state||'').toLowerCase()===String(next).toLowerCase())return true;
 const patch=[{op:'test',path:'/rev',value:w.rev},{op:'add',path:'/fields/System.State',value:next}];
 try{await api(`/_apis/wit/workitems/${w.id}?validateOnly=true&api-version=7.1`,{method:'PATCH',headers:{'Content-Type':'application/json-patch+json'},body:JSON.stringify(patch)});}
 catch(error){
  if(error.status===412||error.status===409){
   let latest=null;try{latest=await api(`/_apis/wit/workitems/${w.id}?fields=System.State&api-version=7.1`);}catch{}
   if(latest&&Number(latest.rev)!==Number(w.rev)){
    diagnostic('ado.workflow.revision_conflict',{operation:'transition',itemId:Number(w.id),expectedRevision:Number(w.rev),currentRevision:Number(latest.rev),status:error.status,errorCode:'revision_conflict'},'warn');
    const stale=Error(`Work item #${w.id} changed in Azure DevOps (revision ${w.rev} → ${latest.rev}). Refresh Board, review the current state, and retry your action. No changes were saved.`);stale.code='revision_conflict';stale.status=error.status;throw stale;
   }
   diagnostic('ado.workflow.validation_failed',{operation:'transition',itemId:Number(w.id),status:error.status,errorCode:'validation_failed'},'warn');
  }
  throw error;
 }
 return true;
}
async function destinationState(w,column){
 let states=await getStates(w),candidates=stateCandidates(w,column,states);
 // Handle an inherited process modified after the extension loaded.
 if(!candidates.length){states=await getStates(w,true);candidates=stateCandidates(w,column,states);}
 if(column==='Closed'&&nativeTerminal(w)&&!candidates.some(x=>String(x).toLowerCase()===String(w.state).toLowerCase()))return w.state;
 if(!candidates.length){
  const context=states.map(s=>`${s} (${workflowStateDetails.get(workflowKey(w))?.get(s.toLowerCase())?.category||'Uncategorized'})`).join(', ');
  throw Error(`No native ${column} destination for ${w.project} / ${w.type}. Available Azure DevOps states: ${context}. Check the work-item type's workflow configuration.`);
 }
 // Prefer a no-op when the source work item is already in the destination state.
 const same=candidates.find(x=>String(x).toLowerCase()===String(w.state).toLowerCase());if(same)return same;
 const rejected=[];
 const validateCandidates=async(list)=>{
  for(const candidate of list){
   try{await validateStateTransition(w,candidate);
    diagnostic('ado.workflow.transition_resolved',{workItemId:w.id,project:w.project,workItemType:w.type,fromState:w.state,toState:candidate,column,category:workflowStateDetails.get(workflowKey(w))?.get(candidate.toLowerCase())?.category||'unknown'});
    return candidate;
   }catch(error){
    if(error.code==='revision_conflict'||error.status===401||error.status===403)throw error;
    const reason=String(error?.message||error).slice(0,160);rejected.push(`${candidate}: ${reason}`);
    diagnostic('ado.workflow.transition_validation_rejected',{itemId:Number(w.id),operation:'transition',status:Number(error.status)||0,errorCode:'validation_failed'},'warn');
   }
  }
  return null;
 };
 const initial=await validateCandidates(candidates);if(initial)return initial;
 // The type's inherited process may have changed since an earlier load. Retry
 // only if a fresh WIT state list/category mapping differs, never indefinitely.
 const original=states.map(n=>`${n}:${workflowStateDetails.get(workflowKey(w))?.get(n.toLowerCase())?.category}`).join('|');
 try{
  states=await getStates(w,true);
  const current=states.map(n=>`${n}:${workflowStateDetails.get(workflowKey(w))?.get(n.toLowerCase())?.category}`).join('|');
  if(current!==original){
   candidates=stateCandidates(w,column,states);
   const refreshed=await validateCandidates(candidates);if(refreshed)return refreshed;
  }
 }catch(e){if(e.code==='revision_conflict'||e.status===401||e.status===403)throw e;rejected.push(`Refreshing workflow metadata: ${String(e.message||e).slice(0,100)}`);}
 throw Error(`Azure DevOps rejected every ${column} transition for #${w.id} (${w.project} / ${w.type}). ${rejected.join(' | ').slice(0,550)}. No work-item state or Board placement was changed.`);
}
// Assignment uses verified identity choices, not an ambiguous display-name string.
// Azure DevOps WIT accepts a unique email, a distinct name<email>, an IdentityRef,
// or an empty string to clear the identity field (WIT 7.1 PATCH contract).
function assignmentPatchValue(text,selected){
 const entry=selected&&normalizedMentionIdentity(selected);
 if(entry){
  if(entry.email&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(entry.email))return entry.email;
  return {id:entry.id,displayName:entry.name};
 }
 const value=String(text||'').trim();
 if(!value)return '';
 if(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value))return value;
 throw Error('Choose a person from the suggestions, enter their full email address, or clear the field to unassign.');
}
const isPlanningContextType=w=>/^(epic|feature)$/i.test((w.type||'').trim())||gs53IsFeature(w);
// Board detail stays in the extension. Only the explicit external link leaves this view.
async function openBoardItemDetail(w){
 let dialog=document.getElementById('gs-board-item-dialog');
 if(!dialog){dialog=document.createElement('dialog');dialog.id='gs-board-item-dialog';document.body.append(dialog);}
 dialog.className='gs-ticket-dialog';dialog.replaceChildren();
 const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 const head=el('header','gs-ticket-header');const heading=el('div');heading.append(el('small','gs-ticket-eyebrow',w.project+' · '+w.type+' · #'+w.id),el('h2','',w.title));const headerActions=el('div','gs-ticket-header-actions');const topSave=el('button','gs-ticket-top-save','Save Changes');topSave.type='button';topSave.disabled=true;const close=el('button','secondary','Close');close.type='button';close.onclick=()=>dialog.close();headerActions.append(topSave,close);head.append(heading,headerActions);dialog.append(head);
 const form=el('form','gs-ticket-form');form.addEventListener('submit',event=>event.preventDefault());
 const grid=el('div','gs-ticket-grid');const field=(label,control)=>{const wrap=el('label','gs-ticket-field');wrap.append(el('span','',label),control);grid.append(wrap);return control;};
 const title=field('Title',el('input'));title.value=w.title;title.required=true;
 const state=field('Azure DevOps state',el('select'));state.add(new Option(w.state,w.state));
 const assignee=field('Assigned to',el('input'));assignee.value=w.assigneeIdentity|| (w.assignee==='Unassigned'?'':w.assignee);assignee.placeholder='Search by name or enter an email';assignee.autocomplete='off';assignee.setAttribute('role','combobox');assignee.setAttribute('aria-autocomplete','list');assignee.setAttribute('aria-expanded','false');
 const assignResults=el('div','gs-assignee-results');assignResults.hidden=true;assignResults.id='gs71-card-assignee-options';assignee.setAttribute('aria-controls',assignResults.id);assignResults.setAttribute('role','listbox');assignResults.setAttribute('aria-label','Assign to an Azure DevOps user');
 const assignHelp=el('small','gs-ticket-help','Select a suggested Azure DevOps user, enter a full email, or clear to unassign.');
 // Keep suggestion buttons outside the label element: nested interactive controls
 // can steal clicks and cause browsers to refocus the input without selecting.
 const assignLabel=assignee.parentElement,assignContainer=el('div','gs-assignee-picker');assignLabel.parentElement.insertBefore(assignContainer,assignLabel);assignContainer.append(assignLabel,assignResults,assignHelp);
 let selectedAssignee=null,assignSearchSeq=0,assignSearchTimer=null,assignListPromise=null;
 const clearAssigneeResults=()=>{assignSearchSeq++;clearTimeout(assignSearchTimer);assignResults.replaceChildren();assignResults.hidden=true;assignee.setAttribute('aria-expanded','false');};
 const chooseAssignee=identity=>{selectedAssignee=identity;assignSearchSeq++;clearTimeout(assignSearchTimer);assignee.value=identity?(identity.email?identity.name+' <'+identity.email+'>':identity.name):'';clearAssigneeResults();markCardEdited();feedback.textContent=identity?'Selected '+identity.name+'. Save Changes to update Azure DevOps.':'Unassigned. Save Changes to update Azure DevOps.';};
 const drawAssignees=(users,query,failures=0,searchFailed=false)=>{assignResults.replaceChildren();const clear=el('button','secondary gs-mention-option','Unassigned');clear.type='button';clear.setAttribute('role','option');clear.onclick=()=>chooseAssignee(null);assignResults.append(clear);
  for(const identity of gs66FilterIdentities(users,query)){const choice=el('button','secondary gs-mention-option',identity.name+(identity.email?' · '+identity.email:''));choice.type='button';choice.setAttribute('role','option');choice.setAttribute('aria-selected',String(String(identity.id).toLowerCase()===String(selectedAssignee?.id||w.assigneeId||'').toLowerCase()));choice.onclick=()=>chooseAssignee(identity);assignResults.append(choice);}
  if(failures||searchFailed)assignResults.append(el('small','gs-ticket-help','Some Azure DevOps membership or identity results are unavailable. Known matches are shown; enter a full email or try again.'));
  if(!gs66FilterIdentities(users,query).length)assignResults.append(el('small','gs-ticket-help','No matching people. Enter a full email address or clear to unassign.'));assignee.setAttribute('aria-expanded','true');};
 const showAssignees=async(query,remote=false)=>{const seq=++assignSearchSeq;if(!assignListPromise){assignListPromise=gs66BoardAssignees(w).catch(()=>({users:gs66MergeIdentities(w.assigneeId?[{id:w.assigneeId,name:w.assignee,email:w.assigneeIdentity}]:[]),failures:1}));}assignResults.hidden=false;assignResults.replaceChildren(el('small','gs-ticket-help','Loading configured project members…'));assignee.setAttribute('aria-expanded','true');const list=await assignListPromise;if(seq!==assignSearchSeq)return;drawAssignees(list.users,query,list.failures);if(remote&&query.length>=2&&!query.includes('@')){try{const extra=await searchMentionIdentities(query);if(seq!==assignSearchSeq)return;drawAssignees(gs66MergeIdentities(list.users,extra),query,list.failures);}catch(e){if(seq===assignSearchSeq)drawAssignees(list.users,query,list.failures,true);}}};
 const activateAssignees=()=>{if(assignee.getAttribute('aria-expanded')!=='true'){assignee.select();void showAssignees('');}};
 assignee.addEventListener('click',activateAssignees);
 assignee.addEventListener('input',()=>{selectedAssignee=null;assignSearchSeq++;clearTimeout(assignSearchTimer);const query=assignee.value.trim();void showAssignees(query,false);if(query.length>=2&&!query.includes('@'))assignSearchTimer=setTimeout(()=>void showAssignees(query,true),250);});
 assignee.addEventListener('keydown',event=>{if(event.key==='ArrowDown'&&assignee.getAttribute('aria-expanded')!=='true'){event.preventDefault();activateAssignees();}});
 assignContainer.addEventListener('keydown',event=>{if(event.key==='Escape'&&!assignResults.hidden){event.preventDefault();event.stopPropagation();clearAssigneeResults();assignee.focus();}});
 assignContainer.addEventListener('focusout',event=>{if(event.relatedTarget&&!assignContainer.contains(event.relatedTarget))queueMicrotask(()=>{if(!assignContainer.contains(document.activeElement))clearAssigneeResults();});});
 const dismissAssignees=event=>{if(!assignContainer.contains(event.target))clearAssigneeResults();};
 dialog.addEventListener('pointerdown',dismissAssignees);
 dialog.addEventListener('close',()=>{clearAssigneeResults();dialog.removeEventListener('pointerdown',dismissAssignees);},{once:true});
 const effort=field('Effort / Story Points',el('input'));effort.type='number';effort.min='0';effort.step='any';effort.value=w.effort??'';
 const detailSection=el('section','gs-ticket-rich-fields');
 detailSection.append(el('h3','','Planning details'));
 const richField=(label,value)=>{const wrapper=el('label','gs-ticket-field gs-ticket-rich-field');wrapper.append(el('span','',label));const area=el('textarea');area.rows=5;area.value=value||'';wrapper.append(area);detailSection.append(wrapper);return area;};
 // Azure DevOps stores these fields as HTML. Render an editable text representation
 // and escape on save rather than sending raw user-provided HTML.
 const plainText=html=>new DOMParser().parseFromString(String(html||''),'text/html').body.textContent||'';
 const htmlText=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/\n/g,'<br>');
 const description=richField('Description',plainText(w.description));
 const criteria=richField('Acceptance Criteria',plainText(w.acceptanceCriteria));
 detailSection.append(el('small','gs-ticket-help','Editing these text fields replaces their existing rich-text formatting. Unchanged fields retain their original formatting.')); 
 const estimateHelp=el('small','gs-ticket-help','Uses the estimation field supported by this work-item type.');grid.append(estimateHelp);
 const info=el('p','gs-ticket-help','Changes are saved to Azure DevOps. Sprint membership and swimlanes are managed on the board.');
 const feedback=el('p','gs-ticket-feedback');feedback.setAttribute('role','status');
 const actions=el('div','gs-ticket-actions');const link=el('a','gs-ticket-external','Open in Azure DevOps ↗');link.href=w.url||`${organizationApiBase()}/${encodeURIComponent(w.project)}/_workitems/edit/${w.id}`;link.target='_blank';link.rel='noopener noreferrer';const save=el('button','','Save Changes');save.type='submit';save.disabled=true;actions.append(link,save);
 form.append(grid,detailSection,info,feedback,actions);dialog.append(form);topSave.onclick=()=>form.requestSubmit(save);
 const comments=el('section','gs-ticket-comments');comments.append(el('h3','','Comments'));const history=el('div','gs-ticket-comment-history','Loading comments…');const comment=el('textarea');comment.rows=3;comment.placeholder='Add a comment to this work item';comment.setAttribute('aria-label','New work item comment');const send=el('button','secondary','Add Comment');send.type='button';
 const mentionResults=el('div','gs-mention-results');mentionResults.setAttribute('role','listbox');mentionResults.setAttribute('aria-label','Mention people');
 const mentionHelp=el('small','gs-ticket-help','Type @ followed by a name, then select a matching Azure DevOps identity.');
 comments.append(history,comment,mentionHelp,mentionResults,send);dialog.append(comments);
 const mentions=new Map();let mentionQuerySeq=0,mentionSearchTimer=null;
 const escHtml=v=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;');
 const activeMention=()=>GS45Mentions.active(comment.value,comment.selectionStart,mentions);
 const clearMentionResults=()=>mentionResults.replaceChildren();
 const selectedMentions=el('div','gs-mention-selected');selectedMentions.setAttribute('aria-live','polite');
 comment.after(selectedMentions);
 const renderSelectedMentions=()=>{
  selectedMentions.replaceChildren();
  const selected=GS45Mentions.prune(comment.value,mentions);
  for(const token of selected)selectedMentions.append(el('span','gs-mention-chip','✓ '+token+' · linked to Azure DevOps'));
 };
 const renderMentionCandidates=async()=>{
  const match=activeMention(),seq=++mentionQuerySeq;clearMentionResults();
  if(!match||match.name.trim().length<2)return;
  try{
   const result=await searchMentionIdentities(match.name.trim());
   const current=activeMention();
   if(seq!==mentionQuerySeq||!current||current.start!==match.start||current.name!==match.name)return;
   const candidates=result.filter(x=>x.id&&x.name).slice(0,10);
   for(const identity of candidates){
    const name=identity.name,email=identity.email||'';
    const choice=el('button','secondary gs-mention-option',name+(email?' · '+email:''));choice.type='button';choice.setAttribute('role','option');
    // Keep the textarea caret intact while a suggestion is clicked.
    choice.addEventListener('pointerdown',event=>event.preventDefault());
    choice.onclick=()=>{
     const candidate=activeMention();
     if(seq!==mentionQuerySeq||!candidate||candidate.start!==match.start||candidate.name!==match.name)return;
     const applied=GS45Mentions.select(comment.value,candidate,identity);
     mentions.set(applied.token,{id:identity.id,name});
     ++mentionQuerySeq;clearTimeout(mentionSearchTimer);clearMentionResults();
     comment.value=applied.value;comment.focus();comment.setSelectionRange(applied.caret,applied.caret);
     gs44Dirty=true;renderSelectedMentions();
     diagnostic('ado.mentions.selected',{workItemId:w.id,identityResolved:true});
     feedback.textContent='Mention linked to Azure DevOps. Continue typing or add another mention.';
    };
    mentionResults.append(choice);
   }
   if(!candidates.length)mentionResults.append(el('small','gs-ticket-help','No matching Azure DevOps users found.'));
  }catch(e){if(seq===mentionQuerySeq)mentionResults.append(el('small','gs-ticket-help','Identity search unavailable: '+e.message));}
 };
 comment.addEventListener('input',()=>{
  GS45Mentions.prune(comment.value,mentions);renderSelectedMentions();
  ++mentionQuerySeq;clearTimeout(mentionSearchTimer);clearMentionResults();
  if(!activeMention())return; // A selected @Name followed by ordinary text must not start a new search.
  mentionSearchTimer=setTimeout(()=>{void renderMentionCandidates();},280);
 });
 const mentionCommentHtml=()=>{
  const {html,unresolved}=GS45Mentions.serialize(comment.value,mentions,escHtml);
  if(unresolved.length)throw Error('Unresolved mention '+unresolved.join(', ')+'. Select each person from the Azure DevOps suggestions before posting.');
  return html;
 };


 // A returning stale browser tab auto-reloads; keep unsaved card edits in this
 // tab's session storage, then offer them on reopening the same work item.
 let gs44Dirty=false,cardSaving=false,cardReady=false;
 const setCardSaveState=(status,message)=>{const labels={ready:'Save Changes',saving:'Saving…',saved:'✓ Saved',failed:'Save failed — Retry'};for(const button of [topSave,save]){button.textContent=labels[status];button.dataset.saveState=status;button.disabled=!cardReady||status==='saving';}if(message!==undefined)feedback.textContent=message;};
 const markCardEdited=()=>{gs44Dirty=true;if(!cardSaving)setCardSaveState('ready','Unsaved changes.');};
 const cardInputs={title,state,assignee,effort,description,criteria,comment};
 for(const fieldNode of Object.values(cardInputs)){
  fieldNode.addEventListener('input',()=>{if(fieldNode===comment)gs44Dirty=true;else markCardEdited();});
  fieldNode.addEventListener('change',()=>{if(fieldNode===comment)gs44Dirty=true;else markCardEdited();});
 }
 GS44Session.setCardProvider(()=>{
  if(!dialog.open||!gs44Dirty)return null;
  return {dirty:true,id:w.id,project:w.project,values:Object.fromEntries(Object.entries(cardInputs).map(([key,node])=>[key,node.value])),mentions:[...mentions.entries()],selectedAssignee:selectedAssignee&&normalizedMentionIdentity(selectedAssignee)};
 });
 const recovered=GS44Session.restoreCard(w.id,w.project);
 if(recovered?.values){
  for(const [key,value] of Object.entries(recovered.values))if(cardInputs[key]&&typeof value==='string')cardInputs[key].value=value;
  for(const [label,identity] of recovered.mentions||[])if(/^@[\w .'-]+$/.test(label)&&MENTION_ID_RE.test(String(identity?.id||'')))mentions.set(label,identity);
  renderSelectedMentions();
  if(recovered.selectedAssignee)selectedAssignee=normalizedMentionIdentity(recovered.selectedAssignee);
  feedback.textContent='Unsaved card edits were recovered after a session refresh. Review them before saving or posting.';
  gs44Dirty=true;
 }
 dialog.addEventListener('close',()=>GS44Session.setCardProvider(null),{once:true});

 if(!dialog.open)dialog.showModal();
 try{const states=await getStates(w);state.replaceChildren(...states.map(v=>new Option(v,v)));state.value=recovered?.values?.state&&states.includes(recovered.values.state)?recovered.values.state:w.state;}catch(e){feedback.textContent='Could not load valid states: '+e.message;}
 let estimateField=w.effortField;
 if(!estimateField){try{const type=await api(`/${encodeURIComponent(w.project)}/_apis/wit/workitemtypes/${encodeURIComponent(w.type)}?api-version=7.1`);const fields=(type.fieldInstances||type.fields||[]).map(x=>x.referenceName||x.field?.referenceName);estimateField=fields.includes('Microsoft.VSTS.Scheduling.StoryPoints')?'Microsoft.VSTS.Scheduling.StoryPoints':fields.includes('Microsoft.VSTS.Scheduling.Effort')?'Microsoft.VSTS.Scheduling.Effort':null;}catch{} }
 if(!estimateField){effort.disabled=true;estimateHelp.textContent='No supported Effort or Story Points field found. Open Azure DevOps to configure estimates.';}
 // Not every ADO work-item type exposes Acceptance Criteria. Query field metadata
 // instead of attempting a write that the process would reject.
 try{const type=await api(`/${encodeURIComponent(w.project)}/_apis/wit/workitemtypes/${encodeURIComponent(w.type)}?api-version=7.1`);const names=(type.fieldInstances||type.fields||[]).map(x=>x.referenceName||x.field?.referenceName);if(!names.includes('Microsoft.VSTS.Common.AcceptanceCriteria')){criteria.disabled=true;criteria.closest('label').querySelector('span').textContent='Acceptance Criteria (not available for this work-item type)';}}catch{if(w.acceptanceCriteria===null){criteria.disabled=true;}}
 
 const loadComments=async()=>{try{const r=await api(`/${encodeURIComponent(w.project)}/_apis/wit/workItems/${w.id}/comments?api-version=7.1-preview.4`);history.replaceChildren();for(const c of (r.comments||[]).slice(-25)){const row=el('div','gs-ticket-comment');row.append(el('strong','',c.createdBy?.displayName||'Team member'),el('p','',String(c.text||'').replace(/<[^>]*>/g,'')));history.append(row);}if(!history.children.length)history.textContent='No comments yet.';}catch(e){history.textContent='Comments unavailable: '+e.message;}};
 void loadComments();
 send.onclick=async()=>{if(!comment.value.trim())return;
  // Never silently post an unresolved @mention as ordinary text after a stale edit.
  let markup;
  try{markup=mentionCommentHtml();}catch(e){feedback.textContent=e.message;return;}
  send.disabled=true;try{await api(`/${encodeURIComponent(w.project)}/_apis/wit/workItems/${w.id}/comments?format=html&api-version=7.1-preview.4`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:markup})});comment.value='';mentions.clear();clearMentionResults();renderSelectedMentions();feedback.textContent='Comment added.';diagnostic('ado.mentions.comment_posted',{workItemId:w.id,hadMention:markup.includes('data-vss-mention=')});await loadComments();}catch(e){diagnostic('ado.mentions.comment_failed',{workItemId:w.id,reason:String(e?.message||e).slice(0,170)},'error');feedback.textContent='Comment was not saved: '+e.message;}finally{send.disabled=false;}};
 form.onsubmit=async event=>{event.preventDefault();if(cardSaving||!cardReady)return;const changes=[];const put=(name,value)=>changes.push({op:'add',path:'/fields/'+name,value});if(title.value.trim()!==w.title)put('System.Title',title.value.trim());
 if(description.value!==plainText(w.description))put('System.Description',htmlText(description.value));
 if(!criteria.disabled&&criteria.value!==plainText(w.acceptanceCriteria))put('Microsoft.VSTS.Common.AcceptanceCriteria',htmlText(criteria.value));if(state.value!==w.state)put('System.State',state.value);
 const originalAssignee=w.assigneeIdentity|| (w.assignee==='Unassigned'?'':w.assignee);
 const changedAssignee=selectedAssignee?String(selectedAssignee.id).toLowerCase()!==String(w.assigneeId||'').toLowerCase():assignee.value.trim()!==originalAssignee;
 if(changedAssignee){try{put('System.AssignedTo',assignmentPatchValue(assignee.value,selectedAssignee));}catch(error){setCardSaveState('failed',error.message);return;}}
 if(estimateField&&String(effort.value)!==String(w.effort??'')){if(effort.value!==''&&(!Number.isFinite(Number(effort.value))||Number(effort.value)<0)){setCardSaveState('failed','Estimate must be zero or greater.');return;}changes.push(effort.value===''?{op:'remove',path:'/fields/'+estimateField}:{op:'add',path:'/fields/'+estimateField,value:Number(effort.value)});}
 if(!changes.length){feedback.textContent='No changes to save.';return;}
 cardSaving=true;clearAssigneeResults();setCardSaveState('saving','Saving to Azure DevOps…');
 const locked=[title,state,assignee,effort,description,criteria].filter(node=>!node.disabled);for(const node of locked)node.disabled=true;
 close.disabled=true;const preventClose=event=>event.preventDefault();dialog.addEventListener('cancel',preventClose);
 let committed=false;
 try{const result=await api(`/_apis/wit/workitems/${w.id}?api-version=7.1`,{method:'PATCH',headers:{'Content-Type':'application/json-patch+json'},body:JSON.stringify([{op:'test',path:'/rev',value:w.rev},...changes])});committed=true;const fresh=normalizeItem(result);for(const item of [w,...items,...assignedItems,...ancestorItems])if(Number(item.id)===Number(w.id))Object.assign(item,fresh);gs44Dirty=!!comment.value.trim();heading.querySelector('h2').textContent=fresh.title;selectedAssignee=null;assignee.value=fresh.assigneeIdentity|| (fresh.assignee==='Unassigned'?'':fresh.assignee);clearAssigneeResults();if(changes.some(change=>change.path==='/fields/System.State')&&currentSprint()?.doneDisplayIds?.[w.id]!==undefined)await setDoneDisplay(w,null);renderBoard();renderSprintHealth();renderTimeline();void autoReportObservation(currentSprint(),reportWork());setCardSaveState('saved','Saved to Azure DevOps.');}
 catch(e){if(committed){setCardSaveState('saved','Saved to Azure DevOps; Board refresh failed: '+e.message+'. Reload before editing again.');cardReady=false;}else setCardSaveState('failed','Save failed: '+e.message);}
 finally{cardSaving=false;for(const node of locked)node.disabled=!cardReady;close.disabled=false;dialog.removeEventListener('cancel',preventClose);if(!cardReady){save.disabled=true;topSave.disabled=true;}}};
 cardReady=true;setCardSaveState('ready');
}

function workItemCard(w, nestedExpanded=false){
 const card=document.createElement('div');card.dataset.workId=String(w.id);card.className='ticket hybrid-ticket'+(w.contextOnly||(isPlanningContextType(w)&&!gs53IsFeature(w))?' context-item':'')+(gs54IsStory(w)&&gs56PackageChildren(w).length?' gs64-grouped-story':'');if(w.project){card.classList.add('gs56-project-card');card.style.setProperty('--gs56-project-color',gs56ProjectColor(w.project));}
 const heading=document.createElement('div');heading.className='hybrid-title';const detailsButton=document.createElement('button');detailsButton.type='button';detailsButton.className='gs-board-detail-trigger';detailsButton.textContent=`#${w.id} · ${w.title}`;detailsButton.setAttribute('aria-label',`View work item #${w.id} details`);detailsButton.title=`#${w.id} · ${w.title}`;detailsButton.onclick=()=>openBoardItemDetail(w);heading.append(detailsButton);
 const meta=document.createElement('div');meta.className='gs54-card-meta';
 const project=document.createElement('strong');project.className='gs54-project';project.textContent=w.project||'Unknown project';
 const type=document.createElement('strong');type.className='gs54-type';type.textContent=w.type||'Work item';
 const assignee=document.createElement('strong');assignee.className='gs54-assignee';assignee.textContent=w.assignee||'Unassigned';
 meta.append(project,type,assignee);
 const status=document.createElement('small');status.textContent=`ADO state: ${w.state||'Unknown'}`;
 card.append(heading,meta,status);if(isSprintBlocked(w.id))card.classList.add('sprint-blocked');if(compactMode())card.classList.add('compact-card');
 if((gs53CanBoardCard(w)||gs56PackageChildren(w).length>0)&&$('boardMode').value==='kanban'){
  card.draggable=true;card.classList.add('draggable-card');
  card.addEventListener('dragstart',event=>{event.dataTransfer.setData('text/plain',String(w.id));event.dataTransfer.effectAllowed='move';});
 }

 if(!gs53CanBoardCard(w)&&!(gs54IsStory(w)&&gs56PackageChildren(w).length)){const hint=document.createElement('small');hint.textContent=w.contextOnly?'Parent context · not assigned to this sprint':'Planning context · excluded from execution Kanban';card.append(hint);return card;}
 const laneInfo=document.createElement('small');laneInfo.textContent=`Swimlane: ${laneFor(w.id)}${laneConfig(laneFor(w.id))?.override?' (custom mapping)':''}${boardColumn(w)==='Done'&&workflowColumn(w)!=='Done'?' · ADO: '+w.state+'; held in Done for review':''}`;card.append(laneInfo);const controls=document.createElement('div');controls.className='card-controls';
 const lane=document.createElement('select');lane.setAttribute('aria-label',`Swimlane for #${w.id}`);
 for(const name of laneNames())lane.add(new Option(name,name));lane.value=laneFor(w.id);
 lane.onchange=async()=>{const destination=lane.value;lane.disabled=true;await moveLaneItem(w.id,destination);lane.disabled=false;};
 const state=document.createElement('select');state.setAttribute('aria-label',`Azure DevOps state for #${w.id}`);
 state.add(new Option(w.state||'Unknown',w.state||''));
 state.onfocus=async()=>{try{const choices=await getStates(w);const previous=state.value;state.replaceChildren();for(const name of choices)state.add(new Option(name,name));state.value=previous;}catch(e){notify(`Could not load states for #${w.id}: ${e.message}`,true);}};
 state.onchange=async()=>{const next=state.value;state.disabled=true;await changeState(w,next);state.disabled=false;};
 const remove=document.createElement('button');remove.type='button';remove.className='secondary sprint-remove';remove.textContent='−';remove.title='Remove from sprint';remove.setAttribute('aria-label',`Remove work item #${w.id} from sprint`);remove.onclick=()=>gs69RemoveFromBoard(w);if(w.contextOnly){const children=gs56PackageChildren(w);remove.disabled=!children.length;remove.title=children.length?'Remove the included Tasks and this contextual package from the sprint':'Parent is shown for context only';remove.setAttribute('aria-label',children.length?`Remove work package #${w.id} from sprint`:`Parent #${w.id} is context only`);}
 const blockerLabel=document.createElement('label');blockerLabel.className='sprint-blocker-toggle';
 const blocker=document.createElement('input');blocker.type='checkbox';blocker.checked=isSprintBlocked(w.id);blocker.setAttribute('aria-label',`Blocked: work item #${w.id}`);
 blocker.onchange=async()=>{const desired=blocker.checked;blocker.disabled=true;const ok=await setSprintBlocked(w.id,desired);if(!ok){blocker.checked=!desired;blocker.disabled=false;}};
 blockerLabel.append(blocker,document.createTextNode('Blocked'));
 const quickActions=document.createElement('div');quickActions.className='sprint-card-quick';quickActions.append(blockerLabel,remove);heading.append(remove);
 const laneLabel=document.createElement('label');laneLabel.textContent='Swimlane';laneLabel.append(lane);
 const stateLabel=document.createElement('label');stateLabel.textContent='ADO state';stateLabel.append(state);
 if($('boardMode').value==='kanban')controls.append(laneLabel);controls.append(stateLabel);card.append(blockerLabel,controls);gs40AppendCardChildren(card,w);
 // Preserve authoritative child state/assignee; their detail popup is independently editable.
 // New cards start collapsed; preserve existing expansion during a Kanban redraw.
 if($('boardMode').value==='kanban'&&gs54IsStory(w)){
  const nested=card.querySelector('.gs40-child-summary');
  if(nested){nested.open=nestedExpanded;nested.classList.add('gs54-nested-tasks');
   const count=nested.querySelector('summary');if(count)count.textContent=`Tasks and children · ${nested.querySelectorAll('.gs41-child-line').length} · expand to manage`;
   const footer=nested.querySelector('small.muted');if(footer)footer.textContent='Checklist does not change ADO. Moving this Story card updates the parent and included Tasks.';
  }
 }
if(gs54IsStory(w)&&gs56PackageChildren(w).length){if(w.contextOnly){const note=document.createElement('small');note.className='gs56-context-note';note.textContent='Parent context · not committed to this sprint';card.append(note);}if(gs56Ready(w)){const ready=document.createElement('strong');ready.className='gs56-ready';ready.textContent='✓ Tasks complete · ready to advance';card.append(ready);}}
if(compactMode()){meta.classList.add('density-detail');status.classList.add('density-detail');controls.classList.add('density-detail');const toggle=document.createElement('button');toggle.type='button';toggle.className='secondary compact-controls-toggle';toggle.textContent='Edit';toggle.onclick=()=>controls.classList.toggle('density-detail');card.append(toggle);}return card;
}
function renderHierarchy(selected){
 const root=$('hierarchyView');root.replaceChildren();if(!selected.length){root.textContent='No work items assigned to this sprint.';return;}
 const relevant=new Set(selected.map(w=>Number(w.id))),ancestorsById=new Map(ancestorItems.map(w=>[Number(w.id),w]));for(const w of selected){let parent=Number(w.parentId);const visited=new Set();while(parent&&ancestorsById.has(parent)&&!visited.has(parent)){visited.add(parent);relevant.add(parent);parent=Number(ancestorsById.get(parent).parentId);}}
 const selectedIds=new Set(selected.map(w=>Number(w.id)));const nodes=[...ancestorItems.filter(w=>relevant.has(Number(w.id))&&!selectedIds.has(Number(w.id))&&gs70BoardContextAllowed(w)),...selected];const byId=new Map(nodes.map(w=>[w.id,w]));
 const children=new Map();const roots=[];
 for(const w of nodes){if(w.parentId&&w.parentId!==w.id&&byId.has(w.parentId)){if(!children.has(w.parentId))children.set(w.parentId,[]);children.get(w.parentId).push(w);}else roots.push(w);}
 const order=['Epic','Feature','User Story','Product Backlog Item','Bug','Task'];const rank=w=>{const i=order.indexOf(w.type);return i<0?99:i;};
 const sort=(a,b)=>a.id-b.id;
 const rendered=new Set();
 function appendBranch(parent,w){if(rendered.has(w.id))return;rendered.add(w.id);const childrenOf=(children.get(w.id)||[]).sort(sort);
  const node=document.createElement('div');node.className='hierarchy-node';
  if(childrenOf.length){const details=document.createElement('details');details.open=true;const summary=document.createElement('summary');summary.append(workItemCard(w));details.append(summary);for(const child of childrenOf)appendBranch(details,child);node.append(details);}
  else node.append(workItemCard(w));parent.append(node);
 }
 for(const w of roots.sort(sort))appendBranch(root,w);
 for(const w of nodes)if(!rendered.has(w.id))appendBranch(root,w);
}
async function dropOnCell(id,column,lane,cell){
 const w=[...assignedSelection(),...(typeof ancestorItems==='undefined'?[]:ancestorItems)].find(x=>x.id===id);if(!w)return;
 const oldColumn=boardColumn(w),oldLane=laneFor(id);
 if(column===oldColumn&&lane===oldLane)return;
 cell.classList.add('drop-pending');
 try{
  if(column!==oldColumn&&typeof gs54IsStory==='function'&&typeof gs56PackageChildren==='function'&&gs54IsStory(w)&&gs56PackageChildren(w).length){if(!await gs56MovePackage(w,column))return;}
  else if(column!==oldColumn){
   const states=await getStates(w);
   const key=workflowKey(w),terminal=workflowNativeTerminal.get(key)||new Set();
   const originalOverride=currentSprint()?.doneDisplayIds?.[w.id];
   if(column==='Done'){
    const next=await destinationState(w,'Done');
    // For a native terminal state without its own Done stage, the Board
    // placement is stored separately from the native ADO state. Reports
    // use that sprint-specific Done stage as pending validation.
    const nativeColumn=workflowCategory(w,next);
    const needsOverride=nativeColumn!=='Done';
    if(needsOverride&&!await setDoneDisplay(w,true))return;
    if(!await updateWorkItemState(w,next)){
     if(needsOverride)await setDoneDisplay(w,originalOverride===undefined?null:originalOverride);
     return;
    }
    if(!needsOverride&&originalOverride!==undefined&&!await setDoneDisplay(w,null)){
     notify(`#${w.id} was updated in Azure DevOps, but clearing its previous Board override failed. Refresh and retry.`,true);return;
    }
   }else if(column==='Closed'){
    // Already terminal: accepting the card is a Board-only operation.
    // Otherwise resolve and validate the project's true terminal state.
    const next=nativeTerminal(w)?w.state:await destinationState(w,'Closed');
    if(next!==w.state&&!await updateWorkItemState(w,next))return;
    if(!await setDoneDisplay(w,false))return;
   }else{
    const next=await destinationState(w,column);
    if(!await updateWorkItemState(w,next))return;
    if(currentSprint()?.doneDisplayIds?.[w.id]!==undefined&&!await setDoneDisplay(w,null)){
     notify(`Azure DevOps updated #${id}, but Board placement could not be cleared. Refresh and retry.`,true);return;
    }
   }
  }
  if(lane!==oldLane){
   const ok=await saveLanes(s=>{s.itemLanes[id]=lane;},`Moved #${id} to swimlane ${lane}.`);
   if(!ok){notify(`The ADO state updated, but could not save swimlane for #${id}.`,true);return;}
  }
  renderBacklog();renderBoard();
  // A Board-only validation/acceptance decision must be visible in history,
  // even when native ADO System.State is unchanged (Completed -> Done).
  void autoReportObservation(currentSprint(),reportWork());
 }catch(e){notify(`Cannot move #${id}: ${e.message}`,true);}
 finally{cell.classList.remove('drop-pending');renderBoard();}
}
// v1.0.55: Four primary workflow columns use all remaining desktop viewport space.
// Additional columns scroll inside the board; neither content nor card titles dictate width.
function gs55SizeBoardGrid(grid,board,count,compact){
 const available=Math.max(0,board.clientWidth||board.getBoundingClientRect().width||0);
 const label=110,gap=6,min=compact?205:240;
 const capacity=Math.max(1,Math.min(4,Math.floor((available-label+gap)/(min+gap))));
 const visibleCount=Math.min(count,capacity);
 const width=Math.max(min,Math.floor((available-label-gap*visibleCount)/visibleCount));
 grid.style.gridTemplateColumns=`${label}px repeat(${count}, ${width}px)`;
 grid.style.setProperty('--gs55-board-width',count<=capacity?'100%':'max-content');
 grid.style.width=count<=capacity?'100%':'max-content';
 grid.style.minWidth=count<=capacity?'0':'max-content';
 grid.dataset.visibleColumns=String(visibleCount);
 return {visibleCount,columnWidth:width};
}
function gs55ResizeBoardColumns(){
 const board=$('board'),grid=board?.querySelector('.kanban-grid');
 if(grid)gs55SizeBoardGrid(grid,board,Math.max(1,grid.children.length?Number(grid.dataset.totalColumns)||4:4),compactMode());
 updateKanbanScrollControls();
}
function updateKanbanScrollControls(){
 const wrap=$('kanbanScrollControls'),board=$('board');
 if(!wrap||!board)return;
 const active=$('boardMode').value==='kanban'&&!compactMode();
 const overflow=board.scrollWidth>board.clientWidth+3;
 wrap.classList.toggle('hidden',!active||!overflow);
 if(!active||!overflow)return;
 $('kanbanScrollLeft').disabled=board.scrollLeft<=2;
 $('kanbanScrollRight').disabled=board.scrollLeft+board.clientWidth>=board.scrollWidth-3;
}
// Preserve the viewport during a Board redraw. Replacing the full grid briefly
// removes its height; browsers otherwise clamp the document scroll to the top.
// Remember both the document and any scrollable ADO host containers, not just
// the horizontal #board scroll position.
function gs59CaptureBoardScroll(board){
 const positions=[];const seen=new Set();
 const remember=node=>{if(!node||seen.has(node))return;seen.add(node);positions.push([node,Number(node.scrollTop)||0,Number(node.scrollLeft)||0]);};
 for(let node=board;node;node=node.parentElement)remember(node);
 remember(document.scrollingElement||document.documentElement);
 const win=typeof window!=='undefined'?window:null;
 const x=win&&Number.isFinite(win.scrollX)?win.scrollX:null;
 const y=win&&Number.isFinite(win.scrollY)?win.scrollY:null;
 return ()=>{
  for(const [node,top,left] of positions){node.scrollTop=top;node.scrollLeft=left;}
  if(win&&typeof win.scrollTo==='function'&&x!==null&&y!==null){try{win.scrollTo({left:x,top:y,behavior:'instant'});}catch{try{win.scrollTo(x,y);}catch{}}}
 };
}
// Snapshot the actual open state immediately before replacing the existing cards.
// Scope the snapshot to the displayed sprint, not the newly loaded registry data.
function gs65ExpandedChecklistIds(board,sprintId){
 if(board.dataset.gs65Sprint!==sprintId)return new Set();
 return new Set(Array.from(board.querySelectorAll('[data-work-id]'),card=>card.querySelector('.gs54-nested-tasks')?.open?card.dataset.workId:null).filter(id=>id!==null));
}
function gs69AssigneeKey(w){return String(w?.assigneeId||w?.assigneeIdentity||(w?.assignee==='Unassigned'?'':w?.assignee)||'__unassigned').trim().toLowerCase();}
function gs69AssigneeMatches(w,children,keys){return !keys.length||keys.includes(gs69AssigneeKey(w))||children.some(k=>keys.includes(gs69AssigneeKey(k)));}
function gs70SetAssigneeOpen(open){
 const panel=$('gs70AssigneePanel'),button=$('gs70AssigneeToggle');if(!panel||!button)return;
 panel.hidden=!open;button.setAttribute('aria-expanded',String(open));
}
function gs69BoardFilter(selected){
 const host=$('gs69Assignees');if(!host)return [];
 const wrapper=$('gs70AssigneeControl'),panel=$('gs70AssigneePanel'),button=$('gs70AssigneeToggle'),input=$('gs69AssigneeSearch');
 if(wrapper&&!wrapper.dataset.gs70Bound){wrapper.dataset.gs70Bound='1';gs70SetAssigneeOpen(false);
  button.onclick=()=>gs70SetAssigneeOpen(panel.hidden);
  input.onfocus=()=>gs70SetAssigneeOpen(true);
  document.addEventListener('pointerdown',e=>{if(!wrapper.contains(e.target))gs70SetAssigneeOpen(false);});
  document.addEventListener('focusin',e=>{if(!wrapper.contains(e.target))gs70SetAssigneeOpen(false);});
  wrapper.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();gs70SetAssigneeOpen(false);button.focus();}});
  $('gs70AssigneeDone').onclick=()=>{gs70SetAssigneeOpen(false);button.focus();};
 }
 const key=contextKey+':board-assignees:'+activeWorkspaceId;const scope=key+':'+String(currentSprint()?.id||'');if(wrapper&&wrapper.dataset.gs70Scope!==scope){wrapper.dataset.gs70Scope=scope;input.value='';gs70SetAssigneeOpen(false);}let saved=[];try{saved=JSON.parse(localStorage.getItem(key)||'[]');if(!Array.isArray(saved))saved=[];}catch{}
 const people=new Map();for(const w of selected)people.set(gs69AssigneeKey(w),w.assignee||'Unassigned');
 const keys=saved.filter(k=>people.has(k));const search=$('gs69AssigneeSearch')?.value.trim().toLowerCase()||'';
 host.replaceChildren();for(const [id,name] of [...people].sort((a,b)=>a[1].localeCompare(b[1]))){if(search&&!name.toLowerCase().includes(search)&&!keys.includes(id))continue;const label=document.createElement('label');label.style.display='block';const check=document.createElement('input');check.type='checkbox';check.checked=keys.includes(id);check.dataset.assigneeKey=id;check.onchange=()=>{const next=check.checked?[...new Set([...keys,id])]:keys.filter(k=>k!==id);const focused=document.activeElement===check;try{localStorage.setItem(key,JSON.stringify(next));}catch{}renderBoard();if(focused)Array.from(host.querySelectorAll('input[type=checkbox]')).find(el=>el.dataset.assigneeKey===id)?.focus({preventScroll:true});};label.append(check,document.createTextNode(' '+name));host.append(label);}
 $('gs69AssigneeSummary').textContent=keys.length?`${keys.length} selected`:'All assignees';$('gs69AssigneeClear').onclick=()=>{try{localStorage.removeItem(key);}catch{}input.value='';renderBoard();};input.oninput=()=>{gs70SetAssigneeOpen(true);gs69BoardFilter(selected);};return keys;
}
function renderHybridBoard(){
 const board=$('board');const restoreViewport=gs59CaptureBoardScroll(board);const previousScroll=board.scrollLeft;
 const sprintId=String(currentSprint()?.id??'');const expandedChecklists=gs65ExpandedChecklistIds(board,sprintId);
 board.dataset.gs65Sprint=sprintId;board.replaceChildren();
 const selected=assignedSelection(),groups=gs56BoardParents();
 const visible=[...selected,...[...groups.withChildren.keys()].map(id=>groups.parents.get(id)).filter(w=>w&&!groups.members.has(Number(w.id)))].filter(w=>!isRemoved(w)&&(gs53CanBoardCard(w)||(gs54IsStory(w)&&groups.withChildren.has(Number(w.id))))&&(!gs54IsTask(w)||gs54AllowIndividualTasks()||!gs56BoardParent(w,groups)));
 const assigneeKeys=typeof gs69BoardFilter==='function'?gs69BoardFilter(selected):[];
 const uniqueVisible=[...new Map(visible.map(w=>[Number(w.id),w])).values()].filter(w=>!assigneeKeys.length||gs69AssigneeMatches(w,groups.withChildren.get(Number(w.id))||[],assigneeKeys));
 const lanePicker=$('lanePicker'),chosen=lanePicker.value;lanePicker.replaceChildren();
 for(const name of laneNames())lanePicker.add(new Option(name,name));
 lanePicker.value=laneNames().includes(chosen)?chosen:'Default';
 const baseColumns=[...WORKFLOW_COLUMNS];
 if(uniqueVisible.some(w=>workflowColumn(w)==='Other'))baseColumns.push('Other');
 const columns=boardColumns(baseColumns);
 if(!currentSprint()){board.textContent='Select a sprint to view its Kanban board.';}
 else{
  const grid=document.createElement('div');grid.className='kanban-grid'+(compactMode()?' compact-grid':'');
  grid.dataset.totalColumns=String(columns.length);
  gs55SizeBoardGrid(grid,board,columns.length,compactMode());
  const corner=document.createElement('div');corner.className='kanban-header';corner.textContent='Swimlane';grid.append(corner);
  for(const column of columns){const head=document.createElement('div');head.className='kanban-header';head.textContent=column;if(verticalLanes().includes(column)){head.title='Compatible workflow category: '+(laneConfig(column)?.category||'In Progress');attachLaneActions(head,column,'vertical');}grid.append(head);}
  for(const lane of horizontalLanes()){
   const label=document.createElement('div');label.className='kanban-lane-label';label.textContent=lane;if(!['Default','Expedite'].includes(lane))attachLaneActions(label,lane,'horizontal');grid.append(label);
   for(const column of columns){
    const cell=document.createElement('div');cell.className='kanban-drop-cell';
    cell.setAttribute('aria-label',`${lane}, ${column}`);
    const targetLane=verticalLanes().includes(column)?column:lane;
    const cards=uniqueVisible.filter(w=>verticalLanes().includes(column)?(lane==='Default'&&laneFor(w.id)===column):(laneFor(w.id)===lane&&boardColumn(w)===column));
    for(const w of gs53SortedCards(cards,targetLane,column)){const card=workItemCard(w,expandedChecklists.has(String(w.id)));card.dataset.gs53Lane=targetLane;card.dataset.gs53Column=column;
     card.addEventListener('dragover',e=>{e.preventDefault();e.stopPropagation();card.classList.add('gs53-drop-target');});
     card.addEventListener('dragleave',()=>card.classList.remove('gs53-drop-target'));
     card.addEventListener('drop',async e=>{e.preventDefault();e.stopPropagation();card.classList.remove('gs53-drop-target');
      const id=Number(e.dataTransfer.getData('text/plain'));if(!Number.isSafeInteger(id)||id===Number(w.id))return;
      const before=e.clientY<card.getBoundingClientRect().top+card.getBoundingClientRect().height/2;
      const moved=[...assignedSelection(),...(typeof ancestorItems==='undefined'?[]:ancestorItems)].find(x=>Number(x.id)===id);if(!moved)return;
      if(laneFor(id)!==targetLane||boardColumn(moved)!==column){
       if(verticalLanes().includes(column))await moveLaneItem(id,targetLane);else await dropOnCell(id,column,targetLane,cell);
       const refreshed=[...assignedSelection(),...(typeof ancestorItems==='undefined'?[]:ancestorItems)].find(x=>Number(x.id)===id);
       if(!refreshed||laneFor(id)!==targetLane||boardColumn(refreshed)!==column)return;
      }
      await gs53SavePosition(id,targetLane,column,w.id,before);
     });cell.append(card);}
    if(column!=='Other'){
     cell.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='move';cell.classList.add('drag-over');});
     cell.addEventListener('dragleave',e=>{if(!cell.contains(e.relatedTarget))cell.classList.remove('drag-over');});
     cell.addEventListener('drop',e=>{e.preventDefault();cell.classList.remove('drag-over');const id=Number(e.dataTransfer.getData('text/plain'));if(Number.isInteger(id)){
       const moved=[...assignedSelection(),...(typeof ancestorItems==='undefined'?[]:ancestorItems)].find(w=>Number(w.id)===id);if(!moved)return;
       const actualLane=verticalLanes().includes(column)?column:lane;
       if(boardColumn(moved)===column&&laneFor(id)===actualLane){void gs53SavePosition(id,actualLane,column,null,false);return;}
       void (async()=>{if(verticalLanes().includes(column))await moveLaneItem(id,column);else await dropOnCell(id,column,lane,cell);
        if($('boardSort').value==='manual'){const updated=[...assignedSelection(),...(typeof ancestorItems==='undefined'?[]:ancestorItems)].find(w=>Number(w.id)===id);if(updated&&laneFor(id)===actualLane&&boardColumn(updated)===column)await gs53SavePosition(id,actualLane,column,null,false);}
       })();
      }});
    }
    grid.append(cell);
   }
  }
  board.append(grid);board.scrollLeft=previousScroll;
  if(!uniqueVisible.length){const note=document.createElement('p');note.className='muted';note.textContent=assigneeKeys.length?'No cards match the assignee filter.':'No executable work items are assigned yet. Swimlanes remain visible and ready for cards.';board.prepend(note);}
 }
 renderHierarchy(assigneeKeys.length?selected.filter(w=>gs69AssigneeMatches(w,groups.withChildren.get(Number(w.id))||[],assigneeKeys)||groups.withChildren.get(Number(w.parentId))?.some(k=>gs69AssigneeMatches(k,[],assigneeKeys))):selected);
 const mode=$('boardMode').value;
 document.querySelector('.lane-toolbar').classList.toggle('hidden',mode!=='kanban');
 $('kanbanView').classList.toggle('hidden',mode!=='kanban');
 $('hierarchyView').classList.toggle('hidden',mode!=='hierarchy');
 updateKanbanScrollControls();
 // Restore after every synchronous redraw, including intermediate parent/Task
 // updates during a grouped ADO move. No focus/scrollIntoView side effects.
 restoreViewport();
}
function renderBoard(){renderHybridBoard();}
async function changeState(w,state){if(!await updateWorkItemState(w,state))return;
 if(currentSprint()?.doneDisplayIds?.[w.id]!==undefined)await setDoneDisplay(w,null);
 renderBacklog();renderBoard();void autoReportObservation(currentSprint(),reportWork());}
async function capture(){let s;try{s=requireSprint();}catch(e){return notify(e.message,true);}const missing=s.itemIds.filter(id=>![...items,...assignedItems].some(w=>w.id===id));if(missing.length)return notify(`Load all committed work items before capturing a baseline. ${missing.length} item(s) are not currently loaded.`,true);const snapshot={at:new Date().toISOString(),items:s.itemIds.map(id=>{const w=[...items,...assignedItems].find(x=>x.id===id);return {id,project:w.project,title:w.title,type:w.type,state:w.state,completionCategory:workflowColumn(w),deliveryCategory:boardColumn(w),effort:w.effort,storyPoints:w.storyPoints,parentId:w.parentId||null,remainingWork:w.remainingWork??null};})};const ok=await persist(r=>{r.sprints.find(x=>x.id===s.id).snapshots.push(snapshot);});if(ok){renderHistory();notify(`Commitment baseline captured with ${snapshot.items.length} work items at ${new Date(snapshot.at).toLocaleString()}. Open History Record to inspect it.`);}}

// Advisory sprint-readiness checks. No mutations, enforced cadence, or new persisted schema.
function renderGuidance(){
 const summary=$('guidanceSummary'),list=$('guidanceChecks');
 if(!summary||!list)return;
 list.replaceChildren();
 const sprint=registry?.sprints?.find(x=>x.id===$('sprintPicker').value);
 if(!sprint){summary.textContent='Select or save a global sprint to see its summary.';renderPlanningSteps();return;}
 const ids=sprint.itemIds||[],available=new Map([...items,...assignedItems].map(w=>[w.id,w]));
 const restored=ids.map(id=>available.get(id)).filter(Boolean);
 const executable=restored.filter(w=>!isPlanningContextType(w));
 const context=restored.filter(isPlanningContextType);
 const missing=ids.length-restored.length;
 const checks=[];
 const add=(label,detail,good=false,work=[])=>checks.push({label,detail,good,work});
 const start=$('start').value,end=$('end').value,goal=$('goal').value.trim(),status=$('status').value;
 add('Sprint objective',goal?'An objective is recorded.':'Consider defining a clear outcome for this sprint.',!!goal);
 if(start&&end){const days=Math.round((Date.parse(end+'T12:00:00')-Date.parse(start+'T12:00:00'))/86400000)+1;add('Planning window',days>0?`${days} calendar days (${start} through ${end}). No prescribed sprint duration.`:'End date is before the start date.',days>0);}else add('Planning window','Dates are optional; add a delivery window when useful.');
 add('Executable commitments',`${executable.length} restored executable items; ${context.length} Epic/Feature context items excluded from execution counts.${missing?' '+missing+' assigned items not yet loaded; totals are incomplete.':''}`,executable.length>0&&!missing,executable);
 if(missing)add('Incomplete data',`${missing} assigned items have not loaded. Progress and ownership checks are partial. Refresh work items before relying on these figures.`);
 const unassigned=executable.filter(w=>!w.assignee||w.assignee==='Unassigned');
 add('Ownership',unassigned.length?`${unassigned.length} executable items have no assignee.`:'All restored executable items have an assignee.',!unassigned.length&&!missing,unassigned);
 const finished=executable.filter(w=>/^(done|closed|resolved|accepted|completed)$/i.test(w.state||''));
 const notStarted=executable.filter(w=>/^(new|to do|proposed|approved)$/i.test(w.state||''));
 add('Execution progress',`${finished.length} of ${executable.length} restored executable items in completion states (item count, not effort). ${notStarted.length} not started.`,finished.length>0,notStarted);
 const today=new Date().toISOString().slice(0,10);
 const overdue=executable.filter(w=>{const d=w.dueDate||w.targetDate;return d&&String(d).slice(0,10)<today&&!finished.includes(w);});
 if(overdue.length)add('Past-due work',`${overdue.length} incomplete items have dates before today.`,false,overdue);
 const snapshots=sprint.snapshots||[];
 if(snapshots.length){const first=new Set((snapshots[0].items||[]).map(w=>w.id));const added=executable.filter(w=>!first.has(w.id));add('Changes since first baseline',`${added.length} restored executable items added since the first snapshot. Historical snapshots are preserved.`,!added.length,added);}else add('Commitment baseline','Capture a baseline when the team agrees on the initial commitments.');
 if(status==='Active'&&!goal)add('Active sprint review','The active sprint has no objective.');
 if(status==='Closed')add('Closure review','Review incomplete work before accepting closure.');
 summary.textContent=`${status} · ${executable.length} executable items restored · ${context.length} context items · ${missing} not loaded`;
 for(const check of checks){const li=document.createElement('li');li.className=check.good?'guidance-good':'guidance-note';const strong=document.createElement('strong');strong.textContent=check.label+': ';li.append(strong,document.createTextNode(check.detail));
 if(check.work?.length){const links=document.createElement('span');links.className='guidance-work-links';for(const w of check.work.slice(0,12)){const link=workItemLink(w);link.textContent='#'+w.id;links.append(link);}li.append(links);if(check.work.length>12)li.append(document.createTextNode(` and ${check.work.length-12} more`));}list.append(li);}
 renderPlanningSteps();
}

function guidancePreferenceKey(){const s=currentSprint();return s?`pnpc-gs-guidance-dismissed:${activeWorkspace()?.id||'default'}:${s.id}`:null;}
function renderPlanningSteps(){
 const node=$('planningSteps'),panel=$('guidancePanel'),content=$('guidanceContent'),dismiss=$('guidanceDismiss'),restore=$('guidanceRestore');
 if(!node)return;
 node.replaceChildren();const s=currentSprint(),key=guidancePreferenceKey();
 const hidden=!!(key&&localStorage.getItem(key)==='1');content.classList.toggle('hidden',hidden);dismiss.classList.toggle('hidden',hidden);restore.classList.toggle('hidden',!hidden);
 if(!s){node.textContent='Select a sprint to begin planning.';dismiss.disabled=true;return;}dismiss.disabled=false;
 const ceremonies=GS43Schedules.planning(s,activeScheduleWorkspace(),gs43Today());
 const steps=[
  {name:'Define the sprint objective',done:!!$('goal').value.trim(),help:'Describe the outcome the team intends to deliver.',target:'goal'},
  {name:'Review the planning dates',done:!!$('start').value&&!!$('end').value&&$('start').value<=$('end').value,help:'Choose a useful delivery window; no fixed sprint length is required.',target:'start'},
  {name:'Select committed work',done:(s.itemIds||[]).length>0,help:'Use Board → Backlog to browse and add work directly.',tab:'board'},
  {name:'Capture a commitment baseline',done:(s.snapshots||[]).length>0,help:'Capture a baseline once the team agrees on its initial work.',target:'capture'},
  {name:'Plan sprint ceremonies',done:ceremonies.done,completion:ceremonies.label,help:'Review any continuing workspace/project-period bookings before creating new invitations.',target:'ceremonyAssistant',scheduleId:ceremonies.scheduleId,history:ceremonies.history}
 ];
 for(const step of steps){const li=document.createElement('li');const status=document.createElement('strong');status.textContent=(step.done?'✓ Done: ':'○ To do: ')+step.name;li.append(status,document.createTextNode(' — '+(step.done?(step.completion?step.completion+'.':'Completed.'):step.help)+' '));if(!step.done||step.scheduleId){const btn=document.createElement('button');btn.type='button';btn.className='secondary';btn.textContent=step.tab?'Open Board':step.scheduleId?'View schedule':'Go to step';btn.addEventListener('click',()=>{if(step.tab){const tab=document.querySelector('[data-tab="board"]');tab?.click();}else if(step.scheduleId){const disclosure=$('gs42SavedSchedulesDisclosure');if(disclosure)disclosure.open=true;if(step.history)window.gs43HistoryExpanded=true;expandedScheduleId=step.scheduleId;renderWorkspaceSchedules();const el=$('gs43ScheduleHistory')&&step.history?$('gs43ScheduleHistory'):$('workspaceSchedules');el?.scrollIntoView({behavior:'smooth',block:'center'});}else{const el=$(step.target);el?.scrollIntoView({behavior:'smooth',block:'center'});el?.focus?.();}});li.append(btn);}node.append(li);}
}
$('guidanceDismiss').addEventListener('click',()=>{const key=guidancePreferenceKey();if(key)localStorage.setItem(key,'1');renderPlanningSteps();});
$('guidanceRestore').addEventListener('click',()=>{const key=guidancePreferenceKey();if(key)localStorage.removeItem(key);renderPlanningSteps();});

function renderHistory(){
 renderGuidance();const sp=currentSprint(),records=(sp?.snapshots||[]).map((record,index)=>({record,index})).filter(x=>!x.record.automatic);
 const btn=$('historyToggle'),root=$('history');if(btn)btn.textContent=`History Record (${records.length})`;if(!root)return;
 root.replaceChildren();if(!records.length){root.textContent='No commitment records yet. Capture a baseline to begin.';return;}
 for(const {record,index} of records.reverse()){
  const details=document.createElement('details');details.className='panel';details.style.margin='8px 0';
  const stamp=reportSnapshotTimestamp(record.at),summary=document.createElement('summary');summary.textContent=`Record ${index+1} · ${stamp?new Date(stamp).toLocaleString():'Date unavailable (legacy record)'} · ${(record.items||[]).length} work items`;details.append(summary);
  const description=document.createElement('p');description.className='muted';description.textContent='Captured source states at this point in time. This is not a restore point.';details.append(description);
  const table=document.createElement('table');const head=document.createElement('thead');const tr=document.createElement('tr');for(const label of ['ID','Project','Work item','Recorded state']){const th=document.createElement('th');th.textContent=label;tr.append(th);}head.append(tr);table.append(head);
  const body=document.createElement('tbody');for(const item of record.items||[]){const row=document.createElement('tr');for(const value of [item.id,item.project,item.title,item.state]){const td=document.createElement('td');td.textContent=String(value??'—');row.append(td);}body.append(row);}table.append(body);const wrap=document.createElement('div');wrap.style.overflowX='auto';wrap.append(table);details.append(wrap);
  const download=document.createElement('button');download.type='button';download.className='secondary';download.textContent='Download record (JSON)';download.title='Export this historical capture without changing the sprint';download.addEventListener('click',()=>{const payload={schema:'pnpc.commitment-record.v1',sprintId:sp.id,sprintName:sp.name,recordNumber:index+1,capturedAt:stamp||null,record};const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=`global-sprint-commitment-${index+1}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});details.append(download);
  const csv=document.createElement('button');csv.type='button';csv.className='secondary';csv.textContent='Download CSV';csv.title='Download this capture as a spreadsheet-compatible CSV';csv.style.marginLeft='8px';csv.addEventListener('click',()=>{
   const fields=['Capture date','Sprint','Record number','Work item ID','Project','Title','Recorded state'];
   const quote=value=>'"'+String(value??'').replace(/^[=+@\-\t\r]/,'\u0027$&').replace(/"/g,'""')+'"';
   const rows=[fields,...(record.items||[]).map(item=>[stamp||'',sp.name,index+1,item.id,item.project,item.title,item.state])];
   const content='\uFEFF'+rows.map(row=>row.map(quote).join(',')).join('\r\n');
   const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download=`global-sprint-commitment-${index+1}.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });details.append(csv);root.append(details);
 }
}
// Keep history with its originating Global Sprint card, rather than a distant panel.
$('historyToggle').closest('.row')?.after($('historyPanel'));
$('historyToggle').addEventListener('click',()=>{const panel=$('historyPanel'),show=panel.classList.contains('hidden');panel.classList.toggle('hidden',!show);$('historyToggle').setAttribute('aria-expanded',String(show));if(show)renderHistory();});

// Legacy toolbar movement is retired; lane headers own their controls.
$('configureLane').onclick=()=>{if(!currentSprint())return notify('Select a sprint first.',true);openLaneMappingList();};
$('downloadDiagnostics').onclick=downloadDiagnostics;
 $('gs66RecoveryExport').onclick=()=>void gs66ExportRecovery();
 $('gs66StorageInventory').onclick=()=>void gs66Inventory();
// Sessions remain internal; production users see only support health and exports.
$('diagnosticClear').onclick=clearDiagnostics;
initializeMeetingTimePickers();
$('auditRunButton').onclick=runAutomatedAudit;
$('auditExportButton').onclick=exportAutomatedAudit;
try{const parsed=JSON.parse(localStorage.getItem(DIAG_KEY)||'[]');diagnosticEvents=Array.isArray(parsed)?parsed.slice(-DIAG_LIMIT).map(sanitizedDiagnosticEvent).filter(Boolean):[];}catch(_){diagnosticEvents=[];}startDiagnosticSession();
window.addEventListener('error',e=>{if(/ResizeObserver loop (limit exceeded|completed with undelivered notifications)/i.test(String(e.message||'')))return;diagnostic('runtime.error',{message:String(e.message).slice(0,250)},'error');});
window.addEventListener('unhandledrejection',e=>diagnostic('runtime.rejection',{message:String(e.reason?.message||e.reason).slice(0,250)},'error'));
$('boardSort').onchange=()=>{rememberContext();renderBoard();};$('gs53SaveFeatureSettings').onclick=()=>void gs53SaveFeatureSettings();$('boardMode').onchange=()=>{rememberContext();renderBoard();};$('addLane').onclick=addLane;$('renameLane').onclick=renameLane;$('removeLane').onclick=removeLane;
$('manageProjects').onclick=toggleProjectManager;$('includeProjects').onclick=()=>moveProjects(true);$('excludeProjects').onclick=()=>moveProjects(false);$('saveProjectPreferences').onclick=saveProjectPreferences;$('newSprint').onclick=newSprint;$('saveSprint').onclick=saveSprint;$('capture').onclick=capture;$('refresh').onclick=loadItems;$('stateFilter').onchange=()=>{renderBacklog();renderSuggestions();void loadItems();};$('sprintPicker').onchange=switchSprint;
 ['sprintName','start','end','goal','status'].forEach(id=>{ $(id).addEventListener('input',()=>{updateDirty();renderGuidance();});$(id).addEventListener('change',()=>{updateDirty();renderGuidance();}); });$('search').oninput=handleSearch;

// Provide consistent immediate visual response for all action buttons.
document.addEventListener('pointerdown',e=>{const button=e.target.closest('button');if(button&&!button.disabled)button.classList.add('is-pressed');},true);
document.addEventListener('pointerup',()=>document.querySelectorAll('button.is-pressed').forEach(b=>b.classList.remove('is-pressed')),true);
document.addEventListener('pointercancel',()=>document.querySelectorAll('button.is-pressed').forEach(b=>b.classList.remove('is-pressed')),true);
document.addEventListener('click',e=>{const button=e.target.closest('button');if(!button||button.disabled)return;button.classList.add('was-activated');setTimeout(()=>button.classList.remove('was-activated'),650);},true);

$('workspacePicker').onchange=()=>void switchWorkspace();
$('createWorkspace').onclick=()=>void createWorkspace();
$('renameWorkspace').onclick=()=>void renameWorkspace();
$('archiveWorkspace').onclick=()=>void archiveWorkspace();
$('restoreWorkspace').onclick=showArchivedWorkspaces;
$('saveWorkspaceProjects').onclick=()=>void saveWorkspaceProjects();
$('saveBoardDraft').onclick=()=>void saveBoardDraft();$('resetSprintBoard').onclick=()=>void resetSprintBoard();$('restoreBoardDraft').onclick=()=>void restoreBoardDraft();$('deleteBoardDraft').onclick=()=>void deleteBoardDraft();
$('boardDensity').addEventListener('change',()=>{rememberContext();renderBoard();});

$('browseLoad').onclick=browseBacklog;
$('browseMode').onchange=()=>{rememberContext();renderBrowser();};
$('browseProject').onchange=()=>{updateBrowseProjectLinks();browserItems=[];renderBrowser();rememberContext();browseNotice('Choose Browse backlog to load this project.');};
$('project').onchange=rememberContext;
$('kanbanScrollLeft').addEventListener('click',()=>{$('board').scrollBy({left:-Math.max(260,$('board').clientWidth*.65),behavior:'smooth'});});
$('kanbanScrollRight').addEventListener('click',()=>{$('board').scrollBy({left:Math.max(260,$('board').clientWidth*.65),behavior:'smooth'});});
$('board').addEventListener('scroll',updateKanbanScrollControls,{passive:true});
window.addEventListener('resize',gs55ResizeBoardColumns);

$('lanePurpose').addEventListener('change',()=>{const preset=LANE_PRESETS[$('lanePurpose').value];if(preset)$('laneCategory').value=preset;refreshLaneOverride();});
$('laneCategory').addEventListener('change',()=>{$('laneOverrideAccept').checked=false;refreshLaneOverride();});
$('laneSave').onclick=()=>void commitLaneEditor();$('laneCancel').onclick=closeLaneDialog;

// v0.3.20: tab navigation and sprint-scoped ceremony records.
let selectedCeremonyId=null;let selectedWorkspaceMeeting=null;let expandedScheduleId=null;let calendarScheduleId=null;
// Optional relevant-people suggestions. People.Read does not grant access to mailbox contents.
// The Microsoft Search person endpoint requires broader Mail.Read consent; do not request it for autocomplete.
let peopleLookupEnabled=false,peopleLookupTimer=null,peopleLookupSerial=0;
const PEOPLE_LOOKUP_PREF='pnpc-gs-people-suggestions-v1';
function peopleLookupPreferenceKey(){
 const account=m365Account?.homeAccountId||m365Account?.username;
 return account?PEOPLE_LOOKUP_PREF+':'+String(account).toLowerCase():null;
}
function peopleLookupSetUI(message=''){
 const button=$('contactLookupEnable');
 if(button){button.textContent=peopleLookupEnabled?'Remove Permissions':'Enable Outlook Recipient Suggestions';
  button.setAttribute('aria-pressed',String(peopleLookupEnabled));}
 if(message)peopleLookupClear(message);
}
function peopleLookupClear(message=''){
 const results=$('contactLookupResults');if(results){results.replaceChildren();results.hidden=true;}
 if(message)$('contactLookupStatus').textContent=message;
}
function peopleLookupTerm(){
 const input=$('ceremonyParticipants');const part=(input?.value||'').split(/[,;\n]/).pop().trim();
 return part.length>=2?part:'';
}
async function peopleLookupRestore(){
 peopleLookupEnabled=false;++peopleLookupSerial;
 const key=peopleLookupPreferenceKey();
 try{
  if(key&&localStorage.getItem(key)==='enabled'){
   await m365Client.acquireTokenSilent({account:m365Account,scopes:['People.Read']});
   peopleLookupEnabled=true;
  }
 }catch(e){diagnostic('m365.people.silent_unavailable',{message:String(e.message||e)},'warn');}
 peopleLookupSetUI(peopleLookupEnabled?'Recipient suggestions ready.':'Enable suggestions to look up people from Microsoft 365.');
}
async function peopleLookupEnable(){
 if(!m365Client||!m365Account){peopleLookupClear('Connect Microsoft 365 in Configuration first.');return;}
 const button=$('contactLookupEnable');button.disabled=true;
 try{
  const key=peopleLookupPreferenceKey();
  if(peopleLookupEnabled){
   // This disables this application's feature and removes its saved preference.
   // Microsoft tenant/account consent is managed separately in Microsoft account settings.
   if(key)localStorage.removeItem(key);
   peopleLookupEnabled=false;++peopleLookupSerial;
   peopleLookupSetUI('Recipient suggestions disabled locally. To revoke Microsoft consent, manage app permissions in your Microsoft account or tenant.');
  }else{
   await m365Client.acquireTokenPopup({account:m365Account,scopes:['People.Read']});
   peopleLookupEnabled=true;
   if(key)localStorage.setItem(key,'enabled');
   peopleLookupSetUI('Recipient suggestions enabled. Type at least two characters.');
   void peopleLookupSearch();
  }
 }catch(e){peopleLookupClear('Recipient suggestions could not be changed. Manual email entry remains available.');}
 finally{button.disabled=false;}
}
async function peopleLookupSearch(){
 const term=peopleLookupTerm(),seq=++peopleLookupSerial;
 if(!peopleLookupEnabled||!m365Account||term.length<2){peopleLookupClear(peopleLookupEnabled?'Type at least two characters of a name or email.':'Manual email entry remains available.');return;}
 $('contactLookupStatus').textContent='Searching relevant people from your Microsoft 365 account…';
 try{
  const token=(await m365Client.acquireTokenSilent({account:m365Account,scopes:['People.Read']})).accessToken;
  const params=new URLSearchParams({'$search':'"'+term.replace(/"/g,'')+'"','$top':'15'});
  const response=await fetch('https://graph.microsoft.com/v1.0/me/people?'+params.toString(),{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
  if(!response.ok)throw Error('Microsoft Graph people request failed ('+response.status+').');
  const data=await response.json();if(seq!==peopleLookupSerial)return;
  const results=$('contactLookupResults');results.replaceChildren();const seen=new Set();
  for(const person of data.value||[]){
   const addresses=[person.scoredEmailAddresses?.[0]?.address,person.emailAddresses?.[0]?.address,person.emailAddress,person.userPrincipalName];
   const email=addresses.map(x=>String(x||'').trim()).find(x=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
   if(!email||seen.has(email.toLowerCase()))continue;seen.add(email.toLowerCase());
   const option=document.createElement('button');option.type='button';option.className='secondary';option.setAttribute('role','option');
   option.textContent=(person.displayName||email)+' · '+email;
   option.addEventListener('click',()=>{
    const input=$('ceremonyParticipants');const pieces=input.value.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean);
    if(pieces.length&&pieces[pieces.length-1].toLowerCase()===term.toLowerCase())pieces.pop();
    if(!pieces.some(x=>x.toLowerCase()===email.toLowerCase()))pieces.push(email);
    input.value=pieces.join(', ')+(pieces.length?', ':'');input.focus();peopleLookupClear('Recipient added. Continue typing to add more.');
   });results.append(option);
  }
  results.hidden=!results.children.length;
  $('contactLookupStatus').textContent=results.children.length?results.children.length+' suggested recipient(s). Select one to add.':'No relevant people found. You can enter any email address manually.';
 }catch(e){if(seq===peopleLookupSerial)peopleLookupClear('Recipient suggestions unavailable. Manual email entry still works.');}
}
$('contactLookupEnable').addEventListener('click',()=>void peopleLookupEnable());
$('ceremonyParticipants').addEventListener('input',()=>{
 clearTimeout(peopleLookupTimer);peopleLookupClear();
 peopleLookupTimer=setTimeout(()=>void peopleLookupSearch(),350);
});
const GS_TAB_STORAGE='pnpc-gs-tab';
const GS_TAB_PERSIST='pnpc-gs-last-tab-v1';
let navigationGeneration=0;
function readStartupTab(){
 for(const [store,key] of [[()=>sessionStorage,GS_TAB_STORAGE],[()=>localStorage,GS_TAB_PERSIST]]){
  try{const value=store().getItem(key);if(GS_VALID_TABS.includes(value))return value;}
  catch(error){diagnostic('ui.tab.storage_read_failed',{reason:String(error?.name||'storage')},'warn');}
 }
 return '';
}
function saveTabPreference(name){
 for(const [store,key] of [[()=>sessionStorage,GS_TAB_STORAGE],[()=>localStorage,GS_TAB_PERSIST]]){
  try{store().setItem(key,name);}catch(error){diagnostic('ui.tab.storage_write_failed',{reason:String(error?.name||'storage')},'warn');}
 }
}
const CEREMONY_FIELDS=['ceremonyType','ceremonyTitle','ceremonyDate','ceremonyTime','ceremonyDuration','ceremonyParticipants','ceremonySecondary','ceremonyStatus','ceremonyAgenda','ceremonyOutcome'];
const GS_VALID_TABS=['board','planning','reports','gantt','demo','configuration','support'];
let requestedTab='board';
// Keep the initial navigation shell concealed until the saved tab is applied.
let startupTabReady=false;
function showTab(name,remember=true){
 if(name!=='board')gs70SetAssigneeOpen(false);
 if(!GS_VALID_TABS.includes(name))name='board';
 diagnostic('ui.tab.opened',{tab:name});
 document.querySelectorAll('.gs-tab').forEach(b=>{const on=b.dataset.tab===name;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;});
 document.querySelectorAll('.gs-tab-panel').forEach(p=>p.classList.toggle('hidden',p.id!=='tab-'+name));
 if(name==='reports'){renderSprintHealth();renderTimeline();renderGanttHealth();requestAnimationFrame(()=>{if(!document.getElementById('tab-reports')?.classList.contains('hidden')){renderVelocityBurndown();diagnostic('reports.visible_tab_render',{sprintId:currentSprint()?.id||null});}});}if(name==='gantt'){ganttSyncProjects();renderGantt();if(ganttLoadedKey!==activeWorkspaceId&&!ganttBusy)void ganttLoad();}if(name==='planning'){renderCeremonies();renderSprintHealth();}if(name==='board')renderBoard();
 if(remember){requestedTab=name;saveTabPreference(name);rememberContext();}
 if(startupTabReady)document.body.classList.remove('gs-initializing');
}
function activateTab(name){
 if(!GS_VALID_TABS.includes(name))name='board';
 // Restricted tab buttons are disabled by renderRoomAccess; never redirect.
 if(ROOM_ENFORCE_PREVIEW&&roomStatus&&!roomAccessAllowed()&&['board','planning','reports','gantt','demo'].includes(name))return;
 navigationGeneration++;requestedTab=name;showTab(name,true);
}
document.querySelectorAll('.gs-tab').forEach(b=>{
 b.addEventListener('click',()=>activateTab(b.dataset.tab));
 b.addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const tabs=[...document.querySelectorAll('.gs-tab')].filter(tab=>!tab.disabled&&!tab.classList.contains('hidden'));
  const index=tabs.indexOf(b);if(index<0)return;
  const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
  event.preventDefault();tabs[next].focus();activateTab(tabs[next].dataset.tab);
 });
});
// Initial tab rendering occurs only after module evaluation and context hydration in init().
let referenceCalendarMonth='';
function renderMeetingReferenceCalendar(){
 const host=$('meetingReferenceCalendar');if(!host)return;
 const chosen=$('ceremonyDate').value||reportToday();
 if(!/^\d{4}-\d{2}-\d{2}$/.test(chosen))return;
 if(!referenceCalendarMonth)referenceCalendarMonth=chosen.slice(0,7);
 const [year,month]=referenceCalendarMonth.split('-').map(Number);
 const first=new Date(Date.UTC(year,month-1,1)),offset=(first.getUTCDay()+6)%7,days=new Date(Date.UTC(year,month,0)).getUTCDate();
 const existing=[...(activeScheduleWorkspace()?.meetingSchedules||[]).flatMap(x=>x.meetings||[]),...(currentSprint()?.ceremonies||[])];
 const onDate=new Map();for(const m of existing){if(!m.date)continue;onDate.set(m.date,(onDate.get(m.date)||[]).concat(m.title||m.type||'Meeting'));}
 // Show a preview of the selected native Outlook recurrence without creating events.
 const repeat=$('ceremonyRepeat')?.value||'none',end=$('ceremonyRepeatEnd')?.value||'',selected=$('ceremonyDate')?.value||'';
 const weekdays=new Set([...document.querySelectorAll('#ceremonyWeekdays input:checked')].map(x=>x.value));
 const dayNames=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
 const preview=new Set();
 if(repeat!=='none'&&selected&&end&&end>=selected){const interval=repeat==='weekly'?1:Math.max(1,Number($('ceremonyInterval')?.value)||2);const anchor=new Date(selected+'T12:00:00Z');
  for(let d=1;d<=days;d++){const date=`${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;if(date<selected||date>end)continue;const dateObj=new Date(date+'T12:00:00Z');const weeks=Math.floor((dateObj-anchor)/604800000);if(weeks<0||weeks%interval!==0)continue;const dow=dayNames[dateObj.getUTCDay()];if(repeat==='weekly'?weekdays.has(dow):dateObj.getUTCDay()===anchor.getUTCDay())preview.add(date);}
 }
 host.replaceChildren();const toolbar=document.createElement('div');toolbar.className='row gs-calendar-toolbar';
 const prev=document.createElement('button'),next=document.createElement('button'),heading=document.createElement('strong');prev.type=next.type='button';prev.className=next.className='secondary';prev.textContent='‹';next.textContent='›';heading.textContent=first.toLocaleDateString(undefined,{month:'long',year:'numeric',timeZone:'UTC'});toolbar.append(prev,heading,next);host.append(toolbar);
 const navigate=delta=>{const d=new Date(Date.UTC(year,month-1+delta,1));referenceCalendarMonth=d.toISOString().slice(0,7);renderMeetingReferenceCalendar();};prev.onclick=()=>navigate(-1);next.onclick=()=>navigate(1);
 const grid=document.createElement('div');grid.className='gs-meeting-calendar-grid';
 for(const day of ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']){const label=document.createElement('strong');label.textContent=day;grid.append(label);}
 for(let i=0;i<offset;i++)grid.append(document.createElement('span'));
 for(let d=1;d<=days;d++){const date=`${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;const b=document.createElement('button');b.type='button';b.textContent=String(d);b.className='gs-calendar-day'+(date===chosen?' selected':'')+(onDate.has(date)?' has-meeting':'')+(preview.has(date)?' proposed-occurrence':'');b.title=onDate.has(date)?onDate.get(date).join(' · '):preview.has(date)?'Proposed recurring meeting · '+date:'Choose '+date;b.onclick=()=>{$('ceremonyDate').value=date;renderMeetingReferenceCalendar();renderRecurrenceExplanation();};grid.append(b);}
 host.append(grid);
 const note=document.createElement('small');note.className='muted';note.textContent='Blue dates contain saved meeting records; outlined dates preview the proposed recurrence. Existing Outlook series occurrences are not fetched.';host.append(note);
}
function renderRecurrenceExplanation(){
 const host=$('ceremonyRecurrenceExplanation');if(!host)return;
 const mode=$('ceremonyRepeat').value,days=[...document.querySelectorAll('#ceremonyWeekdays input:checked')].map(x=>x.parentElement.textContent.trim());
 const type=$('ceremonyType').value,standup=/standup/i.test(type);
 renderMeetingReferenceCalendar();host.textContent=mode==='none'?'One meeting on the selected date.':mode==='weekly'?`Repeats every week${days.length?' on '+days.join(', '):' (choose at least one weekday)'}. One Outlook series, not separate weekly bookings.`:`Repeats every ${Number($('ceremonyInterval').value)||2} week(s) on the selected weekday. Intended for regular sprint ceremonies, not weekly standups.`;
 const interval=$('ceremonyInterval').closest('div');if(interval)interval.classList.toggle('hidden',mode!=='sprint');
 const weekdays=$('ceremonyWeekdays').closest('div');if(weekdays)weekdays.classList.toggle('hidden',mode!=='weekly');
 const end=$('ceremonyRepeatEnd').closest('div');if(end)end.classList.toggle('hidden',mode==='none');
 if(standup&&mode==='sprint')host.textContent+=' Standups normally repeat weekly; select Weekly on selected days instead.';
}
for(const id of ['ceremonyRepeat','ceremonyInterval','ceremonyRepeatEnd'])$(id)?.addEventListener('change',renderRecurrenceExplanation);
$('ceremonyType')?.addEventListener('change',()=>{if(!selectedCeremonyId&&/standup/i.test($('ceremonyType').value)&&$('ceremonyRepeat').value==='none'){$('ceremonyRepeat').value='weekly';document.querySelectorAll('#ceremonyWeekdays input').forEach(x=>x.checked=['monday','tuesday','wednesday','thursday','friday'].includes(x.value));}renderRecurrenceExplanation();});
document.querySelectorAll('#ceremonyWeekdays input').forEach(x=>x.addEventListener('change',renderRecurrenceExplanation));
$('ceremonyDate').addEventListener('change',()=>{referenceCalendarMonth=$('ceremonyDate').value.slice(0,7);renderMeetingReferenceCalendar();renderRecurrenceExplanation();});
function ceremonyForm(){return {type:$('ceremonyType').value,title:$('ceremonyTitle').value.trim(),date:$('ceremonyDate').value,time:$('ceremonyTime').value,duration:Number($('ceremonyDuration').value)||30,participants:$('ceremonyParticipants').value.trim(),secondary:$('ceremonySecondary').value,status:$('ceremonyStatus').value,agenda:$('ceremonyAgenda').value.trim(),outcome:$('ceremonyOutcome').value.trim(),repeat:$('ceremonyRepeat').value,repeatInterval:Number($('ceremonyInterval').value)||1,repeatDays:[...document.querySelectorAll('#ceremonyWeekdays input:checked')].map(x=>x.value),repeatEnd:$('ceremonyRepeatEnd').value};}
function resetCeremony(){selectedCeremonyId=null;selectedWorkspaceMeeting=null;for(const id of CEREMONY_FIELDS){const el=$(id);if(el.tagName==='SELECT')el.selectedIndex=0;else el.value='';}$('ceremonyDuration').value='30';$('ceremonyRepeat').value='none';$('ceremonyInterval').value='2';$('ceremonyRepeatEnd').value='';document.querySelectorAll('#ceremonyWeekdays input').forEach(x=>x.checked=false);$('ceremonyEditStatus').textContent='New meeting record';referenceCalendarMonth='';renderMeetingReferenceCalendar();renderRecurrenceExplanation();$('saveCeremony').textContent='Save ceremony';}
function editCeremony(id,source=null){$('ceremonyPanel').open=true;const s=currentSprint();const w=activeScheduleWorkspace();const found=source?{record:w?.meetingSchedules?.find(x=>x.id===source)?.meetings?.find(x=>x.id===id),scheduleId:source}:((s?.ceremonies||[]).some(x=>x.id===id)?{record:s.ceremonies.find(x=>x.id===id)}:findWorkspaceMeeting(id));const c=found?.record;if(!c)return;selectedCeremonyId=id;selectedWorkspaceMeeting=found.scheduleId||null;const map={ceremonyType:c.type,ceremonyTitle:c.title,ceremonyDate:c.date,ceremonyTime:c.time,ceremonyDuration:c.duration,ceremonyParticipants:c.participants,ceremonySecondary:c.secondary,ceremonyStatus:c.status,ceremonyAgenda:c.agenda,ceremonyOutcome:c.outcome};for(const [key,value] of Object.entries(map)){if(key==='ceremonyTime')populateMeetingTimePicker($(key),value||'09:30');else $(key).value=value??'';}$('ceremonyRepeat').value=c.repeat||'none';$('ceremonyInterval').value=c.repeatInterval||2;$('ceremonyRepeatEnd').value=c.repeatEnd||'';document.querySelectorAll('#ceremonyWeekdays input').forEach(x=>x.checked=(c.repeatDays||[]).includes(x.value));referenceCalendarMonth=(c.date||'').slice(0,7);renderMeetingReferenceCalendar();renderRecurrenceExplanation();$('ceremonyEditStatus').textContent=selectedWorkspaceMeeting?'Editing workspace schedule meeting':'Editing saved ceremony';$('saveCeremony').textContent=c.outlook?.state==='booked'?'Update ceremony & Outlook':'Update ceremony';$('ceremonyPanel').scrollIntoView({block:'start',behavior:'smooth'});}
function findWorkspaceMeeting(id){for(const sc of activeScheduleWorkspace()?.meetingSchedules||[]){const record=(sc.meetings||[]).find(m=>m.id===id);if(record)return {record,scheduleId:sc.id};}return null;}
async function saveCeremony(){const linked=selectedCeremonyId?outlookCeremonyRecord(selectedCeremonyId,selectedWorkspaceMeeting):null;if(linked?.outlook?.state==='booked')return outlookUpdateCeremony(selectedCeremonyId,selectedWorkspaceMeeting,ceremonyForm());if(linked?.outlook?.state)return notify('This Outlook operation needs review before editing.',true);const sp=currentSprint(),w=activeScheduleWorkspace();if(!sp&&!selectedWorkspaceMeeting)return notify('Select a sprint or existing meeting.',true);const c=ceremonyForm();if(c.date&&c.time){try{outlookLocalTime(c.date,c.time,c.duration);}catch(e){return notify(String(e.message||e),true);}}if(c.secondary===c.type)return notify('Choose a different secondary ceremony purpose.',true);if(c.duration<5||c.duration>480)return notify('Duration must be 5–480 minutes.',true);if(c.status==='Scheduled externally'&&!c.date)return notify('Enter a date for an externally scheduled meeting.',true);const id=selectedCeremonyId||crypto.randomUUID();const scheduleId=selectedWorkspaceMeeting;const now=new Date().toISOString();const ok=await persist(r=>{if(scheduleId){const target=r.workspaces.find(x=>x.id===w.id)?.meetingSchedules?.find(x=>x.id===scheduleId)?.meetings?.find(x=>x.id===id);if(!target)throw Error('Workspace meeting no longer exists.');Object.assign(target,c,{updatedAt:now,manuallyEdited:true});}else{const target=r.sprints.find(x=>x.id===sp.id);target.ceremonies ||= [];const existing=target.ceremonies.find(x=>x.id===id);if(existing)Object.assign(existing,c,{updatedAt:now});else target.ceremonies.push({...c,id,createdAt:now,updatedAt:now});}},false);if(ok){resetCeremony();renderCeremonies();renderWorkspaceSchedules();renderCeremonyInsights();renderPmAssistance();notify('Meeting record saved. No Outlook event was created.');}}
async function deleteCeremony(id,scheduleId=null){const linked=outlookCeremonyRecord(id,scheduleId);if(linked?.outlook?.state&&linked.outlook.state!=='cancelled')return meetingActionFeedback(id,scheduleId,'Cancel the Outlook meeting and confirm cancellation before removing this record. Unresolved Outlook operations must be reviewed first.',true);const sp=currentSprint(),w=activeScheduleWorkspace();if(!confirm(linked?.outlook?.state==='cancelled'?'Remove this cancelled meeting from Global Sprints? Its Outlook event has already been cancelled.':'Remove this meeting record from Global Sprints?'))return;const ok=await persist(r=>{if(scheduleId){const sc=r.workspaces.find(x=>x.id===w.id)?.meetingSchedules?.find(x=>x.id===scheduleId);if(!sc)throw Error('Schedule missing.');const meeting=(sc.meetings||[]).find(x=>x.id===id);if(!meeting)throw Error('Meeting no longer exists.');if(meeting.outlook?.state&&meeting.outlook.state!=='cancelled')throw Error('Outlook event is not cancelled.');sc.meetings=(sc.meetings||[]).filter(x=>x.id!==id);}else{const target=r.sprints.find(x=>x.id===sp?.id);if(!target)throw Error('Sprint missing.');const meeting=(target.ceremonies||[]).find(x=>x.id===id);if(!meeting)throw Error('Meeting no longer exists.');if(meeting.outlook?.state&&meeting.outlook.state!=='cancelled')throw Error('Outlook event is not cancelled.');target.ceremonies=(target.ceremonies||[]).filter(x=>x.id!==id);}},false);if(ok){if(selectedCeremonyId===id)resetCeremony();renderCeremonies();renderWorkspaceSchedules();renderCeremonyInsights();renderPmAssistance();notify('Meeting record removed from Planning.');}}

// Outlook event creation is intentionally explicit. The internal ceremony is saved first.
// A pending operation is persisted BEFORE calling Graph, so an uncertain response cannot
// cause an accidental second invitation. Do not automatically retry an uncertain POST.
let outlookBookingBusy=false;
function outlookCeremonyRecord(id,scheduleId=null){
 const w=activeScheduleWorkspace(),sp=currentSprint();
 return scheduleId
  ? w?.meetingSchedules?.find(x=>x.id===scheduleId)?.meetings?.find(x=>x.id===id)
  : sp?.ceremonies?.find(x=>x.id===id);
}
function outlookAttendees(raw){
 const values=String(raw||'').split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean);
 const unique=[...new Set(values.map(s=>s.toLowerCase()))];
 if(unique.some(s=>!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)))
  throw Error('Participants must be email addresses separated by commas or semicolons. Remove names without email addresses.');
 return unique.map(address=>({emailAddress:{address},type:'required'}));
}
function outlookLocalTime(date,time,duration){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!/^\d{2}:\d{2}$/.test(time||''))throw Error('Enter a meeting date and time.');
 const hour=Number(time.slice(0,2)),minute=Number(time.slice(3,5));
 if(hour>23||minute>59)throw Error('Invalid meeting time.');
 const start=new Date(`${date}T${time}:00`);
 if(!Number.isFinite(start.getTime())||start.getFullYear()!==Number(date.slice(0,4))||start.getMonth()+1!==Number(date.slice(5,7))||start.getDate()!==Number(date.slice(8,10))||start.getHours()!==hour||start.getMinutes()!==minute)throw Error('Invalid or nonexistent local meeting date/time (check daylight saving time).');
 const mins=Number(duration);
 if(!Number.isFinite(mins)||mins<5||mins>480)throw Error('Meeting duration must be 5–480 minutes.');
 const end=new Date(start.getTime()+mins*60000);
 // Graph accepts ISO UTC; the user's browser timezone determines the local meeting time.
 return {start:{dateTime:start.toISOString().replace(/\.\d{3}Z$/,'Z'),timeZone:'UTC'},end:{dateTime:end.toISOString().replace(/\.\d{3}Z$/,'Z'),timeZone:'UTC'}};
}
const OUTLOOK_DAYS=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
function outlookNativeRecurrence(c){
 if(!c.repeat||c.repeat==='none')return null;
 if(!['weekly','sprint'].includes(c.repeat))throw Error('Unsupported Outlook recurrence pattern.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(c.repeatEnd||''))throw Error('Choose a recurrence end date.');
 const first=new Date(c.date+'T12:00:00'),last=new Date(c.repeatEnd+'T12:00:00');
 if(!Number.isFinite(first.getTime())||!Number.isFinite(last.getTime())||last<first)throw Error('Recurrence end date must be on or after the first meeting.');
 const interval=c.repeat==='weekly'?1:Number(c.repeatInterval);
 if(!Number.isInteger(interval)||interval<1||interval>52)throw Error('Repeat interval must be 1–52 weeks.');
 const days=c.repeat==='weekly'?[...new Set(c.repeatDays||[])]:[OUTLOOK_DAYS[first.getDay()]];
 if(!days.length||days.some(d=>!OUTLOOK_DAYS.includes(d)))throw Error('Select at least one valid recurring weekday.');
 if(!days.includes(OUTLOOK_DAYS[first.getDay()]))throw Error('The first meeting date must fall on a selected recurrence weekday.');
 // Graph recurrence uses the Outlook mailbox timezone; explicit timezone conversion
 // requires a verified Windows timezone mapping, not an assumed browser locale.
 const browserTz=Intl.DateTimeFormat().resolvedOptions().timeZone;
 const windowsTz={'America/Toronto':'Eastern Standard Time','America/New_York':'Eastern Standard Time','America/Detroit':'Eastern Standard Time','America/Chicago':'Central Standard Time','America/Winnipeg':'Central Standard Time','America/Denver':'Mountain Standard Time','America/Edmonton':'Mountain Standard Time','America/Los_Angeles':'Pacific Standard Time','America/Vancouver':'Pacific Standard Time','UTC':'UTC','Etc/UTC':'UTC'};
 const tz=windowsTz[browserTz];
 if(!tz)throw Error('Outlook recurrence timezone is not yet mapped for '+(browserTz||'this browser')+'. Choose a supported timezone before scheduling.');
 return {pattern:{type:'weekly',interval,daysOfWeek:days,firstDayOfWeek:'monday'},range:{type:'endDate',startDate:c.date,endDate:c.repeatEnd,recurrenceTimeZone:tz}};
}
function outlookEventPayload(c){
 const recurrence=outlookNativeRecurrence(c);
 let times=outlookLocalTime(c.date,c.time,c.duration||30);
 if(recurrence){
  // A recurring series must retain the selected WALL-CLOCK time through DST.
  // Sending UTC start/end with a local recurrence zone can shift future instances.
  const start=new Date(`${c.date}T${c.time}:00`);
  const end=new Date(start.getTime()+Number(c.duration||30)*60000);
  const localStamp=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:00`;
  const zone=recurrence.range.recurrenceTimeZone;
  times={start:{dateTime:localStamp(start),timeZone:zone},end:{dateTime:localStamp(end),timeZone:zone}};
 }
 return {subject:(c.title||c.type||'Global Sprints meeting').slice(0,120),
  body:{contentType:'Text',content:[c.agenda||'',c.secondary?'Combined ceremony: '+c.secondary:'','Scheduled from PNPC Global Sprints'].filter(Boolean).join('\n\n')},
  ...times,attendees:outlookAttendees(c.participants),isOnlineMeeting:true,onlineMeetingProvider:'teamsForBusiness',...(recurrence?{recurrence}:{})};
}
function outlookTarget(r,id,scheduleId,workspaceId,sprintId){
 return scheduleId?r.workspaces.find(x=>x.id===workspaceId)?.meetingSchedules?.find(x=>x.id===scheduleId)?.meetings?.find(x=>x.id===id):r.sprints.find(x=>x.id===sprintId)?.ceremonies?.find(x=>x.id===id);
}
async function outlookGraph(method,path,body,extraHeaders={}){
 const token=await m365GraphToken();
 const response=await fetch('https://graph.microsoft.com/v1.0'+path,{method,headers:{Authorization:'Bearer '+token,Accept:'application/json',...extraHeaders,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 if(!response.ok)throw serviceHttpError('Microsoft Graph',response.status);
 return response.status===204?null:response.json();
}
// A Graph create can succeed while the shared registry save fails. Keep only
// identifiers needed to reconcile the already-created event; never store tokens.
const OUTLOOK_RECOVERY_KEY='pnpc-gs-outlook-recovery-v1';
function outlookRecoveryEntries(){
 try{const rows=JSON.parse(localStorage.getItem(OUTLOOK_RECOVERY_KEY)||'[]');return Array.isArray(rows)?rows.filter(x=>x&&typeof x.operationId==='string'&&typeof x.eventId==='string'):[];}
 catch{return [];}
}
function outlookRecoveryRecord(entry){
 try{const rows=outlookRecoveryEntries().filter(x=>x.operationId!==entry.operationId);
  rows.push(entry);localStorage.setItem(OUTLOOK_RECOVERY_KEY,JSON.stringify(rows.slice(-40)));return true;
 }catch(e){diagnostic('m365.recovery.storage_failed',{errorCode:'storage_unavailable',operation:'save'},'warn');return false;}
}
function outlookRecoveryClear(operationId){
 try{localStorage.setItem(OUTLOOK_RECOVERY_KEY,JSON.stringify(outlookRecoveryEntries().filter(x=>x.operationId!==operationId)));}
 catch(e){diagnostic('m365.recovery.storage_failed',{errorCode:'storage_unavailable',operation:'delete'},'warn');}
}
async function outlookReconcile(id,scheduleId=null){
 const c=outlookCeremonyRecord(id,scheduleId),o=c?.outlook;
 if(!o||!['pending','sync-pending','cancel-pending'].includes(o.state))return notify('This meeting has no pending Outlook operation.',true);
 if(!m365Account||!o.calendarId)return notify('Connect the Outlook account associated with this meeting.',true);
 if(o.accountId!==(m365Account.homeAccountId||m365Account.username))return notify('Reconnect the Microsoft 365 account used to book this meeting.',true);
 if(outlookBookingBusy)return notify('Another Outlook operation is in progress.',true);
 outlookBookingBusy=true;
 try{
  let event=null;
  if(o.eventId){try{event=await outlookGraph('GET','/me/calendars/'+encodeURIComponent(o.calendarId)+'/events/'+encodeURIComponent(o.eventId));}catch(e){if(!String(e).includes('404'))throw e;}}
  else if(o.operationId){
   const recovery=outlookRecoveryEntries().find(x=>x.operationId===o.operationId&&x.calendarId===o.calendarId&&x.accountId===o.accountId&&x.meetingId===id&&x.scheduleId===(scheduleId||null));
   if(recovery){
    try{event=await outlookGraph('GET','/me/calendars/'+encodeURIComponent(o.calendarId)+'/events/'+encodeURIComponent(recovery.eventId));}
    catch(e){if(!String(e.message||e).includes('404'))throw e;}
   }
   if(event){/* Verified exact Graph event ID from the original operation. */}
   else{
   // transactionId is a Graph idempotency key, but not a query filter.
   // Do not guess by subject/time: multiple events may share those fields.
   notify('The original booking result is uncertain. Check Outlook for the event; automatic matching without an event ID would risk linking the wrong meeting.',true);return;
   }
  }
  if(o.state==='cancel-pending'&&!event){
   const ok=await persist(r=>{const t=outlookTarget(r,id,scheduleId,activeWorkspaceId,currentSprint()?.id);if(!t||t.outlook?.operationId!==o.operationId)throw Error('Meeting changed.');t.outlook={...o,state:'cancelled',cancelledAt:new Date().toISOString()};t.status='Cancelled';},false);
   if(ok)notify('Outlook cancellation reconciled.');return;
  }
  if(!event)return notify('The Outlook event could not be located. No changes were made.',true);
  if(o.state==='sync-pending'){
   if(!o.pendingChanges)return notify('Pending update details are unavailable. Verify the Outlook event manually before changing the ceremony.',true);
   const expected=outlookEventPayload(o.pendingChanges);
   const sameTime=(a,b)=>Number.isFinite(Date.parse(a))&&Number.isFinite(Date.parse(b))&&Math.abs(Date.parse(a)-Date.parse(b))<1000;
   const actualAttendees=(event.attendees||[]).map(x=>(x.emailAddress?.address||'').toLowerCase()).sort();
   const wantedAttendees=expected.attendees.map(x=>x.emailAddress.address.toLowerCase()).sort();
   const matches=event.subject===expected.subject&&sameTime((event.start?.dateTime||'').replace(/Z?$/,'Z'),expected.start.dateTime)&&sameTime((event.end?.dateTime||'').replace(/Z?$/,'Z'),expected.end.dateTime)&&JSON.stringify(actualAttendees)===JSON.stringify(wantedAttendees);
   if(!matches)return notify('Outlook does not yet match the requested update (title, time, or attendees). The operation remains pending. Review the Outlook event before proceeding.',true);
   const ok=await persist(r=>{const t=outlookTarget(r,id,scheduleId,activeWorkspaceId,currentSprint()?.id);if(!t||t.outlook?.operationId!==o.operationId)throw Error('Meeting changed.');Object.assign(t,o.pendingChanges,{updatedAt:new Date().toISOString(),outlook:{...o,state:'booked',pendingChanges:null,eventId:event.id,webLink:event.webLink||o.webLink||'',syncedAt:new Date().toISOString()}});},false);
   if(ok)notify('Outlook update verified and ceremony changes recovered.');return;
  }
  const ok=await persist(r=>{const t=outlookTarget(r,id,scheduleId,activeWorkspaceId,currentSprint()?.id);if(!t||t.outlook?.operationId!==o.operationId)throw Error('Meeting changed.');t.outlook={...o,state:'booked',eventId:event.id,webLink:event.webLink||o.webLink||'',syncedAt:new Date().toISOString()};t.status='Scheduled externally';},false);
  if(ok){outlookRecoveryClear(o.operationId);notify('Outlook event confirmed and meeting link restored.');}
 }catch(e){notify('Reconciliation failed: '+String(e.message||e),true);}finally{outlookBookingBusy=false;renderCeremonies();renderWorkspaceSchedules();}
}
async function outlookUpdateCeremony(id,scheduleId,c){
 const previous=outlookCeremonyRecord(id,scheduleId),o=previous?.outlook;
 if(!o||o.state!=='booked'||!o.eventId)return notify('This meeting is not ready for Outlook updates.',true);
 if(!m365Account||o.accountId!==(m365Account.homeAccountId||m365Account.username))return meetingActionFeedback(id,scheduleId,'Connect the Microsoft 365 account that owns this booking.',true);
 let payload;try{payload=outlookEventPayload(c);}catch(e){return notify(String(e.message||e),true);}
 if(outlookBookingBusy)return notify('An Outlook operation is in progress.',true);
 if(!confirm(o.recurring?'Update the ENTIRE recurring Outlook series? Outlook may send updated invitations for future occurrences.':'Update this existing Outlook event? Outlook may send updated invitations to attendees.'))return;
 outlookBookingBusy=true;
 const w=activeScheduleWorkspace(),sp=currentSprint(),operationId=crypto.randomUUID();
 try{
  const marked=await persist(r=>{const t=outlookTarget(r,id,scheduleId,w?.id,sp?.id);if(t?.outlook?.state!=='booked'||t.outlook.eventId!==o.eventId)throw Error('Meeting was modified.');t.outlook={...t.outlook,state:'sync-pending',operationId,pendingChanges:c};},false);
  if(!marked)return;
  await outlookGraph('PATCH','/me/calendars/'+encodeURIComponent(o.calendarId)+'/events/'+encodeURIComponent(o.eventId),payload);
  const saved=await persist(r=>{const t=outlookTarget(r,id,scheduleId,w?.id,sp?.id);if(t?.outlook?.operationId!==operationId)throw Error('Meeting changed during synchronization.');Object.assign(t,c,{updatedAt:new Date().toISOString(),outlook:{...o,state:'booked',syncedAt:new Date().toISOString()}});},false);
  if(saved){resetCeremony();notify('Existing Outlook event updated and meeting saved.');}
  else notify('Outlook accepted the update, but saving the ceremony failed. Reconcile before retrying.',true);
 }catch(e){notify('Outlook update is uncertain: '+String(e.message||e)+'. Use Review Outlook status before retrying.',true);}finally{outlookBookingBusy=false;renderCeremonies();renderWorkspaceSchedules();}
}
function meetingActionFeedback(id,scheduleId,message,error=false){
 const node=[...document.querySelectorAll('[data-ceremony-booking-id]')].find(el=>el.dataset.ceremonyBookingId===String(id)&&el.dataset.ceremonyScheduleId===String(scheduleId||''));
 if(node&&contextualMessage(node,message,error))return;
 notify(message,error);
}
async function outlookCancelCeremony(id,scheduleId=null,options={}){
 const c=outlookCeremonyRecord(id,scheduleId),o=c?.outlook;
 if(o?.state!=='booked'||!o.eventId)return meetingActionFeedback(id,scheduleId,'Only confirmed Outlook bookings can be cancelled.',true);
 if(!m365Account||o.accountId!==(m365Account.homeAccountId||m365Account.username))return notify('Connect the Microsoft 365 account that owns this booking.',true);
 if(outlookBookingBusy)return notify('An Outlook operation is in progress.',true);
 if(!options.bulk&&!confirm(o.recurring?'Cancel the ENTIRE recurring Outlook meeting series and notify attendees? This cancels all remaining occurrences. The workspace ceremony record will be retained as Cancelled.':'Cancel this Outlook meeting and notify attendees? This cannot be undone. The ceremony record will be retained as Cancelled.'))return;
 outlookBookingBusy=true;const w=activeScheduleWorkspace(),sp=currentSprint(),operationId=crypto.randomUUID();
 try{
  const marked=await persist(r=>{const t=outlookTarget(r,id,scheduleId,w?.id,sp?.id);if(t?.outlook?.state!=='booked')throw Error('Meeting changed.');t.outlook={...t.outlook,state:'cancel-pending',operationId};},false);
  if(!marked)return;
  // DELETE is appropriate for organizer-owned events; Graph notifies attendees.
  try{await outlookGraph('DELETE','/me/calendars/'+encodeURIComponent(o.calendarId)+'/events/'+encodeURIComponent(o.eventId));}
  catch(e){if(!/HTTP 404|Graph 404/i.test(String(e.message||e)))throw e; /* Already absent: treat as cancelled. */}
  const saved=await persist(r=>{const t=outlookTarget(r,id,scheduleId,w?.id,sp?.id);if(t?.outlook?.operationId!==operationId)throw Error('Meeting changed.');t.outlook={...o,state:'cancelled',cancelledAt:new Date().toISOString()};t.status='Cancelled';},false);
  if(saved)meetingActionFeedback(id,scheduleId,'Outlook meeting cancelled. You may now remove its Global Sprints record.');else meetingActionFeedback(id,scheduleId,'Outlook cancellation succeeded, but registry confirmation failed. Use Review Outlook status.',true);
  return !!saved;
 }catch(e){meetingActionFeedback(id,scheduleId,'Cancellation result uncertain: '+String(e.message||e)+'. Review Outlook status before retrying.',true);return false;}finally{outlookBookingBusy=false;renderCeremonies();renderWorkspaceSchedules();}
}
function nextFutureCeremonyDate(c){
 const now=new Date(),day=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
 const original=new Date(String(c.date||'')+'T12:00:00');
 if(!Number.isFinite(original.getTime()))return '';
 const weekday=original.getDay();
 for(let i=0;i<8;i++){
  const candidate=new Date(day.getFullYear(),day.getMonth(),day.getDate()+i);
  if(candidate.getDay()===weekday)return [candidate.getFullYear(),String(candidate.getMonth()+1).padStart(2,'0'),String(candidate.getDate()).padStart(2,'0')].join('-');
 }
 return '';
}
async function proposeMissedCeremonyDate(id,scheduleId){
 const c=outlookCeremonyRecord(id,scheduleId);if(!c||c.outlook?.state)return ceremonyBookingFeedback(id,scheduleId,'This meeting cannot be rescheduled until its Outlook status is resolved.');
 const next=nextFutureCeremonyDate(c);if(!next)return ceremonyBookingFeedback(id,scheduleId,'Unable to calculate the next suitable date. Open Edit to choose a future date.');
 if(!confirm(`Move "${c.title||c.type}" from ${c.date} to ${next} at ${c.time}? The original date will be retained in the meeting record. No Outlook invitation will be sent until you book it.`))return;
 const w=activeScheduleWorkspace(),sp=currentSprint();
 const ok=await persist(r=>{
  const target=outlookTarget(r,id,scheduleId,w?.id,sp?.id);
  if(!target||target.outlook?.state)throw Error('Meeting changed or has an Outlook operation. Reload before rescheduling.');
  target.originalPlannedDate ||=target.date;
  target.date=next;target.updatedAt=new Date().toISOString();target.manuallyEdited=true;
 },false);
 if(ok){renderWorkspaceSchedules();renderCeremonies();notify('Meeting moved to '+next+'. Review and select Schedule in Outlook when ready.');}
}
// The date decision belongs to the meeting being booked, not a page-wide notification.
function ceremonyPastDateChoices(id,scheduleId,c){
 const row=[...document.querySelectorAll('[data-ceremony-booking-id]')].find(el=>el.dataset.ceremonyBookingId===String(id)&&el.dataset.ceremonyScheduleId===String(scheduleId||''));
 if(!row)return ceremonyBookingFeedback(id,scheduleId,'This meeting has a past start date. Open its meeting record to review the booking date.');
 row.querySelector('.ceremony-past-choices')?.remove();
 const panel=document.createElement('div');panel.className='ceremony-past-choices';panel.style.cssText='width:100%;padding:12px;border:1px solid #d2dce7;border-radius:8px;background:#f0f6fc;';
 const title=document.createElement('strong');title.textContent='Review past-date Outlook booking';panel.append(title);
 const note=document.createElement('p');note.className='muted';
 note.textContent=c.repeat&&c.repeat!=='none'?'This recurring series starts in the past. Outlook can represent its original dates, but historical occurrences and attendee notifications have not been verified in your tenant. Choose whether to preserve the original series or invite only future occurrences.':'This one-time ceremony is dated in the past. Outlook can record historical meetings, but attendees may receive an invitation for an event that has already ended. Choose deliberately.';
 panel.append(note);
 const actions=document.createElement('div');actions.className='row';actions.style.flexWrap='wrap';
 const add=(label,mode)=>{const b=document.createElement('button');b.type='button';b.className=mode==='future'?'':'secondary';b.textContent=label;b.onclick=()=>{panel.remove();void scheduleCeremonyInOutlook(id,scheduleId,mode);};actions.append(b);};
 if(c.repeat&&c.repeat!=='none'){
  const next=nextFutureRecurringOccurrence(c);
  if(next)add('Begin with next occurrence ('+next+')','future');
  add('Preserve original series dates','original');
  if(!next){const msg=document.createElement('p');msg.className='muted';msg.textContent='No future occurrence remains. Edit the series end date to extend it before choosing future-only booking.';panel.append(msg);}
 }else{
  const next=nextFutureCeremonyDate(c);if(next)add('Move to '+next+' (review first)','move');
  add('Book historical date ('+c.date+')','original');
 }
 const cancel=document.createElement('button');cancel.type='button';cancel.className='secondary';cancel.textContent='Cancel';cancel.onclick=()=>panel.remove();actions.append(cancel);panel.append(actions);row.append(panel);
}
function nextFutureRecurringOccurrence(c){
 if(!c.repeatEnd)return '';
 const now=new Date(),today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
 const selected=c.repeat==='weekly'?new Set(c.repeatDays||[]):new Set([OUTLOOK_DAYS[new Date(c.date+'T12:00:00').getDay()]]);
 const interval=c.repeat==='sprint'?Number(c.repeatInterval)||2:1;
 const origin=new Date(c.date+'T12:00:00');
 for(let i=0;i<370;i++){
  const day=new Date(now.getFullYear(),now.getMonth(),now.getDate()+i),date=[day.getFullYear(),String(day.getMonth()+1).padStart(2,'0'),String(day.getDate()).padStart(2,'0')].join('-');
  if(date>c.repeatEnd)break;
  const weeks=Math.floor((new Date(date+'T12:00:00')-origin)/(7*86400000));
  if(weeks<0||weeks%interval!==0||!selected.has(OUTLOOK_DAYS[day.getDay()]))continue;
  if(date>today||(date===today&&c.time>`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`))return date;
 }
 return '';
}
function ceremonyBookingFeedback(id,scheduleId,message){
 // Keep the error beside the attempted booking control, not in a distant notification.
 const rows=[...document.querySelectorAll('[data-ceremony-booking-id]')];
 const row=rows.find(el=>el.dataset.ceremonyBookingId===String(id)&&el.dataset.ceremonyScheduleId===String(scheduleId||''));
 if(row){let status=row.querySelector('.ceremony-booking-feedback');if(!status){status=document.createElement('p');status.className='ceremony-booking-feedback';status.setAttribute('role','alert');status.style.cssText='color:#a52828;width:100%;margin:4px 0;';row.append(status);}status.textContent=message;

 }
 if(!row)notify(message,true);
}
async function scheduleCeremonyInOutlook(id,scheduleId=null,pastMode=null,bulkApproved=false){
 if(outlookBookingBusy)return notify('Another Outlook booking is in progress.',true);
 const c=outlookCeremonyRecord(id,scheduleId);
 if(!c)return notify('Meeting record is no longer available. Reload before scheduling.',true);
 if(scheduleId){const sc=activeScheduleWorkspace()?.meetingSchedules?.find(x=>x.id===scheduleId);if(!sc||sc.lifecycle!=='Committed')return ceremonyBookingFeedback(id,scheduleId,'Commit the internal schedule before creating Outlook invitations. Existing bookings are retained.');}
 if(c.outlook?.state==='booked')return notify('This meeting is already linked to an Outlook event. Duplicate booking prevented.',true);
 if(c.outlook?.state==='pending')return notify('An earlier Outlook request has an unresolved result. Check the selected Outlook calendar before attempting any further booking.',true);
 if(c.status==='Cancelled'||c.status==='Completed')return notify('Cancelled or completed meetings cannot be newly booked.',true);
 const calendarId=m365ReadCalendarPreference();
 if(m365Account&&calendarId&&!m365CalendarsVerified)await m365RefreshCalendars({silent:true});
 if(!m365Account||!calendarId||!m365Calendars.some(x=>x.id===calendarId)||!m365CalendarsVerified){
  const reason=!m365Account?'Connect your own Microsoft 365 account in Configuration before scheduling.':
   !m365CalendarsVerified?'Your saved calendar is retained, but current access could not be verified. Reconnect Outlook or check calendars before booking.':
   !calendarId?'Select and save an Outlook calendar in Configuration for your Microsoft 365 account.':
   'Your saved Outlook calendar is no longer available to this account. Refresh calendars and save a new selection in Configuration.';
  diagnostic('m365.booking.preflight',{reason,connected:!!m365Account,calendarsLoaded:m365Calendars.length,calendarPreferencePresent:!!calendarId},'warn');
  return ceremonyBookingFeedback(id,scheduleId,reason);
 }
 let payload;
 const now=new Date();const localToday=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
 let booking=c;
 const isPast=c.date<localToday||(c.date===localToday&&c.time<=`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`);
 if(isPast){
  if(!pastMode){ceremonyPastDateChoices(id,scheduleId,c);return;}
  if(pastMode==='move')return proposeMissedCeremonyDate(id,scheduleId);
  if(pastMode==='future'){
   if(!c.repeat||c.repeat==='none')return ceremonyBookingFeedback(id,scheduleId,'Future-only booking requires a recurring series. Choose a new date for this one-time meeting.');
   const next=nextFutureRecurringOccurrence(c);
   if(!next)return ceremonyBookingFeedback(id,scheduleId,'No future occurrence remains. Edit the recurrence end date to extend the series.');
   booking={...c,date:next};
  }else if(pastMode!=='original')return ceremonyBookingFeedback(id,scheduleId,'Choose how to handle the past meeting date before booking.');
 }

 try{payload=outlookEventPayload(booking);}catch(e){return ceremonyBookingFeedback(id,scheduleId,String(e.message||e));}
 const calendar=m365Calendars.find(x=>x.id===calendarId);
 if(calendar.canEdit===false)return ceremonyBookingFeedback(id,scheduleId,'The selected Outlook calendar is read-only. Choose a writable calendar in Configuration.');
 const accountId=m365Account.homeAccountId||m365Account.username;
 if(!bulkApproved&&!confirm(`Create "${payload.subject}"${payload.recurrence?' as ONE recurring Outlook series':''}${booking.date!==c.date?' beginning '+booking.date+' (past occurrences skipped)':isPast&&pastMode==='original'?' with its original past start date; historical calendar occurrences may be created':''} in Outlook calendar "${calendar.name}"${payload.attendees.length?' and send invitations to '+payload.attendees.length+' attendee(s)':''}?`))return;
 outlookBookingBusy=true;
 const operationId=crypto.randomUUID();
 const sp=currentSprint(),w=activeScheduleWorkspace();
 const mark=await persist(r=>{
  const target=scheduleId
   ? r.workspaces.find(x=>x.id===w?.id)?.meetingSchedules?.find(x=>x.id===scheduleId)?.meetings?.find(x=>x.id===id)
   : r.sprints.find(x=>x.id===sp?.id)?.ceremonies?.find(x=>x.id===id);
  if(!target||target.outlook?.state==='booked'||target.outlook?.state==='pending')throw Error('Meeting changed or is already being booked.');
  target.outlook={state:'pending',operationId,calendarId,accountId,startedAt:new Date().toISOString()};
 },false);
 if(!mark){outlookBookingBusy=false;return;}
 renderCeremonies();renderWorkspaceSchedules();
 try{
  const accessToken=await m365GraphToken();
  const response=await fetch(`https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calendarId)}/events`,{
   method:'POST',headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json',Accept:'application/json'},
   body:JSON.stringify({...payload,transactionId:operationId})});
  if(!response.ok)throw serviceHttpError('Microsoft Graph',response.status);
  const event=await response.json();
  if(!event.id)throw Error('Microsoft Graph did not return an event identifier.');
  const recoverySaved=outlookRecoveryRecord({operationId,eventId:event.id,calendarId,accountId,meetingId:id,scheduleId:scheduleId||null,createdAt:new Date().toISOString()});
  // Graph creates the master first. Remove only the specifically excluded
  // occurrences; if any step fails, leave the booking pending for reconciliation.
  if(payload.recurrence&&booking.excludedDates?.length){
   const exclusions=new Set(booking.excludedDates);
   const base=`/me/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(event.id)}`;
   const startDateTime=encodeURIComponent(booking.date+'T00:00:00');
   const endDateTime=encodeURIComponent(booking.repeatEnd+'T23:59:59');
   let next=base+`/instances?startDateTime=${startDateTime}&endDateTime=${endDateTime}&$top=100`;
   const found=new Set();
   while(next){
    const result=await outlookGraph('GET',next.startsWith('https://graph.microsoft.com/v1.0')?next.slice('https://graph.microsoft.com/v1.0'.length):next,undefined,{'Prefer':'outlook.timezone="'+payload.recurrence.range.recurrenceTimeZone+'"'});
    for(const occurrence of result.value||[]){
     const occurrenceDate=String(occurrence.start?.dateTime||'').slice(0,10);
     if(exclusions.has(occurrenceDate)){
      await outlookGraph('DELETE','/me/calendars/'+encodeURIComponent(calendarId)+'/events/'+encodeURIComponent(occurrence.id));
      found.add(occurrenceDate);
     }
    }
    next=result['@odata.nextLink']||null;
   }
   if(found.size!==exclusions.size)throw Error('Outlook series created, but not all excluded ceremony dates were found. Reconcile the series before retrying.');
  }

  if(!recoverySaved)diagnostic('m365.recovery.not_durable',{errorCode:'storage_unavailable',operation:'create'},'warn');
  const saved=await persist(r=>{
   const target=scheduleId
    ? r.workspaces.find(x=>x.id===w?.id)?.meetingSchedules?.find(x=>x.id===scheduleId)?.meetings?.find(x=>x.id===id)
    : r.sprints.find(x=>x.id===sp?.id)?.ceremonies?.find(x=>x.id===id);
   if(!target||target.outlook?.operationId!==operationId)throw Error('Meeting changed during Outlook booking.');
   target.outlook={state:'booked',operationId,calendarId,accountId,eventId:event.id,seriesMasterId:event.seriesMasterId||event.id,recurring:!!payload.recurrence,webLink:event.webLink||'',syncedAt:new Date().toISOString()};
   target.status='Scheduled externally';
  },false);
  if(saved){outlookRecoveryClear(operationId);notify('Outlook event created and linked to the ceremony. Invitations are handled by Microsoft Outlook.');}
  else notify('Outlook event was created, but saving its link failed. Do not book again; reconcile the calendar event first.',true);
 }catch(e){
  // A network failure can occur after Graph has created the event.
  // Preserve the pending marker for manual reconciliation, never blindly retry.
  notify('Outlook booking result needs verification: '+String(e.message||e)+'. Check Outlook before retrying. The meeting is marked pending to prevent duplicates.',true);
 }finally{outlookBookingBusy=false;renderCeremonies();renderWorkspaceSchedules();}
}
function renderCeremonies(){renderMeetingReferenceCalendar();const list=$('ceremonyList');if(!list)return;list.replaceChildren();const sp=currentSprint(),w=activeScheduleWorkspace();const records=[...(w?.meetingSchedules||[]).filter(sc=>!GS43Schedules.view(sc,gs43Today()).history).flatMap(sc=>(sc.meetings||[]).map(c=>({...c,_scheduleId:sc.id}))),...(sp?.ceremonies||[])].sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||(a.time||'').localeCompare(b.time||''));if(!records.length){list.textContent='No meeting records yet. Use Meeting Schedule Setup or create a meeting above.';return;}for(const c of records){const box=document.createElement('div');box.className='ceremony-record';box.dataset.ceremonyBookingId=String(c.id);box.dataset.ceremonyScheduleId=String(c._scheduleId||'');const h=document.createElement('strong');h.textContent=(c.title||c.type)+(c.secondary?' + '+c.secondary:'');const info=document.createElement('p');info.className='muted';info.textContent=[c.originalPlannedDate?'Originally planned '+c.originalPlannedDate:'',c.status||'Proposed',c.date,c.time,c.duration?c.duration+' min':'',c.repeat&&c.repeat!=='none'?'Repeats '+(c.repeat==='weekly'?(c.repeatDays||[]).join(', '):'every '+(c.repeatInterval||2)+' weeks')+' through '+(c.repeatEnd||'unspecified end'):'One-time',c.participants,c._scheduleId?'Workspace schedule':'Sprint record'].filter(Boolean).join(' · ');box.append(h,info);for(const [label,key] of [['Agenda','agenda'],['Decisions / follow-up','outcome']])if(c[key]){const p=document.createElement('p');const strong=document.createElement('strong');strong.textContent=label+': ';p.append(strong,document.createTextNode(c[key]));box.append(p);}if(c.secondary){const completion=document.createElement('div');completion.className='row';for(const [purpose,key] of [[c.type,'primary'],[c.secondary,'secondary']]){const label=document.createElement('label');const check=document.createElement('input');check.type='checkbox';check.checked=!!c.ceremonyCompletion?.[key];check.onchange=async()=>{const ok=await persist(r=>{const m=c._scheduleId?r.workspaces.find(x=>x.id===w.id)?.meetingSchedules?.find(x=>x.id===c._scheduleId)?.meetings?.find(x=>x.id===c.id):(r.sprints.find(x=>x.id===sp.id)?.ceremonies||[]).find(x=>x.id===c.id);if(!m)throw Error('Meeting missing.');m.ceremonyCompletion||={primary:false,secondary:false};m.ceremonyCompletion[key]=check.checked;},false);if(!ok)check.checked=!check.checked;else renderCeremonyInsights();};label.append(check,document.createTextNode(' '+purpose+' complete'));completion.append(label);}box.append(completion);}const actions=document.createElement('div');actions.className='row';const edit=document.createElement('button');edit.type='button';edit.textContent='Edit';edit.onclick=()=>editCeremony(c.id,c._scheduleId||null);const remove=document.createElement('button');remove.type='button';remove.className='secondary';remove.textContent='Remove';remove.onclick=()=>void deleteCeremony(c.id,c._scheduleId||null);actions.append(edit);
 const outlook=document.createElement('button');outlook.type='button';outlook.className='secondary';
 outlook.textContent=c.outlook?.state==='booked'?'Booked in Outlook':c.outlook?.state==='pending'?'Booking needs review':c.outlook?.state==='cancelled'?'Cancelled in Outlook':c.outlook?.state?'Outlook sync needs review':'Schedule in Outlook';
 outlook.disabled=!!c.outlook?.state||c.status==='Cancelled'||c.status==='Completed';
 outlook.onclick=()=>void scheduleCeremonyInOutlook(c.id,c._scheduleId||null);
 actions.append(outlook);
 if(c.outlook?.state==='booked'){
  const cancel=document.createElement('button');cancel.type='button';cancel.className='danger';cancel.textContent='Cancel Outlook meeting';cancel.onclick=()=>void outlookCancelCeremony(c.id,c._scheduleId||null);actions.append(cancel);
 }else if(['pending','sync-pending','cancel-pending'].includes(c.outlook?.state)){
  const review=document.createElement('button');review.type='button';review.className='secondary';review.textContent='Review Outlook status';review.onclick=()=>void outlookReconcile(c.id,c._scheduleId||null);actions.append(review);
 }
 actions.append(remove);
 if(c.outlook?.state==='booked'&&c.outlook.webLink){const link=document.createElement('a');link.href=c.outlook.webLink;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Open Outlook event';actions.append(link);}
 box.append(actions);list.append(box);}}
$('saveCeremony').onclick=()=>void saveCeremony();$('clearCeremony').onclick=resetCeremony;
// v0.5.0: Azure DevOps-backed reporting and editable auto-timeline.
let reportProjectFilter='',reportPersonFilter='',timelineBusy=false,lastReportRefresh=0;
// Delivery reports describe the selected Global Sprint's Board stage, not just
// the native ADO process category. A process with no non-terminal Done stage
// may store a terminal ADO Completed state while Global Sprints holds the
// card in Done pending validation. The native state is NEVER rewritten here.
const reportIsClosed=w=>boardColumn(w)==='Closed';
const reportIsDone=w=>boardColumn(w)==='Done';
const reportWork=()=>{const s=currentSprint();const all=new Map([...items,...assignedItems].map(w=>[Number(w.id),w]));
 const candidates=(s?.itemIds||[]).map(id=>all.get(Number(id))).filter(w=>w&&!isRemoved(w));
 return candidates.filter(w=>!isPlanningContextType(w)||(GS40Core.featureOwner(w,candidates)&&!(registry?.sprints||[]).some(sp=>sp.id!==s.id&&sp.workspaceId===s.workspaceId&&(sp.itemIds||[]).some(id=>Number(id)===Number(w.id)))));
};
// Every report and PM warning uses the same resolution of assigned sprint IDs.
function reportCoverage(){const s=currentSprint();const ids=[...new Set((s?.itemIds||[]).map(Number))];const resolved=new Map([...items,...assignedItems].map(w=>[Number(w.id),w]));const missing=ids.filter(id=>!resolved.has(id));const context=ids.filter(id=>resolved.has(id)&&isPlanningContextType(resolved.get(id)));const executable=ids.filter(id=>resolved.has(id)&&!isPlanningContextType(resolved.get(id))&&!isRemoved(resolved.get(id)));return {assigned:ids.length,missing,context,executable};}
// Partitioned storage permits all observations to be retained. Do not prune historical evidence.
function retainReportHistory(snapshots){return snapshots;}
let observationInFlight=false,observationQueuedSprintId=null;
function observationItems(s,found){const byId=new Map(found.map(w=>[Number(w.id),w]));return [...new Set((s.itemIds||[]).map(Number))].map(id=>{const w=byId.get(id);return w&&{id:w.id,project:w.project,title:w.title,type:w.type,state:w.state,completionCategory:workflowColumn(w),deliveryCategory:boardColumn(w),effort:w.effort,storyPoints:w.storyPoints,parentId:w.parentId||null,remainingWork:w.remainingWork??null};}).filter(Boolean);}
function observationFingerprint(rows){return JSON.stringify(rows.map(w=>[w.id,w.type,w.state,w.completionCategory,w.deliveryCategory,w.effort,w.storyPoints,w.parentId,w.remainingWork]));}
async function autoReportObservation(s,found){
 // Always use complete assigned membership, not the executable-only report
 // subset: including a Feature/Epic used to disable auto observations entirely.
 if(!s||currentSprint()?.id!==s.id||sprintDirty()||projectsDirty())return;
 if(typeof gs58PackageMoveActive!=='undefined'&&gs58PackageMoveActive){observationQueuedSprintId=s.id;return;}
 if(observationInFlight){observationQueuedSprintId=s.id;return;}
 const ids=[...new Set((s.itemIds||[]).map(Number))],all=new Map([...items,...assignedItems,...(found||[])].map(w=>[Number(w.id),w]));
 if(ids.some(id=>!all.has(id)))return; // never save an incomplete observation
 const rows=observationItems(s,ids.map(id=>all.get(id))),previous=(s.snapshots||[]).at(-1);
 if(previous&&observationFingerprint(previous.items||[])===observationFingerprint(rows)&&reportObservationDay(previous.at)===reportToday())return;
 observationInFlight=true;
 try{
  const saved=await persist(r=>{const sp=r.sprints.find(x=>x.id===s.id);if(!sp)throw Error('Sprint no longer exists');if(JSON.stringify([...new Set((sp.itemIds||[]).map(Number))])!==JSON.stringify(ids))return;sp.snapshots ||= [];
   const last=sp.snapshots.at(-1);if(last&&observationFingerprint(last.items||[])===observationFingerprint(rows)&&reportObservationDay(last.at)===reportToday())return;
   sp.snapshots.push({at:new Date().toISOString(),automatic:true,items:rows});sp.snapshots=retainReportHistory(sp.snapshots);
  },false);
  diagnostic(saved?'reports.observation.saved':'reports.observation.failed',{sprintId:s.id,workItemCount:rows.length,automatic:true},saved?'info':'warn');
  if(saved&&currentSprint()?.id===s.id){renderSprintHealth();renderTimeline();}
 }catch(e){diagnostic('reports.observation.failed',{reason:String(e.message||e)},'error');}
 finally{
  observationInFlight=false;
  // A native PATCH and its Board-only Done/Closed placement may be saved in
  // separate writes. Capture the final delivery stage after any in-flight
  // observation finishes; don't lose the second update or replay ADO writes.
  const queued=observationQueuedSprintId;observationQueuedSprintId=null;
  if(queued&&currentSprint()?.id===queued)void autoReportObservation(currentSprint(),[...items,...assignedItems]);
 }
}
function reportFiltered(){return reportWork().filter(w=>(!reportProjectFilter||w.project===reportProjectFilter)&&(!reportPersonFilter||w.assignee===reportPersonFilter));}
function reportWorkItemLink(w){const button=reportNode('button','secondary gs-report-work-link','#'+w.id+' · '+w.title);button.type='button';button.title='Open work item details';button.onclick=()=>void openBoardItemDetail(w);return button;}
function reportWorkItemList(parent,work,heading='View work items'){const detail=reportNode('details','gs-chart-details');detail.append(reportNode('summary','',heading+' ('+work.length+')'));for(const w of work.slice(0,200)){const line=reportNode('div','gs-report-work-row');line.append(reportWorkItemLink(w),reportNode('span','muted',w.project+' · '+w.state));detail.append(line);}parent.append(detail);}
function reportNode(tag,className,textValue){const n=document.createElement(tag);if(className)n.className=className;if(textValue!==undefined)n.textContent=String(textValue);return n;}
function reportMetric(parent,label,value,description=''){const n=reportNode('div','gs-metric');n.append(reportNode('span','muted',label),reportNode('strong','',value));if(description)n.append(reportNode('small','muted',description));parent.append(n);}
function reportVisualBars(parent,rows,labels=['Closed','Done','Open']){const graph=reportNode('div','gs-visual-bars');const max=Math.max(1,...rows.map(r=>r.values.reduce((a,b)=>a+b,0)));const legend=reportNode('div','gs-chart-legend');labels.forEach((label,i)=>{const item=reportNode('span','gs-legend-item');const swatch=reportNode('i','gs-swatch gs-swatch-'+i);item.append(swatch,document.createTextNode(label));legend.append(item);});graph.append(legend);if(!rows.length){graph.append(reportNode('p','muted','No work items match these filters.'));parent.append(graph);return;}for(const row of rows){const line=reportNode('div','gs-visual-row');line.append(reportNode('span','gs-visual-name',row.name));const track=reportNode('div','gs-visual-track');track.setAttribute('role','img');track.setAttribute('aria-label',row.name+': '+row.values.map((n,i)=>n+' '+labels[i]).join(', '));row.values.forEach((n,i)=>{if(n<=0)return;const segment=reportNode('span','gs-visual-segment gs-fill-'+i);segment.style.width=(n/max*100)+'%';segment.title=n+' '+labels[i];track.append(segment);});line.append(track,reportNode('strong','gs-visual-count',String(row.values.reduce((a,b)=>a+b,0))));graph.append(line);}parent.append(graph);}
function reportEmptyChart(parent,heading,description){const empty=reportNode('div','gs-chart-empty');empty.append(reportNode('div','gs-chart-empty-icon','▥'),reportNode('strong','',heading),reportNode('p','muted',description));parent.append(empty);}
function reportVelocityChart(parent,rows){const graph=reportNode('div','gs-velocity-chart');const values=rows.filter(r=>Number.isFinite(r.value)).map(r=>r.value),max=Math.max(1,...values);for(const row of rows){const item=reportNode('div','gs-velocity-column');const area=reportNode('div','gs-velocity-area');if(Number.isFinite(row.value)){const bar=reportNode('div','gs-velocity-bar');bar.style.height=(row.value?Math.max(6,row.value/max*100):0)+'%';bar.title=row.name+': '+row.value+' observed completed points';area.append(bar);}else{area.classList.add('gs-velocity-no-data');area.title='No valid saved historical observation';}item.append(reportNode('strong','',Number.isFinite(row.value)?String(row.value):'—'),area,reportNode('span','',row.name));if(row.detail)item.append(reportNode('small','muted',row.detail));graph.append(item);}parent.append(graph);}
function reportBurndownProgress(parent,p,label){const graph=reportNode('div','gs-burndown-progress');const total=Math.max(1,p.total);const completed=reportNode('span','gs-burndown-completed');completed.style.width=(Math.max(0,p.completed)/total*100)+'%';const remaining=reportNode('span','gs-burndown-remaining');remaining.style.width=(Math.max(0,p.remaining)/total*100)+'%';graph.append(completed,remaining);graph.setAttribute('role','img');graph.setAttribute('aria-label',label+': '+p.completed+' completed points, '+p.remaining+' remaining points');parent.append(reportNode('p','muted',label),graph);}
function reportDate(v){return v?String(v).slice(0,10):'';}
// Snapshot timestamps may be ISO strings or legacy numeric epoch values.
// Normalize before sorting/charting so one legacy record cannot crash Reports.
function reportSnapshotTimestamp(value){
 if(typeof value==='string'){
  const parsed=Date.parse(value);
  return Number.isFinite(parsed)?new Date(parsed).toISOString():'';
 }
 if(typeof value==='number'&&Number.isFinite(value)){
  const parsed=new Date(value<1e11?value*1000:value);
  return Number.isFinite(parsed.getTime())?parsed.toISOString():'';
 }
 return '';
}
function reportToday(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function reportObservationDay(at){const t=reportSnapshotTimestamp(at);if(!t)return '';const d=new Date(t);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function reportDay(v){return Date.parse(v+'T12:00:00Z')/86400000;}
function reportSafeDate(v){return /^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(reportDay(v));}
function reportExport(){const s=currentSprint();if(!s)return notify('Select a sprint.',true);const data=reportFiltered();const header=['ID','Project','Title','State','Assigned to','Start','Target','Due','Priority','Effort'];const csv=[header,...data.map(w=>[w.id,w.project,w.title,w.state,w.assignee,w.startDate,w.targetDate,w.dueDate,w.priority??'',w.effort??''])].map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='global-sprint-'+String(s.name||'report').replace(/[^a-z0-9-]/gi,'-')+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function reportSelectors(){const p=$('reportProject'),u=$('reportPerson');if(!p||!u)return;const work=reportWork();const projects=[...new Set(work.map(w=>w.project).filter(Boolean))].sort(),people=[...new Set(work.map(w=>w.assignee).filter(Boolean))].sort();p.replaceChildren(new Option('All projects',''),...projects.map(v=>new Option(v,v)));u.replaceChildren(new Option('All team members',''),...people.map(v=>new Option(v,v)));if(!projects.includes(reportProjectFilter))reportProjectFilter='';if(!people.includes(reportPersonFilter))reportPersonFilter='';p.value=reportProjectFilter;u.value=reportPersonFilter;}
function renderReportDashboard(){const host=$('reportDashboard');if(!host)return;host.replaceChildren();const packages=$('gs48ReportWorkPackages');if(packages)packages.replaceChildren();const sprint=currentSprint();if(!sprint){$('reportVelocity')?.replaceChildren();$('reportBurndown')?.replaceChildren();host.append(reportNode('p','muted','Select a global sprint to view its reports.'));return;}const all=reportWork(),work=reportFiltered(),closed=work.filter(reportIsClosed),done=work.filter(reportIsDone),active=work.filter(w=>!reportIsClosed(w)&&!reportIsDone(w));const today=reportToday(),overdue=active.filter(w=>reportSafeDate(w.dueDate||w.targetDate)&&reportDate(w.dueDate||w.targetDate)<today),blocked=work.filter(w=>sprint.blockedItems?.[w.id]);const coverage=reportCoverage(),missing=coverage.missing.length;
 const delivered=done.length+closed.length,deliveryPct=work.length?Math.round(delivered/work.length*100):0;
 const title=reportNode('h3','',sprint.name+' · Delivery overview');host.append(title);const cards=reportNode('div','gs-metrics');reportMetric(cards,'Done / Closed',delivered,'Development completed, whether or not formally accepted');reportMetric(cards,'Active or New',active.length,'Development remaining');reportMetric(cards,'Overdue',overdue.length);reportMetric(cards,'Blocked',blocked.length);reportMetric(cards,'Not loaded',missing);host.append(cards);host.append(reportNode('p','muted',`${coverage.assigned} assigned · ${coverage.executable.length} executable · ${coverage.context.length} planning context · ${missing} unavailable. Filters apply to the figures above.`));
 const health=reportNode('section','gs-report-block');health.append(reportNode('h3','','Sprint Health · Delivery progress'));const bar=reportNode('div','gs-progress');bar.setAttribute('role','progressbar');bar.setAttribute('aria-valuenow',String(deliveryPct));bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');bar.setAttribute('aria-label','Development delivered: Done and Closed');const deliveredBar=reportNode('span','gs-progress-done gs49-delivery-fill');deliveredBar.style.width=deliveryPct+'%';bar.append(deliveredBar);const summary=reportNode('div','gs-health-score');summary.append(reportNode('strong','',deliveryPct+'%'),reportNode('span','muted','Development delivered · '+delivered+' of '+work.length+' executable items'));health.append(summary,bar,reportNode('p','muted',`${delivered} Done or Closed · ${active.length} Active or New. Completed development is counted without requiring acceptance; QA/bugs remain separate risks.`));const status=sprintHealthData();const healthState=missing?'Insufficient data':status.label;health.append(reportNode('p','gs-health-note',healthState+' · '+(missing?'Some assigned items could not be loaded. ':status.reason)));if(missing)health.append(reportNode('p','muted','Health and completion are incomplete because '+missing+' assigned items could not be loaded.'));host.append(health);reportWorkItemList(health,work,'Inspect sprint work items');
 const qa=reportNode('section','gs-report-block gs49-validation');qa.append(reportNode('h3','','Validation & quality clearance'));const qaCards=reportNode('div','gs-metrics');reportMetric(qaCards,'Awaiting validation',done.length,'Development Done; QA/PM review may still find defects');reportMetric(qaCards,'Accepted / Closed',closed.length,'Explicitly accepted on this Global Sprints Board');const openDefects=active.filter(w=>/bug|defect/i.test(String(w.type||'')));const formerlyDone=new Set((sprint.snapshots||[]).flatMap(x=>x.items||[]).filter(reportCompletedState).map(x=>Number(x.id)));const reopened=active.filter(w=>formerlyDone.has(Number(w.id)));reportMetric(qaCards,'Open defects',openDefects.length,'Currently active Bug/Defect work items in this sprint');reportMetric(qaCards,'Reopened work',reopened.length,'Previously recorded Done/Closed but currently active');qa.append(qaCards,reportNode('p','muted','Validation clearance is not the Sprint Health completion percentage. Open defects and reopened work are based on recorded work items/observations; test outcomes not tracked in ADO cannot be inferred. Native ADO terminal states do not imply automatic PM sign-off.'));host.append(qa);
 const byProject=reportNode('section','gs-report-block');byProject.append(reportNode('h3','','Project delivery'));const projectTable=reportNode('table');projectTable.innerHTML='<thead><tr><th>Project</th><th>Work</th><th>Closed</th><th>Done</th><th>Open</th></tr></thead>';const body=reportNode('tbody');for(const project of [...new Set(work.map(w=>w.project))].sort()){const list=work.filter(w=>w.project===project),row=reportNode('tr');for(const value of [project,list.length,list.filter(reportIsClosed).length,list.filter(reportIsDone).length,list.filter(w=>!reportIsClosed(w)&&!reportIsDone(w)).length])row.append(reportNode('td','',value));body.append(row);}projectTable.append(body);reportVisualBars(byProject,[...new Set(work.map(w=>w.project))].sort().map(project=>{const list=work.filter(w=>w.project===project);return {name:project,values:[list.filter(reportIsClosed).length,list.filter(reportIsDone).length,list.filter(w=>!reportIsClosed(w)&&!reportIsDone(w)).length]};}));const projectDetail=reportNode('details','gs-chart-details');projectDetail.append(reportNode('summary','','View project data table'),projectTable);byProject.append(projectDetail);host.append(byProject);reportWorkItemList(byProject,work,'Inspect project work items');
 const workload=reportNode('section','gs-report-block');workload.append(reportNode('h3','','Team workload'));const table=reportNode('table');table.innerHTML='<thead><tr><th>Assigned to</th><th>Open</th><th>Awaiting validation</th><th>Closed</th></tr></thead>';const tbody=reportNode('tbody');for(const person of [...new Set(work.map(w=>w.assignee||'Unassigned'))].sort()){const list=work.filter(w=>(w.assignee||'Unassigned')===person),tr=reportNode('tr');for(const v of [person,list.filter(w=>!reportIsClosed(w)&&!reportIsDone(w)).length,list.filter(reportIsDone).length,list.filter(reportIsClosed).length])tr.append(reportNode('td','',v));tbody.append(tr);}table.append(tbody);reportVisualBars(workload,[...new Set(work.map(w=>w.assignee||'Unassigned'))].sort().map(person=>{const list=work.filter(w=>(w.assignee||'Unassigned')===person);return {name:person,values:[list.filter(reportIsClosed).length,list.filter(reportIsDone).length,list.filter(w=>!reportIsClosed(w)&&!reportIsDone(w)).length]};}));const teamDetail=reportNode('details','gs-chart-details');teamDetail.append(reportNode('summary','','View workload data table'),table);workload.append(teamDetail,reportNode('p','muted','Assignment counts are not capacity or time estimates.'));host.append(workload);reportWorkItemList(workload,work,'Inspect team work items');
 const issues=reportNode('section','gs-report-block');issues.append(reportNode('h3','','Management attention'));const attention=[...new Map([...overdue,...blocked,...done].map(w=>[w.id,w])).values()];if(!attention.length)issues.append(reportNode('p','muted','No overdue, blocked or validation-pending work among loaded items.'));for(const w of attention.slice(0,30)){const line=reportNode('div','gs-attention');line.append(reportWorkItemLink(w),reportNode('span','muted',w.project+' · '+w.state+(overdue.includes(w)?' · Overdue':'')));issues.append(line);}host.append(issues);
 if(packages)gs40RenderReportDrilldown(packages,work);
 renderVelocityBurndown();
}

// Display-only estimate attribution. Snapshot records and ADO field history are immutable.
const GS50_EFFORT_MODES=new Set(['baseline','actual','snapshot']);
function gs50EffortMode(sprint){const v=sprint?.effortAllocationMode;return GS50_EFFORT_MODES.has(v)?v:'baseline';}
function gs50BindEffort(){
 const picker=$('gs50EffortMode');if(!picker)return;
 picker.addEventListener('change',async()=>{
  const sp=currentSprint();if(!sp)return;
  const value=picker.value;
  if(!GS50_EFFORT_MODES.has(value))return;
  const ok=await persist(r=>{
   const target=r.sprints.find(s=>s.id===sp.id);
   if(!target)throw Error('Sprint unavailable.');
   target.effortAllocationMode=value;
   target.lifecycleEvents||=[];
   target.lifecycleEvents.push({at:new Date().toISOString(),action:'effort-allocation-changed',mode:value});
  },false,false);
  if(ok){diagnostic('report.effort_mode_changed',{mode:value});renderVelocityBurndown();}
  else picker.value=gs50EffortMode(currentSprint());
 });
}
function gs50DisplayObservations(snaps,mode){
 if(mode==='actual')return snaps.map(x=>({...x,items:x.items}));
 const first=new Map(),initial=new Map((snaps[0]?.items||[]).map(w=>[Number(w.id),w]));
 if(mode==='baseline'){
  for(const snap of snaps)for(const w of snap.items){
   const id=Number(w.id);
   if(!initial.has(id)||first.has(id))continue;
   const raw=w.effort??w.storyPoints;
   if(raw!==null&&raw!==undefined&&raw!==''&&Number(raw)>0)
    first.set(id,{effort:w.effort,storyPoints:w.storyPoints});
  }
 }
 return snaps.map(snap=>({...snap,items:snap.items.map(w=>{
  const id=Number(w.id);
  if(mode==='baseline'&&first.has(id)){
   const earlier=first.get(id);
   const current=w.effort??w.storyPoints;
   if(current===null||current===undefined||current===''||Number(current)===0)return {...w,...earlier};
  }
  if(mode==='snapshot'&&initial.has(id)){
   const base=initial.get(id);
   return {...w,effort:base.effort,storyPoints:base.storyPoints};
  }
  return w;
 })}));
}

// Fixed-scope reporting model. Baseline mode attributes the latest known
// positive estimate for every current sprint member to the start of the sprint.
// Recorded historical completion remains strictly as observed. Missing members
// in an older snapshot are treated as not yet complete, NOT retroactively done.
function gs61BurndownPoints(snaps,mode,memberIds=[],liveItems=[]){
 const ordered=[...snaps].filter(x=>reportSnapshotTimestamp(x.at)&&Array.isArray(x.items))
  .sort((a,b)=>reportSnapshotTimestamp(a.at).localeCompare(reportSnapshotTimestamp(b.at)));
 if(!ordered.length)return {points:[],baseline:0,fixed:false};
 const ids=new Set((memberIds||[]).map(Number));
 const byId=new Map();
 for(const snap of ordered)for(const w of snap.items){
  if(ids.size&&!ids.has(Number(w.id)))continue;
  byId.set(Number(w.id),w);
 }
 // Current values override stale estimates, but only for IDs committed to
 // this sprint; context parents are not silently added to commitment.
 for(const w of liveItems||[]){if(ids.size&&!ids.has(Number(w.id)))continue;byId.set(Number(w.id),w);}
 const baselineItems=(mode==='snapshot'?ordered[0].items:[...byId.values()]).filter(w=>!ids.size||ids.has(Number(w.id))).map(w=>({...w}));
 // Prefer the positive latest estimate even when current state contains zero;
 // positive historical estimates are still known until deliberately removed.
 if(mode==='baseline'){
  const latestPositive=new Map();
  for(const snap of ordered)for(const w of snap.items){
   const v=w.effort??w.storyPoints;
   if(v!==null&&v!==undefined&&v!==''&&Number(v)>0)latestPositive.set(Number(w.id),{effort:w.effort,storyPoints:w.storyPoints});
  }
  for(const w of liveItems||[]){const v=w.effort??w.storyPoints;if(v!==null&&v!==undefined&&v!==''&&Number(v)>0)latestPositive.set(Number(w.id),{effort:w.effort,storyPoints:w.storyPoints});}
  for(let i=0;i<baselineItems.length;i++){
   const est=latestPositive.get(Number(baselineItems[i].id));
   if(est)baselineItems[i]={...baselineItems[i],...est};
  }
 }
 const fixed=mode==='baseline'||mode==='snapshot';
 const baseline=reportCommittedProgress(baselineItems,baselineItems).total;
 const points=ordered.map(snap=>{
  const progress=fixed?reportCommittedProgress(baselineItems,snap.items):reportCommittedProgress(snap.items,snap.items);
  return {day:reportObservationDay(snap.at),timestamp:Date.parse(reportSnapshotTimestamp(snap.at)),...progress};
 });
 return {points,baseline,fixed,baselineItems};
}


// v1.0.62: revision-backed historical completion. The registry's snapshots
// are immutable. Native ADO revisions are read-only and kept in session memory.
// Board-only Done overrides have no native historical timestamp and are flagged.
const gs62HistoryCache=new Map();
let gs62HistoryRun=null;
function gs62HistoryCandidates(work,snapshots){
 const observedCompleted=new Set((snapshots||[]).flatMap(s=>s.items||[]).filter(reportCompletedState).map(w=>Number(w.id)));
 return work.filter(w=>reportCompletedState(w)||observedCompleted.has(Number(w.id)));
}
async function gs62GetRevisions(id){
 const events=[];
 for(let skip=0;skip<1000;skip+=200){
  const response=await api(`/_apis/wit/workitems/${encodeURIComponent(id)}/revisions?$top=200&$skip=${skip}&api-version=7.1`);
  const revisions=Array.isArray(response?.value)?response.value:[];
  for(const revision of revisions){
   const fields=revision?.fields||{};
   const at=reportSnapshotTimestamp(fields['System.ChangedDate']||revision?.revisedDate);
   const state=fields['System.State'];
   if(at&&typeof state==='string'&&state.trim())events.push({at,state});
  }
  if(revisions.length<200)return {events,complete:true};
 }
 return {events,complete:false,reason:'Revision history exceeds the 1,000-revision safety limit'};
}
function gs62HistoryModel(baselineItems,history,start,end,liveProgress){
 const committed=[...baselineItems];
 const byId=new Map(committed.map(w=>[Number(w.id),w]));
 const events=[],unknown=[];
 const startTime=Date.parse(start+'T00:00:00Z');
 const finishTime=Date.parse(end+'T23:59:59Z');
 for(const w of committed){
  const entry=history.get(Number(w.id));
  if(!entry||!entry.complete){if(reportCompletedState(w))unknown.push(Number(w.id));continue;}
  const revisions=[...entry.events].sort((a,b)=>a.at.localeCompare(b.at));
  if(reportCompletedState(w)&&!revisions.some(rev=>['Done','Closed'].includes(workflowCategory(w,rev.state)))){
   unknown.push(Number(w.id));continue;
  }
  for(const rev of revisions){const at=Date.parse(rev.at);
   if(Number.isFinite(at)&&at>=startTime&&at<=finishTime){
    const stage=workflowCategory(w,rev.state);
    if(stage==='Done'||stage==='Closed'||stage==='In Progress'||stage==='To Do')events.push({id:Number(w.id),at,day:rev.at.slice(0,10),stage});
   }
  }
 }
 events.sort((a,b)=>a.at-b.at);
 const status=new Map(committed.map(w=>[Number(w.id),'In Progress']));
 const rows=()=>committed.map(w=>({...w,state:status.get(Number(w.id))==='Done'?'Done':'Active',deliveryCategory:status.get(Number(w.id))==='Done'?'Done':status.get(Number(w.id))==='Closed'?'Closed':'In Progress',completionCategory:status.get(Number(w.id))==='Done'?'Done':status.get(Number(w.id))==='Closed'?'Closed':'In Progress'}));
 const baseline=reportCommittedProgress(committed,rows());
 const points=[{day:start,timestamp:startTime,...baseline,revision:true}];
 for(const e of events){status.set(e.id,e.stage);const result=reportCommittedProgress(committed,rows());
  if(result.remaining!==points.at(-1).remaining){
   const point={day:e.day,timestamp:e.at,...result,revision:true};
   if(points.length>1&&points.at(-1).day===e.day)points[points.length-1]=point;
   else points.push(point);
  }
 }
 const final=points.at(-1);
 const mismatch=!!liveProgress&&(Math.abs(final.remaining-liveProgress.remaining)>0.001);
 return {points,unknown,events:events.length,unverified:mismatch,verifiedRemaining:final.remaining,liveRemaining:liveProgress?.remaining};
}
function gs62KickoffHistory(s,live,mode){
 if(mode!=='baseline'||!s?.id||!Array.isArray(live)||!live.length||typeof api!=='function')return;
 const targets=gs62HistoryCandidates(live,s.snapshots||[]);
 const missing=targets.filter(w=>!gs62HistoryCache.has(Number(w.id)));
 if(!missing.length)return;
 if(gs62HistoryRun)return;
 // Limit concurrent read-only requests to protect large ADO projects.
 const sprintId=s.id;
 gs62HistoryRun=(async()=>{
  let pointer=0;
  const worker=async()=>{while(pointer<missing.length){const w=missing[pointer++];const id=Number(w.id);
   try{gs62HistoryCache.set(id,await gs62GetRevisions(id));}
   catch(e){gs62HistoryCache.set(id,{events:[],complete:false,reason:String(e.message||e)});diagnostic('reports.revision_history_failed',{itemId:id,errorCode:'read_failed'},'warn');}
  }};
  await Promise.all(Array.from({length:Math.min(4,missing.length)},()=>worker()));
  diagnostic('reports.revision_history_loaded',{count:missing.length,failed:missing.filter(w=>!gs62HistoryCache.get(Number(w.id))?.complete).length,successful:missing.filter(w=>gs62HistoryCache.get(Number(w.id))?.complete).length});
 })().finally(()=>{gs62HistoryRun=null;if(currentSprint()?.id===sprintId&&typeof renderVelocityBurndown==='function')renderVelocityBurndown();});
}

function reportCompletedState(w){
 // New snapshots retain the sprint-specific delivery stage as-of capture.
 // Older immutable snapshots retain their recorded native category; never
 // backfill historical Board overrides from today's current sprint.
 const stage=w?.deliveryCategory||w?.completionCategory||boardColumn(w);
 return stage==='Done'||stage==='Closed';
}
function reportEstimate(w){const raw=w?.effort??w?.storyPoints;return raw!==null&&raw!==undefined&&raw!==''&&Number.isFinite(Number(raw))&&Number(raw)>=0?Number(raw):0;}
function reportCommittedProgress(baseline,observed){
 // The first snapshot is immutable. Historical snapshots lacking parentId cannot
 // be retroactively inferred; new captures carry relations for exact accounting.
 return GS40Core.progress(baseline,observed,reportCompletedState,w=>!isRemoved(w));
}
function renderVelocityBurndown(){
 const velocity=$('reportVelocity'),burn=$('reportBurndown');if(!velocity||!burn)return;velocity.replaceChildren();burn.replaceChildren();const s=currentSprint();const modePicker=$('gs50EffortMode');
 if(modePicker){modePicker.disabled=!s;modePicker.value=gs50EffortMode(s);$('gs50EffortModeStatus').textContent=s?'Per-sprint setting · '+s.name:'';}
 if(!s)return;
 // Velocity compares PREVIOUS sprints only. A current-sprint progress bar is
 // not historical velocity, and missing snapshots are unknown rather than zero.
 const today=reportToday(),history=workspaceSprints().filter(sp=>sp.id!==s.id&&sp.start&&sp.end&&reportSafeDate(sp.end)&&(sp.end<today||/^(closed|complete|completed)$/i.test(String(sp.status||'')))).sort((a,b)=>a.start.localeCompare(b.start)).slice(-8);
 const table=reportNode('table');table.innerHTML='<thead><tr><th>Sprint</th><th>As of</th><th>Recorded scope</th><th>Completed items</th><th>Completed points</th><th>Remaining points</th></tr></thead>';const tb=reportNode('tbody');const velocityRows=[];
 for(const sp of history){
  const snaps=(sp.snapshots||[]).filter(x=>reportSnapshotTimestamp(x.at)&&Array.isArray(x.items)).sort((a,b)=>reportSnapshotTimestamp(a.at).localeCompare(reportSnapshotTimestamp(b.at)));
  const latest=snaps[snaps.length-1],row=reportNode('tr');
  if(latest){const progress=reportCommittedProgress(latest.items,latest.items);const asOf=reportObservationDay(latest.at);velocityRows.push({name:sp.name,value:progress.completed,detail:'As of '+asOf});for(const v of [sp.name,asOf,progress.totalItems,progress.completedItems,progress.completed,progress.remaining])row.append(reportNode('td','',v));}
  else{velocityRows.push({name:sp.name,value:null,detail:'No observation'});for(const v of [sp.name,'No observation','—','—','—','—'])row.append(reportNode('td','',v));}
  tb.append(row);
 }
 table.append(tb);
 if(!history.length)reportEmptyChart(velocity,'No previous sprints available','Velocity compares completed historical sprints. Create and record more than one sprint to establish a trend.');
 else if(velocityRows.some(row=>Number.isFinite(row.value))){
  reportVelocityChart(velocity,velocityRows);
  if(velocityRows.filter(row=>Number.isFinite(row.value)).length<2)velocity.append(reportNode('p','gs-health-note','Only one previous sprint has recorded effort. More completed sprint observations are needed for a meaningful velocity trend.'));
  if(velocityRows.some(row=>row.value===null))velocity.append(reportNode('p','muted','A dash means no saved history for that sprint; missing measurements are not zero velocity.'));
 }else reportEmptyChart(velocity,'Historical velocity not recorded',`${history.length} previous sprint(s) found, but none has a dated work-item observation. Missing history cannot be reconstructed reliably from current Azure DevOps states.`);
 const coverage=reportCoverage(),liveWork=reportWork();
 if(!coverage.missing.length&&coverage.assigned){const live=reportCommittedProgress(liveWork,liveWork);velocity.append(reportNode('h4','','Current sprint · live delivery (not historical velocity)'));reportBurndownProgress(velocity,live,s.name+' · completed versus remaining effort');velocity.append(reportNode('p','gs-health-note',`${live.completed} completed points and ${live.remaining} remaining points; ${live.completedItems} of ${live.totalItems} executable commitment units delivered. Historical velocity uses only previous ended sprints.`));}
 else if(coverage.missing.length)velocity.append(reportNode('p','muted',`${coverage.missing.length} items are not loaded; current-sprint completion cannot be verified.`));
 const detail=reportNode('details','gs-chart-details');detail.append(reportNode('summary','','View historical velocity data'),table);velocity.append(detail,reportNode('p','muted','Previous eight ended sprints in this workspace, ordered by start date. Each available bar uses its last saved observation, not an inferred final result. Done and Closed count as delivered work; shared parent/child effort is counted once. Unrecorded history is excluded, not treated as zero.'));
 const snaps=(s.snapshots||[]).filter(x=>reportSnapshotTimestamp(x.at)&&Array.isArray(x.items)).sort((a,b)=>reportSnapshotTimestamp(a.at).localeCompare(reportSnapshotTimestamp(b.at)));
 if(!snaps.length){
  const live=reportWork(),committed=(s.itemIds||[]).length;
  if(committed&&!reportCoverage().missing.length){const progress=reportCommittedProgress(live,live);burn.append(reportNode('p','gs-health-note',`Live sprint progress: ${progress.completed} completed points, ${progress.remaining} remaining points (${progress.completedItems}/${progress.totalItems} executable items).`));}
  if(committed&&!reportCoverage().missing.length)reportEmptyChart(burn,'No burndown trend yet','Current progress is shown above. A burndown line needs observations from at least two different dates; no observations have been recorded.');else reportEmptyChart(burn,'Burndown history not yet available','A dated trend needs recorded observations.');return;
 }
 const mode=typeof gs50EffortMode==='function'?gs50EffortMode(s):'actual';
 const live=reportWork();
 // Report work intentionally excludes planning-only Features/Epics and removed items.
 // Source completeness must be checked against ALL loaded ADO assignments, not
 // this effort-accounting collection, or history reconstruction never starts.
 const completeLive=coverage.assigned>0&&!coverage.missing.length;
 if(typeof diagnostic==='function')diagnostic('reports.history_eligibility',{mode,assigned:coverage.assigned,loaded:coverage.assigned-coverage.missing.length,planningContext:(coverage.context||[]).length,executable:(coverage.executable||[]).length,effortUnits:live.length,eligible:completeLive});
 const model=gs61BurndownPoints(snaps,mode,s.itemIds||[],completeLive?live:[]);
 const data=model.points,latest=data.at(-1);
 const current=completeLive?reportCommittedProgress(live,live):null;
 // The revision timeline is computed from authoritative ADO state transitions,
 // never from guesses about dates between saved reporting observations.
 const candidates=mode==='baseline'&&completeLive&&typeof gs62HistoryCandidates==='function'?gs62HistoryCandidates(live,s.snapshots||[]):[];
 const pending=candidates.filter(w=>!gs62HistoryCache.has(Number(w.id)));
 const failed=candidates.filter(w=>gs62HistoryCache.has(Number(w.id))&&!gs62HistoryCache.get(Number(w.id))?.complete);
 const ready=candidates.length-pending.length-failed.length;
 if(mode==='baseline'&&typeof diagnostic==='function')diagnostic('reports.history_coverage',{source:'ado-revisions',candidates:candidates.length,pending:pending.length,ready,failed:failed.length,excluded:Math.max(0,coverage.assigned-candidates.length)});
 const startDate=s.start&&reportSafeDate(s.start)?s.start:data[0].day;
 const endDate=s.end&&reportSafeDate(s.end)?s.end:reportToday();
 const historical=mode==='baseline'&&completeLive&&candidates.length&&!pending.length
  ?gs62HistoryModel(model.baselineItems,gs62HistoryCache,startDate,endDate,current):null;
 if(pending.length)gs62KickoffHistory(s,live,mode);
 const reportSource=mode!=='baseline'?'saved-observations':!completeLive?'incomplete-ado-coverage':pending.length?'revision-history-loading':!candidates.length?'no-revision-candidates':historical?.points.length>1?'ado-revisions':'revision-history-insufficient';
 if(typeof diagnostic==='function')diagnostic('reports.burndown_source',{mode,source:reportSource,baseline:model.baseline,liveRemaining:current?.remaining??null,assigned:coverage.assigned,effortUnits:live.length});
 burn.append(reportNode('p','gs-health-note',`Burndown data source: ${reportSource.replaceAll('-', ' ')}. Revision coverage: ${ready} verified, ${pending.length} loading, ${failed.length} failed, ${Math.max(0,coverage.assigned-candidates.length)} excluded/non-completion assignments.`));
 // A live endpoint is not a stored historical observation. Display it only
 // when the Board has moved beyond the latest saved snapshot.
 const livePoint=current&&(current.remaining!==latest.remaining||current.total!==latest.total)
  ?{day:reportToday(),timestamp:Date.now(),...current,live:true}:null;
 const displayData=livePoint?[...data,livePoint]:data;
 const daily=[...new Map(displayData.map(p=>[p.day,p])).values()];
 const intraday=daily.length<2&&displayData.length>=2;
 const observedPlot=intraday?[...new Map(displayData.filter(p=>Number.isFinite(p.timestamp)).map(p=>[p.timestamp,p])).values()]:daily;
 const plotted=mode==='baseline' ? (historical?.points.length>1?historical.points:[]) : observedPlot;
 const usingRevisions=historical?.points.length>1;
 if(mode==='baseline'&&pending.length)burn.append(reportNode('p','gs-health-note',`Loading read-only Azure DevOps completion history for ${pending.length} work item(s). Saved snapshots are not changed.`));
 if(mode==='baseline'&&historical){
  burn.append(reportNode('p','gs-health-note',`ADO revision timeline: ${historical.events} dated state changes checked. ${historical.unknown.length} completed item(s) have no verified native completion date.${historical.unverified?' Live remaining effort differs from verified revision history; the difference is not assigned a fabricated date.':''}`));
 }

 if(current)burn.append(reportNode('p','gs-health-note',`Live sprint progress: ${current.completed} completed points, ${current.remaining} remaining points (${current.completedItems}/${current.totalItems} executable items). Historical observations are unchanged.`));
 burn.append(reportNode('p','muted',`Last saved observation: ${latest.completed} completed points, ${latest.remaining} remaining points (${latest.completedItems} of ${latest.totalItems} executable items completed).`));
 if(mode==='baseline')burn.append(reportNode('p','gs-health-note',`Sprint baseline: ${model.baseline} points attributed to sprint start using latest known estimates for current membership. Recorded completion dates remain unchanged.`));
 else if(data.some(p=>p.total!==data[0].total||p.totalItems!==data[0].totalItems))burn.append(reportNode('p','gs-health-note','Recorded scope changed during the sprint. Actual-entry-date mode preserves each observed estimate and membership.'));
 if(mode==='baseline'&&pending.length){reportBurndownProgress(burn,current||latest,'Completed versus remaining effort');reportEmptyChart(burn,'Reconstructing dated progress','ADO work-item revision history is loading. A flat line followed by an unverified final drop is intentionally suppressed.');return;}
 if(mode==='baseline'&&!completeLive){reportBurndownProgress(burn,current||latest,'Completed versus remaining effort');reportEmptyChart(burn,'ADO coverage incomplete',`${coverage.missing.length} assigned source work item(s) could not be loaded. The saved observation trend is not silently substituted for the revision timeline.`);return;}
 if(mode==='baseline'&&!candidates.length){reportBurndownProgress(burn,current||latest,'Completed versus remaining effort');reportEmptyChart(burn,'No dated completion candidates','No completed work items were identified for revision-based reconstruction. Current progress is shown without a fabricated timeline.');return;}
 if(plotted.length<2){reportBurndownProgress(burn,current||latest,'Completed versus remaining effort');reportEmptyChart(burn,'Burndown requires more history',`Only ${daily.length} observation day and ${plotted.length} distinct observation point are recorded. No historical completion dates have been invented.`);return;}
 if(mode==='baseline'&&historical&&!usingRevisions){reportBurndownProgress(burn,current||latest,'Completed versus remaining effort');reportEmptyChart(burn,'Completion dates unverified','No dated native ADO completion transitions were found within this sprint. Saved progress is shown above, without inventing when it occurred.');return;}
 const max=Math.max(1,model.baseline,...plotted.map(p=>p.total),current?.total||0);
 const start=s.start&&reportSafeDate(s.start)?s.start:plotted[0].day,end=s.end&&reportSafeDate(s.end)?s.end:plotted.at(-1).day;
 const span=Math.max(1,reportDay(end)-reportDay(start));
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 700 220');svg.setAttribute('role','img');svg.setAttribute('aria-label','Sprint remaining effort and sprint-start ideal burndown');svg.style.width='100%';svg.style.maxHeight='270px';const ns='http://www.w3.org/2000/svg';const add=(tag,attrs)=>{const el=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));svg.append(el);return el;};
 const x=p=>40+Math.max(0,Math.min(1,(reportDay(p.day)-reportDay(start))/span))*640;
 const y=n=>190-(n/max)*160;
 add('line',{x1:40,y1:190,x2:680,y2:190,stroke:'currentColor','stroke-opacity':'.4'});
 add('line',{x1:40,y1:30,x2:40,y2:190,stroke:'currentColor','stroke-opacity':'.4'});
 const idealBaseline=mode==='baseline'||mode==='snapshot'?model.baseline:plotted[0].total;
 add('line',{x1:40,y1:y(idealBaseline),x2:680,y2:y(0),stroke:'#8a9bab','stroke-dasharray':'7 5','stroke-width':2});
 // A staircase is honest about changes between captures: remaining effort is
 // constant until the next known observation. We never infer a completion date.
 const steps=[];
 if(mode==='baseline'&&reportSafeDate(start))steps.push([40,y(model.baseline)]);
 for(const point of plotted){const px=x(point),py=y(point.remaining);
  if(steps.length)steps.push([px,steps.at(-1)[1]]);
  steps.push([px,py]);
 }
 if(steps.length===1)steps.push([steps[0][0],steps[0][1]]);
 add('polyline',{points:steps.map(([px,py])=>`${px},${py}`).join(' '),fill:'none',stroke:'#287fc1','stroke-width':3});
 for(const point of plotted)add('circle',{cx:x(point),cy:y(point.remaining),r:4,fill:'#287fc1'});
 if(usingRevisions&&historical.unverified&&current){const px=x({day:reportToday()}),last=plotted.at(-1);add('line',{x1:x(last),y1:y(last.remaining),x2:px,y2:y(current.remaining),stroke:'#d97706','stroke-width':2,'stroke-dasharray':'4 5'});add('circle',{cx:px,cy:y(current.remaining),r:4,fill:'#d97706'});}
 if(current&&mode==='baseline'&&current.total!==model.baseline)burn.append(reportNode('p','gs-health-note',`Current live total (${current.total}) differs from the reconstructed baseline (${model.baseline}); review historical membership and estimates before interpreting the comparison.`));
 burn.append(svg,reportNode('p','muted',usingRevisions
  ?`Blue steps: dated native Azure DevOps state transitions; grey dashed: ideal sprint-start baseline. ${historical.unverified?'Orange dotted segment: current Board completion with unavailable historical transition date, NOT observed historical burn.':''} No saved observation or work-item record was altered.`
  :`Blue steps: remaining effort at ${plotted.length} recorded observation${plotted.length===1?'':'s'}${intraday?' (multiple observations on one day)':''}; horizontal segments do not assert an exact completion time. Grey dashed: ideal decline from ${idealBaseline} points at sprint start to zero at sprint end. ${plotted[0].day} to ${plotted.at(-1).day}.${livePoint?' Final point is the current live Board, not a saved historical observation.':''}`));
}

async function captureReportObservation(){const s=currentSprint();if(!s)return notify('Select a sprint.',true);const all=new Map([...items,...assignedItems].map(w=>[Number(w.id),w]));const missing=(s.itemIds||[]).filter(id=>!all.has(Number(id)));if(missing.length)return notify('Cannot capture incomplete observation: '+missing.length+' work items not loaded.',true);const snap={at:new Date().toISOString(),items:s.itemIds.map(id=>{const w=all.get(Number(id));return {id:w.id,project:w.project,title:w.title,type:w.type,state:w.state,completionCategory:workflowColumn(w),deliveryCategory:boardColumn(w),effort:w.effort,storyPoints:w.storyPoints,parentId:w.parentId||null,remainingWork:w.remainingWork??null};})};const ok=await persist(r=>{const target=r.sprints.find(x=>x.id===s.id);target.snapshots||=[];target.snapshots.push(snap);target.snapshots=retainReportHistory(target.snapshots);},false);if(ok){renderSprintHealth();notify('Dated work-item observation captured.');}}
async function updateTimelineTicket(w,changes){if(timelineBusy)return;const entries=Object.entries(changes).filter(([,v])=>v!==undefined);if(!entries.length)return;timelineBusy=true;const button=$('timelineSave');if(button)button.disabled=true;try{diagnostic('ado.timeline_update_attempt',{workItemId:w.id,fieldCount:entries.length,revision:w.rev,fields:entries.map(([path])=>path.split('.').at(-1)).join(',')});const patch=[{op:'test',path:'/rev',value:w.rev},...entries.map(([path,value])=>value?{op:'add',path:'/fields/'+path,value}: {op:'remove',path:'/fields/'+path})];const result=await api(`/_apis/wit/workitems/${w.id}?api-version=7.1`,{method:'PATCH',headers:{'Content-Type':'application/json-patch+json'},body:JSON.stringify(patch)});diagnostic('ado.timeline_update_success',{workItemId:w.id,fieldCount:entries.length,revisionBefore:w.rev,revisionAfter:result.rev,fields:entries.map(([path])=>path.split('.').at(-1)).join(',')});const fresh=normalizeItem(result);for(const item of [...items,...assignedItems,...ancestorItems])if(item.id===w.id)Object.assign(item,fresh);renderBoard();renderSprintHealth();renderTimeline();void autoReportObservation(currentSprint(),reportWork());notify('Saved ticket #'+w.id+' directly to Azure DevOps.');}catch(e){diagnostic('ado.timeline_update_failure',{workItemId:w.id,reason:String(e.message||e)},'error');notify('Ticket update rejected. No local changes saved: '+e.message,true);await reportRefresh();}finally{timelineBusy=false;if(button)button.disabled=false;}}
let timelineSelectedId=null;
function reportTimelineAxis(min,max){
 const axis=reportNode('div','gs-timeline-row gs-timeline-axis-row');axis.append(reportNode('strong','gs-timeline-axis-title','Calendar dates'));
 const scale=reportNode('div','gs-timeline-axis');const span=Math.max(1,max-min),step=Math.max(1,Math.ceil(span/7));
 for(let day=min;day<=max;day+=step){const tick=reportNode('span','gs-timeline-tick',new Date(day*86400000).toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'}));tick.style.left=(day-min)/span*100+'%';scale.append(tick);}
 const today=reportDay(reportToday());if(today>=min&&today<=max){const marker=reportNode('span','gs-timeline-axis-today','Today');marker.style.left=(today-min)/span*100+'%';scale.append(marker);}
 axis.append(scale);return axis;
}
function reportBlockerList(host,work,onSelect){const blocked=work.filter(w=>w.blocked&&!['Done','Closed'].includes(w.state));if(!blocked.length)return;
 const details=reportNode('details','gs-blocker-list');details.append(reportNode('summary','',`${blocked.length} blocked ticket(s) · View affected work`));
 for(const w of blocked){const btn=reportNode('button','secondary gs-blocker-link',`${w.id||'#'+w.id} · ${w.title} (${w.project})`);btn.onclick=()=>onSelect(w);details.append(btn);}host.append(details);
}
function renderTimeline(){const host=$('timelineCanvas'),editor=$('timelineEditor');if(!host||!editor)return;host.replaceChildren();editor.replaceChildren();const work=reportFiltered(),s=currentSprint();if(!s){host.append(reportNode('p','muted','Select a sprint.'));return;}const today=reportToday(),dated=work.filter(w=>reportSafeDate(w.startDate||w.targetDate||w.dueDate)&&reportSafeDate(w.dueDate||w.targetDate||w.startDate)),unscheduled=work.filter(w=>!dated.includes(w));const starts=dated.map(w=>reportDay(w.startDate||w.targetDate||w.dueDate)),ends=dated.map(w=>reportDay(w.dueDate||w.targetDate||w.startDate));const min=Math.min(reportSafeDate(s.start)?reportDay(s.start):Infinity,...starts,reportDay(today)),max=Math.max(reportSafeDate(s.end)?reportDay(s.end): -Infinity,...ends,reportDay(today)+1),span=Math.max(1,max-min);const todayLine=((reportDay(today)-min)/span*100).toFixed(2)+'%';const groups=[...new Set(work.map(w=>w.project))].sort();for(const group of groups){const details=reportNode('details','gs-timeline-group');details.open=true;const summary=reportNode('summary','',group+' · '+work.filter(w=>w.project===group).length+' tickets');details.append(summary,reportTimelineAxis(min,max));for(const w of work.filter(x=>x.project===group).sort((a,b)=>(a.parentId||0)-(b.parentId||0)||a.id-b.id)){const row=reportNode('div','gs-timeline-row');const link=reportNode('button','secondary gs-timeline-label','#'+w.id+' '+w.title);link.title=w.title;link.onclick=()=>{timelineSelectedId=w.id;renderTimeline();};row.append(link);const track=reportNode('div','gs-timeline-track');const marker=reportNode('div','gs-today-marker');marker.style.left=todayLine;track.append(marker);if(dated.includes(w)){const begin=reportDay(w.startDate||w.targetDate||w.dueDate),finish=Math.max(begin,reportDay(w.dueDate||w.targetDate||w.startDate));const bar=reportNode('button','gs-timeline-bar'+(reportIsClosed(w)?' gs-timeline-closed':'')+(reportIsDone(w)?' gs-timeline-done':''),'');bar.style.left=((begin-min)/span*100)+'%';bar.style.width=Math.max(1.2,(finish-begin+1)/span*100)+'%';bar.title=`#${w.id}: ${w.startDate||'No start'} to ${w.dueDate||w.targetDate||'No end'} · ${w.state}`;bar.onclick=()=>{timelineSelectedId=w.id;renderTimeline();};track.append(bar);}else{const none=reportNode('span','muted','No scheduling dates');track.append(none);}row.append(track);details.append(row);}host.append(details);}if(unscheduled.length)host.append(reportNode('p','muted',unscheduled.length+' work items have no usable dates. Select a ticket to schedule it.'));const w=work.find(x=>x.id===timelineSelectedId);if(!w){editor.append(reportNode('p','muted','Select a ticket for source details. Gantt planning elements can be edited separately below.'));return;}editor.append(reportNode('h3','',`#${w.id} · ${w.title}`));const link=document.createElement('a');link.href=w.url||`${organizationApiBase()}/${encodeURIComponent(w.project)}/_workitems/edit/${w.id}`;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Open source work item in Azure DevOps';editor.append(link,reportNode('p','muted','This timeline is read-only. Use the Project Gantt below for Global Sprints-only phases and milestones.'));}

// Project Gantt is deliberately independent of sprint assignments and ADO date editing.
// One workspace-wide timeline; project selection only filters the view.
let ganttItems=[],ganttLoadedKey='',ganttBusy=false,ganttEditId=null,ganttProjectFilter='';
const ganttWorkspace=()=>activeWorkspace();
function ganttProjects(){const w=ganttWorkspace();return projects.filter(p=>w?.projectIds?.includes(p.id));}
function ganttSelectedProject(){return $('ganttProject')?.value||'';}
function ganttElements(){return ganttWorkspace()?.ganttElements||[];}
function ganttElementProjects(e){if(Array.isArray(e.projectNames))return e.projectNames;const legacy=String(e.scopeKey||'');return legacy.startsWith('project:')?[legacy.slice(8)]:[];}
function ganttVisibleElements(){const project=ganttSelectedProject(),all=ganttElements();if(!project)return all;const byId=new Map(all.map(e=>[e.id,e])),included=new Set();for(const e of all){if(ganttElementProjects(e).includes(project)||!ganttElementProjects(e).length){let cursor=e;const seen=new Set();while(cursor&&!seen.has(cursor.id)){seen.add(cursor.id);included.add(cursor.id);cursor=byId.get(cursor.parentId);}}}return all.filter(e=>included.has(e.id));}
function ganttSprints(){return (registry?.sprints||[]).filter(s=>s.workspaceId===activeWorkspaceId&&reportSafeDate(s.start)&&reportSafeDate(s.end));}
function ganttAssignments(){const map=new Map();for(const s of ganttSprints())for(const id of s.itemIds||[]){const key=Number(id);if(!map.has(key))map.set(key,[]);map.get(key).push(s);}return map;}
function ganttDateInfo(w,assignments){const override=ganttWorkspace()?.ganttDateOverrides?.[String(w.id)];if(override&&reportSafeDate(override.start)&&reportSafeDate(override.end))return {...override,source:'Gantt'};const start=w.startDate||'',end=w.dueDate||w.targetDate||'';if(reportSafeDate(start)&&reportSafeDate(end))return {start,end,source:'ADO'};const windows=assignments||[];const dated=windows.filter(s=>reportSafeDate(s.start)&&reportSafeDate(s.end));if(dated.length)return {start:reportSafeDate(start)?start:dated.map(s=>s.start).sort()[0],end:reportSafeDate(end)?end:dated.map(s=>s.end).sort().at(-1),source:reportSafeDate(start)||reportSafeDate(end)?'ADO + Sprint':'Sprint'};if(reportSafeDate(start)||reportSafeDate(end))return {start:start||end,end:end||start,source:'ADO'};return null;}
function ganttSyncProjects(){const select=$('ganttProject');if(!select)return;const old=select.value,available=ganttProjects();select.replaceChildren(new Option('All workspace projects',''),...available.map(p=>new Option(p.name,p.name)));select.value=available.some(p=>p.name===old)?old:'';ganttProjectFilter=select.value;}
function ganttTarget(e){return reportSafeDate(e?.end)?e.end:e?.start||'';}
function ganttTree(elements){const byId=new Map(elements.map(e=>[e.id,e]));const children=new Map();for(const e of elements){let p=e.parentId;if(p===e.id||!byId.has(p))p=null;const seen=new Set([e.id]);let cursor=p;while(cursor&&byId.has(cursor)){if(seen.has(cursor)){p=null;break;}seen.add(cursor);cursor=byId.get(cursor).parentId;}if(!children.has(p))children.set(p,[]);children.get(p).push(e);}for(const list of children.values())list.sort((a,b)=>String(ganttTarget(a)).localeCompare(String(ganttTarget(b)))||String(a.title).localeCompare(String(b.title)));return {children,byId};}
function renderGanttHealth(){const host=$('ganttHealthSummary');if(!host)return;const all=ganttElements(),now=reportToday(),milestones=all.filter(e=>e.kind==='milestone');host.textContent=`${all.length} timeline elements · ${milestones.filter(e=>ganttTarget(e)>=now).length} upcoming milestones · ${milestones.filter(e=>ganttTarget(e)<now).length} past targets. Each milestone is counted once regardless of project associations. Dates alone do not establish delivery health. Open Gantt for the shared workspace timeline.`;}
async function ganttLoad(){if(ganttBusy)return;const names=ganttProjects().map(p=>p.name);if(!names.length){$('ganttStatus').textContent='Select participating projects in Workspace Configuration first.';return;}ganttBusy=true;$('ganttLoad').disabled=true;$('ganttStatus').textContent='Refreshing ADO delivery context…';try{const found=[];let truncated=0;for(const name of names){const escaped=name.replace(/'/g,"''");const q={query:`SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${escaped}' AND [System.State] <> 'Removed' ORDER BY [System.ChangedDate] DESC`};const result=await api(`/${encodeURIComponent(name)}/_apis/wit/wiql?$top=${MAX_ITEMS}&api-version=7.1`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(q)});const ids=(result.workItems||[]).slice(0,MAX_ITEMS).map(x=>x.id);if(ids.length===MAX_ITEMS)truncated++;for(let i=0;i<ids.length;i+=100){const batch=await api('/_apis/wit/workitemsbatch?api-version=7.1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:ids.slice(i,i+100),$expand:'Relations',errorPolicy:'Omit'})});for(const raw of batch.value||[]){const item=normalizeItem(raw);const parent=(raw.relations||[]).find(x=>x.rel==='System.LinkTypes.Hierarchy-Reverse');item.parentId=Number(parent?.url?.match(/\/(\d+)(?:\?.*)?$/)?.[1])||null;found.push(item);}}}ganttItems=found;ganttLoadedKey=activeWorkspaceId;$('ganttStatus').textContent=`Delivery context refreshed: ${found.length} items across ${names.length} project(s).${truncated?' Some projects reached the 200-recent-item retrieval limit; this is not a complete backlog.':''} No ADO work was changed.`;renderGantt();}catch(e){$('ganttStatus').textContent='Gantt refresh failed: '+String(e.message||e);}finally{ganttBusy=false;$('ganttLoad').disabled=false;}}
function ganttOpenItem(w){const url=w.url||`${organizationApiBase()}/${encodeURIComponent(w.project)}/_workitems/edit/${w.id}`;window.open(url,'_blank','noopener,noreferrer');}
function ganttEditDates(w,info){const host=$('ganttEditor');host.replaceChildren();host.dataset.creating='yes';host.hidden=false;host.classList.remove('hidden');host.append(reportNode('h3','',`Timeline dates · #${w.id} ${w.title}`),reportNode('p','muted',`Currently inferred from ${info?.source||'no available dates'}. Changes here remain in Global Sprints only.`));const form=reportNode('div','gs-gantt-form');const field=(label,value)=>{const l=reportNode('label','',label),x=document.createElement('input');x.type='date';x.value=value||'';l.append(x);form.append(l);return x;};const start=field('Timeline start',info?.start),end=field('Timeline end',info?.end);const save=reportNode('button','','Save timeline dates');save.type='button';save.onclick=async()=>{if(!reportSafeDate(start.value)||!reportSafeDate(end.value)||end.value<start.value){$('ganttStatus').textContent='Choose valid start and end dates.';return;}const ok=await persist(r=>{const ws=r.workspaces.find(x=>x.id===activeWorkspaceId);ws.ganttDateOverrides||={};ws.ganttDateOverrides[String(w.id)]={start:start.value,end:end.value};},false);if(ok){host.dataset.creating='';host.replaceChildren();renderGantt();$('ganttStatus').textContent='Gantt-only dates saved. ADO ticket unchanged.';}};form.append(save);const reset=reportNode('button','secondary','Use source / sprint dates');reset.type='button';reset.onclick=async()=>{const ok=await persist(r=>{const ws=r.workspaces.find(x=>x.id===activeWorkspaceId);if(ws.ganttDateOverrides)delete ws.ganttDateOverrides[String(w.id)];},false);if(ok){host.dataset.creating='';host.replaceChildren();renderGantt();}};form.append(reset);const cancel=reportNode('button','secondary','Cancel');cancel.type='button';cancel.onclick=()=>{host.dataset.creating='';host.replaceChildren();};form.append(cancel);host.append(form);host.scrollIntoView({block:'center',behavior:'smooth'});start.focus({preventScroll:true});}
function renderGantt(){
 const host=$('ganttCanvas'),editor=$('ganttEditor');if(!host||!editor)return;host.replaceChildren();if(!ganttEditId&&!editor.dataset.creating)editor.replaceChildren();
 const project=ganttSelectedProject(),elements=ganttVisibleElements(),work=ganttLoadedKey===activeWorkspaceId?ganttItems:[],assignments=ganttAssignments();
 const active=work.filter(w=>(!project||w.project===project)&&!reportIsDone(w)&&!reportIsClosed(w));
 const scheduled=active.map(w=>({w,windows:(assignments.get(Number(w.id))||[]).filter(s=>!project||w.project===project),info:ganttDateInfo(w,assignments.get(Number(w.id))||[])})).filter(x=>x.info&&reportSafeDate(x.info.start)&&reportSafeDate(x.info.end));
 const sprintWindows=ganttSprints().filter(s=>(s.itemIds||[]).some(id=>active.some(w=>Number(w.id)===Number(id))));
 const dated=[...elements.map(e=>({start:e.start,end:ganttTarget(e)})),...scheduled.map(x=>x.info),...sprintWindows.map(s=>({start:s.start,end:s.end}))].filter(x=>reportSafeDate(x.start)&&reportSafeDate(x.end));
 const today=reportDay(reportToday()),min=Math.min(today-7,...dated.map(x=>reportDay(x.start))),max=Math.max(today+35,...dated.map(x=>reportDay(x.end))),span=Math.max(1,max-min);
 host.append(reportTimelineAxis(min,max));
 const projectPalette=['#2866a1','#23856f','#7b59a6','#b05f36','#467b96','#a34f75','#697e37','#6667a8'];
 const projectColor=name=>{const names=ganttProjects().map(p=>p.name).sort((a,b)=>a.localeCompare(b));return projectPalette[Math.max(0,names.indexOf(name))%projectPalette.length];};
 const todayPct=(today-min)/span*100;
 const row=(parent,label,start,end,kind,action,meta='',color='')=>{
  const wrapper=reportNode('div','gs-gantt-row');const name=reportNode('button','secondary gs-gantt-label',label);name.type='button';name.title=meta||label;name.onclick=action;wrapper.append(name);
  const track=reportNode('div','gs-gantt-track');
  if(todayPct>=0&&todayPct<=100){const marker=reportNode('div','gs-gantt-today');marker.style.left=todayPct+'%';marker.title='Today';track.append(marker);}
  if(reportSafeDate(start)&&reportSafeDate(end)){
   const startDay=reportDay(start),endDay=Math.max(startDay,reportDay(end));const left=(startDay-min)/span*100;
   if(kind==='milestone'){
    // A milestone is one shared delivery event, not a duration bar or a copy per project.
    const x=(startDay-min)/span*100;
    if(endDay>startDay){const duration=reportNode('div','gs-gantt-milestone-range');duration.style.left=x+'%';duration.style.width=((endDay-startDay)/span*100)+'%';track.append(duration);}
    const line=reportNode('div','gs-gantt-milestone-guide');line.style.left=((endDay-min)/span*100)+'%';line.title='Milestone target: '+end;track.append(line);
    const diamond=reportNode('div','gs-gantt-milestone-diamond');diamond.style.left=((endDay-min)/span*100)+'%';diamond.title=`${label} · target ${end}${meta?' · '+meta:''}`;track.append(diamond);
   }else{
    const bar=reportNode('div','gs-gantt-bar'+(kind==='phase'?' gs-gantt-phase':''));bar.style.left=left+'%';bar.style.width=Math.max(1,(endDay-startDay+1)/span*100)+'%';
    if(color){bar.style.setProperty('--gs-gantt-color',color);bar.style.setProperty('--gs-gantt-light',color+'55');}
    const elapsedDays=Math.max(0,Math.min(endDay+1,today)-startDay),totalDays=Math.max(1,endDay-startDay+1);
    const elapsed=reportNode('div','gs-gantt-elapsed');elapsed.style.width=(elapsedDays/totalDays*100)+'%';bar.append(elapsed);
    bar.title=`${label}: ${start} to ${end} · ${elapsedDays}/${totalDays} calendar days elapsed (not work completed)${meta?' · '+meta:''}`;if(kind==='work'){bar.tabIndex=0;bar.setAttribute('role','button');bar.setAttribute('aria-label','Edit Gantt dates for '+label);bar.onclick=action;bar.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();action();}};}track.append(bar);
   }
  }
  wrapper.append(track);parent.append(wrapper);
 };
 const {children,byId}=ganttTree(elements);
 const projectNames=project?[project]:ganttProjects().map(p=>p.name);
 const expanded=()=>{const ws=ganttWorkspace();ws.ganttUi||={};return ws.ganttUi;};
 const ui=expanded();
 // A project has one presentation owner: its deepest associated milestone/phase.
 // The ADO parent-child relationships remain untouched.
 const assignedOwner=new Map();
 const elementDepth=e=>{let depth=0,cursor=e,seen=new Set();while(cursor?.parentId&&byId.has(cursor.parentId)&&!seen.has(cursor.parentId)){seen.add(cursor.parentId);depth++;cursor=byId.get(cursor.parentId);}return depth;};
 for(const e of elements)for(const name of ganttElementProjects(e))if(projectNames.includes(name)){
  const previous=assignedOwner.get(name);
  if(!previous||elementDepth(e)>elementDepth(previous))assignedOwner.set(name,e);
 }
 const projectRows=new Map(projectNames.map(name=>[name,scheduled.filter(x=>x.w.project===name)]));
 const appendWork=(parent,name,depth)=>{
  const entries=projectRows.get(name)||[],byWorkId=new Map(entries.map(x=>[Number(x.w.id),x]));
  const childrenByParent=new Map();
  for(const x of entries){const parentId=Number(x.w.parentId),key=parentId!==Number(x.w.id)&&byWorkId.has(parentId)?parentId:null;if(!childrenByParent.has(key))childrenByParent.set(key,[]);childrenByParent.get(key).push(x);}
  const visited=new Set();
  const renderItem=(x,level)=>{const id=Number(x.w.id);if(visited.has(id))return;visited.add(id);const dates=x.info,kids=childrenByParent.get(id)||[];
   if(kids.length){const group=makeGroup(parent,`#${id} ${x.w.title}`,'work:'+name+':'+id,level);row(group,`#${id} ${x.w.title}`,dates.start,dates.end,'work',()=>ganttEditDates(x.w,dates),`${dates.source} · ${x.w.state}`,projectColor(name));for(const child of kids)renderItem(child,level+1);}
   else row(parent,'  '.repeat(level)+`#${id} ${x.w.title}`,dates.start,dates.end,'work',()=>ganttEditDates(x.w,dates),`${dates.source} · ${x.w.state}`,projectColor(name));
  };
  for(const x of childrenByParent.get(null)||[])renderItem(x,depth);
  for(const x of entries)if(!visited.has(Number(x.w.id)))renderItem(x,depth);
 };
 const makeGroup=(parent,label,key,depth=0)=>{const group=reportNode('details','gs-timeline-group gs-gantt-hierarchy');group.dataset.ganttKey=key;group.open=ui[key]!==false;const heading=reportNode('summary','',('  '.repeat(depth))+label);group.append(heading);group.addEventListener('toggle',()=>{if(!registry||!ganttWorkspace())return;ganttWorkspace().ganttUi||={};ganttWorkspace().ganttUi[key]=group.open;});parent.append(group);return group;};
 const renderNode=(e,parent,depth,ancestry)=>{
  if(depth>20||ancestry.has(e.id))return;
  const group=makeGroup(parent,(e.kind==='milestone'?'◆ ':'▰ ')+e.title,'element:'+e.id,depth);
  row(group,'  '.repeat(depth)+(e.kind==='milestone'?'◆ ':'▰ ')+e.title,e.start,ganttTarget(e),e.kind,()=>{ganttEditId=e.id;editor.dataset.creating='';renderGantt();},ganttElementProjects(e).join(', ')||'Workspace-wide');
  const next=new Set(ancestry);next.add(e.id);
  for(const child of children.get(e.id)||[])renderNode(child,group,depth+1,next);
  for(const name of projectNames.filter(n=>assignedOwner.get(n)?.id===e.id)){
   const pg=makeGroup(group,name,'project:'+e.id+':'+name,depth+1);const swatch=reportNode('span','gs-gantt-project-swatch');swatch.style.backgroundColor=projectColor(name);pg.querySelector('summary').prepend(swatch);appendWork(pg,name,depth+2);
  }
 };
 const roots=children.get(null)||[];
 if(roots.length){const section=makeGroup(host,'Delivery milestones and phases · '+elements.length,'root');for(const e of roots)renderNode(e,section,0,new Set());}
 const unassociated=projectNames.filter(name=>!assignedOwner.has(name));
 if(unassociated.length){const other=makeGroup(host,'Other workspace projects','unassociated');for(const name of unassociated){const pg=makeGroup(other,name,'other:'+name,1);appendWork(pg,name,2);}}
 const filterHost=$('ganttHierarchyFilter');if(filterHost){const old=filterHost.value;filterHost.replaceChildren(new Option('All milestones and projects',''),...elements.map(e=>new Option(e.title,e.id)));filterHost.value=elements.some(e=>e.id===old)?old:'';const selected=filterHost.value;if(selected){for(const group of [...host.querySelectorAll('[data-gantt-key]')]){if(group.dataset.ganttKey==='root'||group.dataset.ganttKey==='unassociated')continue;const id=group.dataset.ganttKey?.slice(8);if(!group.dataset.ganttKey?.startsWith('element:'))continue;let cursor=byId.get(id),visible=false;const seen=new Set();while(cursor&&!seen.has(cursor.id)){if(cursor.id===selected){visible=true;break;}seen.add(cursor.id);cursor=byId.get(cursor.parentId);}group.hidden=!visible;}const other=host.querySelector('[data-gantt-key="unassociated"]');if(other)other.hidden=true;}}
 const legend=reportNode('div','gs-gantt-legend');
 const legendEntry=(sample,label)=>{const entry=reportNode('span','gs-gantt-legend-entry');entry.append(sample,reportNode('span','',label));legend.append(entry);};
 legendEntry(reportNode('span','gs-gantt-legend-diamond'),'Milestone');
 const duration=reportNode('span','gs-gantt-legend-duration');duration.append(reportNode('span','gs-gantt-legend-elapsed'));legendEntry(duration,'Calendar span');
 legendEntry(reportNode('span','gs-gantt-legend-today'),'Today');
 const swatch=reportNode('span','gs-gantt-project-swatch');swatch.style.backgroundColor=projectColor(projectNames[0]||'');legendEntry(swatch,'Project');
 legend.append(reportNode('small','muted','Dark = elapsed calendar time, not completed work.'));host.append(legend);
 if(!elements.length&&!scheduled.length)host.append(reportNode('p','muted','Your workspace timeline is ready. Add a launch milestone or refresh project context to show existing sprint work automatically. No ADO work-item scheduling is required.'));
 if(work.length){const hidden=work.filter(w=>(!project||w.project===project)).length-scheduled.length;host.append(reportNode('p','muted',`${scheduled.length} active dated items shown; ${Math.max(0,hidden)} completed, closed or undated items not displayed. Click a work-item row to refine its dates in Gantt only.`));}
 const selected=ganttElements().find(e=>e.id===ganttEditId);if(selected)ganttShowEditor(selected);
}
function ganttShowEditor(existing=null){
 const host=$('ganttEditor');host.replaceChildren();host.dataset.creating=existing?'':'yes';host.append(reportNode('h3','',existing?'Edit timeline element':'Add milestone or phase'),reportNode('p','muted','Define a date first or choose the associated project first. Both are optional until you save. These records never change ADO work items.'));
 const form=reportNode('div','gs-gantt-form');const field=(label,type,value)=>{const l=reportNode('label','',label),x=document.createElement('input');x.type=type;x.value=value||'';l.append(x);form.append(l);return x;};
 const title=field('Name','text',existing?.title),kind=document.createElement('select');kind.add(new Option('Milestone (target date)','milestone'));kind.add(new Option('Phase (date range)','phase'));kind.value=existing?.kind||'milestone';const kl=reportNode('label','','Type');kl.append(kind);form.append(kl);
 const start=field('Target / start date','date',existing?.start),end=field('End date / deadline (optional for milestones)','date',existing?.end||'');const description=field('Optional description','text',existing?.description);
 const projectLabel=reportNode('label','','Associate with projects (optional; leave empty for workspace-wide)');const projectSelect=document.createElement('select');projectSelect.multiple=true;projectSelect.size=Math.min(5,Math.max(2,ganttProjects().length));for(const p of ganttProjects()){const option=new Option(p.name,p.name);option.selected=(existing?ganttElementProjects(existing):ganttSelectedProject()?[ganttSelectedProject()]:[]).includes(p.name);projectSelect.add(option);}projectLabel.append(projectSelect);form.append(projectLabel);
 const parent=document.createElement('select');parent.add(new Option('No parent (top-level)',''));const descendants=new Set();const visit=id=>{for(const e of ganttElements().filter(x=>x.parentId===id&&!descendants.has(x.id))){descendants.add(e.id);visit(e.id);}};if(existing)visit(existing.id);for(const e of ganttElements().filter(e=>e.id!==existing?.id&&!descendants.has(e.id)))parent.add(new Option(e.title,e.id));parent.value=existing?.parentId||'';const pl=reportNode('label','','Optional parent milestone / phase');pl.append(parent);form.append(pl);
 const save=reportNode('button','','Save milestone / phase');save.type='button';save.onclick=async()=>{const t=title.value.trim(),st=start.value,en=end.value||st;if(!t||!reportSafeDate(st)||!reportSafeDate(en)||en<st){$('ganttStatus').textContent='Provide a name and valid date(s). Provide a start date; the optional end date must not precede it.';return;}const id=existing?.id||crypto.randomUUID(),record={id,scopeKey:'workspace:'+activeWorkspaceId,projectNames:[...projectSelect.selectedOptions].map(o=>o.value),title:t,kind:kind.value,start:st,end:en,description:description.value.trim(),parentId:parent.value||null};const ok=await persist(r=>{const w=r.workspaces.find(x=>x.id===activeWorkspaceId);if(!w)throw Error('Workspace unavailable');w.ganttElements=w.ganttElements||[];const index=w.ganttElements.findIndex(e=>e.id===id);if(index>=0)w.ganttElements[index]=record;else w.ganttElements.push(record);},false,false);
 if(ok){
  const sameProjects=(a,b)=>JSON.stringify([...new Set(a)].sort())===JSON.stringify([...new Set(b)].sort());
  let confirmed=null,actual=null,lastError=null;
  // Azure DevOps extension-data reads can lag a successful setDocument response.
  // Retry a bounded read-back; never declare success from the optimistic local copy.
  for(let attempt=0;attempt<4;attempt++){
   try{
    confirmed=await storage.getDocument(COLLECTION,ROOT);
    const ws=confirmed?.workspaces?.find(x=>x.id===activeWorkspaceId);
    actual=ws?.ganttElements?.find(e=>e.id===id);
    if(actual&&actual.start===record.start&&ganttTarget(actual)===record.end&&(actual.parentId||null)===(record.parentId||null)&&sameProjects(ganttElementProjects(actual),record.projectNames))break;
    actual=null;
   }catch(error){lastError=error;}
   if(attempt<3)await new Promise(resolve=>setTimeout(resolve,250*(attempt+1)));
  }
  if(actual){registry=confirmed;ganttEditId=null;host.dataset.creating='';renderGantt();renderGanttHealth();$('ganttStatus').textContent='Milestone saved and verified. Azure DevOps unchanged.';notify('Milestone saved and verified.');}
  else{
   const message=lastError?'Storage read-back failed: '+String(lastError.message||lastError):'Saved data was not yet visible in shared storage.';
   $('ganttStatus').textContent='Milestone verification pending: '+message+' Keep this editor open; refresh to confirm before saving again.';
   notify('Milestone verification pending: '+message,true);
  }
 }else{$('ganttStatus').textContent='Milestone save failed. Check the message above and retry.';}};form.append(save);
 const cancel=reportNode('button','secondary','Cancel');cancel.type='button';cancel.onclick=()=>{ganttEditId=null;host.dataset.creating='';host.replaceChildren();};form.append(cancel);
 if(existing){const del=reportNode('button','secondary','Remove timeline element');del.type='button';del.onclick=async()=>{if(!confirm('Remove this Global Sprints timeline element? Azure DevOps is unaffected.'))return;const ok=await persist(r=>{const w=r.workspaces.find(x=>x.id===activeWorkspaceId);w.ganttElements=(w.ganttElements||[]).filter(e=>e.id!==existing.id).map(e=>e.parentId===existing.id?{...e,parentId:existing.parentId||null}:e);},false);if(ok){ganttEditId=null;host.dataset.creating='';renderGantt();renderGanttHealth();}};form.append(del);}host.append(form);title.focus();
}
$('ganttHierarchyFilter')?.addEventListener('change',()=>{renderGantt();});$('ganttProject')?.addEventListener('change',()=>{ganttEditId=null;renderGantt();});$('ganttLoad')?.addEventListener('click',()=>void ganttLoad());$('ganttAdd')?.addEventListener('click',()=>{ganttEditId=null;ganttShowEditor();$('ganttEditor').scrollIntoView({block:'nearest',behavior:'smooth'});});
async function refreshTrackedWorkItemsQuietly(){
 if(!registry||busy||timelineBusy||sprintDirty()||projectsDirty()||document.hidden||typeof GS46Board!=='undefined'&&GS46Board.isEditing())return {status:'deferred'};
 const selected=currentSprint();if(!selected?.itemIds?.length)return;
 const focused=document.activeElement;if(focused&&$('timelineEditor')?.contains(focused)&&['INPUT','SELECT','TEXTAREA'].includes(focused.tagName))return;
 const ids=[...new Set(selected.itemIds.map(Number))],fresh=[];
 try{
  for(let i=0;i<ids.length;i+=200){const response=await api('/_apis/wit/workitemsbatch?api-version=7.1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:ids.slice(i,i+200),errorPolicy:'Omit'})});fresh.push(...(response.value||[]).map(normalizeItem));}
  if(currentSprint()?.id!==selected.id||busy||timelineBusy)return;
  const existing=new Map(assignedItems.map(w=>[w.id,w]));let changed=false;
  for(const item of fresh){const prior=existing.get(item.id);if(prior?.rev!==item.rev){changed=true;existing.set(item.id,{...prior,...item});}}
  if(changed){assignedItems=[...existing.values()];renderBoard();renderSprintHealth();renderTimeline();notify('Azure DevOps work-item changes synchronized.');}
  diagnostic('ado.refresh.completed',{loaded:fresh.length,changed,missing:ids.length-fresh.length});
  return {status:'complete',changed,loaded:fresh.length};
 }catch(e){diagnostic('ado.refresh.failed',{operation:'refresh',status:Number(e.status)||0,errorCode:'refresh_failed'},'warn');console.warn('Background work-item refresh failed',e);return {status:'failed',error:e};}
}
window.setInterval(()=>void refreshTrackedWorkItemsQuietly(),120000);

$('reportProject')?.addEventListener('change',e=>{reportProjectFilter=e.target.value;renderSprintHealth();renderTimeline();});
$('reportPerson')?.addEventListener('change',e=>{reportPersonFilter=e.target.value;renderSprintHealth();renderTimeline();});
async function reportRefresh(){
 if(sprintDirty()||projectsDirty())return notify('Save or discard unsaved planning changes before refreshing reports.',true);
 const sprintId=currentSprint()?.id;
 try{
  await refreshSharedRegistryForExecution();
  if(sprintId&&!registry.sprints.some(x=>x.id===sprintId))throw Error('Selected sprint is no longer available.');
  const outcome=await loadAssignedItems();
  if(outcome?.status==='failed')throw outcome.error||Error('Unable to load assigned work items.');
  if(outcome?.status==='superseded')return;
  renderSprintHealth();renderTimeline();
  if(outcome?.status==='partial'){notify(`Reports partially refreshed: ${outcome.missing} work item(s) unavailable.`,true);return;}
  diagnostic('reports.refresh.completed',{sprintId,loaded:assignedItems.length});
  notify('Reports refreshed from shared sprint membership and Azure DevOps work items.');
 }catch(e){diagnostic('reports.refresh.failed',{reason:String(e.message||e)},'warn');notify('Report refresh failed: '+String(e.message||e),true);}
}
$('reportRefresh')?.addEventListener('click',()=>void reportRefresh());
$('reportObserve')?.addEventListener('click',()=>void captureReportObservation());
$('reportExport')?.addEventListener('click',reportExport);

function sprintHealthData(){const s=currentSprint();if(!s)return {label:'No sprint selected',reason:'Select a sprint to assess its health.',metrics:[]};const ids=(s.itemIds||[]).map(Number),byId=new Map([...items,...assignedItems].map(w=>[Number(w.id),w]));const missing=ids.filter(id=>!byId.has(id)).length;const available=ids.map(id=>byId.get(id)).filter(Boolean);const work=available.filter(w=>!isPlanningContextType(w)||GS40Core.featureOwner(w,available));const completed=work.filter(w=>reportIsDone(w)||reportIsClosed(w)).length;const awaiting=work.filter(reportIsDone).length;const accepted=work.filter(reportIsClosed).length;const blocked=work.filter(w=>!!s.blockedItems?.[w.id]).length;const today=reportToday();const overdue=work.filter(w=>{const date=reportDate(w.dueDate||w.targetDate||w.due||'');return reportSafeDate(date)&&date<today&&!reportIsDone(w)&&!reportIsClosed(w);}).length;const remaining=work.length-completed;const end=s.end||'';const progress=work.length?Math.round(completed/work.length*100):0;let label='On track',reason=`${completed}/${work.length} delivered (${progress}%) · ${remaining} development items remaining. Validation tracked separately.`;
 if(!work.length||missing||!reportSafeDate(s.start)||!reportSafeDate(s.end)){label='Insufficient data';reason=missing?`${missing} assigned work items have not loaded; delivery progress is incomplete.`:!work.length?'No executable assigned work is loaded yet.':'Valid sprint start and end dates are required for schedule health.';}
 else if(blocked||overdue||(end<today&&remaining)){label='At risk';reason=[blocked?`${blocked} blocked`:null,overdue?`${overdue} overdue`:null,end<today&&remaining?`${remaining} unfinished after sprint end`:null].filter(Boolean).join(' · ');}
 else if(remaining&&end>=today&&Math.round((planDate(end)-planDate(today))/86400000)<=2){label='Needs attention';reason=`${remaining} development items remain with two days or fewer until sprint end; QA may continue separately.`;}
 const snapshots=s.snapshots||[],baseline=snapshots[0]?.items||[],initialIds=new Set(baseline.map(w=>Number(w.id))),scopeAdded=baseline.length?work.filter(w=>!initialIds.has(Number(w.id))).length:0;
 return {label,reason,metrics:[['Executable work',work.length],['Development delivered',completed],['Active or New',remaining],['Awaiting validation',awaiting],['Accepted / Closed',accepted],['Blocked',blocked],['Overdue (known dates)',overdue],['Not loaded',missing],['Added since baseline',scopeAdded]]};}
function renderSprintHealth(){const data=sprintHealthData();const node=$('sprintHealthReport');if(node){node.replaceChildren();const heading=document.createElement('p');heading.className='health-indicator';heading.textContent=data.label+' — '+data.reason;node.append(heading);const row=document.createElement('div');row.className='health-metrics';for(const [label,n] of data.metrics){const el=document.createElement('div');el.className='health-metric';const strong=document.createElement('strong');strong.textContent=String(n);const span=document.createElement('span');span.textContent=label;el.append(strong,span);row.append(el);}node.append(row);}const compact=$('planningHealthIndicator');if(compact)compact.textContent=data.label+' · '+data.reason;renderReportCatalogue();renderCeremonyInsights();reportSelectors();renderReportDashboard();}
function openReport(id){activateTab('reports');const detail=$('reportDetail');if(!detail)return;const data=sprintHealthData();const w=activeScheduleWorkspace();const meetings=(w?.meetingSchedules||[]).flatMap(sc=>sc.meetings||[]);const s=currentSprint();const text={health:data.label+' — '+data.reason,progress:`${data.metrics.find(m=>m[0]==='Development delivered')?.[1]||0} delivered work items among ${data.metrics.find(m=>m[0]==='Executable work')?.[1]||0} loaded executable items.`,blockers:`${data.metrics.find(m=>m[0]==='Blocked')?.[1]||0} blocked items; ${data.metrics.find(m=>m[0]==='Overdue (known dates)')?.[1]||0} overdue items with known dates.`,ceremonies:`${meetings.length} workspace schedule records; ${meetings.filter(m=>m.status==='Completed').length} marked completed. Sprint-specific ceremony records: ${(s?.ceremonies||[]).length}.`,people:'Select By person in Ceremony Insights for participant commitments and meeting records. Individual workload depends on loaded Azure DevOps assignments.',workspace:`Workspace: ${w?.name||'none'} · ${(w?.meetingSchedules||[]).length} saved meeting schedules · ${(registry?.sprints||[]).filter(x=>x.workspaceId===activeWorkspaceId).length} sprints.`};detail.textContent=text[id]||'Select a report.';detail.scrollIntoView({block:'nearest'});}
function renderReportCatalogue(){const node=$('reportCatalogue');if(!node)return;node.replaceChildren();for(const [id,title] of [['health','Sprint Health'],['progress','Work Progress'],['blockers','Blockers & Overdue'],['ceremonies','Ceremony Insights'],['people','Individual Workload'],['workspace','Workspace Overview']]){const b=document.createElement('button');b.type='button';b.textContent=title;b.onclick=()=>openReport(id);node.append(b);}}
function renderCeremonyInsights(){const node=$('ceremonyInsightsContent');if(!node)return;node.replaceChildren();const w=activeScheduleWorkspace(),s=currentSprint(),meetings=[...(w?.meetingSchedules||[]).flatMap(sc=>sc.meetings||[]),...(s?.ceremonies||[])];const mode=$('insightMode')?.value||'overview';$('insightDateWrap')?.classList.toggle('hidden',mode!=='date');$('insightPersonWrap')?.classList.toggle('hidden',mode!=='person');const personSelect=$('insightPerson');if(personSelect){const previous=personSelect.value;const names=[...new Set(meetings.flatMap(m=>(m.participants||'').split(/[,;]+/).map(v=>v.trim()).filter(Boolean)))].sort();personSelect.replaceChildren(new Option('Choose participant',''),...names.map(n=>new Option(n,n)));personSelect.value=names.includes(previous)?previous:'';}const metric=(label,value)=>{const div=document.createElement('div');div.className='insight-metric';const strong=document.createElement('strong');strong.textContent=String(value);const caption=document.createElement('span');caption.textContent=label;div.append(strong,caption);return div;};const cards=document.createElement('div');cards.className='insight-metrics';cards.append(metric('Meeting records',meetings.length),metric('Marked completed',meetings.filter(m=>m.status==='Completed').length),metric('Outcomes recorded',meetings.filter(m=>!!m.outcome?.trim()).length),metric('Sprint health',sprintHealthData().label));node.append(cards);const filtered=meetings.filter(m=>mode==='date'?m.date===$('insightDate').value:mode==='person'?(personSelect.value&&m.participants?.split(/[,;]+/).some(v=>v.trim()===personSelect.value)):true).sort((a,b)=>(a.date||'').localeCompare(b.date||''));const description=document.createElement('p');description.className='muted';description.textContent=mode==='person'&&!personSelect.value?'Choose a participant to see their meeting commitments.':`${filtered.length} matching meeting records. Only recorded completion and outcomes count.`;node.append(description);for(const m of filtered.slice(0,35)){const row=document.createElement('p');row.textContent=`${m.date||'Undated'} · ${m.type||'Meeting'} · ${m.status||'Proposed'}${m.outcome?' · Outcome recorded':''}`;node.append(row);}if(filtered.length>35){const p=document.createElement('p');p.className='muted';p.textContent=`Showing first 35 of ${filtered.length} records.`;node.append(p);}}
$('planningHealthDetails')?.addEventListener('click',()=>openReport('health'));$('insightsFullReport')?.addEventListener('click',()=>openReport('ceremonies'));for(const id of ['insightMode','insightDate','insightPerson'])$(id)?.addEventListener('change',renderCeremonyInsights);


// v0.3.22: editable, confirmation-only ceremony schedule proposals.
let proposedCeremonies=[];let proposedSprintId='';
const planDate=(date)=>{const [y,m,d]=date.split('-').map(Number);return new Date(Date.UTC(y,m-1,d));};
const planISO=d=>d.toISOString().slice(0,10);
// One date-only scheduling authority for ceremony recommendations and previews.
// A sprint's next turnover is based on its cadence, while end ceremonies fall on
// the final WORKING day before turnover (never the first day of the next sprint).
function gsCeremonyCycle(startISO, sprintEndISO, repeatEndISO, repeating){
 const start=planDate(startISO),last=planDate(sprintEndISO);
 if(!Number.isFinite(start.getTime())||!Number.isFinite(last.getTime())||last<start)throw Error('Select valid sprint dates.');
 const observedDays=Math.round((last-start)/86400000)+1;
 const weeks=Math.ceil(observedDays/7);
 const cycleDays=weeks*7;
 const horizon=planDate(repeatEndISO||sprintEndISO);
 if(!Number.isFinite(horizon.getTime())||horizon<start)throw Error('Select a valid schedule end date.');
 const cycles=[];
 for(let index=0;;index++){
  const cycleStart=new Date(start.getTime()+index*cycleDays*86400000);
  if(cycleStart>horizon)break;
  const boundary=new Date(cycleStart.getTime()+cycleDays*86400000);
  const finalWorkday=new Date(boundary.getTime()-86400000);
  while([0,6].includes(finalWorkday.getUTCDay()))finalWorkday.setUTCDate(finalWorkday.getUTCDate()-1);
  const iso=planISO(finalWorkday);
  if(iso>planISO(horizon))break; // Never book a closing ceremony beyond the approved horizon.
  cycles.push({start:planISO(cycleStart),end:iso,boundary:planISO(boundary),weeks});
  if(!repeating)break;
 }
 return cycles;
}
function gsTimeAfter(time,minutes){
 const [hour,min]=String(time||'09:30').split(':').map(Number);
 const total=hour*60+min+minutes;
 if(total>=1440)throw Error('Review and Retrospective cannot fit on the final day. Choose an earlier meeting time.');
 return `${String(Math.floor(total/60)).padStart(2,'0')}:${String(total%60).padStart(2,'0')}`;
}

function planAgenda(type){return ({'Sprint Planning':'Review goals, capacity, candidate work, dependencies and commitments.','Standup':'Progress since last check-in; next steps; blockers requiring action.','Sprint Review':'Review delivered work, outcomes, feedback and remaining commitments.','Retrospective':'What worked, what did not, and improvement actions.','Backlog Refinement':'Review carryovers, clarify candidates, acceptance criteria and priorities.'})[type]||'';}
function clearCeremonyProposal(){proposedCeremonies=[];proposedSprintId='';proposalWorkspaceId='';proposalRange=null;const el=$('ceremonyPreview');if(el)el.replaceChildren();if($('proposalCalendar'))$('proposalCalendar').replaceChildren();if($('confirmCeremonies'))$('confirmCeremonies').disabled=true;if($('ceremonyPreviewStatus'))$('ceremonyPreviewStatus').textContent='';}
let wizardStep=1;let proposalWorkspaceId='';let proposalRange=null;
function renderOutlookPlanningReadiness(){
 const wizard=$('ceremonyAssistant');if(!wizard)return;
 let status=$('outlookPlanningReadiness');
 if(!status){status=document.createElement('div');status.id='outlookPlanningReadiness';status.className='muted';status.style.cssText='padding:8px 12px;margin:8px 0;border-radius:6px;background:#eef4fa;';wizard.insertBefore(status,$('wizardStepHelp'));}
 status.replaceChildren();const label=document.createElement('strong');const saved=m365ReadCalendarPreference();const calendar=m365Calendars.find(x=>x.id===saved);
 label.textContent=!m365Account?'Outlook: Disconnected':!saved?'Outlook: Connected, calendar not selected':calendar?(m365CalendarsVerified?'Outlook: Connected · '+calendar.name:'Outlook: Connected · '+calendar.name+' (checking access)'):'Outlook: Connected · saved calendar awaiting verification';status.append(label);
 const detail=document.createElement('span');detail.textContent=!m365Account?' · You can save a plan without Outlook. Reconnect before booking.':!saved?' · Select a calendar before booking.':!calendar?' · Saved calendar selection retained; checking calendar access.':!m365CalendarsVerified?' · Saved calendar restored; verifying current access.':' · Ready for Outlook booking.';status.append(detail);
 if(!m365Account){const button=document.createElement('button');button.type='button';button.className='secondary';button.style.marginLeft='8px';button.textContent='Reconnect Outlook';button.onclick=()=>void m365Connect();status.append(button);}
 else if(!calendar){const button=document.createElement('button');button.type='button';button.className='secondary';button.style.marginLeft='8px';button.textContent='Check calendars';button.onclick=()=>void m365RefreshCalendars();status.append(button);}
 syncCeremonySetupChoice();
}
let ceremonySetupUserSelected=false;let ceremonySetupAutoExternal=false;
function ceremonySetupMode(){return document.querySelector('input[name="ceremonySetupMode"]:checked')?.value||'recommended';}
function ceremonyOutlookReady(){const saved=m365ReadCalendarPreference();return !!(m365Account&&saved&&m365CalendarsVerified&&m365Calendars.some(c=>c.id===saved));}
function syncCeremonySetupChoice(){
 const ready=ceremonyOutlookReady();
 for(const radio of document.querySelectorAll('input[name="ceremonySetupMode"]'))if(radio.value!=='external')radio.disabled=!ready;
 if(!ready&&ceremonySetupMode()!=='external'){document.querySelector('input[name="ceremonySetupMode"][value="external"]').checked=true;ceremonySetupAutoExternal=true;}
 if(ready&&ceremonySetupAutoExternal&&!ceremonySetupUserSelected){document.querySelector('input[name="ceremonySetupMode"][value="recommended"]').checked=true;ceremonySetupAutoExternal=false;}
 const mode=ceremonySetupMode();
 $('ceremonyOutlookRequired').classList.toggle('hidden',ready);
 $('ceremonyExternalComplete').classList.toggle('hidden',mode!=='external');
 for(let i=1;i<=4;i++)$('wizardStep'+i).classList.toggle('hidden',mode==='external'||i!==wizardStep);
 $('wizardNext').disabled=mode==='external';$('wizardBack').disabled=mode==='external'||wizardStep===1;
 $('ceremonyAdvancedBooking').classList.toggle('hidden',mode==='recommended');
 if(mode==='recommended'){$('planCadence').value='unoccupied';$('planStandupRepeat').value='weekly';$('planOtherRepeat').value=$('planRepeatSprints').checked?'sprint':'single';syncPlanManualStandups();}
 const w=activeScheduleWorkspace();const status=w?.ceremonySetup?.mode==='external'?'Ceremonies are marked as managed outside Global Sprints. No Outlook meetings were created.':'';
 $('ceremonyExternalStatus').textContent=status;
}
$('ceremonyGoConfiguration').addEventListener('click',()=>showTab('configuration'));
for(const radio of document.querySelectorAll('input[name="ceremonySetupMode"]'))radio.addEventListener('change',()=>{if(radio.checked){ceremonySetupUserSelected=true;ceremonySetupAutoExternal=false;wizardStep=1;showWizardStep(1);syncCeremonySetupChoice();}});
$('ceremonyExternalComplete').addEventListener('click',async()=>{
 if(ceremonySetupMode()!=='external')return;
 const w=activeScheduleWorkspace();if(!w)return notify('Choose a workspace before marking ceremony setup complete.',true);
 const now=new Date().toISOString();
 const ok=await persist(r=>{const target=r.workspaces.find(x=>x.id===w.id);if(!target)throw Error('Workspace no longer exists.');target.ceremonySetup={mode:'external',status:'complete',updatedAt:now};},false);
 if(ok!==false){syncCeremonySetupChoice();notify('Ceremony setup marked complete. No Outlook meetings were booked.');}
});
function renderStep3Calendar(){
 const host=$('step3Calendar'),status=$('step3CalendarStatus');
 if(!host||!status)return;
 host.replaceChildren();status.textContent='';
 const range=scheduleRange();
 if(!range.start||!range.end||range.end<range.start){status.textContent='Select valid dates in Step 1, and an end date if recurrence is enabled.';return;}
 if(!activeScheduleWorkspace()){status.textContent='Choose a workspace to preview ceremonies.';return;}
 try{
  // Generate once, then render directly into Step 3. Never clone Step 4's
  // calendar: cloning drops its event handlers and couples both wizard steps.
  previewCeremonyPlan();
  if(!proposedCeremonies.length){status.textContent='No meetings proposed. Check ceremony selections in Step 2.';return;}
  renderMeetingCalendar(host,proposedCeremonies.filter(m=>!m.excluded),range.start);
  status.textContent='Showing '+proposedCeremonies.length+' proposed meeting record(s) from '+range.start+' through '+range.end+'. Continue to Step 4 to review and adjust.';
 }catch(e){status.textContent='Calendar preview unavailable: '+String(e.message||e);diagnostic('wizard.step3.preview_error',{message:String(e.message||e)},'warn');}
}
function wizardStepError(message){
 const target=$('step3CalendarStatus');
 if(target){target.textContent=message;target.scrollIntoView({block:'nearest'});}
 else notify(message,true);
}
function showWizardStep(n){renderOutlookPlanningReadiness();if(n===1&&wizardStep===1)restoreSavedMeetingPreferences();wizardStep=Math.max(1,Math.min(4,n));for(let i=1;i<=4;i++)$('wizardStep'+i).classList.toggle('hidden',i!==wizardStep);$('wizardStepLabel').textContent='Step '+wizardStep+' of 4';const hint=$('wizardStepHelp');if(hint)hint.textContent=['','Choose the sprint or project period. Past dates remain part of the plan, but must not be invited retroactively.','Choose ceremonies to include. Previously saved ceremonies remain in the schedule below and are never silently replaced.','Configure standups and attendees. Choose whether to repeat all ceremonies through consecutive sprints, then set the end date.','Review the proposed dates and recurrence. Save a draft first, then open its meetings to book Outlook invitations explicitly.'][wizardStep];$('wizardBack').disabled=wizardStep===1;$('wizardBack').classList.remove('gs-review-back-hidden');$('wizardNext').classList.toggle('hidden',wizardStep===4);$('previewCeremonies').classList.toggle('hidden',wizardStep!==4);$('confirmCeremonies').classList.toggle('hidden',wizardStep!==4);$('wizardReset').classList.remove('hidden');$('wizardNext').textContent=wizardStep===1?'Start':'Continue';$('wizardNext').classList.toggle('gs-start-action',wizardStep===1);if(wizardStep===3){syncRepeatSprints();syncPlanManualStandups();$('planContactEnable').textContent=peopleLookupEnabled?'Disable Outlook recipient suggestions':'Enable Outlook recipient suggestions';$('planContactEnable').setAttribute('aria-pressed',String(peopleLookupEnabled));renderStep3Calendar();}if(wizardStep===4&&ceremonySetupMode()!=='external')previewCeremonyPlan();syncCeremonySetupChoice();}
function activeScheduleWorkspace(){return registry?.workspaces?.find(w=>w.id===activeWorkspaceId);}
function gs43Today(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function scheduleRange(){
 const scope=$('planScope').value;
 const base=scope==='sprint'?{start:currentSprint()?.start||'',end:currentSprint()?.end||''}:{start:$('planStart').value,end:$('planEnd').value};
 if($('planRepeatSprints')?.checked)return {start:base.start,end:$('planRepeatEnd').value||''};
 return base;
}
function syncRepeatSprints(){
 const checked=$('planRepeatSprints').checked,wrap=$('planRepeatEndWrap');
 wrap.classList.toggle('hidden',!checked);
 const sprint=currentSprint(),baseEnd=$('planScope').value==='sprint'?sprint?.end:$('planEnd').value;
 if(checked&&!$('planRepeatEnd').value&&baseEnd){
  // Default to one additional sprint, not the current sprint end. The old
  // default immediately failed Step 3's end-date validation.
  const end=planDate(baseEnd),sprintStart=sprint?.start?planDate(sprint.start):null;
  const length=sprintStart?Math.round((end-sprintStart)/86400000)+1:14;
  if(Number.isFinite(end.getTime())){end.setUTCDate(end.getUTCDate()+Math.max(7,length));$('planRepeatEnd').value=planISO(end);}
 }
 const days=sprint?.start&&sprint?.end?Math.round((planDate(sprint.end)-planDate(sprint.start))/86400000)+1:0;
 const weeks=days>=7?Math.ceil(days/7):0;
 $('planRepeatHint').textContent=weeks?`Sprint cadence: every ${weeks} week(s). Meetings will continue through the selected end date.`:'To repeat sprint ceremonies, select a saved sprint with a whole-week cadence.';
 if(checked)$('planOtherRepeat').value='sprint';else $('planOtherRepeat').value='single';
 $('planStandupRepeat').value='weekly';
 renderPlanResolvedSummary();
}
$('planRepeatSprints').addEventListener('change',()=>{syncRepeatSprints();clearCeremonyProposal();});
$('planRepeatEnd').addEventListener('change',()=>{renderPlanResolvedSummary();clearCeremonyProposal();});
$('planScope').addEventListener('change',syncRepeatSprints);

function syncPlanScope(){
 const s=currentSprint(),sprintMode=$('planScope').value==='sprint';
 if(sprintMode){$('planStart').value=s?.start||'';$('planEnd').value=s?.end||'';}
 $('planStart').disabled=sprintMode;$('planEnd').disabled=sprintMode;
 const hint=$('planScopeHint');
 if(hint)hint.textContent=sprintMode?(s?`Using ${s.name}: ${s.start||'start date missing'} to ${s.end||'end date missing'}.`:'No sprint selected. Select an active sprint above, or use Defined project period.'):'Enter the project-period dates below.';
 clearCeremonyProposal();
}
function restoreSavedMeetingPreferences(){
 const w=activeScheduleWorkspace();const schedules=(w?.meetingSchedules||[]).filter(x=>x.preferences).sort((a,b)=>(b.updatedAt||b.createdAt||'').localeCompare(a.updatedAt||a.createdAt||''));
 const sc=schedules[0];if(!sc)return;const p=sc.preferences;
 if(p.cadence)$('planCadence').value=p.cadence;
 if(p.standupRepeat)$('planStandupRepeat').value=p.standupRepeat;
 if(p.otherRepeat)$('planOtherRepeat').value=p.otherRepeat;
 if(p.standupDuration)$('planDuration').value=p.standupDuration;
 if(p.time)populateMeetingTimePicker($('planTime'),p.time);
 if(p.participants!==undefined)$('planParticipants').value=p.participants;
 if(Array.isArray(p.manualWeekdays||p.weekdays))$('planDays').querySelectorAll('input[type=checkbox]').forEach(el=>el.checked=(p.manualWeekdays||p.weekdays).includes(Number(el.value)));
 if(Array.isArray(p.types))for(const [id,type] of [['planPlanning','Planning'],['planStandup','Standup'],['planReview','Review'],['planRetro','Retro'],['planGroom','Groom']])$(id).checked=p.types.includes(type);
 if(p.combine!==undefined)$('planCombine').checked=!!p.combine;
 syncPlanManualStandups();
 if(ceremonySetupMode()==='recommended'){$('planCadence').value='unoccupied';$('planStandupRepeat').value='weekly';$('planOtherRepeat').value=$('planRepeatSprints').checked?'sprint':'single';}
 const note=$('wizardSavedPreferences');if(note)note.textContent='Restored choices from '+sc.name+'. Existing meetings are listed below; they will not be duplicated.';
}
function planOccupiedCeremonyDates(range,existing=[],proposed=[]){
 const occupied=new Set();
 for(const c of existing.concat(proposed)){
  if(c.type==='Standup'||c.status==='Cancelled'||c.excluded)continue;
  if(!c.date)continue;
  const first=planDate(c.date),last=planDate(c.repeatEnd||c.date);
  if(!Number.isFinite(first.getTime()))continue;
  if(c.repeat==='sprint'&&Number(c.repeatInterval)>0){
   const step=Number(c.repeatInterval)*7;
   for(let d=new Date(first);d<=last&&planISO(d)<=range.end;d.setUTCDate(d.getUTCDate()+step)){
    const day=planISO(d);if(day>=range.start)occupied.add(day);
   }
  }else if(c.repeat==='weekly'&&Array.isArray(c.repeatDays)){
   for(let d=new Date(first);d<=last&&planISO(d)<=range.end;d.setUTCDate(d.getUTCDate()+1)){
    const day=planISO(d),name=OUTLOOK_DAYS[d.getUTCDay()];
    if(day>=range.start&&c.repeatDays.includes(name)&&!c.excludedDates?.includes(day))occupied.add(day);
   }
  }else if(c.date>=range.start&&c.date<=range.end)occupied.add(c.date);
 }
 return occupied;
}
function resolvePlanStandupDays(range,existing=[],proposed=[]){
 const mode=$('planCadence').value;
 const manual=[...$('planDays').querySelectorAll('input:checked')].map(x=>Number(x.value)).filter(d=>d>=1&&d<=5);
 if(mode==='selected')return manual.sort((a,b)=>a-b);
 if(mode==='daily')return [1,2,3,4,5];
 // Automatic mode must evaluate each date independently; do not eliminate an entire weekday.
 return [1,2,3,4,5];
}
function planEligibleStandupDates(range,existing=[],proposed=[]){
 const selected=resolvePlanStandupDays(range,existing,proposed);
 const occupied=planOccupiedCeremonyDates(range,existing,proposed);
 const automatic=$('planCadence').value==='unoccupied';
 const dates=[];
 for(let d=planDate(range.start);d<=planDate(range.end);d.setUTCDate(d.getUTCDate()+1)){
  const date=planISO(d);
  if(selected.includes(d.getUTCDay())&&(!automatic||!occupied.has(date)))dates.push(date);
 }
 return dates;
}
function syncPlanManualStandups(){
 const manual=$('planCadence').value==='selected';
 $('planManualStandups').open=manual||$('planManualStandups').open;
 $('planUseManualStandups').textContent=manual?'Manual weekdays selected':'Use manual weekdays';
 $('planDays').querySelectorAll('input').forEach(el=>el.disabled=!manual);
 renderPlanResolvedSummary();
}
function renderPlanResolvedSummary(){
 const node=$('planResolvedSummary');if(!node)return;
 const range=scheduleRange();if(!range.start||!range.end||range.end<range.start){node.textContent='Choose a valid period in Step 1.';return;}
 const w=activeScheduleWorkspace(),existing=scheduleMeetingRecords(w);
 const days=resolvePlanStandupDays(range,existing),names=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
 const enabled=$('planStandup').checked;
 const mode=$('planCadence').value;
 const dates=planEligibleStandupDates(range,existing);
 const count=dates.length,repeat=$('planStandupRepeat').value;
 node.textContent=enabled?(count?`Standups: ${mode==='unoccupied'?'every available weekday':days.map(d=>names[d]).join(', ')} · ${$('planTime').value} · ${$('planDuration').value} minutes · ${repeat==='weekly'?'one recurring Outlook series with date-specific exceptions':count+' individual Outlook meetings'} · ${count} eligible occurrence(s) in this period. ${mode==='unoccupied'?'Automatic mode skips only the specific dates occupied by ceremonies.':mode==='selected'?'Manual weekdays selected.':'Every weekday selected.'}`:'No eligible standup dates. Change the schedule or open Manual Standups to choose weekdays.'):'Standups are not selected in Step 2. Other ceremonies follow their selected recurrence setting.';
}
let planLookupTimer=null,planLookupSequence=0;
async function planRecipientSearch(){
 const status=$('planContactStatus'),results=$('planContactResults'),term=($('planParticipants').value.split(/[,;\n]/).pop()||'').trim(),seq=++planLookupSequence;
 results.replaceChildren();if(term.length<2){status.textContent='Type at least two characters to search; manual email entry is available.';return;}
 if(!peopleLookupEnabled||!m365Account||!m365Client){status.textContent='Enable Outlook recipient suggestions or enter email addresses manually.';return;}
 try{
  const token=(await m365Client.acquireTokenSilent({account:m365Account,scopes:['People.Read']})).accessToken;
  const params=new URLSearchParams({'$search':'"'+term.replace(/"/g,'')+'"','$top':'12'});
  const response=await fetch('https://graph.microsoft.com/v1.0/me/people?'+params,{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
  if(!response.ok)throw Error('Directory lookup unavailable ('+response.status+').');
  const data=await response.json();if(seq!==planLookupSequence)return;
  const seen=new Set();for(const person of data.value||[]){
   const email=[person.scoredEmailAddresses?.[0]?.address,person.emailAddresses?.[0]?.address,person.emailAddress,person.userPrincipalName].find(x=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(x||'')));
   if(!email||seen.has(email.toLowerCase()))continue;seen.add(email.toLowerCase());
   const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=(person.displayName||email)+' · '+email;
   b.onclick=()=>{const parts=$('planParticipants').value.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean);if(parts.length&&parts.at(-1).toLowerCase()===term.toLowerCase())parts.pop();if(!parts.some(x=>x.toLowerCase()===email.toLowerCase()))parts.push(email);$('planParticipants').value=parts.join(', ');results.replaceChildren();status.textContent='Recipient selected. Type to add another.';};results.append(b);
  }
  status.textContent=results.children.length?`${results.children.length} matching Outlook recipient(s). Select to add.`:'No matches. Enter an email address manually.';
 }catch(e){if(seq===planLookupSequence)status.textContent='Outlook suggestions unavailable. Manual email entry still works.';}
}
$('planContactEnable')?.addEventListener('click',async()=>{
 const button=$('planContactEnable'),status=$('planContactStatus');
 if(!m365Client||!m365Account){status.textContent='Connect your Microsoft 365 account in Configuration before enabling recipient suggestions. Manual addresses still work.';return;}
 button.disabled=true;status.textContent='Requesting Outlook recipient lookup permission…';
 try{
  if(peopleLookupEnabled){peopleLookupEnabled=false;const key=peopleLookupPreferenceKey();if(key)localStorage.removeItem(key);$('planContactResults').replaceChildren();status.textContent='Suggestions disabled for this account. Microsoft 365 consent is managed separately.';}
  else{await m365Client.acquireTokenPopup({account:m365Account,scopes:['People.Read']});peopleLookupEnabled=true;const key=peopleLookupPreferenceKey();if(key)localStorage.setItem(key,'enabled');status.textContent='Recipient suggestions enabled. Type two or more characters in Participants.';void planRecipientSearch();}
  peopleLookupSetUI();button.textContent=peopleLookupEnabled?'Disable Outlook recipient suggestions':'Enable Outlook recipient suggestions';button.setAttribute('aria-pressed',String(peopleLookupEnabled));
 }catch(e){status.textContent='Microsoft 365 recipient lookup could not be enabled: '+String(e?.message||e)+'. You can enter addresses manually.';diagnostic('m365.plan_recipients.permission_error',{message:String(e?.message||e)},'warn');}
 finally{button.disabled=false;}
});
$('planParticipants')?.addEventListener('input',()=>{clearTimeout(planLookupTimer);planLookupTimer=setTimeout(()=>void planRecipientSearch(),350);});
for(const id of ['planDuration','planTime','planStandupRepeat','planOtherRepeat','planStandup'])$(id)?.addEventListener('change',renderPlanResolvedSummary);
$('planCadence').addEventListener('change',syncPlanManualStandups);
$('planUseManualStandups').addEventListener('click',()=>{$('planCadence').value='selected';syncPlanManualStandups();});
$('planDays').querySelectorAll('input').forEach(el=>el.addEventListener('change',renderPlanResolvedSummary));
$('planDays')?.addEventListener('change',renderPlanResolvedSummary);
function scheduleMeetingRecords(w){return (w?.meetingSchedules||[]).flatMap(sc=>sc.meetings||[]);}
function previewCeremonyPlan(){
 clearCeremonyProposal();const w=activeScheduleWorkspace();if(!w)return notify('Select a workspace first.',true);const range=scheduleRange();if(!range.start||!range.end)return notify('Select start and end dates.',true);
 const start=planDate(range.start),end=planDate(range.end),span=Math.round((end-start)/86400000);if(!Number.isFinite(span)||span<0||span>730)return notify('Choose a date range between 1 day and 24 months.',true);
 const checked=id=>$(id).checked,duration=Number($('planDuration').value);if(!Number.isInteger(duration)||duration<5||duration>120)return notify('Standup duration must be 5–120 minutes.',true);
 const time=$('planTime').value||'09:30',participants=$('planParticipants').value.trim(),existing=scheduleMeetingRecords(w).concat((registry.sprints||[]).filter(s=>s.workspaceId===w.id).flatMap(s=>s.ceremonies||[]));
 const has=(date,type)=>existing.some(c=>{if(c.status==='Cancelled'||(c.type!==type&&c.secondary!==type))return false;return planOccupiedCeremonyDates({start:date,end:date},[c]).has(date);})||proposedCeremonies.some(c=>c.date===date&&(c.type===type||c.secondary===type));
 // Derive a regular sprint cadence from the workspace's actual selected sprint dates.
 // Irregular or non-whole-week sprints cannot be represented by a native Outlook weekly rule.
 const sprint=currentSprint();
 const sprintDays=sprint?.start&&sprint?.end?Math.round((planDate(sprint.end)-planDate(sprint.start))/86400000)+1:0;
 const sprintWeeks=sprintDays>0?Math.ceil(sprintDays/7):0;
 const cadenceRange=$('planRepeatSprints').checked&&span+1>sprintDays&&sprintWeeks>0;
 const add=(type,date,minutes,secondary='',atTime=time)=>{
  if(!date||has(date,type)||(secondary&&has(date,secondary)))return;
  const meeting={type,secondary,title:'',date,time:atTime,duration:minutes,participants,status:'Proposed',agenda:planAgenda(type)+(secondary?'\n\n'+planAgenda(secondary):''),outcome:''};
  if(type!=='Standup'&&$('planOtherRepeat').value!=='single'&&cadenceRange)Object.assign(meeting,{repeat:'sprint',repeatInterval:sprintWeeks,repeatEnd:range.end});
  proposedCeremonies.push(meeting);
 };
 // Derive each closing ceremony from the sprint turnover, not a mid-sprint offset.
 // For Monday-start two-week sprints: final Friday. Tuesday-start: final Monday.
 const asDate=i=>planISO(new Date(start.getTime()+i*86400000));
 const weekdaysBetween=(from,to)=>{const days=[];for(let d=planDate(from);d<=planDate(to);d.setUTCDate(d.getUTCDate()+1))if(d.getUTCDay()>0&&d.getUTCDay()<6)days.push(planISO(d));return days;};
 // A defined project period may start AFTER the currently selected sprint.
 // Borrow its cadence (duration), never its historic end date, when staging a
 // replacement schedule. Repeating reviews/retros then align to the new period.
 const cycleLength=sprintDays>=7?sprintDays:14;
 const projectCycleEnd=planISO(new Date(start.getTime()+(cycleLength-1)*86400000));
 const baseEnd=$('planScope').value==='sprint'&&sprint?.end>=range.start?sprint.end:projectCycleEnd;
 const cycles=gsCeremonyCycle(range.start,baseEnd,range.end,cadenceRange);
 if(!cycles.length)throw Error('No complete sprint ends within the selected schedule. Extend the end date or review sprint dates.');
 const firstCycle=cycles[0];
 const firstWorkdays=weekdaysBetween(firstCycle.start,firstCycle.end);
 const planning=firstWorkdays[0];
 const review=firstCycle.end;
 const refine=firstWorkdays[Math.min(firstWorkdays.length-1,Math.max(1,Math.floor(firstWorkdays.length*.55)))];
 if(checked('planPlanning'))add('Sprint Planning',planning,60);
 if(checked('planReview'))add('Sprint Review',review,45);
 const retro=checked('planRetro'),groom=checked('planGroom');
 const retroTime=checked('planReview')?gsTimeAfter(time,45):time;
 if(retro&&groom&&checked('planCombine'))add('Retrospective',review,60,'Backlog Refinement',retroTime);
 else{if(retro)add('Retrospective',review,30,'',retroTime);if(groom)add('Backlog Refinement',refine,30);}
 if(checked('planStandup')){
  const selected=resolvePlanStandupDays(range,existing,proposedCeremonies);
  const dates=planEligibleStandupDates(range,existing,proposedCeremonies);
  const previous=existing.filter(c=>c.type==='Standup'&&c.status!=='Cancelled'&&c.date<=range.end&&(c.repeatEnd||c.date)>=range.start);
  if($('planStandupRepeat').value==='weekly'){
   // One native multi-weekday Outlook series, with explicit date-specific
   // exceptions. Never silently replace the intended series with appointments.
   const candidates=dates.filter(date=>!has(date,'Standup'));
   if(candidates.length){
    const first=candidates[0];
    const days=[...new Set(selected.map(day=>OUTLOOK_DAYS[day]))];
    const excluded=[];
    const occupied=planOccupiedCeremonyDates(range,existing,proposedCeremonies);
    for(let d=planDate(first);d<=planDate(range.end);d.setUTCDate(d.getUTCDate()+1)){
     const date=planISO(d);
     if(selected.includes(d.getUTCDay())&&(occupied.has(date)||has(date,'Standup')))excluded.push(date);
    }
    proposedCeremonies.push({type:'Standup',title:'',date:first,time,duration,participants,status:'Proposed',agenda:planAgenda('Standup'),outcome:'',repeat:'weekly',repeatDays:days,repeatEnd:range.end,excludedDates:excluded});
   }
  }else{
   for(const date of dates){if(has(date,'Standup'))continue;proposedCeremonies.push({type:'Standup',title:'',date,time,duration,participants,status:'Proposed',agenda:planAgenda('Standup'),outcome:'',repeat:'none'});}
  }
  if(!dates.length){$('ceremonyPreviewStatus').textContent='No eligible standup weekdays. Return to Step 3 or use Manual Standups.';}

 }
 proposedCeremonies.sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time));proposalWorkspaceId=w.id;proposalRange=range;
 const table=document.createElement('table'),header=document.createElement('tr');for(const label of ['Include','Ceremony','Outlook booking','Date','Time','Minutes']){const th=document.createElement('th');th.textContent=label;header.append(th);}table.append(header);
 for(const c of proposedCeremonies){const tr=document.createElement('tr');const cell=()=>{const td=document.createElement('td');tr.append(td);return td;};const include=document.createElement('input');include.type='checkbox';include.checked=true;include.onchange=()=>{c.excluded=!include.checked;proposalCalendar();};cell().append(include);cell().textContent=c.type+(c.secondary?' + '+c.secondary:'');cell().textContent=c.repeat==='weekly'?'One weekly series · '+(c.repeatDays||[]).join(', ')+(c.excludedDates?.length?' · '+c.excludedDates.length+' excluded dates':''):c.repeat==='sprint'?'One series · every '+c.repeatInterval+' weeks':'One-time event';for(const [key,type] of [['date','date'],['time','time'],['duration','number']]){const input=document.createElement('input');if(type==='time'){input.type='time';input.step='60';input.setAttribute('list','gsTimePresets');populateMeetingTimePicker(input,c[key]);}else{input.type=type;input.value=c[key];}if(type==='number'){input.min='5';input.max='480';}const update=()=>{c[key]=type==='number'?Number(input.value):input.value;proposalCalendar();};input.oninput=update;input.onchange=update;cell().append(input);}table.append(tr);}
 $('ceremonyPreview').replaceChildren(table);$('confirmCeremonies').disabled=!proposedCeremonies.length;const included=proposedCeremonies.filter(c=>!c.excluded);
 const standups=included.filter(c=>c.type==='Standup'&&c.repeat==='weekly');const existingStandups=scheduleMeetingRecords(w).filter(c=>c.type==='Standup'&&c.status!=='Cancelled'&&c.repeatEnd>=range.start&&c.date<=range.end);
 const distinctDays=[...new Set(standups.flatMap(c=>c.repeatDays||[OUTLOOK_DAYS[planDate(c.date).getUTCDay()]]))];
 const nonStandups=included.length-standups.length;
 $('ceremonyPreviewStatus').textContent=`${existingStandups.length} existing standup series retained; ${included.length} proposed meeting records (${standups.length} recurring standup series across ${distinctDays.length} selected weekdays; ${included.filter(c=>c.type==='Standup'&&c.repeat!=='weekly').length} individual standups; ${included.filter(c=>c.type!=='Standup').length} other ceremonies). Sprint ceremonies follow the selected sprint cadence and Review/Retrospective fall on its final working day. Verify Outlook recurrence and exceptions before sending invitations. Booking each standup record creates one Outlook series. Calendar availability has not been checked.`;
 proposalCalendar();
}
async function confirmCeremonyPlan(){const w=activeScheduleWorkspace();if(!w||w.id!==proposalWorkspaceId||!proposalRange)return notify('Workspace changed. Regenerate the proposal.',true);const selected=proposedCeremonies.filter(c=>!c.excluded);if(!selected.length)return notify('Select at least one meeting.',true);if(selected.some(c=>!c.date||c.date<proposalRange.start||c.date>proposalRange.end||!c.time||!Number.isInteger(c.duration)||c.duration<5||c.duration>480))return notify('Selected meetings need valid dates, times and durations within the chosen period.',true);
 const keys=new Set();for(const c of selected){const k=[c.date,c.type,c.secondary||''].join('|');if(keys.has(k))return notify('Duplicate meetings in preview.',true);keys.add(k);}
 const existing=scheduleMeetingRecords(w).concat((registry.sprints||[]).filter(s=>s.workspaceId===w.id).flatMap(s=>s.ceremonies||[]));const unique=selected.filter(c=>!existing.some(e=>e.status!=='Cancelled'&&e.date===c.date&&e.type===c.type&&e.secondary===c.secondary));if(!unique.length)return notify('These meetings already exist.',true);
 if(!confirm(`CONFIRM MEETING SCHEDULE\n\nWorkspace: ${w.name}\nPeriod: ${proposalRange.start} to ${proposalRange.end}\nMeetings: ${unique.length}\nParticipants: ${$('planParticipants').value||'Not specified'}\n\nSave this draft schedule and open its overview?\nNo Outlook invitations will be sent.`))return;const now=new Date().toISOString();const scheduleId=crypto.randomUUID();const ok=await persist(r=>{const target=r.workspaces.find(x=>x.id===w.id);target.meetingSchedules||=[];target.meetingSchedules.push({id:scheduleId,name:'Meeting schedule '+proposalRange.start+' – '+proposalRange.end,start:proposalRange.start,end:proposalRange.end,createdAt:now,updatedAt:now,lifecycle:'Draft',scope:$('planScope').value,sprintId:$('planScope').value==='sprint'?currentSprint()?.id||null:null,preferences:{repeatSprints:$('planRepeatSprints').checked,repeatEnd:$('planRepeatSprints').checked?$('planRepeatEnd').value:null,standupDuration:Number($('planDuration').value),cadence:$('planCadence').value,standupRepeat:$('planStandupRepeat').value,otherRepeat:$('planOtherRepeat').value,weekdays:resolvePlanStandupDays(proposalRange,scheduleMeetingRecords(w),proposedCeremonies),manualWeekdays:[...$('planDays').querySelectorAll('input:checked')].map(x=>Number(x.value)),time:$('planTime').value,participants:$('planParticipants').value,types:['Planning','Standup','Review','Retro','Groom'].filter((x,i)=>[$('planPlanning'),$('planStandup'),$('planReview'),$('planRetro'),$('planGroom')][i].checked),combine:$('planCombine').checked},meetings:unique.map(c=>{const {excluded,...meeting}=c;return {...meeting,sprintId:(registry.sprints||[]).find(sp=>sp.workspaceId===w.id&&sp.start&&sp.end&&sp.start<=meeting.date&&meeting.date<=sp.end)?.id||null,id:crypto.randomUUID(),createdAt:now,updatedAt:now};})});},false);
 if(ok){diagnostic('workspace.schedule.created',{workspaceId:w.id,scheduleId,count:unique.length});clearCeremonyProposal();expandedScheduleId=scheduleId;renderWorkspaceSchedules();renderCeremonies();renderCeremonyInsights();renderPlanningSteps();showWizardStep(1);const saved=$('scheduleSavedNotice');if(saved)saved.textContent=`Saved ${unique.length} meetings as an internal schedule. Review saved meetings below, then select Schedule in Outlook for each meeting or series. No invitations have been sent.`;const section=$('workspaceSchedules');section?.scrollIntoView({behavior:'smooth',block:'start'});notify(`${unique.length} meetings saved as a draft. No Outlook events created.`);}}
let bulkOutlookBooking=false;
async function bookScheduleMeetings(sc){
 if(sc.lifecycle!=='Committed')return notify('Commit this schedule before booking Outlook meetings. Draft records cannot send invitations.',true);
 if(bulkOutlookBooking||outlookBookingBusy)return notify('An Outlook booking is already running.',true);
 const pending=(sc.meetings||[]).filter(c=>!c.outlook?.state&&c.status!=='Cancelled'&&c.status!=='Completed');
 const now=new Date();const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
 const eligible=pending.filter(c=>c.date>today||(c.date===today&&c.time>`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`));
 if(!eligible.length)return notify('No future, unbooked meetings are available in this schedule.',true);
 if(!confirm('Book '+eligible.length+' future meeting record(s) sequentially in your selected Outlook calendar? Invitations will be sent. Already booked and past meetings are excluded. Stop if any result is uncertain.'))return;
 bulkOutlookBooking=true;let completed=0;const status=document.getElementById('bulkScheduleStatus-'+sc.id);
 try{for(const c of eligible){if(!activeScheduleWorkspace()?.meetingSchedules?.some(x=>x.id===sc.id))break;
  if(status)status.textContent='Booking '+(completed+1)+' of '+eligible.length+'…';
  await scheduleCeremonyInOutlook(c.id,sc.id,null,true);
  const current=outlookCeremonyRecord(c.id,sc.id);
  if(current?.outlook?.state!=='booked'){if(status)status.textContent='Stopped: meeting '+c.id+' needs review. '+completed+' booked.';return;}
  completed++;
  if(completed<eligible.length)await new Promise(resolve=>setTimeout(resolve,15000));
 }
 if(status)status.textContent=completed+' of '+eligible.length+' meetings booked.';
 }finally{bulkOutlookBooking=false;renderWorkspaceSchedules();}
}
function gs49RenderScheduleContinuity(list,sprint,workspace,today){
 if(!sprint?.start||!sprint?.end)return;
 const coverage=GS43Schedules.planning(sprint,workspace,today);
 const block=reportNode('div','gs49-schedule-continuity');block.setAttribute('role','status');
 const heading=reportNode('strong','',coverage.done?'Existing ceremonies cover this sprint':'Ceremony coverage for this sprint');
 const detail=reportNode('p','muted',coverage.done?`${coverage.label} · ${coverage.count||0} matching meeting record(s) across workspace and sprint records${coverage.through?' · covering dates through '+coverage.through:''}. Previous-sprint or project-period bookings are retained. Closing a sprint never cancels workspace meetings.`:'No matching workspace meetings are recorded for this sprint. Check the Guided Ceremony Planner before booking new invitations.');
 block.append(heading,detail);
 if(coverage.unresolved)block.append(reportNode('p','gs-health-note',`${coverage.unresolved} meeting record(s) have unresolved Outlook operations; verify them rather than rebooking.`));
 list.append(block);
}
function gs49PlanReplacement(sc){
 const begin=prompt('Start date for the NEW meeting plan (YYYY-MM-DD). Existing Outlook events will NOT be cancelled or rescheduled.',currentSprint()?.start||gs43Today());
 if(begin===null)return;
 if(!GS43Schedules.validDay(begin))return notify('Enter a valid start date in YYYY-MM-DD format.',true);
 const sprint=currentSprint(),cadence=sprint?.start&&sprint?.end?Math.round((planDate(sprint.end)-planDate(sprint.start))/86400000)+1:0;
 const minEnd=planISO(new Date(planDate(begin).getTime()+(cadence>=7?cadence-1:13)*86400000));
 const proposedEnd=sc.end&&sc.end>minEnd?sc.end:minEnd;
 $('planScope').value='period';syncPlanScope();$('planStart').value=begin;$('planEnd').value=proposedEnd;
 // For a year-end replacement, preserve consecutive-sprint recurrence by
 // default; a shorter standalone period stays a one-cycle proposal.
 const repeating=cadence>=7&&cadence%7===0&&proposedEnd>minEnd;
 $('planRepeatSprints').checked=repeating;if(repeating)$('planRepeatEnd').value=proposedEnd;
 syncRepeatSprints();showWizardStep(1);
 $('ceremonyAssistant')?.scrollIntoView({block:'start',behavior:'smooth'});
 notify('New project-period proposal prepared. Existing schedule and Outlook meetings are unchanged. Review overlapping invitations before committing a replacement.');
}
function renderWorkspaceSchedules(){const list=$('workspaceSchedules');if(!list)return;list.replaceChildren();const w=activeScheduleWorkspace();const schedules=w?.meetingSchedules||[];const today=gs43Today();const active=schedules.filter(sc=>!GS43Schedules.view(sc,today).history);const historical=schedules.filter(sc=>GS43Schedules.view(sc,today).history);const summary=$('gs42SavedSchedulesSummary');if(summary){const booked=active.reduce((n,sc)=>n+(sc.meetings||[]).filter(m=>m.outlook?.state==='booked').length,0);const committed=active.filter(sc=>sc.lifecycle==='Committed').length;summary.textContent=`· ${active.length} active · ${committed} committed · ${historical.length} historical · ${booked} active Outlook booking${booked===1?'':'s'}`;}if(!w)return;renderFinalSprintScheduleWarning();gs49RenderScheduleContinuity(list,currentSprint(),w,today);if(!schedules.length){list.textContent='No workspace meeting schedules yet.';renderPlanningSteps();return;}if(!active.length){const empty=document.createElement('p');empty.className='muted';empty.textContent='No active schedules need attention. Completed meetings are retained under History.';list.append(empty);}let historyPanel=null;let historyList=null;if(historical.length){historyPanel=document.createElement('details');historyPanel.id='gs43ScheduleHistory';historyPanel.className='gs43-schedule-history';historyPanel.open=!!window.gs43HistoryExpanded;const summary=document.createElement('summary');summary.textContent=`History · ${historical.length} completed or retired schedule(s)`;historyList=document.createElement('div');historyPanel.append(summary,historyList);historyPanel.addEventListener('toggle',()=>{window.gs43HistoryExpanded=historyPanel.open;});}for(const sc of [...active,...historical]){const derived=GS43Schedules.view(sc,today);const archived=derived.history;const box=document.createElement('div');box.className='ceremony-record';const heading=document.createElement('strong');heading.textContent=sc.name;const info=document.createElement('p');info.className='muted';info.textContent=`${sc.start} to ${sc.end} · ${(sc.meetings||[]).length} meeting record(s) · ${(sc.meetings||[]).filter(m=>m.outlook?.state==='booked').length} Outlook booking(s) · ${derived.label}${sc.retirementReason?' · '+sc.retirementReason:''}`;box.append(heading,info);if(derived.finished){const note=document.createElement('p');note.className='muted';note.textContent='Past meeting records retained in history. Outlook events were not changed; live calendar status was not reverified.';box.append(note);}else if(derived.attention){const note=document.createElement('p');note.className='muted';note.textContent=derived.uncertainty?'Some Outlook operations are unresolved. Review linked meetings before destructive actions.':derived.booked?'This draft already has recorded Outlook bookings. Commit it to manage future invitations; no duplicates will be sent.':'Past unbooked proposal; review or discard the draft.';box.append(note);}const actions=document.createElement('div');actions.className='row';const extend=document.createElement('button');extend.textContent='Extend';extend.onclick=()=>{const date=prompt('New end date (YYYY-MM-DD)',sc.end);if(date!==null)void extendWorkspaceSchedule(sc.id,date);};const details=document.createElement('button');details.className='secondary';details.textContent=expandedScheduleId===sc.id?'Hide meetings':'View meetings';details.onclick=()=>{expandedScheduleId=expandedScheduleId===sc.id?null:sc.id;renderWorkspaceSchedules();};if(archived){actions.append(details);}else{actions.append(extend,details);}const bulk=document.createElement('button');bulk.className='secondary';bulk.textContent='Book all in Outlook';bulk.disabled=archived||sc.lifecycle!=='Committed'||bulkOutlookBooking||!(sc.meetings||[]).some(c=>!c.outlook?.state&&c.status!=='Cancelled'&&c.status!=='Completed');bulk.title=sc.lifecycle!=='Committed'?'Commit the schedule before Outlook booking':'Book remaining future, unbooked meetings';bulk.onclick=()=>void bookScheduleMeetings(sc);if(!archived)actions.append(bulk);const bulkStatus=reportNode('span','muted');bulkStatus.id='bulkScheduleStatus-'+sc.id;actions.append(bulkStatus);
 const calendarButton=document.createElement('button');calendarButton.className='secondary';calendarButton.textContent='Calendar';calendarButton.onclick=()=>{expandedScheduleId=sc.id;calendarScheduleId=calendarScheduleId===sc.id?null:sc.id;renderWorkspaceSchedules();};actions.append(calendarButton);
 const lifecycle=sc.lifecycle||'Draft';
 if(!archived&&lifecycle==='Draft'){const commit=document.createElement('button');commit.textContent='Commit schedule';commit.onclick=()=>void changeScheduleLifecycle(sc.id,'commit');const discard=document.createElement('button');discard.className='secondary';discard.textContent='Discard draft';discard.onclick=()=>void changeScheduleLifecycle(sc.id,'discard');actions.append(commit,discard);}
 if(!archived&&lifecycle==='Committed'){const replaceButton=document.createElement('button');replaceButton.className='secondary';replaceButton.textContent='Plan replacement…';replaceButton.title='Start a new project-period plan without cancelling existing Outlook invitations';replaceButton.onclick=()=>gs49PlanReplacement(sc);actions.append(replaceButton);const clear=document.createElement('button');clear.className='danger';clear.textContent='Clear All Meetings';clear.disabled=gs40BulkCancelBusy;clear.title='Cancel all Outlook invitations associated with this committed schedule; retain history';clear.onclick=()=>void gs40ClearSchedule(sc.id);actions.append(clear);const end=document.createElement('button');end.className='danger';end.textContent='End schedule…';end.onclick=()=>void changeScheduleLifecycle(sc.id,'retire');actions.append(end);}
 if(lifecycle==='Retired')extend.disabled=true;
 box.append(actions);if(calendarScheduleId===sc.id){const calendar=document.createElement('div');renderMeetingCalendar(calendar,sc.meetings||[],sc.start);box.append(calendar);}if(expandedScheduleId===sc.id){const panel=document.createElement('div');panel.className='schedule-meetings';for(const c of [...(sc.meetings||[])].sort((a,b)=>(a.date||'').localeCompare(b.date||''))){const line=document.createElement('div');line.className='row';const label=document.createElement('span');label.textContent=`${c.originalPlannedDate?'Originally '+c.originalPlannedDate+' → ':''}${c.date} ${c.time} · ${c.title||c.type}${c.secondary?' + '+c.secondary:''} · ${c.duration||30} min · ${c.status||'Proposed'}`;const edit=document.createElement('button');edit.className='secondary';edit.textContent='Edit';edit.onclick=()=>editCeremony(c.id,sc.id);line.append(label);if(archived){panel.append(line);continue;}line.append(edit);
 const outlook=document.createElement('button');outlook.type='button';outlook.className='secondary';
 outlook.textContent=c.outlook?.state==='booked'?'Booked in Outlook':c.outlook?.state==='pending'?'Booking needs review':c.outlook?.state==='cancelled'?'Cancelled in Outlook':c.outlook?.state?'Outlook sync needs review':'Schedule in Outlook';
 outlook.disabled=!!c.outlook?.state||c.status==='Cancelled'||c.status==='Completed';
 outlook.onclick=()=>void scheduleCeremonyInOutlook(c.id,sc.id);
 line.dataset.ceremonyBookingId=String(c.id);line.dataset.ceremonyScheduleId=String(sc.id);
 line.append(outlook);
 const removeMeeting=document.createElement('button');removeMeeting.type='button';removeMeeting.className='secondary';removeMeeting.textContent='Remove';
 removeMeeting.disabled=!!c.outlook?.state&&c.outlook.state!=='cancelled';
 removeMeeting.title=removeMeeting.disabled?'Cancel the Outlook meeting first. Uncertain operations require reconciliation.':'Remove this saved meeting record';
 removeMeeting.onclick=()=>void deleteCeremony(c.id,sc.id);
 if(c.outlook?.state==='booked'){const cancel=document.createElement('button');cancel.type='button';cancel.className='danger';cancel.textContent='Cancel Outlook meeting';cancel.onclick=()=>void outlookCancelCeremony(c.id,sc.id);line.append(cancel);}
 else if(['pending','sync-pending','cancel-pending'].includes(c.outlook?.state)){const review=document.createElement('button');review.type='button';review.className='secondary';review.textContent='Review Outlook status';review.onclick=()=>void outlookReconcile(c.id,sc.id);line.append(review);}
 line.append(removeMeeting);panel.append(line);}box.append(panel);}(archived?historyList:list).append(box);}if(historyPanel)list.append(historyPanel);renderPlanningSteps();}


async function changeScheduleLifecycle(id,action){
 const w=activeScheduleWorkspace(),sc=w?.meetingSchedules?.find(x=>x.id===id);if(!sc)return;
 const state=sc.lifecycle||'Draft';const now=new Date().toISOString();
 if(action==='discard'&&(sc.meetings||[]).some(m=>m.outlook?.state&&m.outlook.state!=='cancelled'))return notify('This draft contains Outlook bookings or unresolved requests. Cancel or reconcile them before discarding it.',true);
 if(action==='retire'&&(sc.meetings||[]).some(m=>m.outlook?.state&&m.outlook.state!=='cancelled'&&GS43Schedules.outcome(m,gs43Today())!=='finished'))return notify('Future or unresolved Outlook meetings are linked to this schedule. Cancel or reconcile those invitations before ending it. Past completed bookings are preserved.',true);
 if(action==='discard'&&state!=='Draft')return notify('Only draft schedules can be discarded.',true);
 if(action==='commit'&&state!=='Draft')return notify('Only drafts can be committed.',true);
 if(action==='retire'&&state==='Retired')return;
 let reason='';
 if(action==='retire'){reason=prompt('Reason for ending schedule (completed, pivot, paused, cancelled or other):','Project pivot');if(reason===null)return;reason=reason.trim()||'Not specified';}
 const count=(sc.meetings||[]).filter(m=>m.status!=='Completed'&&m.status!=='Cancelled').length;
 const bookedDraft=state==='Draft'&&(sc.meetings||[]).some(m=>m.outlook?.state==='booked');
 const question=action==='discard'?`Discard draft schedule and its ${sc.meetings.length} proposed records? This cannot be undone.`:action==='commit'?`Commit this internal schedule with ${sc.meetings.length} meetings? ${bookedDraft?'Recorded Outlook bookings will be retained unchanged. No duplicate invitations will be sent.':'This does not book Outlook events.'}`:`End this schedule and cancel ${count} unfinished meeting records? Completed meetings and notes remain in history. No Outlook events will be changed.`;
 if(!confirm(question))return;
 const ok=await persist(r=>{const ws=r.workspaces.find(x=>x.id===w.id);const item=ws.meetingSchedules.find(x=>x.id===id);if(action==='discard'){ws.meetingSchedules=ws.meetingSchedules.filter(x=>x.id!==id);return;}if(action==='commit'){item.lifecycle='Committed';item.committedAt=now;}else{item.lifecycle='Retired';item.retiredAt=now;item.retirementReason=reason;for(const m of item.meetings||[]){if(m.status!=='Completed'&&m.status!=='Cancelled'&&!m.outlook?.state){m.status='Cancelled';m.cancelledBySchedule=true;m.updatedAt=now;}}}item.updatedAt=now;},false);
 if(ok){if(action==='discard'&&expandedScheduleId===id)expandedScheduleId=null;renderWorkspaceSchedules();renderCeremonies();renderCeremonyInsights();renderPlanningSteps();notify(action==='discard'?'Draft discarded.':action==='commit'?'Schedule committed internally. No Outlook bookings made.':'Schedule retired; history retained. No Outlook bookings changed.');}
}
function meetingOccurrencesInMonth(meetings,year,month){
 const first=new Date(Date.UTC(year,month,1)),last=new Date(Date.UTC(year,month+1,0));
 const result=[];
 for(const meeting of meetings){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(meeting.date||''))continue;
  const start=planDate(meeting.date),end=meeting.repeatEnd?planDate(meeting.repeatEnd):start;
  if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime()))continue;
  const recurring=['weekly','sprint'].includes(meeting.repeat);
  const interval=meeting.repeat==='sprint'?Number(meeting.repeatInterval):1;
  const weekdays=meeting.repeat==='weekly'?(meeting.repeatDays||[]):[OUTLOOK_DAYS[start.getUTCDay()]];
  for(let day=new Date(first);day<=last;day.setUTCDate(day.getUTCDate()+1)){
   if(day<start||day>end||meeting.excludedDates?.includes(planISO(day)))continue;
   if(!recurring&&day.getTime()!==start.getTime())continue;
   if(recurring){
    if(!Number.isInteger(interval)||interval<1||!weekdays.includes(OUTLOOK_DAYS[day.getUTCDay()]))continue;
    const weeks=Math.floor((day-start)/604800000);
    if(weeks%interval!==0)continue;
   }
   result.push({...meeting,date:planISO(day)});
  }
 }
 return result;
}
function renderMeetingCalendar(host,meetings,initialDate){const remembered=host.dataset.calendarMonth;host.replaceChildren();const dates=meetings.map(m=>m.date).filter(Boolean).sort();let anchor=remembered||initialDate||dates[0]||new Date().toISOString().slice(0,10);let [yy,mm]=anchor.split('-').map(Number);let view=new Date(Date.UTC(yy,mm-1,1));const toolbar=document.createElement('div');toolbar.className='row';const prev=document.createElement('button'),next=document.createElement('button'),label=document.createElement('strong');prev.className=next.className='secondary';prev.textContent='‹';next.textContent='›';toolbar.append(prev,label,next);const grid=document.createElement('div');grid.className='meeting-calendar-grid';host.append(toolbar,grid);
 const draw=()=>{host.dataset.calendarMonth=planISO(view);label.textContent=view.toLocaleDateString('en-CA',{month:'long',year:'numeric',timeZone:'UTC'});grid.replaceChildren();for(const name of ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']){const h=document.createElement('div');h.className='meeting-calendar-heading';h.textContent=name;grid.append(h);}const y=view.getUTCFullYear(),m=view.getUTCMonth(),occurrences=meetingOccurrencesInMonth(meetings,y,m),first=new Date(Date.UTC(y,m,1)).getUTCDay(),days=new Date(Date.UTC(y,m+1,0)).getUTCDate();for(let i=0;i<first;i++){const blank=document.createElement('div');blank.className='meeting-calendar-day empty';grid.append(blank);}for(let d=1;d<=days;d++){const iso=planISO(new Date(Date.UTC(y,m,d))),cell=document.createElement('div');cell.className='meeting-calendar-day';const num=document.createElement('strong');num.textContent=d;cell.append(num);for(const item of occurrences.filter(x=>x.date===iso)){const entry=document.createElement('div');entry.className='meeting-calendar-entry';entry.textContent=`${item.time||''} ${item.title||item.type}${item.secondary?' + '+item.secondary:''}`;entry.title=`${item.duration||30} min · ${item.status||'Proposed'}`;cell.append(entry);}grid.append(cell);}};
 prev.onclick=()=>{view=new Date(Date.UTC(view.getUTCFullYear(),view.getUTCMonth()-1,1));draw();};next.onclick=()=>{view=new Date(Date.UTC(view.getUTCFullYear(),view.getUTCMonth()+1,1));draw();};draw();}
function proposalCalendar(){const host=$('proposalCalendar');if(host)renderMeetingCalendar(host,proposedCeremonies.filter(m=>!m.excluded),proposalRange?.start);}
async function editWorkspaceMeeting(scheduleId,meetingId){editCeremony(meetingId,scheduleId);}
// Extension is deliberately additive: never alter an already-booked Graph series.
// A recurring Outlook event has its own remote end date; silently changing only
// the local repeatEnd would misrepresent the organizer's calendar.
function gsScheduleExtension(sc,newEnd,existing=[]){
 const p=sc.preferences||{},oldEnd=sc.end;
 if(!p.repeatSprints)throw Error('Only schedules configured to repeat through consecutive sprints can be extended.');
 const origin=(sc.meetings||[]).find(m=>m.type==='Sprint Planning')||sc.meetings?.find(m=>m.type==='Sprint Review');
 const firstSprintStart=origin?.type==='Sprint Planning'?origin.date:sc.start;
 const firstEnd=(sc.meetings||[]).find(m=>m.type==='Sprint Review')?.date||sc.end;
 const weeks=Number((sc.meetings||[]).find(m=>m.repeat==='sprint')?.repeatInterval)||Math.ceil((planDate(firstEnd)-planDate(firstSprintStart))/86400000/7)||2;
 const cycleDays=weeks*7;
 const cycles=gsCeremonyCycle(firstSprintStart,planISO(new Date(planDate(firstSprintStart).getTime()+(cycleDays-1)*86400000)),newEnd,true);
 const oldKeys=new Set(existing.filter(m=>m.status!=='Cancelled').map(m=>[m.type,m.secondary||'',m.date].join('|')));
 const additions=[];
 const add=(type,date,time,duration,secondary='')=>{
  if(!date||date<=oldEnd||date>newEnd)return;
  const key=[type,secondary,date].join('|');if(oldKeys.has(key))return;
  oldKeys.add(key);additions.push({id:crypto.randomUUID(),type,secondary,title:'',date,time,duration,participants:p.participants||'',status:'Proposed',agenda:planAgenda(type)+(secondary?'\n\n'+planAgenda(secondary):''),outcome:'',createdAt:new Date().toISOString()});
 };
 const baseTime=p.time||'09:30';
 for(const cycle of cycles){
  if(cycle.end<=oldEnd)continue;
  const workdays=[];for(let d=planDate(cycle.start);d<=planDate(cycle.end);d.setUTCDate(d.getUTCDate()+1))if(d.getUTCDay()>0&&d.getUTCDay()<6)workdays.push(planISO(d));
  if(!workdays.length)continue;
  if(p.types?.includes('Planning'))add('Sprint Planning',workdays[0],baseTime,60);
  if(p.types?.includes('Review'))add('Sprint Review',cycle.end,baseTime,45);
  const retroTime=p.types?.includes('Review')?gsTimeAfter(baseTime,45):baseTime;
  if(p.types?.includes('Retro')&&p.types?.includes('Groom')&&p.combine)add('Retrospective',cycle.end,retroTime,60,'Backlog Refinement');
  else{
   if(p.types?.includes('Retro'))add('Retrospective',cycle.end,retroTime,30);
   if(p.types?.includes('Groom'))add('Backlog Refinement',workdays[Math.min(workdays.length-1,Math.max(1,Math.floor(workdays.length*.55)))],baseTime,30);
  }
 }
 // Evaluate standups after all closing ceremonies, including existing series.
 const occupied=planOccupiedCeremonyDates({start:sc.start,end:newEnd},existing,additions);
 const weekdays=new Set(p.manualWeekdays?.length&&p.cadence==='selected'?p.manualWeekdays:[1,2,3,4,5]);
 if(p.types?.includes('Standup'))for(let d=new Date(planDate(oldEnd).getTime()+86400000);d<=planDate(newEnd);d.setUTCDate(d.getUTCDate()+1)){
  const date=planISO(d);if(!weekdays.has(d.getUTCDay())||(p.cadence==='unoccupied'&&occupied.has(date)))continue;
  if(existing.some(m=>m.type==='Standup'&&m.status!=='Cancelled'&&meetingOccurrencesInMonth([m],d.getUTCFullYear(),d.getUTCMonth()).some(occ=>occ.date===date)))continue;
  // Existing standup series require remote Graph modification; don't imply they are extended.
  add('Standup',date,baseTime,p.standupDuration||15);
 }
 return additions.sort((x,y)=>x.date.localeCompare(y.date)||x.time.localeCompare(y.time));
}
async function extendWorkspaceSchedule(id,newEnd){
 const w=activeScheduleWorkspace(),sc=w?.meetingSchedules?.find(x=>x.id===id);if(!sc)return;
 if(sc.lifecycle==='Retired')return notify('Retired schedules cannot be extended.',true);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(newEnd)||!Number.isFinite(planDate(newEnd).getTime())||newEnd<=sc.end||Math.round((planDate(newEnd)-planDate(sc.start))/86400000)>730)return notify('Choose a later valid end date, within 24 months of the start.',true);
 let extra;try{extra=gsScheduleExtension(sc,newEnd,scheduleMeetingRecords(w));}catch(e){return notify(String(e.message||e),true);}
 if(!extra.length)return notify('No additional meetings fall within this end date. Choose a later date or review the sprint cadence.',true);
 const byType={};for(const m of extra)byType[m.type]=(byType[m.type]||0)+1;
 if(!confirm(`Extend to ${newEnd}?\n\nNew internal meeting records: ${extra.length}\n${Object.entries(byType).map(([k,v])=>k+': '+v).join('\n')}\n\nExisting Outlook series will NOT be changed. New records must be booked explicitly. No invitations will be sent now.`))return;
 const ok=await persist(r=>{const target=r.workspaces.find(x=>x.id===w.id)?.meetingSchedules?.find(x=>x.id===id);if(!target||target.end!==sc.end)throw Error('Schedule changed. Refresh before extending.');target.end=newEnd;target.preferences.repeatEnd=newEnd;target.meetings.push(...extra);target.updatedAt=new Date().toISOString();},false);
 if(ok){renderWorkspaceSchedules();renderCeremonies();renderFinalSprintScheduleWarning();notify(`Schedule extended with ${extra.length} unbooked meeting records. Existing Outlook events unchanged.`);}
}
function renderFinalSprintScheduleWarning(){
 const panel=$('ceremonyAssistant');if(!panel)return;
 let notice=$('gsFinalSprintWarning');if(!notice){notice=document.createElement('div');notice.id='gsFinalSprintWarning';notice.className='gs-setup-warning hidden';notice.setAttribute('role','status');panel.parentElement?.insertBefore(notice,panel);}
 const sprint=currentSprint(),workspace=activeScheduleWorkspace();
 const active=(workspace?.meetingSchedules||[]).filter(sc=>sc.lifecycle==='Committed'&&sc.preferences?.repeatSprints&&sc.end&&sprint?.start&&sprint?.end&&sc.end>=sprint.start);
 const expiring=active.filter(sc=>{const cycle=gsCeremonyCycle(sprint.start,sprint.end,sc.end,false)[0];return cycle&&sc.end>=sprint.start&&sc.end<planISO(new Date(planDate(cycle.boundary).getTime()+Math.ceil((planDate(sprint.end)-planDate(sprint.start)+86400000)/604800000)*7*86400000));});
 notice.replaceChildren();notice.classList.toggle('hidden',!expiring.length);
 if(!expiring.length)return;
 const message=document.createElement('strong');message.textContent='Meeting schedule reaches its final sprint';const detail=document.createElement('p');detail.textContent=`${expiring.length} committed schedule(s) end during this sprint cycle. Extend the schedule to continue ceremonies into the next sprint; new Outlook bookings require approval.`;notice.append(message,detail);
 const button=document.createElement('button');button.type='button';button.textContent='View schedules to extend';button.onclick=()=>{$('workspaceSchedules')?.scrollIntoView({behavior:'smooth',block:'start'});};notice.append(button);
}
// Persistent deletion audit is intentionally separate from browser diagnostics.
function renderDeletionAudit(){const el=$('sprintDeletionAudit');if(!el)return;el.replaceChildren();const records=(registry?.sprintDeletionAudit||[]).slice(-100).reverse();if(!records.length){el.textContent='No sprint deletions recorded.';return;}for(const a of records){const p=document.createElement('p');p.textContent=`${a.at} · ${a.actor} · ${a.workspaceName} / ${a.sprintName} · ${a.itemCount} assigned items, ${a.ceremonyCount} ceremonies · ${a.id}`;el.append(p);}}
async function deleteSprintSafely(){const s=currentSprint();if(!s)return notify('Select a saved sprint to delete.',true);
 if(!(await guardSprint()))return;
 const linked=(s.ceremonies||[]).filter(m=>m.outlook?.state&&m.outlook.state!=='cancelled');
 if(linked.length)return notify(`Cannot delete sprint: ${linked.length} linked Outlook meeting(s) are booked or unresolved. Cancel or reconcile them first.`,true);
 const w=activeWorkspace();const details=`Sprint: ${s.name}\nWorkspace: ${w?.name||'Unknown'}\nAssigned work items: ${(s.itemIds||[]).length}\nCeremonies: ${(s.ceremonies||[]).length}\n\nThis permanently deletes Global Sprints coordination records. Azure DevOps work items, states and iteration paths remain untouched.`;
 if(!confirm('DELETE SPRINT — WARNING\n\n'+details+'\n\nContinue to explicit acceptance?'))return;
 const typed=prompt(`To accept permanent deletion, type the exact sprint name:\n${s.name}`);if(typed!==s.name)return notify('Deletion cancelled: sprint name acknowledgement did not match.',true);
 const actor=context?.user?.uniqueName||context?.user?.name||sdk?.getUser?.()?.name||'Unknown user';const at=new Date().toISOString();const audit={id:crypto.randomUUID(),at,actor,workspaceId:s.workspaceId,workspaceName:w?.name||'',sprintId:s.id,sprintName:s.name,itemCount:(s.itemIds||[]).length,ceremonyCount:(s.ceremonies||[]).length};
 const ok=await persist(r=>{const latest=r.sprints.find(x=>x.id===s.id&&x.workspaceId===activeWorkspaceId);if(!latest)throw Error('Sprint no longer exists in this workspace.');if((latest.ceremonies||[]).some(m=>m.outlook?.state&&m.outlook.state!=='cancelled'))throw Error('Sprint has active or unresolved Outlook meetings.');r.sprints=r.sprints.filter(x=>x.id!==s.id);r.sprintDeletionAudit||=[];r.sprintDeletionAudit.push(audit);r.sprintDeletionAudit=r.sprintDeletionAudit.slice(-100);},false);
 if(ok){diagnostic('sprint.deleted',{sprintId:s.id,workspaceId:s.workspaceId,auditId:audit.id});renderSprintPicker('');clearWorkspaceViews();renderWorkspacePicker(activeWorkspaceId);renderDeletionAudit();rememberContext();notify('Sprint deleted. Native Azure DevOps work items were not changed.');}
}
// v0.3.23: PM assistance. Derived summaries never change native ADO state.
function pmSprintItems(){
 const s=currentSprint();if(!s)return {loaded:[],missing:[]};
 const all=new Map([...items,...assignedItems].map(w=>[Number(w.id),w]));
 return {loaded:(s.itemIds||[]).map(Number).map(id=>all.get(id)).filter(Boolean).filter(w=>!isPlanningContextType(w)),missing:(s.itemIds||[]).map(Number).filter(id=>!all.has(id))};
}
function pmIsComplete(w){return ['Done','Closed'].includes(workflowColumn(w));}
function pmDay(date){return date?new Date(date+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}):'Unscheduled';}
function pmActionRow(parent,title,detail,action){
 const box=document.createElement('div');box.className='ceremony-record';
 const heading=document.createElement('strong');heading.textContent=title;
 const p=document.createElement('p');p.className='muted';p.textContent=detail;
 box.append(heading,p);
 if(action){const b=document.createElement('button');b.type='button';b.textContent=action.label;b.onclick=action.run;box.append(b);}
 parent.append(box);
}
function renderPmAssistance(){
 const target=$('pmActionQueue');if(!target)return;target.replaceChildren();const s=currentSprint();
 if(!s){target.textContent='Select a sprint to see management actions.';return;}
 const {loaded}=pmSprintItems(),missing=reportCoverage().missing;const today=new Date().toISOString().slice(0,10);
 const blocked=loaded.filter(w=>s.blockedItems?.[w.id]&&!pmIsComplete(w));
 for(const w of blocked)pmActionRow(target,'Blocked: #'+w.id+' '+w.title,(w.project||'')+' · '+(w.assignee||'Unassigned')+' · '+w.state,{label:'Open work item',run:()=>{if(w.url)window.open(w.url,'_blank','noopener,noreferrer');else notify('No Azure DevOps link available for this item.',true);}});
 const upcoming=[...(s.ceremonies||[]),...scheduleMeetingRecords(activeScheduleWorkspace())].filter(c=>c.date&&c.date>=today&&c.status!=='Cancelled'&&c.status!=='Completed').sort((a,b)=>a.date.localeCompare(b.date)||(a.time||'').localeCompare(b.time)).slice(0,8);
 for(const c of upcoming)pmActionRow(target,'Ceremony: '+(c.title||c.type)+(c.secondary?' + '+c.secondary:''),pmDay(c.date)+' '+(c.time||'')+' · '+(c.status||'Proposed'),{label:'Review in Planning',run:()=>{activateTab('planning');editCeremony(c.id);}});
 for(const c of (s.ceremonies||[]).filter(c=>c.outcome&&c.status!=='Completed'&&c.status!=='Cancelled').slice(0,5))pmActionRow(target,'Follow-up: '+(c.title||c.type),c.outcome,{label:'Review meeting',run:()=>{activateTab('planning');editCeremony(c.id);}});
 if(missing.length)pmActionRow(target,'Incomplete work-item data',missing.length+' assigned item(s) are not loaded. Load sprint work before interpreting health metrics.');
 if(!target.children.length)target.textContent='No currently identified blockers, upcoming ceremonies or saved meeting follow-ups.';
}
function standupText(){
 const s=currentSprint();if(!s)return 'Select a sprint first.';
 const {loaded}=pmSprintItems(),missing=reportCoverage().missing;const blocked=loaded.filter(w=>s.blockedItems?.[w.id]&&!pmIsComplete(w));
 const active=loaded.filter(w=>!pmIsComplete(w)&&!s.blockedItems?.[w.id]);
 const lines=['Standup preparation — '+s.name,'Generated '+new Date().toLocaleString(),'','BLOCKERS ('+blocked.length+')'];
 for(const w of blocked)lines.push('• #'+w.id+' '+w.title+' — '+(w.assignee||'Unassigned')+' ['+w.state+']');
 if(!blocked.length)lines.push('• No blocked loaded executable items.');
 lines.push('','OTHER OPEN WORK ('+active.length+')');
 for(const w of active.slice(0,30))lines.push('• #'+w.id+' '+w.title+' — '+(w.assignee||'Unassigned')+' ['+w.state+']');
 if(active.length>30)lines.push('• '+(active.length-30)+' additional items not shown.');
 lines.push('',''+missing.length+' assigned item(s) not loaded. This is a preparation snapshot, not a complete status history.','Discuss: What changed? What is next? What help is needed?');
 return lines.join('\n');
}
function prepareStandup(){const node=$('standupSummary');if(node){node.textContent=standupText();diagnostic('standup.prepared',{sprintId:currentSprint()?.id||'',at:new Date().toISOString()});}}
$('prepareStandup')?.addEventListener('click',prepareStandup);
$('copyStandup')?.addEventListener('click',()=>{const summary=standupText();if(navigator.clipboard?.writeText)navigator.clipboard.writeText(summary).then(()=>notify('Standup summary copied.')).catch(()=>notify('Clipboard unavailable; select and copy the displayed summary.',true));else notify('Clipboard unavailable; select and copy the displayed summary.',true);});

$('wizardBack').onclick=()=>showWizardStep(wizardStep-1);$('wizardReset').onclick=()=>{
 const hasProposal=proposedCeremonies.length>0||wizardStep>1||!!$('planStart').value||!!$('planEnd').value;
 if(hasProposal&&!confirm('Discard the unsaved meeting proposal? Saved workspace schedules and Outlook meetings will remain unchanged.'))return;
 clearCeremonyProposal();
 $('planScope').value='period';$('planStart').value='';$('planEnd').value='';
 for(const id of ['planPlanning','planStandup','planReview','planRetro','planGroom'])$(id).checked=true;
 $('planCombine').checked=false;$('planCadence').value='unoccupied';$('planStandupRepeat').value='weekly';$('planOtherRepeat').value='single';$('planRepeatSprints').checked=false;$('planRepeatEnd').value='';syncRepeatSprints();$('planDuration').value='15';
 populateMeetingTimePicker($('planTime'),'09:30');$('planParticipants').value='';
 document.querySelectorAll('#planDays input[type=checkbox]').forEach(el=>{el.checked=el.value!=='0'&&el.value!=='6';});
 $('planManualStandups').open=false;syncPlanManualStandups();syncPlanScope();showWizardStep(1);
 $('wizardResetStatus').textContent='New proposal form ready. Saved workspace schedules and Outlook meetings were not changed.';
 notify('Unsaved proposal and form selections cleared. Saved meetings unchanged.');
};
$('wizardNext').onclick=()=>{if(wizardStep===1){const r=scheduleRange();if(!r.start||!r.end||r.end<r.start)return notify($('planScope').value==='sprint'?'Select a saved sprint with valid start and end dates, or choose Defined project period.':'Choose a valid schedule period.',true);}if(wizardStep===3&&$('planRepeatSprints').checked){const r=scheduleRange(),s=currentSprint(),days=s?.start&&s?.end?Math.round((planDate(s.end)-planDate(s.start))/86400000)+1:0;if(!s||days<7||days%7!==0)return wizardStepError('To repeat ceremonies, select a saved sprint with a whole-week cadence, or uncheck Repeat through consecutive sprints.');if(!/^\d{4}-\d{2}-\d{2}$/.test(r.end)||r.end<=s.end)return wizardStepError('Choose a recurrence end date after the current sprint, or uncheck Repeat through consecutive sprints.');}if(wizardStep===3){
  try{
   const range=scheduleRange();
   if(!range.start||!range.end||range.end<range.start)return wizardStepError('Choose a valid schedule period and recurrence end date.');
   if($('planStandup').checked){
    // Evaluate against the actual proposed ceremonies, not just saved ones.
    previewCeremonyPlan();
    if(!planEligibleStandupDates(range,scheduleMeetingRecords(activeScheduleWorkspace()),proposedCeremonies).length)return wizardStepError('No eligible standup dates. Adjust the ceremony dates or select manual standup weekdays.');
   }
  }catch(e){return wizardStepError('Cannot continue: '+String(e.message||e));}
 }showWizardStep(wizardStep+1);};
$('planScope').onchange=syncPlanScope;
$('planScope').value='sprint';
$('confirmCeremonies').onclick=()=>void confirmCeremonyPlan();
$('deleteSprint').onclick=()=>void deleteSprintSafely();
$('sprintPicker').addEventListener('change',syncPlanScope);
$('workspacePicker').addEventListener('change',()=>{clearCeremonyProposal();renderWorkspaceSchedules();syncPlanScope();restoreSavedMeetingPreferences();});
$('planCombine').addEventListener('change',()=>{if($('planCombine').checked){$('planRetro').checked=true;$('planGroom').checked=true;}});
// Initialization-dependent views render after organization data loads.

// Begin asynchronous initialization only after all module-level state and handlers are initialized.

// Sprint cadence: UTC calendar arithmetic avoids daylight-saving drift. Sprint end is inclusive.
function cadenceDate(value,offset){const d=new Date(value+'T12:00:00Z');if(!Number.isFinite(d.getTime()))return '';d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10);}
function cadenceRows(){const start=$('cadenceStart')?.value||'',weeks=Number($('cadenceWeeks')?.value||2),count=Number($('cadenceCount')?.value||3);if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!cadenceDate(start,0))return [];return Array.from({length:count},(_,i)=>({index:i+1,start:cadenceDate(start,i*weeks*7),end:cadenceDate(start,(i+1)*weeks*7-1),turnover:cadenceDate(start,(i+1)*weeks*7)}));}
function renderCadence(){const host=$('cadencePreview');if(!host)return;const rows=cadenceRows();host.replaceChildren();if(!rows.length){host.textContent='Select a valid start date.';return;}const table=document.createElement('table');const header=document.createElement('tr');for(const name of ['Cycle','Start','Last day','Next turnover']){const cell=document.createElement('th');cell.textContent=name;header.append(cell);}table.append(header);for(const r of rows){const tr=document.createElement('tr');for(const value of [`Sprint ${r.index}`,r.start,r.end,r.turnover]){const td=document.createElement('td');td.textContent=value;tr.append(td);}table.append(tr);}host.append(table);}
function applyCadence(){const row=cadenceRows()[0];if(!row)return notify('Select a valid cadence start date.',true);if($('sprintPicker').value&&!confirm('Replace the selected sprint form dates with the calculated window? Save Sprint to commit the change.'))return;$('start').value=row.start;$('end').value=row.end;updateDirty();syncPlanScope();notify('Calculated dates applied to sprint form. Save Sprint when ready.');}
const demoCases=[{name:'Normal cadence',description:'Three consecutive two-week sprints, 4 executable commitments, review and retrospective before turnover.',health:'On track',meetings:6},{name:'At-risk sprint',description:'Four unfinished commitments, two blockers and an overdue dependency near the sprint end.',health:'At risk',meetings:5},{name:'Project pivot',description:'A retired meeting schedule, cancelled future ceremonies and preserved completed outcomes.',health:'Needs attention',meetings:4},{name:'Insufficient evidence',description:'Missing work-item data and unconfirmed sprint dates; do not infer a healthy sprint.',health:'Insufficient data',meetings:2}];
function renderCadenceDemo(){const host=$('cadenceDemoData');if(!host)return;host.classList.toggle('hidden');if(host.classList.contains('hidden'))return;host.replaceChildren();for(const scenario of demoCases){const block=document.createElement('div');block.className='ceremony-record';const heading=document.createElement('strong');heading.textContent=scenario.name;const p=document.createElement('p');p.className='muted';p.textContent=scenario.description;const meta=document.createElement('p');meta.className='muted';meta.textContent=`Expected health: ${scenario.health} · ${scenario.meetings} synthetic meetings · no Azure DevOps writes`;block.append(heading,p,meta);host.append(block);}}
for(const id of ['cadenceStart','cadenceWeeks','cadenceCount'])$(id)?.addEventListener('change',renderCadence);
$('cadenceApply')?.addEventListener('click',applyCadence);
$('cadenceDemo')?.addEventListener('click',renderCadenceDemo);
renderCadence();

// v1.0.52: current-sprint-driven, one-save completion and successor creation.
let gs51RolloverSourceId=null,gs51RolloverBusy=false;
function gs51SprintClosed(s){return /^(closed|completed|complete)$/i.test(String(s?.status||''));}
function gs51SuccessorName(source,sprints){
 const match=/^(.*?)(\d+)$/.exec(String(source.name||'').trim());
 const base=match?match[1]:'Sprint ',initial=match?Number(match[2])+1:sprints.length+1;
 let n=initial,name='';
 do{name=base+n++;}while(sprints.some(x=>x.name.toLowerCase()===name.toLowerCase()));
 return name;
}
async function gs51StartRollover(){
 const source=currentSprint();
 if(!source)return notify('Select the sprint you want to complete.',true);
 if(gs51SprintClosed(source))return notify('This sprint is already complete. Use New Sprint to create a separate cycle.',true);
 if(!(await guardSprint()))return;
 gs51RolloverSourceId=source.id;
 openNewSprintDialog(source);
 $('newSprintTitle').textContent='Complete & Rollover · '+source.name;
 $('gs51RolloverExplanation').classList.remove('hidden');
 $('newSprintCreate').textContent='Complete & Create Sprint';
 $('newSprintName').value=gs51SuccessorName(source,workspaceSprints());
 $('newSprintGoal').value='';
 const start=source.end?cadenceDate(source.end,1):'';
 if(start){
  $('newSprintStart').value=start;
  const days=source.start&&source.end?Math.round((Date.parse(source.end+'T12:00:00Z')-Date.parse(source.start+'T12:00:00Z'))/86400000)+1:14;
  if(days%7===0&&days>=7&&days<=28){$('newSprintMethod').value='cadence';$('newSprintWeeks').value=String(days/7);}
  else{$('newSprintMethod').value='manual';$('newSprintEnd').value=cadenceDate(start,Math.max(1,days)-1);}
 }
 updateNewSprintPreview();
}
function gs51ResetRolloverDialog(){
 gs51RolloverSourceId=null;
 $('newSprintTitle').textContent='Create New Sprint';
 $('gs51RolloverExplanation').classList.add('hidden');
 $('newSprintCreate').textContent='Create Sprint';
}
async function gs51CommitRollover({source,name,start,end,goal,openIds}){
 const targetId=crypto.randomUUID(),at=new Date().toISOString();
 const ok=await persist(r=>{
  const previous=r.sprints.find(x=>x.id===source.id);
  if(!previous||previous.workspaceId!==source.workspaceId||gs51SprintClosed(previous))throw Error('Source sprint was changed or already completed.');
  if(r.sprints.some(x=>x.workspaceId===source.workspaceId&&x.name.toLowerCase()===name.toLowerCase()))throw Error('Sprint name is already taken.');
  previous.status='Closed';previous.completedAt=at;previous.lifecycleEvents||=[];
  previous.lifecycleEvents.push({at,action:'complete-and-rollover',destinationSprintId:targetId});
  const ids=[...new Set(openIds)];
  r.sprints.push({id:targetId,workspaceId:source.workspaceId,name,start,end,goal,status:'Planning',itemIds:ids,snapshots:[],
   rolloverHistory:[{at,action:'carry-forward',sourceSprintId:source.id,itemIds:ids}]});
 },false);
 if(!ok)return false;
 diagnostic('sprint.rollover',{sourceSprintId:source.id,destinationSprintId:targetId,carried:openIds.length});
 return targetId;
}
// Unified sprint creation. Uses the same workspace sprint collection as Save Sprint.
function openNewSprintDialog(source=null){
 if(!source)gs51ResetRolloverDialog();
 const sprints=workspaceSprints().filter(s=>s.start).sort((a,b)=>a.start.localeCompare(b.start));
 const latest=sprints.reduce((best,s)=>!best||((s.end||s.start)>(best.end||best.start))?s:best,null);
 const nextStart=latest?.end?cadenceDate(latest.end,1):new Date().toISOString().slice(0,10);
 const duration=latest?.start&&latest?.end?Math.max(1,Math.min(4,Math.round((Date.parse(latest.end+'T12:00:00Z')-Date.parse(latest.start+'T12:00:00Z'))/86400000/7+1/7))):2;
 $('newSprintName').value='Sprint '+(workspaceSprints().length+1);
 $('newSprintStart').value=nextStart;
 $('newSprintWeeks').value=String(duration);
 $('newSprintMethod').value='cadence';
 $('newSprintGoal').value='';
 $('newSprintEnd').value=cadenceDate(nextStart,duration*7-1);
 updateNewSprintPreview();
 $('newSprintDialog').classList.remove('hidden');
 guideShowIntro(false);
 $('sprintGuideHide').checked=guideHidden();
 $('newSprintName').focus();
}
function closeNewSprintDialog(){if(gs51RolloverBusy)return;$('newSprintDialog').classList.add('hidden');gs51ResetRolloverDialog();}
function updateNewSprintPreview(){
 const manual=$('newSprintMethod').value==='manual';
 $('newSprintWeeksWrap').classList.toggle('hidden',manual);
 $('newSprintEndWrap').classList.toggle('hidden',!manual);
 const start=$('newSprintStart').value, weeks=Number($('newSprintWeeks').value);
 const end=manual?$('newSprintEnd').value:(start?cadenceDate(start,weeks*7-1):'');
 const turnover=end?cadenceDate(end,1):'';
 $('newSprintDatesPreview').textContent=start&&end?`Sprint: ${start} to ${end} (inclusive). Next turnover: ${turnover}. Dates may be edited later.`:'Choose valid sprint dates.';
}
async function createNewSprintFromDialog(){
 const name=$('newSprintName').value.trim(),start=$('newSprintStart').value,manual=$('newSprintMethod').value==='manual';
 const end=manual?$('newSprintEnd').value:cadenceDate(start,Number($('newSprintWeeks').value)*7-1);
 if(!activeWorkspaceId)return notify('Select a workspace first.',true);
 if(!name||!start||!end||end<start)return notify('Enter a name and valid sprint dates.',true);
 if(workspaceSprints().some(s=>s.name.toLowerCase()===name.toLowerCase()))return notify('A sprint with this name already exists in this workspace.',true);
 const goal=$('newSprintGoal').value.trim();
 if(gs51RolloverSourceId){
  const source=registry.sprints.find(x=>x.id===gs51RolloverSourceId);
  if(!source||source.workspaceId!==activeWorkspaceId||gs51SprintClosed(source))return notify('The source sprint changed. Close this dialog and retry.',true);
  if(gs51RolloverBusy)return;
  gs51RolloverBusy=true;
  $('newSprintCreate').disabled=true;
  $('newSprintCancel').disabled=true;
  $('newSprintClose').disabled=true;
  try{
   // Verify current native states before changing either sprint. A failed lookup changes nothing.
   notify('Checking unfinished work before rollover…');
   const open=await gs50ReadOpenItems(source);
   const ids=[...new Set(open.filter(w=>!gs53IsFeature(w)||activeWorkspace()?.allowFeatureCards===true).map(w=>Number(w.id)))];
   if(!confirm(`Complete "${source.name}" and create "${name}" (${start} to ${end})?\n\nCarry forward ${ids.length} currently unfinished work item(s). Previous membership, historical reports, native Azure DevOps iterations, and Outlook meetings remain unchanged.`))return;
   const targetId=await gs51CommitRollover({source,name,start,end,goal,openIds:ids});
   if(!targetId)return;
   gs51RolloverSourceId=null;
   $('newSprintDialog').classList.add('hidden');
   gs51ResetRolloverDialog();
   renderSprintPicker(targetId);
   try{await loadAssignedItems();}catch(error){diagnostic('sprint.rollover.board_reload_failed',{message:String(error.message||error).slice(0,140)},'warn');}
   rememberContext();
   notify(`Completed "${source.name}" and created "${name}" with ${ids.length} unfinished item(s). Outlook meetings and source iteration paths were not changed.`);
  }catch(error){diagnostic('sprint.rollover.failed',{message:String(error.message||error).slice(0,160)},'error');notify('Rollover could not complete: '+error.message,true);}
  finally{gs51RolloverBusy=false;$('newSprintCreate').disabled=false;$('newSprintCancel').disabled=false;$('newSprintClose').disabled=false;}
  return;
 }
 const id=crypto.randomUUID();
 const ok=await persist(r=>{r.sprints.push({id,workspaceId:activeWorkspaceId,name,start,end,goal,status:'Planning',itemIds:[],snapshots:[]});},false);
 if(!ok)return;
 const wasGuided=sprintGuideInUse;
 closeNewSprintDialog();
 renderSprintPicker(id);
 await loadAssignedItems();
 rememberContext();
 notify(`Sprint "${name}" created (${start} to ${end}).`);
 if(wasGuided)guideNext();
}
$('headerNewSprint').addEventListener('click',openNewSprintDialog);
$('newSprintClose').addEventListener('click',closeNewSprintDialog);
$('newSprintCancel').addEventListener('click',closeNewSprintDialog);
$('newSprintCreate').addEventListener('click',()=>void createNewSprintFromDialog());
for(const id of ['newSprintMethod','newSprintStart','newSprintWeeks','newSprintEnd'])$(id).addEventListener('change',updateNewSprintPreview);

// v0.8.3: Lightweight, repeatable guidance; never creates additional records or changes workflow.
let sprintGuideInUse=false;
const sprintGuidePref='pnpc-gs-guide-hide-v1';
function guideHidden(){try{return localStorage.getItem(sprintGuidePref)==='yes';}catch{return false;}}
function guideShowIntro(on){sprintGuideInUse=on;$('sprintGuideIntro').classList.toggle('hidden',!on);$('sprintUseGuide').setAttribute('aria-expanded',String(on));$('sprintUseGuide').textContent=on?'Hide Guide':'Use Guide';}
$('sprintUseGuide').addEventListener('click',()=>guideShowIntro(!sprintGuideInUse));
$('sprintGuideHide').addEventListener('change',e=>{try{if(e.target.checked)localStorage.setItem(sprintGuidePref,'yes');else localStorage.removeItem(sprintGuidePref);}catch{}});
function guideNext(){const box=$('sprintGuideNext');box.classList.remove('hidden');$('guideNextHint').textContent='You can do both, in either order. The other option stays here until you dismiss this message.';}
$('guideAddWork').addEventListener('click',()=>{activateTab('board');$('guideNextHint').textContent='Open Sprint Backlog to browse or search work and add items directly. You can still select Plan Ceremonies here later.';const backlog=$('sprintBacklogPanel')||document.querySelector('.sprint-backlog-panel');if(backlog){backlog.open=true;backlog.scrollIntoView({block:'start'});}});
$('guideCeremonies').addEventListener('click',()=>{activateTab('planning');$('guideNextHint').textContent='Follow Meeting Schedule Setup to create a proposal. You can return here to add work whenever you like.';$('ceremonyAssistant')?.scrollIntoView({block:'start'});});
$('guideFinish').addEventListener('click',()=>$('sprintGuideNext').classList.add('hidden'));


// Synthetic demo data is deliberately isolated from organization storage and ADO mutation APIs.
const DEMO_KEY='pnpc-gs-demo-v039';
let demoActive=false, demoState=null;
function demoSeed(kind){
 const config={healthy:[30,22,0],risk:[30,16,4],pivot:[30,18,2],empty:[12,0,0]}[kind]||[30,16,4];
 const [count,completed,blocked]=config;
 const projects=['Sample Platform','Client Portal','Service Desk','Reporting API'];
 const people=['Alex Chen','Morgan Lee','Taylor Brooks','Jordan Patel'];
 const titles=['Implement authentication','Build project dashboard','Integrate service API','Verify acceptance criteria','Review client feedback','Document release workflow','Resolve data mapping','Run accessibility checks','Prepare deployment','Validate report metrics'];
 const start='2026-10-05',end='2026-10-23';
 const dateOffset=n=>{const d=new Date('2026-10-05T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 const work=Array.from({length:count},(_,i)=>{
  const state=i<completed?(i%5===0?'Done':'Closed'):i<completed+Math.max(3,Math.floor((count-completed)/2))?'Active':'New';
  return {id:'DEMO-'+(i+1),title:titles[i%titles.length]+' '+(Math.floor(i/10)+1),project:projects[i%4],assignee:i%11===0?'':people[i%4],state,blocked:i>=completed&&i<completed+blocked,inSprint:true,type:i%7===0?'Feature':i%3===0?'Task':'User Story',effort:[1,2,3,5,8][i%5],priority:i%4+1,startDate:i%9===0?'':dateOffset(i%14),targetDate:i%9===0?'':dateOffset(3+i%16),dueDate:i%9===0?'':dateOffset(5+i%17),parentId:i%7===0?null:'DEMO-'+(Math.floor(i/7)*7+1)};
 });
 const history=[{name:'Sprint Alpha',points:24,items:10},{name:'Sprint Beta',points:31,items:12},{name:'Sprint Gamma',points:28,items:11},{name:'Sprint Delta',points:36,items:14}];
 const observations=Array.from({length:10},(_,i)=>({day:dateOffset(i*2),remaining:Math.max(0,count-Math.round(completed*i/9)),pointsRemaining:Math.max(0,work.reduce((a,w)=>a+w.effort,0)-Math.round(work.filter(w=>w.state==='Closed').reduce((a,w)=>a+w.effort,0)*i/9))}));
 return {kind,work,history,observations,meetings:[{id:'m1',type:'Sprint Planning',status:'Completed'},{id:'m2',type:'Standup',status:'Completed'},{id:'m3',type:'Review',status:'Proposed'},{id:'m4',type:'Retrospective + Refinement',status:'Proposed'}],decisions:[],start,end,createdAt:new Date().toISOString()};
}
function saveDemo(){try{localStorage.setItem(DEMO_KEY,JSON.stringify(demoState));}catch(e){diagnostic('demo.local_save_failed',{message:String(e)},'warn');}}
function demoHealth(){
 const work=demoState.work.filter(w=>w.inSprint),done=work.filter(w=>['Done','Closed'].includes(w.state)).length,blocked=work.filter(w=>w.blocked&&!['Done','Closed'].includes(w.state)).length;
 const remaining=work.length-done;
 const label=demoState.kind==='empty'&&!done&&!blocked?'Insufficient data':blocked>=3?'At risk':blocked>0?'Needs attention':remaining===0?'Completed':done===0?'Insufficient data':'On track';
 const reason=blocked?`${blocked} unresolved blockers`:`${done} of ${work.length} assigned items completed`;
 return {label,reason,count:work.length,done,blocked,remaining};
}
function demoReportRender(){
 const host=$('demoReports');if(!host||!demoState)return;host.replaceChildren();
 const work=demoState.work.filter(w=>w.inSprint&&w.type!=='Feature');
 const closed=work.filter(w=>w.state==='Closed'),done=work.filter(w=>w.state==='Done'),active=work.filter(w=>!['Closed','Done'].includes(w.state));
 const blocked=active.filter(w=>w.blocked),overdue=active.filter(w=>w.dueDate&&w.dueDate<reportToday());
 const summary=reportNode('section','gs-report-block');summary.append(reportNode('h3','','Sprint Health · '+demoState.kind.toUpperCase()));
 const metrics=reportNode('div','gs-metrics');for(const [name,value,detail] of [['Accepted',closed.length,work.length+' executable tickets'],['Awaiting validation',done.length,'Done is not Closed'],['Blocked',blocked.length,'Active blockers'],['Overdue',overdue.length,'Past due date'],['Story points accepted',closed.reduce((a,w)=>a+Number(w.effort||0),0),'Synthetic story points'],['Unscheduled',work.filter(w=>!w.startDate).length,'Missing start dates']])reportMetric(metrics,name,value,detail);summary.append(metrics);
 const percent=work.length?Math.round(closed.length/work.length*100):0,donePercent=work.length?Math.round(done.length/work.length*100):0;
 summary.append(reportNode('strong','gs-demo-big',percent+'% accepted'));
 const progress=reportNode('div','gs-progress');const accepted=reportNode('span','gs-progress-closed'),awaiting=reportNode('span','gs-progress-done');accepted.style.width=percent+'%';awaiting.style.width=donePercent+'%';progress.append(accepted,awaiting);summary.append(progress,reportNode('p','muted',`${closed.length} Closed · ${done.length} Done · ${active.length} open. This is fictional demo data.`));reportBlockerList(summary,work,w=>{demoEditTicket(w.id);});host.append(summary);
 const project=reportNode('section','gs-report-block');project.append(reportNode('h3','','Delivery by project'));reportVisualBars(project,[...new Set(work.map(w=>w.project))].map(name=>{const list=work.filter(w=>w.project===name);return {name,values:[list.filter(w=>w.state==='Closed').length,list.filter(w=>w.state==='Done').length,list.filter(w=>!['Closed','Done'].includes(w.state)).length]};}));host.append(project);
 const people=reportNode('section','gs-report-block');people.append(reportNode('h3','','Team workload'));reportVisualBars(people,[...new Set(work.map(w=>w.assignee||'Unassigned'))].map(name=>{const list=work.filter(w=>(w.assignee||'Unassigned')===name);return {name,values:[list.filter(w=>w.state==='Closed').length,list.filter(w=>w.state==='Done').length,list.filter(w=>!['Closed','Done'].includes(w.state)).length]};}));host.append(people);
 const charts=reportNode('div','gs-demo-charts');const velocity=reportNode('section','gs-report-block'),burn=reportNode('section','gs-report-block');velocity.append(reportNode('h3','','Historical velocity · Story points'));reportVelocityChart(velocity,demoState.history.map(x=>({name:x.name,value:x.points})));velocity.append(reportNode('p','muted','Four fictional completed global sprints.'));burn.append(reportNode('h3','','Sprint burndown · Executable tickets'));
 const obs=demoState.observations||[],svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 700 240');svg.setAttribute('role','img');svg.setAttribute('aria-label','Synthetic actual versus ideal burndown');svg.style.width='100%';
 const ns='http://www.w3.org/2000/svg',add=(tag,attrs)=>{const el=document.createElementNS(ns,tag);Object.entries(attrs).forEach(([k,v])=>el.setAttribute(k,String(v)));svg.append(el);return el;};
 const max=Math.max(1,...obs.map(o=>o.remaining)),x=i=>44+i*620/Math.max(1,obs.length-1),y=v=>205-v/max*165;
 add('line',{x1:44,y1:205,x2:670,y2:205,stroke:'currentColor','stroke-opacity':'.4'});add('line',{x1:44,y1:40,x2:44,y2:205,stroke:'currentColor','stroke-opacity':'.4'});add('line',{x1:44,y1:y(max),x2:664,y2:205,stroke:'#8996a7','stroke-dasharray':'6 5','stroke-width':2});add('polyline',{points:obs.map((o,i)=>x(i)+','+y(o.remaining)).join(' '),fill:'none',stroke:'#287fc1','stroke-width':3});for(let tick=0;tick<=4;tick++){const val=Math.round(max*tick/4),yy=y(val);add('line',{x1:44,y1:yy,x2:664,y2:yy,stroke:'currentColor','stroke-opacity':'.08'});const label=add('text',{x:37,y:yy+4,'text-anchor':'end',fill:'currentColor','font-size':11});label.textContent=val;}
 obs.forEach((o,i)=>{const point=add('circle',{cx:x(i),cy:y(o.remaining),r:4,fill:'#287fc1'});const title=document.createElementNS(ns,'title');title.textContent=`${o.day}: ${o.remaining} remaining`;point.append(title);if(i===0||i===obs.length-1||i%Math.max(1,Math.ceil(obs.length/5))===0){const label=add('text',{x:x(i),y:226,'text-anchor':'middle',fill:'currentColor','font-size':10});label.textContent=String(o.day||'').slice(5);}});
 burn.append(svg,reportNode('p','muted','Remaining tickets by observation date · Blue: observed · Dashed: ideal'));charts.append(burn,velocity);host.append(charts);
 const timeline=reportNode('section','gs-report-block');timeline.append(reportNode('h3','','Interactive sample timeline'));timeline.append(reportNode('p','muted','Select a ticket to edit its dates, effort and state. Changes affect demo data only.'));
 const dated=work.filter(w=>reportSafeDate(w.startDate)&&reportSafeDate(w.dueDate)),days=dated.flatMap(w=>[reportDay(w.startDate),reportDay(w.dueDate)]),base=Math.min(...days,reportDay(reportToday())),end=Math.max(...days,reportDay(reportToday())+1),span=Math.max(1,end-base);timeline.append(reportTimelineAxis(base,end));
 for(const w of work.slice(0,30)){const row=reportNode('div','gs-timeline-row');const button=reportNode('button','secondary gs-timeline-label',w.id+' '+w.title);button.onclick=()=>demoEditTicket(w.id);row.append(button);const track=reportNode('div','gs-timeline-track');const todayMarker=reportNode('div','gs-today-marker');todayMarker.style.left=((reportDay(reportToday())-base)/span*100)+'%';track.append(todayMarker);if(dated.includes(w)){const bar=reportNode('button','gs-timeline-bar'+(w.state==='Closed'?' gs-timeline-closed':w.state==='Done'?' gs-timeline-done':''));bar.style.left=((reportDay(w.startDate)-base)/span*100)+'%';bar.style.width=Math.max(1.2,(reportDay(w.dueDate)-reportDay(w.startDate)+1)/span*100)+'%';bar.title=w.startDate+' to '+w.dueDate;bar.onclick=()=>demoEditTicket(w.id);track.append(bar);}else track.append(reportNode('small','muted','Unscheduled'));row.append(track);timeline.append(row);}host.append(timeline);
 const editor=reportNode('div','gs-report-block');editor.id='demoTicketEditor';host.append(editor);if(demoSelectedTicket)demoEditTicket(demoSelectedTicket,false);
}
let demoSelectedTicket=null;
function demoEditTicket(id,scroll=true){demoSelectedTicket=id;const w=demoState.work.find(x=>x.id===id),host=$('demoTicketEditor');if(!host||!w)return;host.replaceChildren();host.append(reportNode('h3','',w.id+' · '+w.title));const fields=reportNode('div','gs-timeline-fields'),inputs={};for(const [label,key,type] of [['Start','startDate','date'],['Target','targetDate','date'],['Due','dueDate','date'],['Story points / effort','effort','number']]){const wrapper=reportNode('label','',label),input=document.createElement('input');input.type=type;input.value=w[key]??'';if(type==='number'){input.min='0';input.step='1';}wrapper.append(input);fields.append(wrapper);inputs[key]=input;}const status=reportNode('label','','State'),sel=document.createElement('select');for(const v of ['New','Active','Done','Closed'])sel.add(new Option(v,v));sel.value=w.state;status.append(sel);fields.append(status);host.append(fields);const save=reportNode('button','','Save demo ticket');save.onclick=()=>{for(const key of ['startDate','targetDate','dueDate'])w[key]=inputs[key].value;w.effort=Math.max(0,Number(inputs.effort.value)||0);w.state=sel.value;if(['Closed','Done'].includes(w.state))w.blocked=false;saveDemo();diagnostic('demo.ticket.saved',{ticketId:w.id,state:w.state,blocked:w.blocked,effort:w.effort,hasStart:!!w.startDate,hasDue:!!w.dueDate});renderDemo();};host.append(save);if(scroll)host.scrollIntoView({block:'nearest'});}
function renderDemo(){if(!demoState)return;const m=demoHealth();$('demoStats').textContent=`Sprint health: ${m.label} · ${m.reason} · ${m.count} assigned · ${m.remaining} outstanding · ${demoState.meetings.filter(x=>x.status==='Completed').length} meetings completed`;
 const board=$('demoBoard');board.replaceChildren();for(const lane of ['New','Active','Done','Closed']){const section=document.createElement('section');section.className='panel';section.style.marginBottom='10px';const title=document.createElement('h4');title.textContent=lane;section.append(title);for(const w of demoState.work.filter(x=>x.state===lane)){const card=document.createElement('div');card.className='panel';card.style.margin='7px 0';const name=document.createElement('strong');name.textContent=`${w.id} · ${w.title}`;const info=document.createElement('p');info.className='muted';info.textContent=`${w.project} · ${w.assignee}`;const state=document.createElement('select');state.setAttribute('aria-label',`State for ${w.id}`);for(const value of ['New','Active','Done','Closed'])state.add(new Option(value,value));state.value=w.state;state.onchange=()=>{const previous=w.state;w.state=state.value;if(['Done','Closed'].includes(w.state))w.blocked=false;saveDemo();diagnostic('demo.state.changed',{ticketId:w.id,fromState:previous,toState:w.state});renderDemo();};const block=document.createElement('label');const check=document.createElement('input');check.type='checkbox';check.checked=w.blocked;check.onchange=()=>{w.blocked=check.checked;saveDemo();diagnostic('demo.blocker.changed',{ticketId:w.id,blocked:w.blocked});renderDemo();};block.append(check,' Blocked');const included=document.createElement('label');const inc=document.createElement('input');inc.type='checkbox';inc.checked=w.inSprint;inc.onchange=()=>{w.inSprint=inc.checked;saveDemo();diagnostic('demo.membership.changed',{ticketId:w.id,inSprint:w.inSprint});renderDemo();};included.append(inc,' In sprint');const row=document.createElement('div');row.className='row';row.append(state,block,included);card.append(name,info,row);section.append(card);}board.append(section);}
 const meeting=$('demoMeetings');meeting.replaceChildren();for(const record of demoState.meetings){const row=document.createElement('div');row.className='row';row.style.marginBottom='8px';const label=document.createElement('span');label.textContent=record.type;const sel=document.createElement('select');sel.setAttribute('aria-label',record.type+' status');for(const v of ['Proposed','Completed','Postponed','Cancelled'])sel.add(new Option(v,v));sel.value=record.status;sel.onchange=()=>{record.status=sel.value;saveDemo();renderDemo();};row.append(label,sel);meeting.append(row);}
 demoReportRender();
 const decisions=$('demoDecisions');decisions.replaceChildren();for(const d of demoState.decisions){const p=document.createElement('p');p.textContent=d;decisions.append(p);}
}
function setDemoMode(enabled){diagnostic('demo.mode.changed',{enabled});demoActive=enabled;$('demoWorkspace').classList.toggle('hidden',!enabled);document.querySelector('.gs-tabs').classList.toggle('hidden',enabled);document.querySelectorAll('.gs-tab-panel').forEach(el=>el.classList.toggle('demo-hidden',enabled && el.id!=='tab-demo'));document.querySelector('.gs-context').classList.toggle('hidden',enabled);$('demoToggle').classList.toggle('hidden',enabled);if(enabled){if(!demoState){try{demoState=JSON.parse(localStorage.getItem(DEMO_KEY));}catch{}if(!demoState||!Array.isArray(demoState.history)||!Array.isArray(demoState.observations))demoState=demoSeed('risk');} $('demoScenario').value=demoState.kind;renderDemo();}else{document.querySelectorAll('.gs-tab-panel').forEach(el=>el.classList.remove('demo-hidden'));activateTab('demo');} }
$('demoToggle').addEventListener('click',()=>setDemoMode(true));
$('demoExit').addEventListener('click',()=>setDemoMode(false));
$('demoLoad').addEventListener('click',()=>{if(demoState&&demoState.decisions.length&&!confirm('Replace current demo scenario and its changes?'))return;demoState=demoSeed($('demoScenario').value);saveDemo();diagnostic('demo.scenario.loaded',{scenario:demoState.kind,ticketCount:demoState.work.length,observations:demoState.observations.length});renderDemo();notify('Synthetic demo scenario loaded.');});
$('demoReset').addEventListener('click',()=>{if(!confirm('Reset demo scenario to its original state? Production data is unaffected.'))return;demoState=demoSeed(demoState.kind);saveDemo();diagnostic('demo.scenario.reset',{scenario:demoState.kind});renderDemo();notify('Demo reset.');});
$('demoAddDecision').addEventListener('click',()=>{const v=$('demoDecision').value.trim();if(!v)return;demoState.decisions.push(v);$('demoDecision').value='';saveDemo();renderDemo();});


// Microsoft 365 identity is independent of the Azure DevOps identity.
function m365Identity(){
 try{const u=sdk?.getUser?.();const c=sdk?.getWebContext?.();const name=u?.displayName||u?.name||c?.user?.name||'Not available';
 $('m365AdoIdentity').textContent='Azure DevOps user: '+name+' (not necessarily the Microsoft 365 calendar owner).';}
 catch(e){$('m365AdoIdentity').textContent='Azure DevOps identity unavailable: '+String(e.message||e);}
}
const M365_CLIENT_ID='9b4b5cd6-4fb7-4e27-8424-e00abfc7a08e';
// Identity display is refreshed after SDK initialization in init().


// MSAL v4.25.1, official Microsoft browser distribution, loaded on demand as a local UMD script.
// Identity is distinct from Azure DevOps. Calendar discovery is read-only; no events are created.
const M365_SCOPES=['User.Read','Calendars.ReadWrite'];
let m365Client=null,m365Account=null,m365AuthKind='';
function m365ShowAccount(){
 const el=$('m365Status');
 el.textContent=m365Account?`Microsoft 365: Connected as ${m365Account.username||m365Account.name||'account'} (${m365AuthKind}). No Outlook events have been created.`:'Microsoft 365: Not connected. No Graph authorization has been requested.';
 $('m365Disconnect').disabled=!m365Account;renderOutlookPlanningReadiness();
}
async function m365GetClient(){
 if(m365Client)return m365Client;
 // Load the optional Microsoft authentication library only when Connect is selected.
 // Never block the Azure DevOps host readiness handshake on MSAL evaluation.
 if(!window.msal){
  // The bundled MSAL distribution is UMD, not an ES module. Load it as a
  // classic script so it can register window.msal in the Azure DevOps iframe.
  try{
   await new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=new URL('./vendor/msal-browser.min.js',import.meta.url).href;
    script.async=true;
    script.onload=()=>window.msal?resolve():reject(Error('MSAL script loaded but did not register window.msal.'));
    script.onerror=()=>reject(Error('The MSAL script could not be loaded from the extension package.'));
    document.head.appendChild(script);
   });
  }catch(error){throw Error('Microsoft authentication library could not initialize: '+String(error.message||error));}
 }
 const msal=window.msal;
 if(!msal)throw Error('Microsoft authentication library loaded without exposing its API.');
 const cfg={auth:{clientId:M365_CLIENT_ID,authority:'https://login.microsoftonline.com/organizations',redirectUri:'https://dev.azure.com/_public/_MsalPopup'},cache:{cacheLocation:'localStorage'}};
 let instance;
 try{
  await sdk.enableNestedAppAuth();
  instance=await msal.createNestablePublicClientApplication(cfg);
  m365AuthKind='NAA';
 }catch(naaError){
  diagnostic('m365.naa.unavailable',{message:String(naaError.message||naaError)},'warn');
  instance=await msal.createStandardPublicClientApplication(cfg);
  m365AuthKind='MSAL popup fallback';
 }
 m365Client=instance;
 return instance;
}
// Restore an existing MSAL account without opening a login prompt. This runs only
// after Azure DevOps has acknowledged hub readiness, and never blocks startup.
async function m365RestoreSession(){
 if(m365Account)return;
 try{
  const client=await m365GetClient();
  const accounts=await Promise.resolve(client.getAllAccounts?.()||[]);
  if(!accounts.length){m365ShowAccount();return;}
  const active=client.getActiveAccount?.();
  const account=active&&accounts.some(a=>a.homeAccountId===active.homeAccountId)?active:accounts[0];
  // Validate the cached session silently. Never display a connected status on
  // the strength of a stale account record alone.
  await client.acquireTokenSilent({account,scopes:['User.Read']});
  m365Account=account;m365CalendarsVerified=false;
  m365RestoreCalendarCache();
  client.setActiveAccount?.(account);
  m365ShowAccount();void peopleLookupRestore();m365RenderCalendars('Microsoft 365 session restored. Refreshing Outlook calendars…');
  // The MSAL account and the Graph calendar list have separate lifecycles.
  // Restore the calendar list after silent account validation, without a popup.
  void m365RefreshCalendars({silent:true});
  diagnostic('m365.session.restored',{account:account.username||'account'});
 }catch(e){
  // Silent renewal can require interaction, or the browser may have cleared its
  // session cache. Neither condition should break the ADO hub.
  peopleLookupEnabled=false;++peopleLookupSerial;peopleLookupSetUI();m365Account=null;
  m365ShowAccount();m365RenderCalendars('Microsoft 365 session could not be restored silently. Select Connect Microsoft 365 to sign in again.');
  diagnostic('m365.session.restore_unavailable',{message:String(e.message||e)},'warn');
 }
}
async function m365Connect(){
 const btn=$('m365Connect');btn.disabled=true;btn.textContent='Connecting…';
 try{
  const client=await m365GetClient();
  // Always let the user choose an account on an explicit Connect action.
  const response=await client.loginPopup({scopes:M365_SCOPES,prompt:'select_account'});
  if(!response?.account)throw Error('Microsoft sign-in did not return an account.');
  m365Account=response.account;m365CalendarsVerified=false;m365RestoreCalendarCache();client.setActiveAccount?.(m365Account);
  m365ShowAccount();void peopleLookupRestore();m365RenderCalendars();notify('Microsoft 365 connected as '+(m365Account.username||m365Account.name)+'.');
 }catch(e){
  const message=String(e.message||e);diagnostic('m365.signin.failed',{message},'warn');
  $('m365Status').textContent='Microsoft 365 connection unsuccessful: '+message;
  notify('Microsoft 365 sign-in unsuccessful. See Configuration for details.',true);
 }finally{btn.disabled=false;btn.textContent='Connect Microsoft 365';}
}
async function m365Disconnect(){
 if(!m365Account)return;
 const btn=$('m365Disconnect');btn.disabled=true;
 try{
  // Clear the application account and its cached tokens; avoid signing the user out of Microsoft 365 globally.
  await m365Client.clearCache({account:m365Account});
  peopleLookupEnabled=false;++peopleLookupSerial;peopleLookupSetUI('Recipient suggestions unavailable while disconnected.');m365Account=null;m365Calendars=[];m365ShowAccount();m365RenderCalendars();notify('Global Sprints Microsoft 365 connection cleared.');
 }catch(e){$('m365Status').textContent='Disconnect failed: '+String(e.message||e);notify('Disconnect failed. See Configuration.',true);}
 finally{btn.disabled=!m365Account;}
}
// Calendar selection belongs to the connected user, not the organization-wide sprint registry.
// Never store access tokens or write Outlook events during calendar discovery.
let m365Calendars=[],m365CalendarsVerified=false;
const M365_CALENDAR_PREF='pnpc-gs-calendar-selection-v1';
const M365_CALENDAR_CACHE='pnpc-gs-calendar-list-v1';
function m365RestoreCalendarCache(){
 if(!m365Account)return;
 try{const raw=localStorage.getItem(M365_CALENDAR_CACHE+':'+m365CalendarPreferenceKey());const data=JSON.parse(raw||'null');
  if(data&&Array.isArray(data.calendars)&&data.calendars.every(x=>typeof x.id==='string'&&typeof x.name==='string'))m365Calendars=data.calendars;
 }catch(e){diagnostic('m365.calendar_cache_unavailable',{message:String(e.message||e)},'warn');}
}
function m365SaveCalendarCache(){
 try{localStorage.setItem(M365_CALENDAR_CACHE+':'+m365CalendarPreferenceKey(),JSON.stringify({calendars:m365Calendars,at:new Date().toISOString()}));}catch(e){diagnostic('m365.calendar_cache_write_failed',{message:String(e.message||e)},'warn');}
}

function m365CalendarPreferenceKey(){
 if(!m365Account)return '';
 const org=String(context?.account?.name||context?.collection?.name||location.hostname||'ado');
 const account=String(m365Account.homeAccountId||m365Account.username||'').toLowerCase();
 return M365_CALENDAR_PREF+':'+org+':'+account;
}
function m365ReadCalendarPreference(){
 try{return localStorage.getItem(m365CalendarPreferenceKey())||'';}catch{return '';}
}
function m365RenderCalendars(message=''){
 const picker=$('m365CalendarPicker'),refresh=$('m365RefreshCalendars'),save=$('m365SaveCalendar'),status=$('m365CalendarStatus');
 if(!picker||!refresh||!save||!status)return;
 picker.replaceChildren(new Option('Select an Outlook calendar',''));
 for(const cal of m365Calendars)picker.add(new Option(cal.name+(cal.isDefaultCalendar?' (default)':'')+(cal.canEdit===false?' (read-only)':''),cal.id));
 const pref=m365ReadCalendarPreference();
 picker.value=m365Calendars.some(c=>c.id===pref)?pref:'';
 const connected=!!m365Account;
 picker.disabled=!connected||!m365Calendars.length;
 refresh.disabled=!connected;
 save.disabled=!connected||!m365Calendars.length;
 status.textContent=message||(connected?(m365Calendars.length?`${m365Calendars.length} calendar(s) available. ${picker.value?'A calendar is selected.':'Choose a calendar and save your preference.'} No events have been created.`:'Select Refresh calendars to discover calendars for this account.'):'Connect Microsoft 365 to discover Outlook calendars.');renderOutlookPlanningReadiness();
}
async function m365GraphToken({silent=false}={}){
 if(!m365Client||!m365Account)throw Error('Connect Microsoft 365 first.');
 const request={account:m365Account,scopes:['Calendars.ReadWrite']};
 try{return (await m365Client.acquireTokenSilent(request)).accessToken;}
 catch(e){
  // A Graph consent or interaction-required response must be handled by MSAL, not hidden.
  if(!/interaction_required|consent_required|login_required|no_tokens_found|token_refresh_required/i.test(String(e.errorCode||'')+' '+String(e.message||e)))throw e;
  if(silent)throw Error('Calendar authorization needs renewed interaction. Select Refresh calendars to continue.');
  return (await m365Client.acquireTokenPopup(request)).accessToken;
 }
}
async function m365RefreshCalendars({silent=false}={}){
 const btn=$('m365RefreshCalendars');btn.disabled=true;btn.textContent='Loading calendars…';
 $('m365CalendarStatus').textContent='Requesting your calendars from Microsoft Graph…';
 try{
  const accountAtStart=m365Account;
  const token=await m365GraphToken({silent});
  let url='https://graph.microsoft.com/v1.0/me/calendars?$select=id,name,isDefaultCalendar,canEdit&$top=100';
  const calendars=[];
  for(let page=0;url&&page<10;page++){
   const response=await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
   if(!response.ok)throw serviceHttpError('Microsoft Graph',response.status);
   const body=await response.json();
   if(!Array.isArray(body.value))throw Error('Microsoft Graph returned an unexpected calendar response.');
   calendars.push(...body.value.filter(c=>typeof c.id==='string'&&typeof c.name==='string'));
   const next=body['@odata.nextLink'];
   if(next&&!next.startsWith('https://graph.microsoft.com/'))throw Error('Unexpected Microsoft Graph pagination URL.');
   url=next||'';
  }
  if(m365Account!==accountAtStart)return; // Ignore a response after account change or disconnect.
  m365Calendars=calendars;m365CalendarsVerified=true;m365SaveCalendarCache();
  m365RenderCalendars(`${calendars.length} Outlook calendar(s) retrieved. ${m365ReadCalendarPreference()?'Saved preference restored when available.':'Choose a calendar and save your preference.'} No events have been created.`);
  if(!silent)notify(`${calendars.length} Outlook calendar(s) retrieved.`);
 }catch(e){m365RenderCalendars('Calendar discovery failed: '+String(e.message||e));diagnostic('m365.calendars.failed',{message:String(e.message||e)},'warn');if(!silent)notify('Unable to retrieve Outlook calendars. See Configuration.',true);}
 finally{btn.disabled=!m365Account;btn.textContent='Refresh calendars';}
}
function m365SaveCalendar(){
 const id=$('m365CalendarPicker').value;
 if(!m365Account||!m365Calendars.some(c=>c.id===id)){notify('Choose a calendar from the retrieved list.',true);return;}
 try{localStorage.setItem(m365CalendarPreferenceKey(),id);renderOutlookPlanningReadiness();m365RenderCalendars('Default calendar preference saved for this Microsoft 365 account in this browser. No Outlook events have been created.');notify('Outlook calendar preference saved.');}
 catch(e){notify('Unable to save calendar preference: '+String(e.message||e),true);}
}
$('m365RefreshCalendars')?.addEventListener('click',()=>void m365RefreshCalendars());
$('m365SaveCalendar')?.addEventListener('click',m365SaveCalendar);
$('m365CalendarPicker')?.addEventListener('change',()=>{$('m365CalendarStatus').textContent='Selection changed. Save calendar to retain this preference.';});

$('m365Connect').addEventListener('click',()=>void m365Connect());
$('m365Disconnect').addEventListener('click',()=>void m365Disconnect());
m365ShowAccount();
m365RenderCalendars();

for(const [id,op] of [['licenseRoomCheck','entitlement'],['licenseRoomTrial','trial'],['licenseRoomActivate','activate']]){
 if($(id))$(id).addEventListener('click',()=>void checkRoom(op));
}


/* BEGIN generated v1.0.71 runtime */
/* v1.0.53: shared, process-neutral package hierarchy and Board-order rules. */
const GS53=(()=>{
 const numeric=(a,b)=>Number(a.id)-Number(b.id);
 const creation=(a,b)=>{const rawA=Date.parse(a.createdDate||''),rawB=Date.parse(b.createdDate||'');const av=Number.isFinite(rawA)?rawA:Infinity,bv=Number.isFinite(rawB)?rawB:Infinity;return av-bv||numeric(a,b);};
 const feature=(w,types=[])=>!!w&&["feature",...types.map(x=>String(x).trim().toLowerCase())].includes(String(w.type||'').trim().toLowerCase());
 function tree(items,sortMode='id'){
  const byId=new Map(items.map(w=>[Number(w.id),w]));const children=new Map(),roots=[];
  for(const item of items){let pid=Number(item.parentId);if(!pid||pid===Number(item.id)||!byId.has(pid)){roots.push(item);continue;}
   let ancestor=byId.get(pid),seen=new Set([Number(item.id)]),valid=true;
   while(ancestor){if(seen.has(Number(ancestor.id))){valid=false;break;}seen.add(Number(ancestor.id));ancestor=byId.get(Number(ancestor.parentId));}
   if(!valid){roots.push(item);continue;}
   if(!children.has(pid))children.set(pid,[]);children.get(pid).push(item);
  }
  const comparator=sortMode==='created'?creation:numeric;
  roots.sort(comparator);for(const group of children.values())group.sort(comparator);
  return {roots,children};
 }
 function sortLane(items,mode,manualIds=[]){
  const result=[...items];if(mode==='created')return result.sort(creation);if(mode!=='manual')return result.sort(numeric);
  const ranks=new Map(manualIds.map((id,index)=>[Number(id),index]));return result.sort((a,b)=>{
   const ar=ranks.has(Number(a.id))?ranks.get(Number(a.id)):Infinity,br=ranks.has(Number(b.id))?ranks.get(Number(b.id)):Infinity;
   return ar-br||numeric(a,b);
  });
 }
 function place(ids,movingId,anchorId,before){const out=[...new Set(ids.map(Number))].filter(x=>x!==Number(movingId));let index=out.indexOf(Number(anchorId));if(index<0)index=out.length;else if(!before)index++;out.splice(index,0,Number(movingId));return out;}
 return Object.freeze({feature,tree,sortLane,place});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=GS53;

// v1.0.40 features share the existing Azure DevOps module scope.
// This file is inserted into the application module by build.py, before init().
let gs40BulkCancelBusy=false;
const gs40PackageLimit=150;

async function gs40EnrichBrowseParents(found,sequence){
 // Source WIQL is a recency window, not a complete hierarchy. Recover just
 // missing ancestor context so the search tree has real User Story/PBI parents.
 const byId=new Map(found.map(w=>[Number(w.id),w]));
 let frontier=found.filter(w=>w.parentId&&!byId.has(Number(w.parentId)));let recovered=0;
 const permitted=new Set(projects.filter(p=>workspaceProjectIds().includes(p.id)).map(p=>p.name));
 for(let depth=0;depth<3&&frontier.length&&recovered<50;depth++){
  const ids=[...new Set(frontier.map(w=>Number(w.parentId)).filter(id=>id&&!byId.has(id)))].slice(0,50-recovered);
  if(!ids.length)break;
  const next=[];
  for(let offset=0;offset<ids.length;offset+=6){
   const batch=ids.slice(offset,offset+6);
   const records=await Promise.allSettled(batch.map(id=>api(`/_apis/wit/workitems/${id}?$expand=Relations&api-version=7.1`)));
   if(sequence!==browserSequence)return found;
   for(const r of records){if(r.status!=='fulfilled')continue;
    gs66RecordHierarchy(r.value,true);const item=normalizeItem(r.value);if(!permitted.has(item.project)||byId.has(Number(item.id)))continue;
    item.parentId=GS40Core.relationIds(r.value,'System.LinkTypes.Hierarchy-Reverse')[0]||null;
    item.contextOnly=true;byId.set(Number(item.id),item);next.push(item);recovered++;
   }
  }
  frontier=next.filter(w=>w.parentId&&!byId.has(Number(w.parentId)));
 }
 return [...byId.values()];
}
async function gs40FetchPackage(rootId){
 const resolved=new Map(),visited=new Set(),stack=[{id:Number(rootId),parentId:null,depth:0}];
 const allowedProjects=new Set(projects.filter(p=>workspaceProjectIds().includes(p.id)).map(p=>p.name));
 let excluded=0;
 while(stack.length){
  if(resolved.size>=gs40PackageLimit)throw Error('Work package exceeds 150 work items. Narrow the selection before adding it.');
  const node=stack.shift();if(visited.has(node.id))continue;visited.add(node.id);
  const source=await api(`/_apis/wit/workitems/${node.id}?$expand=Relations&api-version=7.1`);
  gs66RecordHierarchy(source,true);const item=normalizeItem(source);item.parentId=node.parentId??GS40Core.relationIds(source,'System.LinkTypes.Hierarchy-Reverse')[0]??null;
  if(!allowedProjects.has(item.project)){excluded++;continue;}
  resolved.set(item.id,item);
  const childIds=GS40Core.relationIds(source,'System.LinkTypes.Hierarchy-Forward');if(node.depth>=12&&childIds.length)throw Error('Work package exceeds the safe hierarchy depth. Narrow the selection.');
  for(const childId of childIds){
   if(!visited.has(childId))stack.push({id:childId,parentId:item.id,depth:node.depth+1});
  }
 }
 return {items:[...resolved.values()],excluded};
}
// Work packages must be previewed before any membership changes. See gs41-runtime.js.
async function gs40AddWorkPackage(id){return gs41OpenPackagePreview(id);}
function gs40AppendCardChildren(card,item){
 const sprint=currentSprint();if(!sprint)return;
 const members=new Set((sprint.itemIds||[]).map(Number));
 const children=assignedItems.filter(w=>Number(w.parentId)===Number(item.id)&&members.has(Number(w.id)));
 if(children.length){
  const detail=document.createElement('details');detail.className='gs40-child-summary gs41-child-work';detail.open=true;
  const heading=document.createElement('summary');heading.textContent=`Work package · ${children.length} direct child item(s)`;
  detail.append(heading);
  for(const kid of children){
   const line=document.createElement('div');line.className='gs41-child-line';
   if(gs54IsTask(kid)){const check=document.createElement('input');check.type='checkbox';check.className='gs56-task-check';check.checked=gs56TaskChecked(kid.id);check.setAttribute('aria-label',`Mark Task #${kid.id} complete in sprint checklist only (no Azure DevOps change)`);check.title='Sprint checklist only · does not change Azure DevOps';check.onchange=async()=>{check.disabled=true;const ok=await gs56ToggleTaskCheck(kid.id,check.checked);if(!ok){check.checked=!check.checked;check.disabled=false;}};line.append(check);}
   const button=document.createElement('button');button.type='button';button.className='secondary';button.textContent=`↳ #${kid.id} ${kid.title}`;
   button.onclick=()=>void openBoardItemDetail(kid);
   const state=document.createElement('small');state.textContent=`${kid.type} · ${kid.state} · ${kid.assignee||'Unassigned'}`;
   line.append(button,state);detail.append(line);
  }
  const footer=document.createElement('small');footer.className='muted';footer.textContent='Checklist is sprint-only; ADO updates happen when the Story/PBI moves across workflow columns.';detail.append(footer);
  card.append(detail);
 }else if(item.parentId){
  const parent=assignedItems.find(w=>Number(w.id)===Number(item.parentId))||ancestorItems.find(w=>Number(w.id)===Number(item.parentId));
  const context=document.createElement('small');context.className='gs41-parent-context';
  context.textContent=parent?`↳ Child of #${parent.id} · ${parent.title}`:`↳ Child of #${item.parentId}`;
  card.append(context);
 }
}
function gs40RenderReportDrilldown(host,work){
 const section=reportNode('section','gs-report-block');section.append(reportNode('h3','','Work packages · hierarchy and estimates'));
 section.append(reportNode('p','muted','Parent commitment estimates count once. Child task remaining work is shown independently where available. Select any item to inspect its Azure DevOps record.'));
 const rows=GS40Core.commitmentRows(work),points=rows.reduce((n,w)=>n+w.commitmentEffort,0),taskHours=work.filter(GS40Core.isTask).reduce((n,w)=>n+(Number(w.remainingWork)||0),0);
 section.append(reportNode('p','gs-health-note',`${points} committed points / effort · ${work.filter(GS40Core.isTask).length} task(s) · ${taskHours} remaining task-hours (where reported)`));
 const sprint=currentSprint(),shared=(sprint?.itemIds||[]).filter(id=>(registry?.sprints||[]).some(other=>other.id!==sprint.id&&other.workspaceId===sprint.workspaceId&&(other.itemIds||[]).some(otherId=>Number(otherId)===Number(id)))&&[...items,...assignedItems].some(w=>Number(w.id)===Number(id)&&GS40Core.isContext(w)&&GS40Core.metric(w)>0));
 if(shared.length)section.append(reportNode('p','gs-health-note',`${shared.length} shared Feature-level estimate(s) are excluded from this sprint's live total until effort is allocated to sprint-specific work items. This avoids counting a multi-sprint Feature repeatedly.`));
 const search=document.createElement('input');search.className='gs40-report-filter';search.type='search';search.placeholder='Filter by work item or project';search.setAttribute('aria-label','Filter work package drilldown');
 section.append(search);const list=reportNode('div','gs40-package-list');section.append(list);
 const render=()=>{list.replaceChildren();const q=search.value.trim().toLowerCase();const byId=new Map(work.map(w=>[Number(w.id),w]));
  const roots=work.filter(w=>!byId.has(Number(w.parentId)));
  for(const parent of roots){const family=GS40Core.packageGraph(work,parent.id);if(q&&!family.some(w=>`${w.id} ${w.title} ${w.project}`.toLowerCase().includes(q)))continue;
   const node=document.createElement('details');node.className='gs40-report-group';node.open=!!q||roots.length<5;
   const summary=document.createElement('summary');const weight=GS40Core.commitmentRows(family).reduce((n,w)=>n+w.commitmentEffort,0);
   summary.textContent=`#${parent.id} · ${parent.title} · ${weight} commitment points · ${family.length} work item(s)`;node.append(summary);
   for(const item of family){const line=reportNode('div','row');line.style.paddingLeft=(item.id===parent.id?0:20)+'px';
    const action=document.createElement('button');action.className='secondary';action.textContent='#'+item.id+' · '+item.title;
    action.onclick=()=>openBoardItemDetail(item);
    line.append(action,reportNode('small','muted',`${item.type} · ${item.state} · ${item.assignee}`));node.append(line);
   }list.append(node);
  }
  if(!list.children.length)list.append(reportNode('p','muted','No work packages match the filter.'));
 };search.addEventListener('input',render);render();host.append(section);
}
function gs40ScheduleCandidates(sc){return GS43Schedules.currentCandidates(GS40Core.cancellationCandidates([sc]),{meetingSchedules:[sc]},gs43Today());}
async function gs40CancelMeetingTargets(candidates,workspaceId){
 let cancelled=0;const failures=[];
 for(const candidate of candidates){const workspace=registry.workspaces.find(x=>x.id===workspaceId);
  const record=workspace?.meetingSchedules?.find(x=>x.id===candidate.scheduleId)?.meetings?.find(x=>x.id===candidate.meetingId);
  if(!record) {failures.push('#'+candidate.meetingId+' missing');break;}
  if(['finished','cancelled'].includes(GS43Schedules.outcome(record,gs43Today())))continue;
  if(candidate.state==='unresolved'){failures.push((record.title||record.type||candidate.meetingId)+' needs Outlook reconciliation');break;}
  if(candidate.state==='booked'){
   const success=await outlookCancelCeremony(candidate.meetingId,candidate.scheduleId,{bulk:true});
   if(!success){failures.push((record.title||record.type||candidate.meetingId)+' could not be confirmed cancelled');break;}
   cancelled++;
  }else if(candidate.state==='internal'){
   const ok=await persist(r=>{const target=outlookTarget(r,candidate.meetingId,candidate.scheduleId,workspaceId,currentSprint()?.id);
    if(!target||target.outlook?.state)throw Error('Meeting changed during cancellation');target.status='Cancelled';target.updatedAt=new Date().toISOString();
   },false);
   if(!ok){failures.push('Could not save internal cancellation for '+candidate.meetingId);break;}cancelled++;
  }
 }
 return {cancelled,failures};
}
async function gs40ClearSchedule(scheduleId,{confirmed=false}={}){
 if(gs40BulkCancelBusy)return notify('A bulk meeting operation is already running.',true);
 const w=activeScheduleWorkspace(),sc=w?.meetingSchedules?.find(x=>x.id===scheduleId);
 if(!sc)return notify('Schedule not found.',true);
 if(sc.lifecycle!=='Committed')return notify('Clear All Meetings is available for committed schedules only.',true);
 const targets=gs40ScheduleCandidates(sc);
 if(!targets.length)return notify('No active meeting records remain in this committed schedule.');
 if(!confirmed&&!confirm(`Clear ALL ${targets.length} remaining meeting(s) from "${sc.name}"? This cancels organizer-owned Outlook events and notifies attendees. The schedule and cancellation history are retained. This cannot be undone.`))return;
 gs40BulkCancelBusy=true;
 try{
  const result=await gs40CancelMeetingTargets(targets,w.id);
  if(result.failures.length)return notify(`${result.cancelled} meeting(s) cancelled; stopped with ${result.failures.length} unresolved: ${result.failures.join('; ')}. Reconcile before retrying.`,true);
  diagnostic('m365.bulk_schedule_cancelled',{scheduleId,count:result.cancelled});
  notify(`${result.cancelled} meeting(s) cancelled, including Outlook invitations. The committed schedule remains in history.`);
 }finally{gs40BulkCancelBusy=false;renderWorkspaceSchedules();renderCeremonies();}
}
async function gs40ClearSprintMeetings(){
 if(gs40BulkCancelBusy)return notify('A bulk meeting cancellation is already running.',true);
 const sprint=currentSprint(),workspace=activeScheduleWorkspace();
 if(!sprint||!workspace)return notify('Select a sprint and workspace first.',true);
 const included=[];const unsafe=[];
 for(const sc of workspace.meetingSchedules||[]){if(sc.lifecycle!=='Committed')continue;
  for(const meeting of sc.meetings||[]){
   const scoped=meeting.sprintId===sprint.id||(!meeting.sprintId&&meeting.date>=sprint.start&&meeting.date<=sprint.end);
   if(!scoped||['finished','cancelled'].includes(GS43Schedules.outcome(meeting,gs43Today())))continue;
   const end=meeting.repeatEnd||meeting.recurrenceEnd||'';
   if(end&&sprint.end&&end>sprint.end){unsafe.push(meeting.title||meeting.type||meeting.id);continue;}
   if(meeting.outlook?.state==='cancelled'||meeting.status==='Cancelled'||meeting.status==='Completed')continue;
   included.push({scheduleId:sc.id,meetingId:meeting.id,state:meeting.outlook?.state==='booked'?'booked':meeting.outlook?.state?'unresolved':'internal'});
  }
 }
 // Older sprint-native ceremonies can be cancelled individually. Bulk operations
 // must not guess the origin or identity of a saved Outlook meeting.
 const native=(sprint.ceremonies||[]).filter(m=>m.outlook?.state&&m.outlook?.state!=='cancelled');
 if(unsafe.length||native.length)return notify(`Sprint cancellation needs manual reconciliation: ${unsafe.length} series span beyond the sprint end, ${native.length} legacy sprint bookings. Use the existing per-event cancellation or the explicit schedule-wide action. Nothing was cancelled.`,true);
 if(!included.length)return notify('No active committed meetings belong to this sprint.');
 if(!confirm(`Cancel ${included.length} committed meeting(s) belonging to "${sprint.name}"? Outlook will notify attendees. Other sprints and workspace schedules will not be cleared.`))return;
 gs40BulkCancelBusy=true;
 try{const result=await gs40CancelMeetingTargets(included,workspace.id);
  if(result.failures.length)notify(`Cancelled ${result.cancelled}; ${result.failures.length} unresolved: ${result.failures.join('; ')}. Reconcile and retry.`,true);
  else notify(`${result.cancelled} meeting(s) cancelled for ${sprint.name}. Other sprint meetings were preserved.`);
 }finally{gs40BulkCancelBusy=false;renderWorkspaceSchedules();renderCeremonies();}
}
async function gs40CloseWorkspace(){
 const w=activeWorkspace();if(!w)return notify('Select a workspace.',true);
 // Even the original default workspace can close; replacement workspace is created atomically below.
 if(gs40BulkCancelBusy)return notify('Another bulk meeting cancellation is running.',true);
 const schedules=w.meetingSchedules||[];
 const targets=GS43Schedules.currentCandidates(GS40Core.cancellationCandidates(schedules),w,gs43Today());
 const legacy=registry.sprints.filter(sp=>sp.workspaceId===w.id).flatMap(sp=>(sp.ceremonies||[]).filter(m=>!['finished','cancelled'].includes(GS43Schedules.outcome(m,gs43Today()))&&(m.outlook?.state==='booked'||['pending','cancel-pending','sync-pending'].includes(m.outlook?.state))).map(m=>({sp,m})));
 if(!confirm(`Close out "${w.name}"? ${targets.length} workspace meeting record(s) and ${legacy.length} legacy sprint booking(s) must be cancelled or reconciled first. Future Outlook invitations will be cancelled, attendees notified, and the workspace archived. All sprint history stays intact; restoration requires new planning.`))return;
 if(legacy.length)return notify('Closeout is blocked by legacy sprint ceremony bookings. Cancel or reconcile these individually before closing the workspace. No workspace data was changed.',true);
 gs40BulkCancelBusy=true;
 try{
  const result=await gs40CancelMeetingTargets(targets,w.id);
  if(result.failures.length)return notify(`Closeout stopped after ${result.cancelled} cancellation(s). Resolve: ${result.failures.join('; ')}. Workspace remains active.`,true);
  const fresh=registry.workspaces.find(x=>x.id===w.id);
  const unresolved=GS43Schedules.currentCandidates(GS40Core.cancellationCandidates(fresh.meetingSchedules||[]),fresh,gs43Today()).filter(x=>x.state!=='internal');
  if(unresolved.length)return notify('Closeout blocked: some Outlook cancellations have not been confirmed.',true);
  const closedAt=new Date().toISOString();
  const replacementId=w.id===DEFAULT_WORKSPACE_ID?crypto.randomUUID():DEFAULT_WORKSPACE_ID;
  const ok=await persist(r=>{const ws=r.workspaces.find(x=>x.id===w.id);if(!ws||ws.archived)throw Error('Workspace was changed elsewhere.');
   const pending=GS43Schedules.currentCandidates(GS40Core.cancellationCandidates(ws.meetingSchedules||[]),ws,gs43Today()).filter(x=>x.state!=='internal');
   if(pending.length)throw Error('Unresolved Outlook meetings prevent closeout.');
   for(const sp of r.sprints||[])if(sp.workspaceId===w.id)for(const meeting of sp.ceremonies||[]){
    if(['finished','cancelled'].includes(GS43Schedules.outcome(meeting,gs43Today())))continue;
    if(meeting.outlook?.state&&meeting.outlook.state!=='cancelled')throw Error('Legacy sprint Outlook booking remains unresolved.');
    if(meeting.status!=='Completed')meeting.status='Cancelled';
   }
   for(const sc of ws.meetingSchedules||[])if(sc.lifecycle==='Committed'){
    sc.lifecycle='Retired';sc.retiredAt=closedAt;sc.retirementReason='Workspace closeout';
   }
   ws.archived=true;ws.closedOutAt=closedAt;ws.archivedAt=closedAt;ws.planningRequired=true;
   ws.closedSprintIds=(r.sprints||[]).filter(sp=>sp.workspaceId===w.id).map(sp=>sp.id);
   if(w.id===DEFAULT_WORKSPACE_ID)r.workspaces.push({id:replacementId,name:'New Workspace',description:'New planning cycle after default workspace closeout',projectIds:[...ws.projectIds],createdAt:closedAt,planningRequired:true});
  },false);
  if(ok){activeWorkspaceId=replacementId;renderWorkspacePicker();syncWorkspaceProjects();renderSprintPicker('');clearWorkspaceViews();rememberContext();
   notify('Workspace closed and archived. Historical records are preserved; restoring requires a new planning cycle.');
  }
 }catch(error){notify('Workspace closeout failed: '+String(error.message||error),true);}
 finally{gs40BulkCancelBusy=false;renderWorkspaceSchedules();}
}
function gs42CloseoutFeedback(message='',error=false){
 const node=$('gs42CloseoutFeedback');if(!node)return;
 node.textContent=message;node.classList.toggle('error',!!error);
}
function gs40ReadRetro(){const sprint=currentSprint(),retro=sprint?.retrospective;
 const status=$('gs40RetroStatus');if(!status)return;
 gs42CloseoutFeedback();
 for(const [id,key] of [['gs40RetroWell','wentWell'],['gs40RetroImprove','improve'],['gs40RetroLessons','lessons']])$(id).value=retro?.[key]||'';
 $('gs40RetroActions').value=(retro?.actions||[]).map(x=>[x.title,x.owner,x.due].join(' | ')).join('\n');
 const finalized=!!retro?.finalizedAt;
 for(const id of ['gs40RetroWell','gs40RetroImprove','gs40RetroLessons','gs40RetroActions'])$(id).disabled=!sprint||finalized;
 $('gs40RetroSave').disabled=!sprint||finalized;$('gs40RetroFinalize').disabled=!sprint||finalized;
 $('gs40RetroReopen').classList.toggle('hidden',!finalized);
 status.textContent=!sprint?'Select a sprint':finalized?'Finalized '+new Date(retro.finalizedAt).toLocaleDateString():'Draft · '+sprint.name;
 $('gs40RetroHistory').textContent=(sprint?.retrospectiveHistory||[]).length+' finalized historical version(s) retained.';
}
async function gs40SaveRetro(finalize){const sprint=currentSprint();if(!sprint)return gs42CloseoutFeedback('Select a sprint.',true);
 if(sprint.retrospective?.finalizedAt)return gs42CloseoutFeedback('These notes are finalized. Reopen them to create a tracked revision.',true);
 if(finalize&&!confirm('Finalize these Sprint Closeout Notes? This preserves an immutable history version and locks editing until reopened.'))return;
 const rows=$('gs40RetroActions').value.split(/\n/).filter(x=>x.trim()).map(x=>{const bits=x.split('|');return {title:(bits[0]||'').trim(),owner:(bits[1]||'').trim(),due:(bits[2]||'').trim()};});
 if(rows.some(x=>x.due&&!/^\d{4}-\d{2}-\d{2}$/.test(x.due)))return gs42CloseoutFeedback('Use YYYY-MM-DD for action due dates.',true);
 const clean=GS40Core.validateRetrospective({wentWell:$('gs40RetroWell').value,improve:$('gs40RetroImprove').value,lessons:$('gs40RetroLessons').value,actions:rows});
 gs42CloseoutFeedback('Saving closeout notes…');
 const now=new Date().toISOString();const ok=await persist(r=>{const sp=r.sprints.find(x=>x.id===sprint.id);if(!sp)throw Error('Sprint was removed.');
  const updated={...clean,updatedAt:now,finalizedAt:finalize?now:null};sp.retrospective=updated;
  if(finalize){sp.retrospectiveHistory||=[];sp.retrospectiveHistory.push(JSON.parse(JSON.stringify(updated)));}
 },false,false,gs42CloseoutFeedback);
 if(ok){gs40ReadRetro();gs42CloseoutFeedback(finalize?'Closeout notes finalized and saved to sprint history.':'Closeout notes draft saved.');}
}
async function gs40ReopenRetro(){const sp=currentSprint();if(!sp?.retrospective?.finalizedAt)return;
 if(!confirm('Reopen these Sprint Closeout Notes for a tracked revision? Earlier finalized history will remain unchanged.'))return;
 const ok=await persist(r=>{const record=r.sprints.find(x=>x.id===sp.id);record.retrospective={...record.retrospective,finalizedAt:null,updatedAt:new Date().toISOString()};},false,false,gs42CloseoutFeedback);
 if(ok){gs40ReadRetro();gs42CloseoutFeedback('Closeout notes reopened. Earlier finalized versions are preserved.');}
}
$('gs40RetroSave')?.addEventListener('click',()=>void gs40SaveRetro(false));
$('gs40RetroFinalize')?.addEventListener('click',()=>void gs40SaveRetro(true));
$('gs40RetroReopen')?.addEventListener('click',()=>void gs40ReopenRetro());
$('sprintPicker')?.addEventListener('change',()=>queueMicrotask(gs40ReadRetro));
$('workspacePicker')?.addEventListener('change',()=>queueMicrotask(gs40ReadRetro));
// Scheduling already changes sprint context programmatically; refresh the panel on focus.
// Sprint change and startup restore render this panel; do not overwrite in-progress drafts on focus.

$('gs40ClearSprintMeetings')?.addEventListener('click',()=>void gs40ClearSprintMeetings());

/* v1.0.41: explicit work-package preview, consent and atomic membership update.
   This module runs in the original app's Azure DevOps module scope. */
let gs41PreviewBusy=false;
function gs41IsFeature(item){return typeof gs53IsFeature==='function'?gs53IsFeature(item):/^feature$/i.test(String(item?.type||''));}
function gs41FeatureEnabled(){return typeof activeWorkspace==='function'&&activeWorkspace()?.allowFeatureCards===true;}
function gs41SelectionPlan(pack,sprint){
 const root=pack.items[0];
 const existing=new Set((sprint.itemIds||[]).map(Number));
 const owners=new Map();
 for(const sp of registry.sprints||[]){
  if(sp.id===sprint.id||['Closed','Completed'].includes(sp.status))continue;
  for(const id of sp.itemIds||[])if(!owners.has(Number(id)))owners.set(Number(id),sp.name||'another sprint');
 }
 return pack.items.map((item,index)=>{
  const already=existing.has(Number(item.id));
  const otherSprint=owners.get(Number(item.id))||'';
  // Cross-sprint membership is permitted; only duplicate membership in THIS sprint is prevented.
  const conflict=otherSprint;
  const otherIteration=index>0&&!!root.iterationPath&&!!item.iterationPath&&root.iterationPath!==item.iterationPath;
  const depth=(()=>{let level=0,node=item,seen=new Set();const byId=new Map(pack.items.map(w=>[Number(w.id),w]));
   while(Number(node.id)!==Number(root.id)&&node.parentId&&byId.has(Number(node.parentId))&&!seen.has(Number(node.id))){seen.add(Number(node.id));node=byId.get(Number(node.parentId));level++;if(level>12)break;}
   return level;
  })();
  const feature=gs41IsFeature(item),epic=/^epic$/i.test(String(item.type||''));
  const selectable=!already&&!epic&&(!feature||gs41FeatureEnabled());
  // Feature is always an explicit opt-in Board card, never package default.
  return {item,depth,already,conflict,otherIteration,selectable,selected:selectable&&!feature&&!otherIteration,feature};
 });
}
async function gs41CommitWorkPackage(pack,selectedIds,sprintId){
 const sprint=registry.sprints.find(sp=>sp.id===sprintId);
 if(!sprint||currentSprint()?.id!==sprintId)throw Error('The active sprint changed; reopen the work package.');
 const selected=new Set([...selectedIds].map(Number));
 const plan=gs41SelectionPlan(pack,sprint);
 for(const id of selected){const row=plan.find(x=>Number(x.item.id)===id);
  if(!row||(!row.selectable&&!row.already))throw Error('A selected work item is no longer eligible for this sprint. Refresh the preview.');
 }
 const ids=[...selected].filter(id=>!(sprint.itemIds||[]).some(current=>Number(current)===id));
 if(!ids.length)return 0;
 if(ids.some(id=>plan.some(row=>Number(row.item.id)===id&&row.feature))&&!gs41FeatureEnabled())throw Error('Feature cards are disabled in workspace Board Settings.');
 const ok=await persist(r=>{
  const target=r.sprints.find(sp=>sp.id===sprintId);
  if(!target)throw Error('Sprint no longer exists.');
  // A work item may be included in multiple sprints/workspaces. This does not change native ADO iterations.
  const permitted=new Set(projects.filter(p=>workspaceProjectIds().includes(p.id)).map(p=>p.name));
  for(const id of ids)if(!permitted.has(plan.find(x=>Number(x.item.id)===id)?.item.project))throw Error('Selected item is outside the workspace project scope.');
  target.itemIds=[...new Set([...(target.itemIds||[]).map(Number),...ids])];
 },false);
 if(!ok)throw Error('Sprint membership could not be saved; please retry.');
 const multiSprintCount=ids.filter(id=>(registry.sprints||[]).some(sp=>sp.id!==sprintId&&(sp.itemIds||[]).some(x=>Number(x)===id))).length;
 diagnostic('sprint.membership.package_added',{count:ids.length,otherSprintCount:multiSprintCount,operation:'save'});
 for(const item of pack.items){
  const index=browserItems.findIndex(x=>Number(x.id)===Number(item.id));
  if(index<0)browserItems.push(item);else browserItems[index]=item;
  browserSelection.delete(item.id);
 }
 await loadAssignedItems();
 renderBrowser();renderBacklog();renderSuggestions();renderBoard();updateBulkToolbar();
 return ids.length;
}
async function gs41OpenPackagePreview(rootId){
 const sprint=currentSprint();
 if(!sprint||gs41PreviewBusy||bulkBusy)return notify('Select a sprint before previewing work packages.',true);
 if(!(await guardSprint()))return;
 gs41PreviewBusy=true;let opened=false,dialogNode=null;
 try{
  const pack=await gs40FetchPackage(rootId);
  if(!pack.items.length)return notify('No accessible work items found for this package.',true);
  if(pack.items.length===1&&!pack.excluded){notify('No nested work package found. Queue this work item directly.');return;}
  const plan=gs41SelectionPlan(pack,sprint);
  const dialog=document.createElement('dialog');dialogNode=dialog;dialog.className='gs41-package-dialog';
  dialog.setAttribute('aria-label','Review work package');
  const head=document.createElement('h2');head.textContent=`#${plan[0].item.id} · ${plan[0].item.title}`;
  const intro=document.createElement('p');intro.className='muted';intro.textContent=`${plan.length} linked work item(s) found from Azure DevOps. Review the hierarchy and choose exactly what to add to ${sprint.name}. Existing work-item states, parent links and native iterations will not be changed.`;
  const summary=document.createElement('p');summary.className='gs41-package-status';summary.setAttribute('role','status');
  const list=document.createElement('div');list.className='gs41-package-tree';
  const choices=[];const nodeRows=new Map();
  for(const row of plan){
   const line=document.createElement('label');line.className='gs41-package-entry';
   const check=document.createElement('input');check.type='checkbox';check.checked=row.selected;check.disabled=!row.selectable;
   check.addEventListener('click',e=>e.stopPropagation());
   const content=document.createElement('span');content.className='gs41-package-description';
   const name=document.createElement('strong');name.textContent=`#${row.item.id} · ${row.item.title}`;
   const meta=document.createElement('small');meta.textContent=`${row.item.type} · ${row.item.state} · ${row.item.assignee||'Unassigned'}`;
   content.append(name,meta);
   if(row.feature){const note=document.createElement('small');note.className='gs41-package-note';note.textContent=row.selectable?'Feature card · select explicitly to include':'Structural Feature · Board cards disabled in Configuration';content.append(note);}
   if(row.already){const status=document.createElement('small');status.textContent='Already on this sprint';status.className='gs41-package-warning';content.append(status);}
   if(row.conflict){const note=document.createElement('small');note.textContent=`Also in ${row.conflict} · inclusion in this sprint is allowed`;note.className='gs41-package-note';content.append(note);}
   if(row.otherIteration){const note=document.createElement('small');note.className='gs41-package-warning';note.textContent=`Other native iteration (${row.item.iterationPath}); unchecked by default. Select explicitly to include without changing ADO iteration.`;content.append(note);}
   line.append(check,content);choices.push({row,check});nodeRows.set(Number(row.item.id),line);
  }
  const sorter=document.createElement('select');sorter.setAttribute('aria-label','Sort siblings within work package');sorter.append(new Option('Work Item ID (ascending)','id'),new Option('Creation Date (ascending)','created'));
  const sortLabel=document.createElement('label');sortLabel.className='gs41-package-sort';sortLabel.textContent='Preview sort';sortLabel.append(sorter);
  const draw=()=>{
   list.replaceChildren(sortLabel);
   const tree=GS53.tree(pack.items,sorter.value);const seen=new Set();
   const append=(container,item)=>{
    if(seen.has(Number(item.id)))return;seen.add(Number(item.id));
    const children=tree.children.get(Number(item.id))||[],line=nodeRows.get(Number(item.id));
    const node=document.createElement('div');node.className='gs53-package-node';
    if(children.length){const detail=document.createElement('details');detail.open=true;
     const heading=document.createElement('summary');heading.append(line);detail.append(heading);
     const branch=document.createElement('div');branch.className='gs53-package-children';for(const child of children)append(branch,child);
     detail.append(branch);node.append(detail);
    }else node.append(line);
    container.append(node);
   };
   for(const item of tree.roots)append(list,item);
   for(const item of pack.items)if(!seen.has(Number(item.id)))append(list,item);
   if(plan[0].feature&&!plan.some(row=>!row.feature&&!/^epic$/i.test(row.item.type||'')&&row.selectable)){const warning=document.createElement('p');warning.className='gs41-package-warning';warning.textContent='This Feature has no eligible descendant work items to add. The Feature itself is not imported unless Feature cards are enabled and explicitly selected.';list.append(warning);}
  };
  sorter.addEventListener('change',draw);draw();
  if(pack.excluded){const excluded=document.createElement('p');excluded.className='gs41-package-warning';excluded.textContent=`${pack.excluded} linked item(s) belong to projects outside this workspace and cannot be added.`;list.append(excluded);}
  const footer=document.createElement('div');footer.className='gs41-package-footer';
  const cancel=document.createElement('button');cancel.type='button';cancel.className='secondary';cancel.textContent='Cancel';
  const add=document.createElement('button');add.type='button';add.className='primary';
  const update=()=>{const selected=choices.filter(x=>x.check.checked&&!x.check.disabled);const other=selected.filter(x=>x.row.otherIteration);
   summary.textContent=`${selected.length} item(s) selected${other.length?' · '+other.length+' from a different native iteration (explicitly included)':''}`;
   add.textContent=`Add ${selected.length} selected item(s) to Board`;add.disabled=!selected.length;
  };
  for(const choice of choices)choice.check.addEventListener('change',update);update();
  const close=()=>{dialog.close();dialog.remove();};cancel.onclick=close;
  dialog.addEventListener('close',()=>{dialog.remove();gs41PreviewBusy=false;});
  add.onclick=async()=>{
   add.disabled=true;cancel.disabled=true;
   try{const ids=choices.filter(x=>x.check.checked&&!x.check.disabled).map(x=>Number(x.row.item.id));
    const n=await gs41CommitWorkPackage(pack,ids,sprint.id);
    close();notify(n?`Added ${n} item(s) to ${sprint.name}. Parent-child relationships are visible in Board hierarchy and on each work-package card.`:'All selected work items are already on this sprint.');
   }catch(error){summary.textContent='Could not save package: '+String(error.message||error);summary.classList.add('gs41-package-warning');cancel.disabled=false;update();}
  };
  footer.append(cancel,add);dialog.append(head,intro,summary,list,footer);document.body.append(dialog);
  dialog.showModal();opened=true;
 }catch(error){dialogNode?.remove();notify('Could not preview work package: '+String(error.message||error),true);}
 finally{if(!opened)gs41PreviewBusy=false;}
}

/* v1.0.43 read-only lifecycle and sprint-ceremony coverage.
   This deliberately does not call Microsoft Graph or mutate the registry. */
const GS43Schedules = (()=>{
 const day = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value+'T00:00:00Z')) && new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value ? value : '';
 const unresolved = new Set(['pending','sync-pending','cancel-pending']);
 const unresolvedStates=unresolved;
 const hasSeries = m => !!m.repeat && m.repeat!=='none';
 function endDay(m){
  const begin=day(m?.date);
  if(!begin)return '';
  if(!hasSeries(m))return begin;
  // Outlook series may continue beyond the first meeting. Never assume its
  // source sprint or schedule end closes the actual recurring invitation.
  const last=day(m.repeatEnd||m.recurrenceEnd);
  return last && last>=begin ? last : '';
 }
 function outcome(m,today){
  const o=m?.outlook?.state||'',end=endDay(m),start=day(m?.date);
  if(!start||!end)return 'review';
  if(unresolved.has(o)||o&&!['booked','cancelled'].includes(o))return 'review';
  if((m.status==='Cancelled'&&o==='booked')||(o==='cancelled'&&m.status!=='Cancelled'&&m.status!=='Completed'))return 'review';
  if(o==='booked'&&(!m.outlook?.eventId||!m.outlook?.calendarId))return 'review';
  if(end>=today)return o==='cancelled'||m.status==='Cancelled'&&!o ? 'cancelled':'active';
  if(o==='booked'||o==='cancelled'||m.status==='Completed'||m.status==='Cancelled')return 'finished';
  return 'stale'; // Past draft without evidence it ever happened.
 }
 function view(sc,today){
  const meetings=Array.isArray(sc?.meetings)?sc.meetings:[];
  const states=meetings.map(m=>outcome(m,today));
  const booked=meetings.filter(m=>m.outlook?.state==='booked').length;
  const uncertainty=states.filter(x=>x==='review').length;
  const finished=meetings.length>0&&states.every(x=>x==='finished'||x==='cancelled');
  const lifecycle=sc?.lifecycle||'Draft';
  if(lifecycle==='Retired'){
   if(uncertainty||states.includes('active'))return {label:'Retired · needs Outlook review',history:false,finished:false,booked,uncertainty,attention:true};
   return {label:'Retired',history:true,finished:false,booked,uncertainty:0,attention:false};
  }
  if(finished)return {label:states.every(x=>x==='cancelled')?'Cancelled':'Completed',history:true,finished:true,booked,uncertainty:0,attention:false};
  if(uncertainty)return {label:'Needs Outlook review',history:false,finished:false,booked,uncertainty,attention:true};
  if(lifecycle==='Draft'&&booked)return {label:'Draft · Outlook-booked (commit to manage)',history:false,finished:false,booked,uncertainty:0,attention:true};
  if(states.includes('stale')&&states.every(x=>x==='stale'||x==='cancelled'))return {label:'Past unbooked draft',history:false,finished:false,booked,uncertainty:0,attention:true};
  return {label:lifecycle,history:false,finished:false,booked,uncertainty:0,attention:false};
 }
 function inSprint(meeting,sprint){
  if(!meeting||!sprint||!day(sprint.start)||!day(sprint.end))return false;
  const first=day(meeting.date),last=endDay(meeting);
  if(!first||!last||first>sprint.end||last<sprint.start)return false;
  if(!hasSeries(meeting))return !meeting.sprintId||meeting.sprintId===sprint.id;
  // A recurring Outlook series can outlive the sprint that created it, but
  // coverage requires at least ONE actual non-excluded occurrence. A broad
  // date-range intersection alone would count a cancelled/excluded series.
  const since=Math.max(Date.parse(first+'T00:00:00Z'),Date.parse(sprint.start+'T00:00:00Z'));
  const until=Math.min(Date.parse(last+'T00:00:00Z'),Date.parse(sprint.end+'T00:00:00Z'));
  const excluded=new Set(meeting.excludedDates||[]),period=Math.max(1,Number(meeting.repeatInterval)||2)*7;
  const days=(meeting.repeatDays||[]).map(x=>String(x).toLowerCase());
  for(let ms=since,n=0;ms<=until&&n<740;ms+=86400000,n++){
   const d=new Date(ms),iso=d.toISOString().slice(0,10);
   if(excluded.has(iso))continue;
   if(meeting.repeat==='weekly'){
    const names=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
    if((days.length?days:[names[new Date(first+'T00:00:00Z').getUTCDay()]]).includes(names[d.getUTCDay()]))return true;
   }else if(meeting.repeat==='sprint'){
    if(Math.round((ms-Date.parse(first+'T00:00:00Z'))/86400000)%period===0)return true;
   }else return true;
  }
  return false;
 }
 function planning(sprint,workspace,today){
  const legacy=(sprint?.ceremonies||[]).filter(m=>m.status!=='Cancelled'&&m.outlook?.state!=='cancelled'&&(m.sprintId===undefined||m.sprintId===sprint.id));
  const matching=[];
  for(const sc of workspace?.meetingSchedules||[]){
   if(sc.lifecycle==='Retired')continue;
   for(const m of sc.meetings||[]){
    if(m.status==='Cancelled'||m.outlook?.state==='cancelled'||!inSprint(m,sprint))continue;
    matching.push({scheduleId:sc.id,meeting:m,lifecycle:sc.lifecycle||'Draft',view:view(sc,today)});
   }
  }
  if(!matching.length&&!legacy.length)return {done:false,label:'',scheduleId:null,history:false,count:0,through:'',unresolved:0};
  const anyBooked=[...matching.map(x=>x.meeting),...legacy].some(m=>m.outlook?.state==='booked'&&m.outlook?.eventId&&m.outlook?.calendarId);
  const anyCommitted=matching.some(x=>x.lifecycle==='Committed');
  const schedule=matching.find(x=>x.lifecycle==='Committed'&&x.meeting.outlook?.state==='booked')||matching.find(x=>x.lifecycle==='Committed')||matching[0]||null;
  const unresolved=matching.filter(x=>unresolvedStates.has(x.meeting.outlook?.state)||x.view.uncertainty).length;
  const dates=matching.map(x=>endDay(x.meeting)).filter(Boolean);
  return {done:true,label:anyBooked?'Booked in Outlook':anyCommitted?'Committed':'Planned',scheduleId:schedule?.scheduleId||null,history:!!schedule?.view.history,count:matching.length+legacy.length,through:dates.length?dates.sort().at(-1):'',unresolved};
 }
 function currentCandidates(candidates,workspace,today){
  const byId=new Map((workspace?.meetingSchedules||[]).map(sc=>[sc.id,sc]));
  return (candidates||[]).filter(c=>{const meeting=byId.get(c.scheduleId)?.meetings?.find(m=>m.id===c.meetingId);return !meeting||!['finished','cancelled'].includes(outcome(meeting,today));});
 }
 return {validDay:day,endDay,outcome,view,inSprint,planning,currentCandidates};
})();

/* v1.0.44: stale ADO iframe recovery. No SDK calls or reloads while writes are unresolved. */
const GS44Session=(()=>{
 const IDLE_MS=5*60*1000, DRAFT_KEY='pnpc-gs-recovery-draft-v1', RELOAD_KEY='pnpc-gs-last-automatic-reload-v1';
 let inactiveAt=0,lastInteraction=Date.now(),writeCount=0,cardProvider=null,reloading=false,pending=false,deferredScheduled=false,renewalInFlight=null;
 const diagnosticSafe=(kind,details)=>{try{diagnostic(kind,details,'warn');}catch{}};
 const session=()=>{try{return window.sessionStorage||sessionStorage;}catch{return null;}};
 function readDraft(){try{const raw=session()?.getItem(DRAFT_KEY);if(!raw)return null;const data=JSON.parse(raw);if(!data||Date.now()-data.at>30*60*1000){session()?.removeItem(DRAFT_KEY);return null;}return data;}catch{return null;}}
 function setCardProvider(provider){cardProvider=typeof provider==='function'?provider:null;}
 function restoreCard(id,project){const d=readDraft();if(!d||Number(d.id)!==Number(id)||String(d.project)!==String(project))return null;try{session()?.removeItem(DRAFT_KEY);}catch{}return d;}
 function hasRecoveredDraft(){return !!readDraft();}
 function notice(message){
  if(typeof document==='undefined')return;
  let node=document.getElementById('gs44-session-warning');
  if(!node){node=document.createElement('div');node.id='gs44-session-warning';node.setAttribute('role','alert');node.className='gs44-session-warning';
   const text=document.createElement('span');text.id='gs44-session-warning-text';
   const button=document.createElement('button');button.type='button';button.textContent='Reload Global Sprints';button.addEventListener('click',()=>reload('manual'));node.append(text,button);document.body.append(node);}
  const target=document.getElementById('gs44-session-warning-text');if(target)target.textContent=message;
 }
 function reload(reason){
  if(reloading)return;
  if(writeCount>0||typeof busy!=='undefined'&&busy||typeof outlookBookingBusy!=='undefined'&&outlookBookingBusy||typeof bulkOutlookBooking!=='undefined'&&bulkOutlookBooking){
   pending=true;notice('Your Azure DevOps session needs refreshing. Current writes or Outlook operations must finish first; no operation will be repeated automatically.');
   if(!deferredScheduled){deferredScheduled=true;setTimeout(()=>{deferredScheduled=false;if(pending)reload('deferred');},1000);}return;}
  const store=session();let last=0;
  try{last=Number(store?.getItem(RELOAD_KEY)||0);}catch{}
  if(reason!=='manual'&&Date.now()-last<45000){notice('Azure DevOps still needs authorization after a recent reload. Reopen the extension or reload once the host session is restored.');return;}
  if(cardProvider){try{const draft=cardProvider();if(draft?.dirty&&draft.id){if(!store)throw Error('Session storage unavailable');store.setItem(DRAFT_KEY,JSON.stringify({...draft,at:Date.now()}));if(!readDraft())throw Error('Session storage did not retain card draft');diagnosticSafe('session.card_draft_preserved',{itemId:Number(draft.id)});}}catch(e){pending=true;notice('Unable to preserve unsaved card edits. Copy them before reloading Global Sprints.');diagnosticSafe('session.draft_capture_failed',{reason:String(e?.name||'storage')});return;}}
  try{store?.setItem(RELOAD_KEY,String(Date.now()));}catch{}
  reloading=true;diagnosticSafe('session.reload',{reason,hadUnsavedDraft:hasRecoveredDraft()});
  try{window.location.reload();}catch(e){reloading=false;pending=true;notice('Automatic session refresh was blocked. Reload the extension manually after saving your work.');diagnosticSafe('session.reload_blocked',{reason:String(e?.name||'reload')});}
 }
 // Shared renewal prevents bursts of simultaneous reads from racing to reset SDK credentials.
 // Callers confirm actual API success; renewal alone never asserts an authenticated session.
 function renewAccessToken(client){
  if(renewalInFlight)return renewalInFlight;
  diagnosticSafe('session.token_renewal_started',{});
  let timer;renewalInFlight=Promise.race([Promise.resolve().then(()=>client.getAccessToken()),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Azure DevOps token request timed out. Reload the host page.')),15000);})]).then(value=>{
   if(!value)throw Error('Host did not return a refreshed access token');
   diagnosticSafe('session.token_renewal_ready',{});return value;
  }).catch(error=>{diagnosticSafe('session.token_renewal_failed',{reason:String(error?.name||'token')});throw error;}).finally(()=>{clearTimeout(timer);renewalInFlight=null;});
  return renewalInFlight;
 }
 function markAuthenticationFailure(status){pending=true;diagnosticSafe('session.authentication_stale',{status});setTimeout(()=>reload('authentication'),120);}
 function resume(reason){
  const since=inactiveAt?Date.now()-inactiveAt:0;inactiveAt=0;
  if(!token||!registry)return;
  if(pending){diagnosticSafe('session.resume_stale',{});reload(reason);return;}
  if(since>=IDLE_MS){diagnosticSafe('session.resume_stale',{});if(typeof GS46Board!=='undefined')void GS46Board.refresh({automatic:true});else reload(reason);}
 }
 function start(){
  window.addEventListener('blur',()=>{inactiveAt=Date.now();});
  window.addEventListener('focus',()=>resume('focus'));
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')inactiveAt=Date.now();else resume('visibility');});
  window.addEventListener('pageshow',event=>{if(event.persisted)reload('page-cache');});
  document.addEventListener('pointerdown',()=>{const previous=lastInteraction;lastInteraction=Date.now();if(!inactiveAt&&Date.now()-previous>=IDLE_MS&&token&&registry){if(pending)reload('inactive-tab');else if(typeof GS46Board!=='undefined')void GS46Board.refresh({automatic:true});else reload('inactive-tab');}},{capture:true,passive:true});
  if(hasRecoveredDraft())diagnosticSafe('session.recovered_draft_available',{});
 }
 function beginWrite(){writeCount++;}
 function endWrite(){writeCount=Math.max(0,writeCount-1);if(pending&&writeCount===0)setTimeout(()=>reload('deferred'),0);}
 function resumeDeferred(){if(pending&&writeCount===0)setTimeout(()=>reload('deferred'),0);}
 return {start,setCardProvider,restoreCard,hasRecoveredDraft,markAuthenticationFailure,renewAccessToken,beginWrite,endWrite,resumeDeferred,reload};
})();
GS44Session.start();

/* v1.0.45 — selected @mentions remain resolved while the user continues typing.
 * Pure composer helpers; Azure DevOps identity resolution stays in app-main.js.
 */
const GS45Mentions=(()=>{
 const mentionId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 const boundary=ch=>!ch||/[\s.,!?;:()[\]{}]/.test(ch);
 const allowedPrefix=ch=>!ch||/[\s([{'"\u201c]/.test(ch);
 function selectedAt(text,at,selected){
  for(const [token,identity] of selected){
   if(!identity||!mentionId.test(String(identity.id||'')))continue;
   if(text.startsWith(token,at)&&boundary(text[at+token.length]))return token;
  }
  return null;
 }
 function active(text,caret,selected){
  const value=String(text||''),left=value.slice(0,Math.max(0,Math.min(value.length,Number(caret)||0)));
  const match=left.match(/(?:^|[\s([{'"\u201c])@([^@\n]{0,60})$/);
  if(!match)return null;
  const start=left.length-match[0].length+(match[0].startsWith('@')?0:1);
  // Once the full @Name has been selected, any following words are comment
  // content, not another query for '@Name and then the rest of the sentence'.
  if(selectedAt(value,start,selected))return null;
  return {name:match[1],start,end:left.length};
 }
 function select(text,match,identity){
  const value=String(text||'');
  if(!match||!identity||!mentionId.test(String(identity.id||'')))throw Error('Select a verified Azure DevOps user.');
  const name=String(identity.name||'').trim();if(!name)throw Error('Selected user has no display name.');
  const token='@'+name,prefix=value.slice(0,match.start),suffix=value.slice(match.end);
  // Insert a word boundary so subsequent words can never extend the search term.
  const spacer=/^\s/.test(suffix)?'':' ';
  return {value:prefix+token+spacer+suffix,caret:(prefix+token+spacer).length,token};
 }
 function selectedTokens(text,selected){
  const value=String(text||'');return [...selected.keys()].filter(token=>{
   let at=value.indexOf(token);
   while(at>=0){if(allowedPrefix(value[at-1])&&selectedAt(value,at,selected)===token)return true;at=value.indexOf(token,at+1);}
   return false;
  });
 }
 function prune(text,selected){
  const existing=new Set(selectedTokens(text,selected));
  for(const token of selected.keys())if(!existing.has(token))selected.delete(token);
  return [...existing];
 }
 function serialize(text,selected,escapeHtml){
  const value=String(text||''),esc=escapeHtml||((v)=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'));
  const names=[...selected.keys()].sort((a,b)=>b.length-a.length);
  let html='',i=0;const unresolved=[];
  while(i<value.length){
   if(value[i]==='@'&&allowedPrefix(value[i-1])){
    const token=names.find(key=>value.startsWith(key,i)&&boundary(value[i+key.length])&&mentionId.test(String(selected.get(key)?.id||'')));
    if(token){
     const identity=selected.get(token);
     html+=`<a href="#" data-vss-mention="version:2.0,${identity.id}">${esc(token)}</a>`;
     i+=token.length;continue;
    }
    if(/[a-z]/i.test(value[i+1]||'')){
     const unresolvedName=(value.slice(i).match(/^@[a-z][\w.'-]*/i)||[])[0];
     if(unresolvedName)unresolved.push(unresolvedName);
    }
   }
   html+=value[i]==='\n'?'<br>':esc(value[i]);i++;
  }
  return {html:'<div>'+html+'</div>',unresolved:[...new Set(unresolved)]};
 }
 return {active,select,selectedTokens,prune,serialize};
})();

/* v1.0.46: non-disruptive Board synchronisation, local and on-demand.
 * No socket, no implicit ADO writes, no full-frame reload for ordinary staleness.
 * Authentication expiry is still handled by GS44Session's guarded reload path.
 */
const GS46Board=(()=>{
 let inFlight=null,queued=false,lastRefresh=0;
 const button=()=>document.getElementById('gs46BoardRefresh');
 const label=()=>document.getElementById('gs46BoardFreshness');
 const status=(message,error=false)=>{const node=label();if(node){node.textContent=message;node.classList.toggle('error',error);}};
 function isEditing(){
  const openDialogs=[...document.querySelectorAll('dialog[open], [role="dialog"]:not(.hidden)')];
  if(openDialogs.some(d=>d.id==='gs-board-item-dialog'||d.classList.contains('gs41-package-dialog')||d.id==='laneDialog'))return true;
  const current=document.activeElement;
  return !!(current&&current.closest?.('#gs-board-item-dialog, .gs41-package-dialog, #laneDialog'));
 }
 function unsafe(){return !!(busy||typeof bulkBusy!=='undefined'&&bulkBusy||typeof switchingSprint!=='undefined'&&switchingSprint||typeof timelineBusy!=='undefined'&&timelineBusy||typeof outlookBookingBusy!=='undefined'&&outlookBookingBusy||typeof gs40BulkCancelBusy!=='undefined'&&gs40BulkCancelBusy||sprintDirty()||projectsDirty()||isEditing());}
 async function refresh({automatic=false}={}){
  if(!token||!registry||!currentSprint())return;
  if(automatic&&document.hidden)return;
  if(inFlight)return inFlight;
  if(unsafe()){
   queued=true;status('Updates paused while editing or saving');
   diagnostic('board.refresh.deferred',{operation:'refresh',deferred:true});return {status:'deferred'};
  }
  // Resist focus/visibility events arriving almost simultaneously.
  if(automatic&&Date.now()-lastRefresh<30000)return {status:'recent'};
  const sprintId=currentSprint()?.id;
  inFlight=(async()=>{
   const action=button();if(action)action.disabled=true;
   status(automatic?'Checking for updates…':'Refreshing Board…');
   try{
    const selectedBefore=currentSprint();
    const before=[...(selectedBefore?.itemIds||[])].map(Number).sort((a,b)=>a-b).join(',');
    // Registry-only changes (for example another PM accepting a Done card)
    // must redraw even when ADO work-item revisions are unchanged.
    const presentationOf=sp=>JSON.stringify({boardExcludedIds:sp?.boardExcludedIds||[],doneDisplayIds:sp?.doneDisplayIds||{},itemLanes:sp?.itemLanes||{},blockedItems:sp?.blockedItems||{},customLanes:sp?.customLanes||[],laneMappings:sp?.laneMappings||{}});
    const presentationBefore=presentationOf(selectedBefore);
    await refreshSharedRegistryForExecution();
    if(!registry.sprints.some(x=>x.id===sprintId)||currentSprint()?.id!==sprintId){
     status('Sprint changed; select it again',true);return {status:'changed'};
    }
    if(unsafe()){
     queued=true;status('Update ready after editing');return {status:'deferred'};
    }
    const after=[...(currentSprint()?.itemIds||[])].map(Number).sort((a,b)=>a-b).join(',');
    const presentationChanged=presentationBefore!==presentationOf(currentSprint());
    let result;
    if(before!==after){
     // Reload only work item data, not the iframe. Do not change native ADO iterations.
     result=await loadAssignedItems();
     if(result?.status==='failed')throw result.error||Error('Unable to refresh assigned work items');
     renderBoard();renderSprintHealth();
    }else{
     result=await refreshTrackedWorkItemsQuietly();
     if(result?.status==='failed')throw result.error||Error('Work item refresh failed');
     if(presentationChanged&&!result?.changed){
      // ADO did not change but GS sprint-owned validation/lane data did.
      renderBoard();renderSprintHealth();
     }
    }
    lastRefresh=Date.now();queued=false;
    status('Updated '+new Date(lastRefresh).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}));
    diagnostic('board.refresh.success',{operation:'refresh',changed:before!==after||presentationChanged||!!result?.changed,loaded:assignedItems.length});
    return {status:'complete',membershipChanged:before!==after};
   }catch(error){
    status('Update failed · try Refresh Board',true);
    diagnostic('board.refresh.failed',{operation:'refresh',status:Number(error?.status)||0,errorCode:'refresh_failed'},'warn');
    return {status:'failed'};
   }finally{if(action)action.disabled=false;inFlight=null;}
  })();
  return inFlight;
 }
 function start(){
  button()?.addEventListener('click',()=>void refresh());
  // Queued updates are intentionally not applied while a dialog is open.
  document.addEventListener('close',()=>{if(queued)queueMicrotask(()=>{if(!unsafe())void refresh();});},true);
  // Some dialogs remove themselves without emitting `close` to the document.
  document.addEventListener('click',()=>{if(queued)setTimeout(()=>{if(!unsafe())void refresh();},100);},true);
 }
 return {start,refresh,isEditing};
})();
GS46Board.start();

/* v1.0.66: bounded, immutable content-addressed registry partitions.
 * The legacy registry ID is the sole atomic publication point (ETag CAS).
 * The independent guard and append-only journal survive a damaged root.
 */
var GS66Storage=(()=>{
 const PARTS='global-sprints-v2-partitions',CONTROL='global-sprints-v2-control',JOURNAL='global-sprints-v2-journal',GUARD='cutover';
 const CAP=5244928,LIMIT=512*1024,TARGET=384*1024,WARN=.8,encoder=new TextEncoder(),FENCE={requiresGlobalSprintsSchema:2};
 const bytes=v=>encoder.encode(JSON.stringify(v)).length;
 const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
 const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(canonical(v))))).map(x=>x.toString(16).padStart(2,'0')).join('');
 const equal=(a,b)=>canonical(a)===canonical(b);
 const logical=v=>{const copy=JSON.parse(JSON.stringify(v));delete copy.__etag;return copy;};
 // The host SDK proxies service errors. Azure DevOps may expose TF1590005
 // with a non-404 status (or as a string), so HTTP status alone is insufficient.
 const status=e=>Number(e?.status||e?.statusCode||e?.response?.status||0)||0;
 const errorText=e=>[typeof e==='string'?e:'',e?.message,e?.typeKey,e?.typeName,e?.errorCode,e?.serverError?.message,e?.serverError?.typeKey,e?.response?.data?.message,e?.response?.data?.typeKey].filter(Boolean).join(' ');
 const denied=e=>[401,403,203].includes(status(e))||/TF400813|unauthori[sz]ed|not authorized|access denied|forbidden/i.test(errorText(e));
 const missing=e=>!denied(e)&&(/\bTF1590005\b|DocumentNotFoundException/i.test(errorText(e))||status(e)===404||(!status(e)&&/\b404\b|not found|does not exist/i.test(errorText(e))));
 const conflict=e=>!denied(e)&&([409,412].includes(status(e))||(!status(e)&&/\betag\b|\b409\b|\b412\b|already exists/i.test(errorText(e))));
 // Full SHA-256, encoded as 43 base64url characters (not a truncated digest).
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
 function compact(hex){let out='',acc=0,bits=0;for(let i=0;i<hex.length;i+=2){acc=(acc<<8)|parseInt(hex.slice(i,i+2),16);bits+=8;while(bits>=6){bits-=6;out+=alphabet[(acc>>>bits)&63];}}if(bits)out+=alphabet[(acc<<(6-bits))&63];return out;}
 const compactRef=(id,prefix)=>typeof id==='string'&&new RegExp('^'+prefix+'-[A-Za-z0-9_-]{43}$').test(id);
 const reference=id=>compactRef(id,'n')||(typeof id==='string'&&/^p-[a-f0-9]{64}$/.test(id));
 const proposalRef=id=>compactRef(id,'j')||(typeof id==='string'&&/^proposal-[a-f0-9]{64}$/.test(id));
 const receiptRef=id=>compactRef(id,'r')||(typeof id==='string'&&/^commit-[a-f0-9]{64}$/.test(id));
 const envelope=(id,body)=>({id,format:'json-v1',payload:canonical(body)});
 function unpack(doc){if(doc?.format!=='json-v1'||typeof doc.payload!=='string')throw Error('Invalid immutable JSON envelope.');const body=JSON.parse(doc.payload);if(canonical(body)!==doc.payload)throw Error('Immutable JSON envelope is not canonical.');return body;}
 const journalBody=d=>d.format==='json-v1'?{id:d.id,...unpack(d)}:logical(d);
 const stats={schema:2,architecture:'immutable-content-addressed-partitions',wireFormat:'json-v1',documentIdFormat:'sha256-base64url',migration:'not_read',capacityBytes:CAP,partitionLimitBytes:LIMIT,warningThreshold:WARN,reads:0,writes:0,readFailures:0,writeFailures:0,failures:0,conflicts:0,verified:0,activeDocuments:0,activeBytes:0,largestBytes:0,largestDocuments:[],categories:{},nestedCategories:{},historyCounts:{},generation:0,legacyBytes:null,legacyUtilization:null,activePartitionUtilization:0,inventory:null};
 function event(kind,details={},severity='info'){try{diagnostic('storage.'+kind,details,severity);}catch{}}
 function assertEtag(doc){if(doc?.__etag===undefined||doc.__etag===null||doc.__etag===-1||doc.__etag==='-1'||doc.__etag==='')throw Error('Shared storage returned no usable ETag; no registry changes published.');}
 function checkSize(doc){if(bytes(doc)>LIMIT){event('capacity_exceeded',{count:bytes(doc)},'error');throw Error('Storage partition exceeds its safe size limit; no registry pointer published. Contact support.');}}
 function wrap(manager){
  // Cache only within this manager/organization; immutable IDs are never reused across scopes.
  const cache=new Map();
  const remember=(id,doc)=>{cache.set(id,doc);if(cache.size>4096)cache.delete(cache.keys().next().value);};
  async function read(c,id,allowMissing=false){try{const d=await manager.getDocument(c,id);stats.reads++;return d;}catch(e){if(allowMissing&&missing(e)){stats.expectedMissingReads=(stats.expectedMissingReads||0)+1;if(/TF1590005/i.test(errorText(e)))stats.azureMissingDocumentReads=(stats.azureMissingDocumentReads||0)+1;return null;}stats.readFailures++;event('document_read_failed',{collection:c,phase:allowMissing?'lookup':'required',status:status(e),documentMissing:missing(e)},'error');throw e;}}
  // Only retry read-back after a successful create or a competing create.
  // Never retry a mutation or treat a missing active partition as an empty registry.
  async function readCreated(c,id){for(const delay of [0,100,300,900]){if(delay)await new Promise(resolve=>setTimeout(resolve,delay));const doc=await read(c,id,true);if(doc)return doc;}event('created_document_not_visible',{collection:c},'error');throw Error('New storage document not visible after creation. Migration paused; refresh to resume safely.');}
  async function create(c,d){checkSize(d);if(typeof d.id!=='string'||d.id.length>50)throw Error('Storage document identifier exceeds 50 characters.');try{const out=await manager.createDocument(c,d);stats.writes++;return out;}catch(e){if(conflict(e))stats.conflicts++;else stats.writeFailures++;throw e;}}
  async function updateRoot(d){checkSize(d);assertEtag(d);try{const out=await manager.updateDocument(COLLECTION,d);stats.writes++;return out;}catch(e){if(conflict(e))stats.conflicts++;else stats.writeFailures++;throw e;}}
  async function list(c){try{const docs=await manager.getDocuments(c);stats.reads++;if(!Array.isArray(docs))throw Error('Unexpected extension storage collection response.');return docs;}catch(e){if(missing(e))return [];stats.readFailures++;throw e;}}
  async function immutable(c,d){let existing=await read(c,d.id,true);if(!existing){try{await create(c,d);}catch(e){if(!conflict(e))throw e;}existing=await readCreated(c,d.id);}if(!equal(logical(existing),d)){event('immutable_verification_failed',{collection:c,format:d.format||'legacy',expectedBytes:bytes(d),actualBytes:bytes(existing),idMatches:existing.id===d.id,payloadMatches:existing.payload===d.payload},'error');throw Error('Immutable storage document verification failed ('+c+', '+(d.format||'legacy')+').');}checkSize(existing);return existing;}
  async function node(body){const id='n-'+compact(await hash(body)),doc=envelope(id,body);checkSize(doc);if(!cache.has(id)){const stored=await immutable(PARTS,doc);remember(id,stored);}return id;}
  async function join(ids,kind){if(ids.length<=128)return node({t:kind,ids});const pages=[];for(let i=0;i<ids.length;i+=128)pages.push(await node({t:kind,ids:ids.slice(i,i+128)}));return join(pages,kind==='array'?'arrayjoin':kind);}
  async function objectFields(value,keys,depth,role){
   if(keys.length>32){const refs=[];for(let i=0;i<keys.length;i+=32)refs.push(await objectFields(value,keys.slice(i,i+32),depth,role));return join(refs,'objectjoin');}
   const entries=[];for(const key of keys){const keySpec=bytes(key)<=1024?{k:key}:{kr:await encode(key,depth+1)};const nextRole=role==='root'&&['sprints','workspaces'].includes(key)?'records':/snapshot|observation|meetingSchedules|boardDrafts/i.test(key)&&Array.isArray(value[key])?'history':'generic';entries.push({...keySpec,v:await encode(value[key],depth+1,nextRole)});}return node({t:'object',entries});
  }
  async function encode(value,depth=0,role='generic'){
   if(depth>80)throw Error('Registry nesting exceeds safe storage depth.');
   const size=bytes(value);
   if(role==='root')return objectFields(value,Object.keys(value),depth,role);
   if(role==='record'&&value&&typeof value==='object'&&!Array.isArray(value)){
    // Keep each workspace/sprint distinct and partition append-heavy histories separately.
    const special=Object.keys(value).filter(k=>/snapshot|observation|meetingSchedules|boardDrafts|reportBaseline/i.test(k)||bytes(value[k])>TARGET/2);
    const base=Object.fromEntries(Object.entries(value).filter(([k])=>!special.includes(k)));
    const refs=[await encode(base,depth+1)];if(special.length)refs.push(await objectFields(value,special,depth,'generic'));return join(refs,'objectjoin');
   }
   if(Array.isArray(value)&&role==='records'){const refs=[];for(const record of value)refs.push(await encode(record,depth+1,'record'));return join(refs,'array');}
   if(size<=TARGET&&bytes(envelope('n-'+'x'.repeat(43),{t:'value',value}))<=LIMIT-1024&&!(role==='history'&&Array.isArray(value)&&value.length>16))return node({t:'value',value});
   if(typeof value==='string'){const half=Math.ceil(value.length/2);if(half>=value.length)throw Error('Single string partition could not be bounded.');return node({t:'string',a:await encode(value.slice(0,half),depth+1),b:await encode(value.slice(half),depth+1)});}
   if(Array.isArray(value)){
    if(value.length===1)return node({t:'array',ids:[await encode(value[0],depth+1)]});
    // Fixed-size groups ensure appends do not repartition all historical observations.
    const page=value.length>16?16:Math.max(1,Math.ceil(value.length/2)),refs=[];for(let i=0;i<value.length;i+=page)refs.push(await encode(value.slice(i,i+page),depth+1));return join(refs,'arrayjoin');
   }
   if(value&&typeof value==='object')return objectFields(value,Object.keys(value),depth,role);
   throw Error('Registry value cannot be partitioned safely.');
  }
  async function decode(id,seen=new Map(),fresh=false,depth=0){
   if(!reference(id)||depth>100)throw Error('Invalid registry partition reference or depth.');
   let doc=seen.get(id)||(!fresh&&cache.get(id));if(!doc){doc=await read(PARTS,id);const body=compactRef(id,'n')?unpack(doc):doc.body;const digest=await hash(body);if(doc.id!==id||(compactRef(id,'n')?compact(digest):digest)!==id.slice(2))throw Error('Registry partition hash mismatch.');checkSize(doc);remember(id,doc);}
   seen.set(id,doc);const b=compactRef(id,'n')?unpack(doc):doc.body,get=x=>decode(x,seen,fresh,depth+1);
   switch(b.t){case 'value':return structuredClone(b.value);case 'string':return (await get(b.a))+(await get(b.b));case 'array':{const out=[];for(const x of b.ids)out.push(await get(x));return out;}case 'arrayjoin':{const out=[];for(const x of b.ids){const part=await get(x);if(!Array.isArray(part))throw Error('Invalid array partition.');for(const entry of part)out.push(entry);}return out;}case 'object':{const entries=[];for(const e of b.entries)entries.push([e.k??await get(e.kr),await get(e.v)]);return Object.fromEntries(entries);}case 'objectjoin':{const entries=[];for(const x of b.ids)entries.push(...Object.entries(await get(x)));return Object.fromEntries(entries);}default:throw Error('Unknown registry partition encoding.');}
  }
  function measure(value,seen,root,guard){
   const docs=[...Array.from(seen.values(),d=>({type:d.format==='json-v1'?'json-partition':d.body?.t||'partition',bytes:bytes(d)})),{type:'registry-index',bytes:bytes(root)},{type:'cutover-guard',bytes:bytes(guard)}].sort((a,b)=>b.bytes-a.bytes);
   stats.activeDocuments=docs.length;stats.activeBytes=docs.reduce((n,x)=>n+x.bytes,0);stats.largestBytes=docs[0]?.bytes||0;stats.largestDocuments=docs.slice(0,10);stats.activePartitionUtilization=stats.largestBytes/LIMIT;stats.generation=root.generation||0;
   stats.categories=Object.fromEntries(Object.entries(value).map(([k,v])=>[k,bytes(v)]));
   const historical={snapshots:0,automaticObservations:0,manualSnapshots:0,otherObservations:0,meetingSchedules:0,workspaces:0,sprints:0},nested={snapshotBytes:0,automaticObservationBytes:0,manualSnapshotBytes:0,otherObservationBytes:0,meetingScheduleBytes:0,boardDraftBytes:0,baselineBytes:0};
   const walk=v=>{if(!v||typeof v!=='object')return;for(const [k,x] of Object.entries(v)){if(Array.isArray(x)){if(k==='snapshots'){historical.snapshots+=x.length;nested.snapshotBytes+=bytes(x);for(const snap of x){if(snap?.automatic){historical.automaticObservations++;nested.automaticObservationBytes+=bytes(snap);}else{historical.manualSnapshots++;nested.manualSnapshotBytes+=bytes(snap);}}}else if(/observation/i.test(k)){historical.otherObservations+=x.length;nested.otherObservationBytes+=bytes(x);}if(k==='meetingSchedules'){historical.meetingSchedules+=x.length;nested.meetingScheduleBytes+=bytes(x);}if(k==='boardDrafts')nested.boardDraftBytes+=bytes(x);if(k==='workspaces')historical.workspaces+=x.length;if(k==='sprints')historical.sprints+=x.length;}if(/baseline/i.test(k)&&x!=null)nested.baselineBytes+=bytes(x);walk(x);}};walk(value);stats.historyCounts=historical;stats.nestedCategories=nested;
   stats.workspaces=(value.workspaces||[]).map((w,i)=>({ordinal:i+1,bytes:bytes(w),sprints:(value.sprints||[]).filter(s=>s.workspaceId===w.id).length}));stats.sprints=(value.sprints||[]).map((s,i)=>({ordinal:i+1,bytes:bytes(s),snapshots:(s.snapshots||[]).length}));
   stats.activeSizeChangeBytes=stats.lastActiveBytes==null?null:stats.activeBytes-stats.lastActiveBytes;stats.lastActiveBytes=stats.activeBytes;
   if(stats.activePartitionUtilization>=WARN)event('capacity_warning',{count:stats.largestBytes},'warn');
  }
  function validRoot(root,guard){
   const keys=['id','__etag','gs66Schema','sprints','head','previous','backup','generation','journal'];
   if(!root||root.id!==ROOT||root.gs66Schema!==2||!equal(root.sprints,FENCE)||!guard||guard.backup!==root.backup||!Number.isSafeInteger(root.generation)||root.generation<1||Object.keys(root).some(k=>!keys.includes(k))||!reference(root.head)||!reference(root.backup)||(root.previous==null?root.generation!==1:!reference(root.previous))||!proposalRef(root.journal))throw Error('Registry cutover fence is inconsistent. Close older Global Sprints sessions and export storage recovery data; no changes published.');
   assertEtag(root);
  }
  async function readActive(root,guard,fresh=false){validRoot(root,guard);const seen=new Map(),value=await decode(root.head,seen,fresh);if(value.id!==ROOT||!Array.isArray(value.sprints))throw Error('Invalid decoded registry.');measure(value,seen,root,guard);stats.migration='active';return {...value,__etag:root.__etag};}
  async function publish(root,guard,head,previous,generation,kind){
   const body={generation,head,previous,backup:guard.backup,expectedEtag:root.__etag,kind};const id='j-'+compact(await hash(body));await immutable(JOURNAL,envelope(id,body));
   // The deliberately non-array sprints field makes v1.0.65 fail closed during workspace hydration.
   const pointer={id:ROOT,__etag:root.__etag,gs66Schema:2,sprints:FENCE,head,...(previous==null?{}:{previous}),backup:guard.backup,generation,journal:id};
   const saved=await updateRoot(pointer);validRoot(saved,guard);
   // A receipt is evidence of confirmed publication, not the authority. A failed receipt cannot undo a successful CAS.
   try{await immutable(JOURNAL,envelope('r-'+id.slice(2),{proposal:id,rootEtag:saved.__etag,generation}));}catch(e){event('journal_receipt_failed',{status:status(e),count:generation},'warn');stats.receiptWarning=true;}
   return saved;
  }
  async function migrate(root,guard){
   assertEtag(root);stats.migration='verifying_legacy';stats.legacyBytes=bytes(root);stats.legacyUtilization=stats.legacyBytes/CAP;if(stats.legacyUtilization>=WARN)event('legacy_near_capacity',{count:stats.legacyBytes},'warn');
   const original=logical(root);if(original.id!==ROOT||!Array.isArray(original.sprints))throw Error('Legacy registry shape is invalid; migration stopped without replacing it.');
   const backup=await encode(original,0,'root'),verified=await decode(backup,new Map(),true);if(!equal(verified,original))throw Error('Legacy registry migration verification failed.');stats.verified++;event('migration_verified',{success:true});
   if(!guard){try{await create(CONTROL,{id:GUARD,backup,legacyEtag:root.__etag});}catch(e){if(!conflict(e))throw e;}guard=await readCreated(CONTROL,GUARD);}
   const current=await read(COLLECTION,ROOT);if(current.gs66Schema===2)return readActive(current,guard);
   if(guard.legacyEtag!==root.__etag)throw Error('Legacy registry changed during cutover. Migration paused to preserve both copies; export recovery data.');
   // A prior verified v1.0.67 guard may refer to the old hex-addressed backup.
   // Preserve it only if a fresh integrity read proves it equals the unchanged legacy root.
   if(guard.backup!==backup){if(!equal(await decode(guard.backup,new Map(),true),original))throw Error('Prior cutover backup does not match legacy registry; recovery required.');event('prior_guard_verified',{success:true});}if(current.__etag!==root.__etag)throw Error('Legacy registry changed before cutover. No legacy data overwritten; export recovery data.');
   let saved;try{saved=await publish(root,guard,backup,null,1,'migration');}catch(e){if(!conflict(e))throw e;const latest=await read(COLLECTION,ROOT);if(latest.gs66Schema!==2)throw e;saved=latest;}
   event('migration_committed',{success:true});return readActive(saved,guard);
  }
  async function get(){
   let root=await read(COLLECTION,ROOT,true),guard=await read(CONTROL,GUARD,true);
   if(!root){if(guard)throw Error('Registry root missing after cutover began. Recovery required.');try{await create(COLLECTION,{id:ROOT,sprints:[]});}catch(e){if(!conflict(e))throw e;}root=await readCreated(COLLECTION,ROOT);guard=await read(CONTROL,GUARD,true);}
   if(root.gs66Schema===2)return readActive(root,guard);
   if(guard&&guard.legacyEtag!==root.__etag)throw Error('Legacy registry diverged after migration started. Recovery required; no changes published.');
   return migrate(root,guard);
  }
  async function save(value){
   const root=await read(COLLECTION,ROOT),guard=await read(CONTROL,GUARD);validRoot(root,guard);
   if(value.__etag!==root.__etag){stats.conflicts++;event('etag_conflict',{conflict:true},'warn');throw Error('Another team member saved the registry. Refresh before retrying.');}
   const data=logical(value);if(data.id!==ROOT||!Array.isArray(data.sprints))throw Error('Invalid registry save payload.');
   const head=await encode(data,0,'root');if(head===root.head)return readActive(root,guard);
   const seen=new Map(),verified=await decode(head,seen);if(!equal(verified,data))throw Error('Registry save verification failed.');stats.verified++;
   const saved=await publish(root,guard,head,root.head,root.generation+1,'save');measure(verified,seen,saved,guard);return {...verified,__etag:saved.__etag};
  }
  async function inventory(){
   const groups=await Promise.all([[PARTS,'partition'],[CONTROL,'control'],[JOURNAL,'journal'],[COLLECTION,'legacy-or-index']].map(async ([c,type])=>({type,docs:await list(c)})));
   const all=groups.flatMap(g=>g.docs.map(d=>({type:g.type,bytes:bytes(d)}))).sort((a,b)=>b.bytes-a.bytes);
   stats.inventory={measuredAt:new Date().toISOString(),documentCount:all.length,aggregateBytes:all.reduce((n,x)=>n+x.bytes,0),collections:groups.map(g=>({type:g.type,count:g.docs.length,bytes:g.docs.reduce((n,x)=>n+bytes(x),0)})),largestDocuments:all.slice(0,20),maxDocumentUtilization:(all[0]?.bytes||0)/CAP};event('inventory_completed',{count:all.length});return structuredClone(stats.inventory);
  }
  async function recoveryExport(){
   const root=await read(COLLECTION,ROOT,true),guard=await read(CONTROL,GUARD,true);if(!guard)return {schema:1,root,legacy:root?logical(root):null};
   const rawJournal=await list(JOURNAL),journal=[];for(const d of rawJournal){try{const body=journalBody(d);if(proposalRef(d.id)){const {id,...payload}=body;const digest=await hash(payload);if((compactRef(id,'j')?'j-'+compact(digest):'proposal-'+digest)!==id)throw Error('Journal proposal hash mismatch.');}else if(receiptRef(d.id)){if(!proposalRef(body.proposal)||d.id!==(compactRef(d.id,'r')?'r-'+body.proposal.slice(2):'commit-'+body.proposal.slice(9)))throw Error('Journal receipt mismatch.');}else continue;journal.push(body);}catch(e){event('journal_invalid',{format:d.format||'legacy'},'warn');}}const proposals=journal.filter(d=>proposalRef(d.id)),receipts=journal.filter(d=>receiptRef(d.id));
   const confirmed=proposals.filter(p=>receipts.some(r=>r.proposal===p.id&&r.generation===p.generation)).sort((a,b)=>b.generation-a.generation);
   const original=await decode(guard.backup,new Map(),true);let current=null,previous=null,headError=null;
   if(root?.gs66Schema===2){try{current=await decode(root.head,new Map(),true);if(root.previous)previous=await decode(root.previous,new Map(),true);}catch(e){headError=String(e.message||e);}}else if(root)current=logical(root);
   let latestConfirmed=null;if(confirmed.length){const p=confirmed[0];try{latestConfirmed={proposal:p,data:await decode(p.head,new Map(),true)};}catch(e){headError=String(e.message||e);}}
   event('recovery_export',{success:true});return {schema:2,root,guard,original,current,previous,latestConfirmed,journal,headError};
  }
  async function restorePrevious(expectedEtag){
   const root=await read(COLLECTION,ROOT),guard=await read(CONTROL,GUARD);validRoot(root,guard);if(root.__etag!==expectedEtag||!root.previous)throw Error('Recovery selection is stale or no previous generation exists.');
   // Verify both generations; the displaced current head remains recoverable as previous and in the journal.
   const seen=new Map(),restored=await decode(root.previous,seen,true);await decode(root.head,new Map(),true);if(restored.id!==ROOT||!Array.isArray(restored.sprints))throw Error('Previous registry is invalid.');
   const saved=await publish(root,guard,root.previous,root.head,root.generation+1,'restore');measure(restored,seen,saved,guard);event('recovery_restored',{success:true,count:saved.generation},'warn');return {...restored,__etag:saved.__etag};
  }
  const run=async(fn,reading=false)=>{try{return await fn();}catch(e){stats.failures++;if(reading&&stats.migration!=='active')stats.migration='blocked_or_interrupted';event('operation_failed',{status:status(e),conflict:conflict(e)},'error');throw e;}};
  return {getDocument:(c,id)=>run(()=>c===COLLECTION&&id===ROOT?get():manager.getDocument(c,id),c===COLLECTION&&id===ROOT),setDocument:(c,d)=>run(()=>c===COLLECTION&&d.id===ROOT?save(d):manager.setDocument(c,d)),inventory:()=>run(inventory),recoveryExport:()=>run(recoveryExport),restorePrevious:e=>run(()=>restorePrevious(e))};
 }
 return {wrap,stats,bytes,LIMIT,CAP};
})();

/* v1.0.66: configured-project assignees, verified package controls and recovery support. */
var gs66MemberCache=new Map(),gs66HierarchyCache=new Map();
function gs66PlaceholderIdentity(id){return !id||/^aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa$/i.test(String(id));}
async function gs66HostIdentity(client,pause=ms=>new Promise(r=>setTimeout(r,ms))){for(let i=0;i<4;i++){const u=client.getUser?.();if(!gs66PlaceholderIdentity(u?.id))return u;if(i<3)await pause(400);}throw Error('Azure DevOps supplied a missing or placeholder user identity. Reload the host page or sign in again; no data requests were made.');}
function gs66MergeIdentities(...groups){const result=new Map();for(const group of groups)for(const entry of group||[]){const u=normalizedMentionIdentity(entry);if(!u||gs66PlaceholderIdentity(u.id)||entry?.isContainer||entry?.identity?.isContainer)continue;const key=String(u.id).toLowerCase(),old=result.get(key);if(!old||(!old.email&&u.email))result.set(key,u);}return [...result.values()].sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base'})||a.id.localeCompare(b.id));}
function gs66FilterIdentities(users,query){const q=String(query||'').trim().toLocaleLowerCase();return users.filter(u=>!q||`${u.name} ${u.email}`.toLocaleLowerCase().includes(q));}
async function gs66Paged(path,request=api){const out=[],page=100;for(let skip=0;skip<10000;skip+=page){const result=await request(`${path}${path.includes('?')?'&':'?'}$top=${page}&$skip=${skip}&api-version=7.1`);if(!Array.isArray(result?.value))throw Error('Unexpected team membership response.');out.push(...result.value);if(result.value.length<page)return out;}throw Error('Team membership pagination exceeded the safe bound; list may be incomplete.');}
async function gs66ExpandIdentityGroup(group){const id=group?.id;if(!id)return [];const result=await identityApi(`/_apis/identities?identityIds=${encodeURIComponent(id)}&queryMembership=Expanded&api-version=7.1`);const ids=[...new Set((result?.value||[]).flatMap(g=>g.memberIds||[]))].filter(x=>typeof x==='string'&&!gs66PlaceholderIdentity(x));const users=[];for(let i=0;i<ids.length;i+=50){const r=await identityApi(`/_apis/identities?identityIds=${ids.slice(i,i+50).map(encodeURIComponent).join(',')}&queryMembership=None&api-version=7.1`);users.push(...(r?.value||[]).filter(u=>!u.isContainer));}return users;}
async function gs66LoadProjectMembers(projectId){
 const now=Date.now(),cached=gs66MemberCache.get(projectId);if(cached?.promise)return cached.promise;if(cached&&cached.expires>now)return cached.value;
 const promise=(async()=>{const identities=[],groups=new Map();let failures=0;const base=`/_apis/projects/${encodeURIComponent(projectId)}/teams`;let teams=[];try{teams=await gs66Paged(base);}catch(e){return {users:[],failures:1};}
 await hierarchyMapBounded(teams,async team=>{try{if(!team?.id)throw Error('Team ID unavailable');const members=await gs66Paged(`${base}/${encodeURIComponent(team.id)}/members`);for(const entry of members){const identity=entry.identity||entry;if(identity.isContainer){if(identity.id)groups.set(identity.id,identity);}else identities.push(identity);}}catch(e){failures++;}},4);
 await hierarchyMapBounded([...groups.values()],async group=>{try{identities.push(...await gs66ExpandIdentityGroup(group));}catch(e){failures++;}},4);
 return {users:gs66MergeIdentities(identities),failures};})();
 gs66MemberCache.set(projectId,{promise});try{const value=await promise;gs66MemberCache.set(projectId,{value,expires:Date.now()+(value.failures?30000:300000)});return value;}catch(e){gs66MemberCache.delete(projectId);throw e;}
}
async function gs66BoardAssignees(workItem){
 const ids=[...new Set(workspaceProjectIds().map(String))],names=new Set(projects.filter(p=>ids.includes(String(p.id))).map(p=>p.name));
 const local=[];for(const list of [items,browserItems,assignedItems,ancestorItems,nearbyResults])for(const w of list||[])if(names.has(w.project)&&w.assigneeId)local.push({id:w.assigneeId,name:w.assignee,email:w.assigneeEmail||w.assigneeIdentity});
 const current=workItem?.assigneeId?{id:workItem.assigneeId,name:workItem.assignee,email:workItem.assigneeEmail||workItem.assigneeIdentity}:null;
 const results=await hierarchyMapBounded(ids,async id=>{try{return await gs66LoadProjectMembers(id);}catch(e){return {users:[],failures:1};}},4),failures=results.reduce((n,r)=>n+r.failures,0);
 const users=gs66MergeIdentities(local,...results.map(r=>r.users),current?[current]:[]);diagnostic('ado.assignees.loaded',{count:users.length,projectCount:ids.length,failed:failures},failures?'warn':'info');return {users,failures};
}
function gs66RecordHierarchy(record,expanded=false){if(!record?.id)return 'unknown';if(!Array.isArray(record.relations)&&(!expanded||record.relations!=null))return 'unknown';const state=(record.relations||[]).some(r=>r.rel==='System.LinkTypes.Hierarchy-Forward')?'nested':'standalone';gs66HierarchyCache.set(Number(record.id),{state,rev:record.rev,at:Date.now()});return state;}
function gs66HierarchyState(item,known=[]){if(!item)return 'unknown';if(known.some(w=>Number(w.parentId)===Number(item.id)))return 'nested';const cached=gs66HierarchyCache?.get(Number(item.id));return cached&&Date.now()-cached.at<180000&&(!item.rev||!cached.rev||item.rev===cached.rev)?cached.state:'unknown';}
async function gs66CheckHierarchy(item){const record=await api(`/_apis/wit/workitems/${Number(item.id)}?$expand=Relations&api-version=7.1`);if(Number(record?.id)!==Number(item.id))throw Error('Hierarchy response did not include the requested item.');const state=gs66RecordHierarchy(record,true);if(state==='unknown')throw Error('Azure DevOps returned incomplete hierarchy information.');return state;}
function gs66PackageControl(item,disabled,known=[]){const state=gs66HierarchyState(item,known);if(state==='standalone')return null;const button=document.createElement('button');button.type='button';button.className='secondary';button.disabled=disabled;button.textContent=state==='nested'?'Preview package':'Check hierarchy';button.title=state==='nested'?'Review verified nested work items; select exactly what to commit.':'Child relationships are not verified. Check before offering a package preview.';button.onclick=async()=>{button.disabled=true;try{const actual=state==='nested'?'nested':await gs66CheckHierarchy(item);if(actual==='nested')await gs40AddWorkPackage(item.id);else notify('No child relationships found. Queue this work item directly.');renderBacklog();renderBrowser();renderSuggestions();}catch(e){notify('Hierarchy unavailable: '+e.message+' You may explicitly queue this item only; no descendants will be assumed.',true);}finally{button.disabled=disabled;}};return button;}
function gs66DownloadJson(data,name){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function gs66ExportRecovery(){if(!storage)return notify('Storage manager is not connected. Reload or contact support.',true);if(!confirm('This export contains complete organization sprint data, including private work-item and meeting information. Keep it in approved secure storage. Continue?'))return;try{const data=await storage.recoveryExport();gs66DownloadJson(data,`global-sprints-PRIVATE-recovery-${Date.now()}.json`);notify('Recovery export generated. Store it securely; do not attach it to ordinary support diagnostics.');}catch(e){notify('Recovery export failed: '+e.message,true);}}
async function gs66Inventory(){if(!storage)return notify('Storage manager is not connected.',true);const button=$('gs66StorageInventory');if(button)button.disabled=true;try{await storage.inventory();renderDiagnostics();notify('Storage inventory measured (read-only).');}catch(e){notify('Storage inventory failed: '+e.message,true);}finally{if(button)button.disabled=false;}}
// Maintenance-only entry point, intentionally not an ordinary UI action. See STORAGE-v1.0.66.md.
async function gs66RestorePreviousForMaintenance(expectedEtag,confirmation){if(confirmation!=='RESTORE PREVIOUS REGISTRY' || busy||!storage)throw Error('Maintenance confirmation missing or storage busy.');busy=true;try{registry=await storage.restorePrevious(expectedEtag);return {restored:true,etag:registry.__etag};}finally{busy=false;}}
export {gs66RestorePreviousForMaintenance};

/* END generated v1.0.71 runtime */

init();

// Install static action help after all module initialization.
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',installActionHelp,{once:true});else installActionHelp();
