import {createProject,parseProject,revise,VERSION} from './discovery-contract/project-model.js';

import {engineeringReview} from './discovery-contract/engineering-handoff.js';

export const WORKSPACE_FORMAT='aatrox.pbx-builder-workspace';
const WORKSPACE_VERSION=1;
const MAX_WORKSPACE_BYTES=12*1024*1024;
const freeze=value=>{
 if(value&&typeof value==='object'&&!Object.isFrozen(value)){
  for(const child of Object.values(value))freeze(child);
  Object.freeze(value);
 }
 return value;
};
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?
 Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
function parseSource(raw){
 const normalized=parseProject(raw);
 return {raw,originalSchema:JSON.parse(raw).schemaVersion,normalized};
}
function build(source,proposed){
 if(proposed.schemaVersion!==VERSION)throw Error('Proposed design must use the current Discovery contract.');
 if(source&&(source.normalized.projectId!==proposed.projectId||
  source.normalized.createdAt!==proposed.createdAt||
  source.normalized.revision>proposed.revision))throw Error('Design does not match the original Discovery project.');
 return freeze({format:WORKSPACE_FORMAT,version:WORKSPACE_VERSION,source,proposed});
}

// Pure consultation import; this module never authorises or executes deployment.
export function importDiscoveryHandover(raw){
 const source=parseSource(raw);
 return build(source,structuredClone(source.normalized));
}
export function createEngineeringProject(id,now){
 return build(null,createProject(id,now));
}
export function replaceProposed(workspace,candidate,now){
 const current=reopenEngineeringProject(serializeEngineeringProject(workspace));
 const next=parseProject(JSON.stringify(candidate));
 if(next.projectId!==current.proposed.projectId||
  next.createdAt!==current.proposed.createdAt||
  next.revision!==current.proposed.revision||
  next.updatedAt!==current.proposed.updatedAt)throw Error('Design identity or revision changed outside the engineering workspace.');
 if(same(next,current.proposed))return current;
 return build(current.source,revise(next,now));
}
export function serializeEngineeringProject(workspace){
 if(!exact(workspace,['format','version','source','proposed'])||
  workspace.format!==WORKSPACE_FORMAT||workspace.version!==WORKSPACE_VERSION)
  throw Error('Invalid engineering workspace.');
 const raw=JSON.stringify({format:WORKSPACE_FORMAT,version:WORKSPACE_VERSION,
  sourceRaw:workspace.source===null?null:workspace.source.raw,proposed:workspace.proposed});
 // Revalidate before persistence; never persist unvalidated source or proposed data.
 reopenEngineeringProject(raw);
 return raw;
}
export function reopenEngineeringProject(raw){
 if(typeof raw!=='string'||raw.length>MAX_WORKSPACE_BYTES||
  new TextEncoder().encode(raw).length>MAX_WORKSPACE_BYTES)throw Error('Invalid or oversized engineering workspace.');
 let p;try{p=JSON.parse(raw)}catch{throw Error('Invalid engineering workspace JSON.')}
 if(!exact(p,['format','version','sourceRaw','proposed'])||p.format!==WORKSPACE_FORMAT||
  p.version!==WORKSPACE_VERSION)throw Error('Unsupported engineering workspace format or version.');
 if(p.sourceRaw!==null&&typeof p.sourceRaw!=='string')throw Error('Invalid original handover.');
 if(p.proposed?.schemaVersion!==VERSION)throw Error('Unsupported proposed design version.');
 return build(p.sourceRaw===null?null:parseSource(p.sourceRaw),parseProject(JSON.stringify(p.proposed)));
}

// Consultation delta only; no row here is a PBX create/update/delete instruction.
export function summarizeChanges(workspace){
 const p=workspace.proposed.requirements,b=workspace.source?.normalized.requirements;
 const rows=[];
 const compare=(section,before,after)=>{if(!same(before,after))rows.push({section,change:before===undefined?'added':after===undefined?'removed':'changed'});};
 const collection=(section,before=[],after=[],key='id')=>{
  const old=new Map(before.map(row=>[row[key],row])),next=new Map(after.map(row=>[row[key],row]));
  for(const id of [...new Set([...old.keys(),...next.keys()])].sort()){
   const left=old.get(id),right=next.get(id);
   if(!same(left,right))rows.push({section,id,change:!left?'added':!right?'removed':'changed',
    fields:[...new Set([...Object.keys(left||{}),...Object.keys(right||{})])].filter(k=>!same(left?.[k],right?.[k])).sort()});
  }
 };
 for(const name of ['sites','departments','users','handsets'])collection(name,b?.records[name],p.records[name]);
 collection('phoneNumbers',b?.telephony.dids,p.telephony.dids);
 // Legacy port information is retained for reference, not a porting workflow.
 collection('sourcePortingReference',b?.telephony.ports,p.telephony.ports);
 collection('callFlows',b?.callFlows,p.callFlows);
 collection('blfTemplates',b?.blf.templates,p.blf.templates);
 collection('blfAssignments',b?.blf.assignments,p.blf.assignments,'userId');
 compare('customer',b?.customer,p.customer);
 compare('consultationStatusAndNotes',b?.sections,p.sections);
 compare('acceptedOverrides',workspace.source?.normalized.review.overrides,workspace.proposed.review.overrides);
 return {baselineAvailable:!!b,sourceSchema:workspace.source?.originalSchema??null,
  sourceRevision:workspace.source?.normalized.revision??null,designRevision:workspace.proposed.revision,
  deploymentPermitted:false,changes:rows};
}

// Consultation findings and accepted exceptions are informational for engineering;
// this review is not a capability check or permission to deploy.
export function consultationReview(workspace){
 return engineeringReview(workspace.proposed);
}
