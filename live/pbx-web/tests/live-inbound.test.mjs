import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph,graphLayout} from '../public/live-flow-model.js';
import {buildInboundCatalogue,componentGraph,componentAllowed} from '../public/live-inbound-model.js';
const wrap=rows=>({status:'ok',rows});
function fixture(){
 return {trunks:wrap([{Id:1,Number:'10000',ExternalNumber:'1234',DidNumbers:['1234','1235','1236','1237','1238'],Gateway:{Name:'Lab'}}]),
 rules:wrap([
 {Id:11,Condition:'BasedOnDID',Data:'1234',TrunkDN:{Id:1},OfficeHoursDestination:{To:'Extension',Type:'Group',Number:'GRP0001'}},
 {Id:12,Condition:6,Data:'1235',TrunkDN:{Id:1},OfficeHoursDestination:{To:'Extension',Type:'Group',Number:'GRP0001'}},
 {Id:13,Condition:6,Data:'1236',TrunkDN:{Id:1},OfficeHoursDestination:{To:'IVR',Number:'800'}},
 {Id:14,Condition:6,Data:'1237',TrunkDN:{Id:1},OfficeHoursDestination:{To:'Queue',Number:'801'},OutOfOfficeHoursDestination:{To:'IVR',Number:'800'},AlterDestinationDuringOutOfOfficeHours:true}
 ]),
 departments:wrap([{Id:21,Number:'GRP0001',Name:'Sales',OfficeRoute:{Route:{To:'IVR',Number:'800'}}},{Id:22,Number:'GRP0002',Name:'Support'}]),
 ivrs:wrap([{Id:31,Number:'800',Name:'Main IVR',Forwards:[{Input:'1',ForwardType:'Queue',ForwardDN:'801'}],Groups:[{GroupId:22,Name:'Support'}]}]),
 queues:wrap([{Id:41,Number:'801',Name:'Queue'}]),users:wrap([]),ringGroups:wrap([]),peers:wrap([])};
}
const run=c=>buildInboundCatalogue(buildGraph(c),c);
test('each department is a flow; multiple DIDs on same first object grouped',()=>{
 const r=run(fixture());assert.equal(r.flows.length,3);
 assert.deepEqual(r.flows.find(f=>f.entryId==='departments:21').dids.map(d=>d.number),['1234','1235']);
 assert.equal(r.flows.find(f=>f.entryId==='departments:22').dids.length,0);
 assert.deepEqual(r.flows.find(f=>f.entryId==='ivrs:31').dids.map(d=>d.number),['1236']);
});
test('time exceptions and no exact DID rule are not silently assigned',()=>{
 const r=run(fixture());assert.equal(r.review[0].number,'1237');assert.match(r.review[0].reason,/time-based/);
 assert.equal(r.unassigned[0].number,'1238');
});
test('explicitly disabled override allows confirmed entry',()=>{
 const c=fixture();c.rules.rows[3].AlterDestinationDuringOutOfOfficeHours=false;
 const r=run(c);assert.equal(r.review.length,0);assert.equal(r.flows.find(f=>f.entryId==='queues:41').dids[0].number,'1237');
});
test('ambiguous exact rules retained for review',()=>{
 const c=fixture();c.rules.rows.push({...c.rules.rows[0],Id:99});const r=run(c);
 assert(r.review.some(d=>d.number==='1234'&&d.ruleIds.length===2));
});
test('incomplete rule inventory blocks confirmation',()=>{
 const c=fixture();c.rules.status='partial';const r=run(c);assert.equal(r.flows.length,2);assert(r.flows.every(f=>!f.dids.length));assert.equal(r.review.length,5);
});
test('main trunk number included once and missing explicit assignment distinguished',()=>{
 const c=fixture();c.trunks.rows[0].ExternalNumber='9999';const r=run(c);assert(r.unassigned.some(d=>d.number==='9999'));
});
test('component graph removes technical objects but preserves shared routing',()=>{
 const g=buildGraph(fixture()),cg=componentGraph(g);
 assert(![...cg.nodes.values()].some(n=>['dids','rules','trunks'].includes(n.kind)));
 assert(!componentAllowed(g.nodes.get('trunks:1')));
 const l=graphLayout(cg,'departments:21');assert(l.nodes.some(n=>n.id==='ivrs:31'));assert(l.nodes.some(n=>n.id==='queues:41'));
 assert(graphLayout(cg,'ivrs:31').nodes.some(n=>n.id==='queues:41'));
});
test('same DID on separate trunks retains distinct identity',()=>{
 const c=fixture();c.trunks.rows.push({Id:2,Number:'20000',DidNumbers:['1234'],Gateway:{Name:'Other'}});
 c.rules.rows.push({Id:88,Condition:6,Data:'1234',TrunkDN:{Id:2},OfficeHoursDestination:{To:'Extension',Type:'Group',Number:'GRP0001'}});
 const r=run(c),d=r.flows.find(f=>f.entryId==='departments:21').dids.filter(d=>d.number==='1234');assert.equal(d.length,2);assert.notEqual(d[0].key,d[1].key);
});
test('native association wins over legacy exact rule and resolves department DN',()=>{
 const c=fixture();c.nativeDids=wrap([{TrunkId:1,Number:'1236',RoutingRule:{Id:900,OfficeHoursDestination:{To:'Extension',Number:'GRP0002'}}}]);
 const r=run(c);assert(r.flows.find(f=>f.entryId==='departments:22').dids.some(d=>d.number==='1236'&&d.source==='Native DID assignment'));assert(!r.flows.some(f=>f.entryId==='ivrs:31'&&f.dids.some(d=>d.number==='1236')));
});
test('native route is usable even when separate rules collection is partial',()=>{
 const c=fixture();c.rules.status='partial';c.nativeDids=wrap([{TrunkId:1,Number:'1235',RoutingRule:{Id:900,OfficeHoursDestination:{To:'Extension',Type:'Group',Number:'GRP0001'}}}]);
 const r=run(c);assert(r.flows.find(f=>f.entryId==='departments:21').dids.some(d=>d.number==='1235'));
});
test('native office destination with time override is retained and warned',()=>{
 const c=fixture();c.nativeDids=wrap([{TrunkId:1,Number:'1237',RoutingRule:c.rules.rows[3]}]);
 const r=run(c);assert(r.flows.find(f=>f.entryId==='queues:41').dids.find(d=>d.number==='1237').warning);
});
test('native null assignment conflicts with legacy exact rule rather than guessing',()=>{
 const c=fixture();c.nativeDids=wrap([{TrunkId:1,Number:'1234',RoutingRule:null}]);
 const r=run(c);assert(r.review.some(d=>d.number==='1234'));assert(!r.flows.some(f=>f.dids.some(d=>d.number==='1234')));
});
test('native DID not in trunk string list is retained',()=>{
 const c=fixture();c.nativeDids=wrap([{TrunkId:1,Number:'000099',RoutingRule:{Id:900,OfficeHoursDestination:{To:'IVR',Number:'800'}}}]);
 assert(run(c).flows.find(f=>f.entryId==='ivrs:31').dids.some(d=>d.number==='000099'));
});

