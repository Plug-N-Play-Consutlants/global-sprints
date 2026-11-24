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
