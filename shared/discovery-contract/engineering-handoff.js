import {compatibility} from './discovery-blf.js';
// Derived review only. This does not translate or authorise deployment.
import {handoffReport,WORKFLOW_SECTIONS,findingKey} from './project-model.js?v=4.15.0';
import {userName,effectiveSite} from './discovery-records.js?v=2.6.0';
import {PALETTE_KINDS,refreshReferences,discoveryGraph} from './discovery-flow-model.js?v=4.9.0';
export function engineeringReview(project){
 const base=handoffReport(project),findings=[];
 const add=(severity,section,subject,message,entityType='',entityId='')=>findings.push({severity,section,subject,message,...(entityType?{entityType,entityId}:{})});
 const result=(summary={},sections=[])=>{
  const overrideMap=new Map((Array.isArray(project.review?.overrides)?project.review.overrides:[]).map(item=>[item.findingId,item]));
  const reviewed=findings.map(f=>{
   const id=findingKey(f),override=overrideMap.get(id);
   return {...f,id,overridden:!!override,overrideReason:override?.reason||'',overrideAt:override?.createdAt||''};
  });
  const active=reviewed.filter(f=>f.severity==='blocker'&&!f.overridden);
  const accepted=reviewed.filter(f=>f.severity==='blocker'&&f.overridden);
  const complete=WORKFLOW_SECTIONS.filter(key=>project.requirements?.sections?.[key]?.status==='complete'&&!active.some(f=>f.section===key)).length;
  const reviewedSections=sections.map(row=>{
   const group=reviewed.filter(f=>f.section===row.key);
   const blockers=group.filter(f=>f.severity==='blocker'&&!f.overridden).length;
   const overrides=group.filter(f=>f.severity==='blocker'&&f.overridden).length;
   const reviewItems=group.filter(f=>f.severity==='review').length;
   return {...row,status:row.status==='complete'&&blockers?'awaiting-information':row.status,blockers,overrides,reviewItems};
  });
  return {valid:base.valid,ready:base.valid&&active.length===0,blockers:active.length,overrides:accepted.length,totalBlockers:active.length+accepted.length,reviewItems:reviewed.filter(f=>f.severity==='review').length,findings:reviewed,summary:{...summary,complete},sections:reviewedSections,offline:base.offline,live:base.live,deploymentPermitted:false};
 };
 if(!base.valid){for(const e of base.errors)add('blocker','review','Project format',e);return result()}
 const {customer,records,telephony,callFlows,sections}=project.requirements;
 const {dids}=telephony;
 const complete=WORKFLOW_SECTIONS.filter(k=>sections[k].status==='complete').length;
 const summary={complete,totalSections:WORKFLOW_SECTIONS.length,sites:records.sites.length,departments:records.departments.length,users:records.users.length,handsets:records.handsets.reduce((n,h)=>n+h.quantity,0),dids:dids.length,ports:0,flows:callFlows.length,blocks:callFlows.reduce((n,f)=>n+f.doc.nodes.length,0)};
 for(const key of WORKFLOW_SECTIONS)if(sections[key].status!=='complete')add('blocker',key,'Consultation status','Section has not been marked Complete. Confirm requirements or that the section is not applicable.');
 for(const [key,label] of [['name','Company Name'],['reference','Project Ticket #']])if(!customer[key].trim())add('blocker','customer',label,'Not provided.');
 for(const [key,label] of [['contact','Site Contact Name'],['contactNumber','Site Contact Number']])if(!customer[key].trim())add('review','customer',label,'Confirm the site contact before cutover.');
 for(const s of records.sites)if(!s.address.trim())add('review','sites',s.name,'Site address not documented.');
 for(const d of records.departments){
  if(!d.officeHours.timezone)add('review','departments',d.name,'Confirm the intended time zone or inherited PBX time zone.');
  if(Object.values(d.officeHours.days).some(day=>day.status==='unknown'))add('blocker','departments',d.name,'Office hours are not confirmed for every day.');
 }
 for(const u of records.users){
  const name=userName(u);
  if(!u.extension)add('review','users',name,'Allocate an extension during engineering.');
  if(!u.email.trim())add('review','users',name,'Confirm whether an email address is required.');
  if(!u.departmentId)add('review','users',name,'Confirm department assignment.');
  if(!effectiveSite(records,u)&&records.sites.length>1)add('review','users',name,'Confirm site assignment.');
 }
 for(const h of records.handsets){
  if([h.make,h.model].some(v=>/^(tbd|unknown|not specified)$/i.test(v.trim())))add('review','handsets',h.make+' '+h.model,'Confirm make and model before provisioning.');
  if(!h.userId)add('review','handsets',h.make+' '+h.model,'Confirm allocation or spare stock (quantity '+h.quantity+').');
 }
 for(const assignment of project.requirements.blf.assignments){
  const template=project.requirements.blf.templates.find(t=>t.id===assignment.templateId),u=records.users.find(u=>u.id===assignment.userId);
  for(const h of records.handsets.filter(h=>h.userId===u.id)){const problem=compatibility(template,h);if(problem)add(problem.includes('exceed')?'blocker':'review','handsets',userName(u)+' · '+h.make+' '+h.model,problem+' for BLF template '+template.name+'.')}
 }
 const routed=new Set(callFlows.flatMap(f=>f.didIds));
 for(const d of dids){
  const name=d.number||'Unallocated new number';
  if(d.requirement==='unknown')add('blocker','numbers',name,'Confirm Port, Retain or New requirement.','did',d.id);
  if(!d.number)add('review','numbers',name,'Allocate number during engineering.','did',d.id);
  if(!routed.has(d.id))add('review','numbers',name,d.destination.trim()?'Confirm structured routing for documented destination: '+d.destination:'Confirm inbound destination or outbound-only use.','did',d.id);
 }
 for(const issue of base.issues)add('blocker','callFlows','Call flow requirements',issue);
 const graph=discoveryGraph(records);
 for(const f of callFlows){
  const doc=refreshReferences(f.doc,graph),nodes=doc.nodes;
  const reached=new Set(),pending=f.entryId?[f.entryId]:[];
  while(pending.length){const id=pending.pop();if(reached.has(id))continue;reached.add(id);for(const e of doc.edges)if(e.from===id)pending.push(e.to);}
  for(const n of nodes){
   const subject=f.name+' · '+n.label;
   if(f.entryId&&!reached.has(n.id))add('review','callFlows',subject,'Block is not reachable from this flow’s entry point. Confirm intended use.');
   if(!n.imported&&['ivrs','ringGroups','pagingGroups','queues'].includes(n.kind)&&!n.number)add('review','callFlows',subject,'Allocate an extension during engineering.');
   if(!PALETTE_KINDS.includes(n.kind))add('review','callFlows',subject,'Legacy component requires explicit deployment mapping.');
  }
 }
 if(sections.actions.notes.trim())add('review','actions','Outstanding actions','Review the documented actions and confirm ownership before deployment.');
 return result(summary,WORKFLOW_SECTIONS.map(key=>({key,status:sections[key].status,blockers:findings.filter(f=>f.section===key&&f.severity==='blocker').length,reviewItems:findings.filter(f=>f.section===key&&f.severity==='review').length})));
}
export function filterFindings(findings,{severity='all',section='all',search='',page=1,pageSize=15}={}){
 const q=search.trim().toLowerCase();
 const matching=findings.filter(f=>(severity==='all'||f.severity===severity)&&(section==='all'||f.section===section)&&(!q||[f.subject,f.message,f.section,f.overrideReason].some(v=>(v||'').toLowerCase().includes(q))));
 const pages=Math.max(1,Math.ceil(matching.length/pageSize)),current=Math.max(1,Math.min(pages,Math.floor(Number(page)||1)));
 return {rows:matching.slice((current-1)*pageSize,current*pageSize),total:matching.length,pages,page:current};
}
