import {seedDraft} from './live-flow-draft-model.js?v=0.29.1-preview9.3c4';
const copy=x=>structuredClone(x);
const flowMap=(catalogue,saved)=>new Map([...(catalogue?.flows||[]).map(f=>[f.id,f]),...saved]);
export function planDidChanges(targetId,keys,inventory,catalogue,saved){
 const flows=flowMap(catalogue,saved),target=flows.get(targetId);
 if(!target)throw Error('Flow no longer exists.');
 if(new Set(keys).size!==keys.length)throw Error('Duplicate DID selection.');
 const selected=new Set(keys),current=new Map(target.dids.map(d=>[d.key,d])),items=new Map(inventory.map(d=>[d.key,d]));
 const changes=[];
 const originalOwners=new Map((catalogue?.flows||[]).flatMap(f=>f.dids.map(d=>[d.key,f.id])));
 for(const key of selected){
   const item=items.get(key);
   if(!item)throw Error('A selected DID is no longer present in the trunk inventory.');
   if(item.conflict)throw Error('Conflicting draft reservations require review.');
   if(current.has(key)){
     if(item.owner!==targetId)throw Error('Current assignment conflicts with the inventory.');
     continue;
   }
   if(item.state==='review'||!['available','assigned','reserved'].includes(item.state))throw Error('A selected DID requires routing review.');
   if(item.owner&&!flows.has(item.owner))throw Error('Source flow no longer exists.');
   if(item.owner===targetId)throw Error('Inconsistent current flow assignment.');
   changes.push({key,number:item.number,trunkName:item.trunkName,from:item.owner||null,to:targetId,originalOwner:item.originalOwner||null,kind:item.owner?'Transfer':'Assign',item:copy(item)});
 }
 for(const [key,d] of current){
   if(selected.has(key))continue;
   const item=items.get(key);
   if(item&&(item.conflict||item.owner!==targetId))throw Error('Current assignment conflicts with the inventory.');
   if(item?.state==='review')throw Error('DIDs with unresolved or time-based routing cannot be removed in this preview.');
   if(!item&&(d.warning||d.conflict))throw Error('DID with unresolved time routing requires review.');
   changes.push({key,number:d.number,trunkName:d.trunkName,from:targetId,to:null,originalOwner:item?.originalOwner||d.originalOwner||originalOwners.get(key)||null,kind:'Remove',item:copy(item||d)});
 }
 changes.sort((a,b)=>a.key.localeCompare(b.key));
 const affected=new Set([targetId]);
 for(const c of changes)if(c.from)affected.add(c.from);
 const after=new Map([...affected].map(id=>[id,new Set(flows.get(id).dids.map(d=>d.key))]));
 for(const c of changes){if(c.from)after.get(c.from).delete(c.key);if(c.to)after.get(c.to).add(c.key);}
 const empty=[...after].filter(([,s])=>!s.size).map(([id])=>({id,name:flows.get(id).name}));
 return {targetId,changes,empty,signature:JSON.stringify({targetId,changes:changes.map(c=>[c.key,c.from,c.to,c.originalOwner,c.kind,c.item.state,c.item.ruleIds,c.item.warning]),empty})};
}
// Build a new map before committing anything. Original catalogue and prior documents remain unchanged.
export function applyDidPlan(plan,catalogue,saved,graph){
 const flows=flowMap(catalogue,saved),next=new Map(saved);
 const affected=new Set(plan.changes.flatMap(c=>[c.from,c.to]).filter(Boolean));
 for(const id of affected){
   const f=flows.get(id);
   if(!f)throw Error('Affected flow no longer exists.');
   const doc=f.doc?copy(f.doc):seedDraft(graph,f.entryId);
   if(!doc.nodes.some(n=>n.id===f.entryId))throw Error('Affected flow entry object is unavailable.');
   next.set(id,{...copy(f),doc,draft:true,dids:copy(f.dids),didPeers:[...(f.didPeers||[])]});
 }
 function link(a,b){
   if(!a||!b||a===b||!next.has(a)||!next.has(b))return;
   for(const [x,y] of [[a,b],[b,a]]){
     const f=next.get(x);next.set(x,{...f,didPeers:[...new Set([...(f.didPeers||[]),y])]});
   }
 }
 for(const c of plan.changes){
   if(c.from){const f=next.get(c.from);f.dids=f.dids.filter(d=>d.key!==c.key);}
   if(c.to){const f=next.get(c.to);f.dids.push({...copy(c.item),owner:c.to,state:'reserved'});}
   link(c.from,c.to);
   // A DID released in one draft and later assigned in another still depends on the original flow.
   link(c.originalOwner,c.to);
 }
 const seen=new Map();
 for(const f of flowMap(catalogue,next).values())for(const d of f.dids){
   if(seen.has(d.key)&&seen.get(d.key)!==f.id)throw Error('DID would be assigned to multiple flows.');
   seen.set(d.key,f.id);
 }
 return next;
}
// Discard linked drafts together so an imported assignment cannot be restored while another draft owns it.
export function discardGroup(id,saved,catalogue){
 const ids=new Set([id]),original=new Map();
 for(const f of catalogue?.flows||[])for(const d of f.dids)original.set(d.key,f.id);
 let changed=true;
 while(changed){
   changed=false;
   for(const f of saved.values()){
     const related=[...(f.didPeers||[]),...f.dids.map(d=>original.get(d.key)).filter(Boolean)];
     if(ids.has(f.id)||related.some(x=>ids.has(x))){
       for(const x of [f.id,...related])if(saved.has(x)&&!ids.has(x)){ids.add(x);changed=true;}
     }
   }
 }
 return [...ids].filter(x=>saved.has(x));
}
