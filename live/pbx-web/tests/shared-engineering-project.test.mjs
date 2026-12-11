import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject,withFindingOverride,WORKFLOW_SECTIONS} from '../../../shared/discovery-contract/project-model.js';
import {blankRecord,effectiveSite,deleteRecord} from '../../../shared/discovery-contract/discovery-records.js';
import {blankTemplate,assignBLF} from '../../../shared/discovery-contract/discovery-blf.js';
import {blankDid,blankPort,putTelephony,putInventoryDid} from '../../../shared/discovery-contract/discovery-telephony.js';
import {importDiscoveryHandover,createEngineeringProject,replaceProposed,serializeEngineeringProject,reopenEngineeringProject,summarizeChanges,consultationReview} from '../../../shared/engineering-project.js';
const id='aabbccdd-1234-4123-8123-123456789abc',created='2026-12-04T02:00:00.000Z',later='2026-12-04T02:01:00.000Z';
function fixture(){
 let p=createProject(id,created);
 p.requirements.customer.name='Synthetic Company';
 p.requirements.sections.users.notes='Confirm final extensions';
 const u={...blankRecord('users'),firstName:'Alex',extension:'101'};
 const v={...blankRecord('users'),firstName:'Sam',extension:'102'};
 const s={...blankRecord('sites'),name:'Office'};
 const d={...blankRecord('departments'),name:'Reception'};
 p.requirements.records.sites.push(s);p.requirements.records.departments.push(d);
 p.requirements.records.users.push({...u,departmentId:d.id},v);
 p.requirements.records.handsets.push({...blankRecord('handsets'),make:'Yealink',model:'T54W',userId:u.id});
 const t=blankTemplate('Reception','Yealink','T54W');
 t.keys[0]={type:'BLF',userId:v.id};
 t.keys[1]={type:'Custom Speed Dial',number:'12345',firstName:'Service',lastName:'Desk'};
 p.requirements.blf.templates.push(t);p.requirements.blf=assignBLF(p.requirements.blf,u.id,t.id);
 p.requirements.telephony=putTelephony(p.requirements.telephony,p.requirements.records,'dids',{...blankDid(),number:'0855500100',requirement:'retain'});
 p=withFindingOverride(p,{severity:'blocker',section:'customer',subject:'Company Name',message:'Not provided.'},'Synthetic approved exception.',created);
 return p;
}
test('schema 19 imports exact source bytes and all consultation data without authorising writes',()=>{
 const p=fixture(),raw=JSON.stringify(p,null,2),w=importDiscoveryHandover(raw);
 assert.equal(w.source.raw,raw);assert.equal(w.source.originalSchema,19);
 assert.deepEqual(w.proposed,p);assert.notEqual(w.proposed,w.source.normalized);
 assert.throws(()=>{w.source.normalized.requirements.records.users[0].extension='999';},TypeError);
 assert.equal(w.proposed.handoff.deploymentPermitted,false);
 assert.deepEqual(summarizeChanges(w).changes,[]);
 assert.deepEqual(reopenEngineeringProject(serializeEngineeringProject(w)),w);
});
test('schema 18 typed migration keeps source and custom speed dial label',()=>{
 const p=fixture();p.schemaVersion=18;
 const t=p.requirements.blf.templates[0],target=p.requirements.records.users[1].id;
 t.keys=[{type:'BLF',label:'Sam',target},{type:'Custom Speed Dial',label:'Service Desk',target:'12345'}];
 const raw=JSON.stringify(p),w=importDiscoveryHandover(raw);
 assert.equal(w.source.originalSchema,18);assert.equal(w.source.raw,raw);assert.equal(w.proposed.schemaVersion,19);
 assert.deepEqual(w.proposed.requirements.blf.templates[0].keys[1],{type:'Custom Speed Dial',number:'12345',firstName:'Service Desk',lastName:''});
 assert.deepEqual(summarizeChanges(w).changes,[]);
});
test('schema 16 migrates without replacing the identity, overrides or original source',()=>{
 const p=createProject(id,created);p.schemaVersion=16;delete p.requirements.blf;delete p.requirements.customer.contactEmail;
 const raw=JSON.stringify(p),w=importDiscoveryHandover(raw);
 assert.equal(w.source.raw,raw);assert.equal(w.proposed.projectId,id);assert.equal(w.proposed.schemaVersion,19);
 assert.deepEqual(w.proposed.requirements.blf,{templates:[],assignments:[]});
});
test('engineering edit produces stable-id delta without mutating source',()=>{
 const w=importDiscoveryHandover(JSON.stringify(fixture())),edit=structuredClone(w.proposed),u=edit.requirements.records.users[0];
 u.extension='103';const updated=replaceProposed(w,edit,later);
 assert.equal(updated.proposed.revision,2);assert.equal(updated.source.normalized.requirements.records.users[0].extension,'101');
 assert.deepEqual(summarizeChanges(updated).changes,[{section:'users',id:u.id,change:'changed',fields:['extension']}]);
 assert.equal(summarizeChanges(updated).deploymentPermitted,false);
 assert.deepEqual(reopenEngineeringProject(serializeEngineeringProject(updated)),updated);
});
test('invalid references, unexpected properties, future schema and write authorisation fail closed',()=>{
 for(const mutate of [p=>p.schemaVersion=99,p=>p.handoff.deploymentPermitted=true,p=>p.requirements.customer.password='synthetic',p=>p.requirements.blf.templates[0].keys[0].userId='missing',p=>p.requirements.records.users[0].departmentId='missing']){
  const p=fixture();mutate(p);assert.throws(()=>importDiscoveryHandover(JSON.stringify(p)));
 }
 assert.throws(()=>importDiscoveryHandover('null'));assert.throws(()=>importDiscoveryHandover(' '.repeat(2097153)));
});
test('saved workspace rejects source identity mismatch, forged writes and unknown fields',()=>{
 const w=importDiscoveryHandover(JSON.stringify(fixture()));
 for(const mutate of [p=>p.proposed.projectId='bbbbbbbb-1234-4123-8123-123456789abc',p=>p.proposed.handoff.deploymentPermitted=true,p=>p.extra=true,p=>p.version=99]){
  const p=JSON.parse(serializeEngineeringProject(w));mutate(p);assert.throws(()=>reopenEngineeringProject(JSON.stringify(p)));
 }
});
test('new engineering project has no Discovery baseline and no deployment permission',()=>{
 const w=createEngineeringProject(id,created);
 assert.equal(w.source,null);assert.equal(summarizeChanges(w).baselineAvailable,false);
 assert.equal(w.proposed.handoff.deploymentPermitted,false);
 assert.deepEqual(reopenEngineeringProject(serializeEngineeringProject(w)),w);
});

