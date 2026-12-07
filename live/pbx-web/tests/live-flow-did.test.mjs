import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph} from '../public/live-flow-model.js';
import {buildInboundCatalogue,componentGraph} from '../public/live-inbound-model.js';
import {makeDidInventory,didError} from '../public/live-flow-wizard-model.js';
import {planDidChanges,applyDidPlan,discardGroup} from '../public/live-flow-did-model.js';
const wrap=rows=>({status:'ok',rows});
const a='departments:4',b='departments:5',c='departments:6';
const key=n=>JSON.stringify(['trunks:1',n]);
function fixture(){
 const numbers=['01234567890','00002','00003','00004','00005'];
 const to=Number=>({To:'RoutePoint',Type:'Group',Number});
 const data={trunks:wrap([{Id:1,Number:'10000',ExternalNumber:numbers[0],DidNumbers:numbers,Gateway:{Name:'Aatrox'}}]),departments:wrap([{Id:4,Name:'Lab Preview85',Number:'GRP0004',OfficeRoute:{Route:{To:'IVR',Number:'800'}}},{Id:5,Name:'Lab Sales',Number:'GRP0005'},{Id:6,Name:'Lab Support',Number:'GRP0006'}]),rules:wrap([]),nativeDids:wrap([{TrunkId:1,Number:numbers[0],RoutingRule:{Id:10,OfficeHoursDestination:to('GRP0004')}},{TrunkId:1,Number:numbers[1],RoutingRule:null},{TrunkId:1,Number:numbers[2],RoutingRule:{OfficeHoursDestination:{To:'RoutePoint',Type:'RoutePoint',Number:'850'}}},{TrunkId:1,Number:numbers[3],RoutingRule:{Id:11,OfficeHoursDestination:to('GRP0006')}},{TrunkId:1,Number:numbers[4],RoutingRule:{Id:12,OfficeHoursDestination:to('GRP0006'),OutOfOfficeHoursDestination:to('GRP0004'),AlterDestinationDuringOutOfOfficeHours:true}}]),ivrs:wrap([{Id:80,Number:'800',Name:'Main IVR'}]),users:wrap([]),queues:wrap([]),ringGroups:wrap([]),peers:wrap([])};
 const graph=buildGraph(data),catalogue=buildInboundCatalogue(graph,data);
 return {catalogue,graph:componentGraph(graph)};
}
const inv=(f,saved=new Map(),trunks=null)=>makeDidInventory(f.catalogue,trunks,'lab',saved);
const plan=(f,id,keys,saved=new Map(),trunks=null)=>planDidChanges(id,keys,inv(f,saved,trunks),f.catalogue,saved);
const apply=(f,p,saved=new Map())=>applyDidPlan(p,f.catalogue,saved,f.graph);
test('assign free DID only after plan application; original catalogue unchanged',()=>{
 const f=fixture(),saved=new Map(),before=structuredClone(f.catalogue),p=plan(f,b,[key('00002')],saved);
 assert.equal(p.changes[0].kind,'Assign');assert.equal(saved.size,0);
 const next=apply(f,p,saved);assert.deepEqual(next.get(b).dids.map(d=>d.number),['00002']);
 assert.deepEqual(f.catalogue,before);assert.equal(saved.size,0);
 assert.equal(inv(f,next).find(d=>d.number==='00002').owner,b);
});
test('atomic transfer of live department DID preserves routing objects and original owner',()=>{
 const f=fixture(),p=plan(f,b,[key('01234567890')]);
 assert.equal(p.changes[0].from,a);assert.equal(p.changes[0].originalOwner,a);assert.equal(p.changes[0].kind,'Transfer');
 assert(p.empty.some(x=>x.id===a));
 const next=apply(f,p);
 assert.equal(next.get(a).dids.length,0);assert.equal(next.get(b).dids.length,1);
 assert(next.get(a).doc.nodes.some(n=>n.id==='ivrs:80'));
 const item=inv(f,next).find(d=>d.number==='01234567890');assert.equal(item.owner,b);assert.equal(item.originalOwner,a);assert.equal(item.state,'reserved');
 assert(didError([item.key],inv(f,next),a));assert.equal(didError([item.key],inv(f,next),b),'');
 assert.deepEqual(new Set(discardGroup(b,next,f.catalogue)),new Set([a,b]));
});
test('multiple transfers plus assignment in one plan',()=>{
 const f=fixture(),next=apply(f,plan(f,b,[key('01234567890'),key('00004'),key('00002')]));
 assert.equal(next.size,3);assert.equal(next.get(b).dids.length,3);
 assert.equal(next.get(a).dids.length,0);assert.deepEqual(next.get(c).dids.map(d=>d.number),['00005']);
 assert.deepEqual(new Set(discardGroup(a,next,f.catalogue)),new Set([a,b,c]));
});
test('removal releases DID in draft but retains original PBX owner',()=>{
 const f=fixture(),next=apply(f,plan(f,a,[]));
 const item=inv(f,next).find(d=>d.number==='01234567890');
 assert.equal(item.owner,null);assert.equal(item.state,'available');assert.equal(item.originalOwner,a);
 const transferred=apply(f,plan(f,b,[item.key],next),next);
 assert.equal(inv(f,transferred).find(d=>d.key===item.key).owner,b);
 assert.deepEqual(new Set(discardGroup(a,transferred,f.catalogue)),new Set([a,b]));
});
test('review-required routes cannot be assigned, transferred or removed',()=>{
 const f=fixture();
 assert.throws(()=>plan(f,b,[key('00003')]),/routing review/);
 assert.throws(()=>plan(f,b,[key('00005')]),/routing review/);
 assert.throws(()=>plan(f,c,[key('00004')]),/cannot be removed/);
 assert.equal(plan(f,c,[key('00005'),key('00004')]).changes.length,0);
});
test('preserves saved canvas content and unrelated drafts when transferring',()=>{
 const f=fixture(),initial=apply(f,plan(f,b,[key('00002')]));
 initial.get(b).doc.nodes[0].x=345;
 const old=structuredClone(initial.get(b));
 const next=apply(f,plan(f,b,[key('00002'),key('01234567890')],initial),initial);
 assert.deepEqual(next.get(b).doc,old.doc);assert.deepEqual(initial.get(b),old);
});
test('transfer chain across multiple drafts discards as linked group',()=>{
 const f=fixture();let saved=apply(f,plan(f,b,[key('01234567890')]));
 saved=apply(f,plan(f,c,[key('00004'),key('00005'),key('01234567890')],saved),saved);
 assert.deepEqual(new Set(discardGroup(c,saved,f.catalogue)),new Set([a,b,c]));
 const restored=new Map(saved);for(const id of discardGroup(c,saved,f.catalogue))restored.delete(id);
 assert.equal(inv(f,restored).find(d=>d.number==='01234567890').owner,a);
});
test('missing draft DID cannot be selected and can be removed explicitly',()=>{
 const f=fixture(),snapshot={host:'lab',complete:true,trunks:[{id:'new:1',draft:true,originalNumbers:[],name:'Draft',main:'00009',dids:[]}]};
 const k=JSON.stringify(['new:1','00009']),saved=apply(f,plan(f,b,[k],new Map(),snapshot));
 assert.throws(()=>plan(f,b,[k],saved),/no longer present/);
 const next=apply(f,plan(f,b,[],saved),saved);assert.equal(next.get(b).dids.length,0);
});
test('duplicate selection and conflicting ownership blocked',()=>{
 const f=fixture();assert.throws(()=>plan(f,b,[key('00002'),key('00002')]),/Duplicate/);
 const saved=apply(f,plan(f,b,[key('00002')]));
 saved.set(c,{id:c,dids:[...f.catalogue.flows.find(x=>x.id===c).dids,{key:key('00002')}]});
 assert.throws(()=>plan(f,b,[key('00002')],saved),/Conflicting/);
});
test('changed review plan produces different signature',()=>{
 const f=fixture(),before=plan(f,b,[key('01234567890')]);
 const next=apply(f,plan(f,c,[key('00004'),key('00005'),key('01234567890')]));
 const after=plan(f,b,[key('01234567890')],next);
 assert.notEqual(before.signature,after.signature);
});
test('wizard assignment of previously released number linked to original draft on discard',()=>{
 const f=fixture(),saved=apply(f,plan(f,a,[]));
 const item=inv(f,saved).find(d=>d.number==='01234567890');
 saved.set('new-flow:1',{id:'new-flow:1',dids:[item]});
 assert.deepEqual(new Set(discardGroup(a,saved,f.catalogue)),new Set([a,'new-flow:1']));
});
