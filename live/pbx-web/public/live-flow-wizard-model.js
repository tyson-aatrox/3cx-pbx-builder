import {entryAllowed} from './live-inbound-model.js?v=0.29.1-preview9.3c4';
import {seedDraft} from './live-flow-draft-model.js?v=0.29.1-preview9.3c4';
const str=v=>String(v??'');
export const objectTypes={departments:'Department',ivrs:'Digital Receptionist',ringGroups:'Ring Group',queues:'Queue',users:'User',voicemail:'Voicemail Box',external:'Forward to Outside Number',hangup:'End Call'};
export const newKinds=Object.keys(objectTypes).filter(k=>k!=='users');
export function existingChoices(graph,kind){
 return [...graph.nodes.values()].filter(n=>entryAllowed(n)&&n.kind===kind).sort((a,b)=>a.label.localeCompare(b.label));
}
export function makeDidInventory(catalogue,inventory,host,saved){
 const map=new Map();
 const add=(d,state,owner=null)=>map.set(d.key,{...d,state,owner,originalOwner:owner,originalState:state});
 for(const f of catalogue?.flows||[])for(const d of f.dids)add(d,d.warning?'review':'assigned',f.id);
 for(const d of catalogue?.unassigned||[])add(d,'available');
 for(const d of catalogue?.review||[])add(d,'review');
 // Only trust a completed trunk snapshot for this connection; overlay its draft changes.
 if(inventory?.host===host&&inventory.complete){
   for(const t of inventory.trunks){
     const tid=typeof t.id==='number'?'trunks:'+t.id:t.id;
     const numbers=new Set([...(t.dids||[]).map(d=>d.number),t.main].filter(Boolean));
     for(const [key,d] of map)if(d.trunkId===tid&&!numbers.has(d.number))map.delete(key);
     for(const number of numbers){
       const key=JSON.stringify([tid,number]);
       if(!map.has(key)){const added=t.draft&&!(t.originalNumbers||[]).includes(number);map.set(key,{key,number,trunkId:tid,trunkName:t.name||tid,state:added?'available':'review',owner:null,originalOwner:null,originalState:added?'available':'review',source:added?'Trunk draft':'Trunk inventory',reason:added?'New or changed trunk draft number':'No matching routing discovery record'});}
     }
   }
 }
 // A saved flow replaces its own discovered assignment set, not the entire PBX inventory.
 for(const [key,item] of map){
   if(item.owner&&saved.has(item.owner)&&!saved.get(item.owner).dids.some(d=>d.key===key)){
     map.set(key,{...item,owner:null,state:item.originalState==='review'?'review':'available',reason:'Released in flow draft; live routing unchanged'});
   }
 }
 for(const f of saved.values())for(const d of f.dids){
   const item=map.get(d.key);
   if(!item)continue;
   if(item.owner&&item.owner!==f.id){
     map.set(d.key,{...item,state:'review',conflict:true,reason:'Conflicting flow draft reservations'});
   }else map.set(d.key,{...item,owner:f.id,state:item.originalState==='review'?'review':'reserved'});
 }
 return [...map.values()].sort((a,b)=>a.trunkName.localeCompare(b.trunkName)||a.number.localeCompare(b.number));
}
export function didError(keys,inventory,flowId,required=true){
 if(required&&!keys.length)return 'Select at least one inbound DID.';
 if(new Set(keys).size!==keys.length)return 'Duplicate DID selection.';
 const map=new Map(inventory.map(d=>[d.key,d]));
 for(const key of keys){
   const d=map.get(key);
   if(!d)return 'A selected DID is no longer available in the trunk inventory.';
   if(d.conflict)return 'A selected DID has conflicting draft reservations.';
   if(d.state==='review'&&d.owner!==flowId)return 'A selected DID requires routing review.';
   if(d.owner&&d.owner!==flowId)return 'A selected DID is already assigned to another flow.';
   if(!['available','assigned','reserved','review'].includes(d.state))return 'A selected DID is unavailable.';
 }
 return '';
}
export function createEntry({mode,kind,name,number,existingId},graph,id,saved){
 name=str(name).trim();number=str(number).trim();
 if(!name||name.length>100)throw Error('Enter a call flow name (up to 100 characters).');
 if(mode==='existing'){
   const node=graph.nodes.get(existingId);
   if(!entryAllowed(node)||node.kind!==kind)throw Error('Select an existing entry object.');
   if(saved.has(node.id))throw Error('A saved draft already exists for this entry object. Open it from the overview.');
   return {id:node.id,entryId:node.id,name,number:node.number,kind:node.kind,department:node.kind==='departments',doc:seedDraft(graph,node.id)};
 }
 if(!newKinds.includes(kind))throw Error('Select a supported new entry object.');
 if(['ivrs','ringGroups','queues'].includes(kind)){
   if(!/^[0-9]{1,16}$/.test(number))throw Error('Enter an extension number using digits only.');
   if([...graph.nodes.values()].some(n=>n.number===number)||[...saved.values()].some(f=>f.doc.nodes.some(n=>n.number===number)))throw Error('Extension number already exists in PBX or another draft.');
 }else if(kind==='departments'||kind==='hangup')number='';
 else if(kind==='external'&&!/^[0-9]{2,32}$/.test(number))throw Error('Enter an outside number using digits only.');
 else if(kind==='voicemail'&&![...graph.nodes.values()].some(n=>n.kind==='users'&&n.number===number&&n.row.VMEnabled===true))throw Error('Select a voicemail-enabled user.');
 const node={id:'entry:'+id,kind,label:kind==='hangup'?'End call':name,number,row:{},imported:false,x:52,y:24,w:216,h:70};
 return {id,entryId:node.id,name,number,kind,department:kind==='departments',doc:{nodes:[node],edges:[],truncated:false}};
}