test('workflow simplification: independent user and DID sites and departments round-trip unchanged',()=>{
 const p=fixture(),r=p.requirements.records;
 const another={...blankRecord('sites'),name:'Another office'};
 r.sites.push(another);r.departments[0].siteId=r.sites[0].id;r.users[0].siteId=another.id;
 const did=p.requirements.telephony.dids[0];did.siteId=another.id;did.departmentId=r.departments[0].id;
 const raw=JSON.stringify(p),w=importDiscoveryHandover(raw);
 assert.deepEqual(w.proposed,p);
 assert.equal(effectiveSite(r,{...r.users[0],siteId:''}),'');
 assert.deepEqual(summarizeChanges(w).changes,[]);
 const edit=structuredClone(w.proposed);edit.requirements.records=deleteRecord(edit.requirements.records,'sites',r.sites[0].id);
 const next=replaceProposed(w,edit,later);
 assert.equal(next.proposed.requirements.records.departments[0].siteId,r.sites[0].id);
 assert.equal(next.proposed.requirements.records.users[0].siteId,another.id);
 assert.equal(next.source.raw,raw);
});
test('port is a numbering requirement and historical port metadata is preserved without requiring a carrier workflow',()=>{
 const p=createProject(id,created);p.requirements.customer.name='Synthetic Company';p.requirements.customer.reference='1';
 for(const k of WORKFLOW_SECTIONS)p.requirements.sections[k].status='complete';
 const did={...blankDid(),number:'0855500100',requirement:'port'};
 p.requirements.telephony=putInventoryDid(p.requirements.telephony,p.requirements.records,did);
 const w=importDiscoveryHandover(JSON.stringify(p));
 assert.equal(consultationReview(w).ready,true);assert.equal(consultationReview(w).deploymentPermitted,false);
 p.requirements.telephony=putTelephony(p.requirements.telephony,p.requirements.records,'ports',{...blankPort(),name:'Historic port',accountNumber:'SYNTHETIC',didIds:[did.id]});
 const withLegacy=importDiscoveryHandover(JSON.stringify(p));
 assert.deepEqual(withLegacy.proposed.requirements.telephony.ports,p.requirements.telephony.ports);
 assert.equal(consultationReview(withLegacy).ready,true);
});
