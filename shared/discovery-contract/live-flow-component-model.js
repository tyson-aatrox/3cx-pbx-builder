import {componentAllowed} from './live-inbound-model.js?v=0.29.1-preview9.3c4';
import {graphLayout} from './live-flow-model.js?v=0.29.1-preview9.3c4';
import {blockTypes,slot} from './live-flow-draft-model.js?v=discovery4.8.0';
const clone=x=>structuredClone(x);
const newKinds=['departments','ivrs','ringGroups','pagingGroups','queues','users','prompts','hangup','voicemail','external'];
const dnKinds=new Set(['departments','ivrs','ringGroups','queues','pagingGroups','users','peers','trunks']);
export const componentTypes={...Object.fromEntries(newKinds.map(k=>[k,blockTypes[k]])),users:'User',terminal:'Destination'};
export const newComponentKinds=newKinds;
export const componentType=n=>n.kind==='terminal'?({Voicemail:'Voicemail',External:'External number',EndCall:'End call',RepeatPrompt:'Repeat prompt',CallByName:'Call by name','None configured':'None configured'}[n.row?.type]||'Destination'):componentTypes[n.kind]||n.kind;
const usable=n=>componentAllowed(n)||(!n?.imported&&newKinds.includes(n?.kind));
const signature=(n,doc)=>JSON.stringify([n.kind,n.label,n.number,n.row,doc.edges.filter(e=>e.from===n.id&&e.kind!=='membership').map(e=>JSON.stringify([e.to,slot(e.label),e.kind])).sort()]);
export function componentUsage(saved,flowId){
 const result=new Map();
 for(const [id,f] of saved)if(id!==flowId)for(const n of f.doc?.nodes||[]){
   if(!result.has(n.id))result.set(n.id,[]);
   result.get(n.id).push({id,name:f.name,node:n,doc:f.doc});
 }
 return result;
}
export function componentLibrary(graph,saved,flowId){
 const usage=componentUsage(saved,flowId),entries=[];
 for(const n of graph.nodes.values())if(usable(n))entries.push({id:n.id,node:n,type:componentType(n),source:'PBX',owners:(usage.get(n.id)||[]).map(f=>f.name),branch:{nodes:graph.nodes,edges:graph.edges}});
 for(const [id,refs] of usage){
   const first=refs[0],n=first.node;
   if(n.imported||graph.nodes.has(id)||!usable(n))continue;
   const conflict=refs.some(r=>signature(r.node,r.doc)!==signature(n,first.doc));
   entries.push({id,node:n,type:componentType(n),source:'Draft',owners:refs.map(r=>r.name),conflict,branch:{nodes:new Map(first.doc.nodes.map(x=>[x.id,x])),edges:first.doc.edges,truncated:first.doc.truncated}});
 }
 return entries.sort((a,b)=>a.type.localeCompare(b.type)||a.node.label.localeCompare(b.node.label)||a.id.localeCompare(b.id));
}
export function filterLibrary(entries,query='',kind='all',source='all'){
 const q=query.trim().toLowerCase();
 return entries.filter(e=>(kind==='all'||e.node.kind===kind)&&(source==='all'||e.source===source)&&[e.node.label,e.node.number,e.type,e.source,...e.owners].some(v=>String(v??'').toLowerCase().includes(q)));
}
// Existing canvas nodes are join points: retain their positions, properties and edited outgoing routes.
// New branch import is a single history operation and never imports agent membership.
export function importBranch(doc,entry,x,y){
 if(entry.conflict)throw Error('Shared draft component has conflicting definitions.');
 if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('Invalid component position.');
 if(doc.nodes.some(n=>n.id===entry.id))throw Error('This component is already on the canvas.');
 const src=entry.branch,existing=new Set(doc.nodes.map(n=>n.id));
 if(!src.nodes.has(entry.id))throw Error('Component no longer available.');
 const edges=src.edges.filter(e=>e.kind!=='membership'&&!existing.has(e.from)&&src.nodes.has(e.from)&&src.nodes.has(e.to));
 const l=graphLayout({nodes:src.nodes,edges},entry.id,70,5,false);
 const fresh=l.nodes.filter(n=>!existing.has(n.id));
 if(doc.nodes.length+fresh.length>100)throw Error('Import would exceed the 100-block draft limit.');
 if(entry.source==='Draft'&&(l.truncated||src.truncated))throw Error('Draft branch is bounded or incomplete; resolve the source before reusing it.');
 const root=fresh.find(n=>n.id===entry.id),out=clone(doc);
 for(const n of fresh){
   const original=src.nodes.get(n.id);
   out.nodes.push({...clone(original),imported:entry.source==='PBX'?true:!!original.imported,x:x+n.x-root.x,y:y+n.y-root.y,w:n.w,h:n.h});
 }
 const ids=new Set(out.nodes.map(n=>n.id)),added=new Set(fresh.map(n=>n.id));
 for(const e of l.edges)if(added.has(e.from)&&ids.has(e.to))out.edges.push({...clone(e),imported:entry.source==='PBX'?true:!!e.imported});
 out.truncated=!!(doc.truncated||l.truncated);
 return {doc:out,added:fresh.length,truncated:l.truncated};
}
// Validate all new components, not only the flow entry. An identical shared ID is not a duplicate.
export function validateComponents(doc,graph,saved,flowId){
 const ids=new Set(),numbers=new Map(),usage=componentUsage(saved,flowId);
 const identity=n=>n.kind==='users'&&!n.imported&&n.row?.userId?'user:'+n.row.userId:n.id;
 const resolved=n=>n.kind==='users'&&!n.imported&&n.row?.userId?graph.nodes.get(identity(n)):n;
 const reserve=(n)=>{const actual=resolved(n);if(actual?.number&&dnKinds.has(n.kind)){const arr=numbers.get(actual.number)||new Set();arr.add(identity(n));numbers.set(actual.number,arr);}};
 const userIdentities=new Set();
 for(const n of graph.nodes.values())reserve(n);
 for(const refs of usage.values())for(const r of refs)reserve(r.node);
 for(const n of doc.nodes){
   if(ids.has(n.id))throw Error('Duplicate component identity on canvas.');
   ids.add(n.id);
   if(n.kind==='users'&&(n.imported||n.row?.userId)){
    const key=identity(n),actual=graph.nodes.get(key);
    if(!actual||actual.kind!=='users')throw Error('Linked user no longer exists: '+n.label);
    if(userIdentities.has(key))throw Error('This user is already linked to a block in this call flow.');
    userIdentities.add(key);
   }
   if(n.imported)continue;
   if(!newKinds.includes(n.kind))throw Error('Unsupported new component: '+n.label);
   if(!String(n.label||'').trim()||n.label.length>100)throw Error('Enter a valid name for '+componentType(n)+'.');
   if(n.kind==='departments'&&n.number)throw Error('Department numbers are allocated during provisioning; leave the number blank.');
   if(['ivrs','ringGroups','queues','pagingGroups','users'].includes(n.kind)&&n.number&&!/^[0-9]{1,16}$/.test(n.number))throw Error('Extension number must contain digits only: '+n.label);
   if(n.kind==='prompts'&&n.number)throw Error('This component does not require an extension.');
   if(n.kind==='external'&&n.number&&!/^[0-9]{2,32}$/.test(n.number))throw Error('Outside number must contain digits only: '+n.label);
   if(n.kind==='voicemail'&&n.number&&![...graph.nodes.values()].some(u=>u.kind==='users'&&u.number===n.number&&u.row.VMEnabled===true))throw Error('Choose a voicemail-enabled user: '+n.label);
   const actual=resolved(n),number=actual?.number||'';
   const others=numbers.get(number);
   if(number&&dnKinds.has(n.kind)&&others&&[...others].some(id=>id!==identity(n)))throw Error('Extension '+number+' already belongs to another object.');
   reserve(n);
   const refs=usage.get(n.id)||[];
   if(refs.some(r=>signature(r.node,r.doc)!==signature(n,doc)))throw Error('Shared component '+n.label+' has different properties or outgoing routes in another draft. Keep its configuration consistent until shared-object editing is supported.');
 }
 return true;
}