test('screenshot regression: native DID RoutePoint Group maps to Lab Preview85 GRP0004',()=>{
 const c=fixture();
 c.departments.rows.push({Id:24,Number:'GRP0004',Name:'Lab Preview85'});
 c.trunks.rows[0].DidNumbers=['01234567890'];c.trunks.rows[0].ExternalNumber='01234567890';
 c.nativeDids=wrap([{TrunkId:1,Number:'01234567890',RoutingRule:{Id:912,Condition:'BasedOnDID',Data:'01234567890',OfficeHoursDestination:{To:'RoutePoint',Type:'Group',Number:'GRP0004',Name:'Lab Preview85'}}}]);
 const r=run(c),f=r.flows.find(f=>f.entryId==='departments:24');
 assert.deepEqual(f.dids.map(d=>d.number),['01234567890']);
 assert.equal(r.review.length,0);assert.equal(r.unassigned.length,0);
 assert.equal(r.flows.filter(f=>f.dids.length).length,1);
});
test('numeric RoutePoint and Group enum values resolve to department',()=>{
 const c=fixture();c.nativeDids=wrap([{TrunkId:1,Number:'1234',RoutingRule:{OfficeHoursDestination:{To:12,Type:10,Number:'GRP0002'}}}]);
 assert(run(c).flows.find(f=>f.entryId==='departments:22').dids.some(d=>d.number==='1234'));
});
test('RoutePoint without peer type uses exact known department DN',()=>{
 const c=fixture();c.nativeDids=wrap([{TrunkId:1,Number:'1234',RoutingRule:{OfficeHoursDestination:{To:'RoutePoint',Number:'GRP0002'}}}]);
 assert(run(c).flows.find(f=>f.entryId==='departments:22').dids.some(d=>d.number==='1234'));
});
test('unrelated RoutePoint and name-only match remain outside scope',()=>{
 const c=fixture();c.nativeDids=wrap([{TrunkId:1,Number:'1234',RoutingRule:{OfficeHoursDestination:{To:'RoutePoint',Type:'RoutePoint',Number:'850',Name:'Sales'}}}]);
 const r=run(c);assert(r.review.some(d=>d.number==='1234'));assert(!r.flows.some(f=>f.dids.some(d=>d.number==='1234')));
});
test('ambiguous department number is not assigned',()=>{
 const c=fixture();c.departments.rows.push({Id:23,Number:'GRP0002',Name:'Other'});
 c.nativeDids=wrap([{TrunkId:1,Number:'1234',RoutingRule:{OfficeHoursDestination:{To:'RoutePoint',Type:'Group',Number:'GRP0002'}}}]);
 assert(run(c).review.some(d=>d.number==='1234'));
});
test('explicit incompatible peer and department-like number not mistaken for department',()=>{
 const c=fixture();c.nativeDids=wrap([{TrunkId:1,Number:'1234',RoutingRule:{OfficeHoursDestination:{To:'RoutePoint',Type:'Conference',Number:'GRP0002'}}}]);
 assert(run(c).review.some(d=>d.number==='1234'));
});
test('legacy exact DID routing also resolves department RoutePoint',()=>{
 const c=fixture();c.rules.rows[0].OfficeHoursDestination={To:'RoutePoint',Type:'Group',Number:'GRP0002'};
 assert(run(c).flows.find(f=>f.entryId==='departments:22').dids.some(d=>d.number==='1234'));
});
