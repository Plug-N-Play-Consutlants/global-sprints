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
