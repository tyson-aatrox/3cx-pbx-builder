import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph} from '../public/live-flow-model.js';
import {buildInboundCatalogue,componentGraph} from '../public/live-inbound-model.js';
import {createEntry,makeDidInventory,didError} from '../public/live-flow-wizard-model.js';
import {createDraftHistory} from '../public/live-flow-draft-model.js';
const wrap=rows=>({status:'ok',rows});
function fixture(){
 const c={trunks:wrap([{Id:1,Number:'10000',ExternalNumber:'01234567890',DidNumbers:['01234567890','00002','00003'],Gateway:{Name:'Aatrox'}}]),departments:wrap([{Id:4,Name:'Lab Preview85',Number:'GRP0004'},{Id:5,Name:'Lab Sales',Number:'GRP0005'}]),rules:wrap([]),nativeDids:wrap([{TrunkId:1,Number:'01234567890',RoutingRule:{OfficeHoursDestination:{To:'RoutePoint',Type:'Group',Number:'GRP0004'}}},{TrunkId:1,Number:'00002',RoutingRule:null},{TrunkId:1,Number:'00003',RoutingRule:{OfficeHoursDestination:{To:'RoutePoint',Type:'RoutePoint',Number:'850'}}}]),users:wrap([{Id:20,Number:'901',FirstName:'Lab',VMEnabled:true}]),ivrs:wrap([]),queues:wrap([]),ringGroups:wrap([]),peers:wrap([])};
 const graph=buildGraph(c);return {catalogue:buildInboundCatalogue(graph,c),graph:componentGraph(graph)};
}
const key=(t,n)=>JSON.stringify([t,n]);
test('assigned, unassigned and unresolved numbers retain distinct availability',()=>{
 const {catalogue}=fixture(),r=makeDidInventory(catalogue,null,'lab',new Map());
 assert.equal(r.find(x=>x.number==='01234567890').state,'assigned');
 assert.equal(r.find(x=>x.number==='00002').state,'available');
 assert.equal(r.find(x=>x.number==='00003').state,'review');
 assert(didError([key('trunks:1','01234567890')],r,'new-flow:1'));
 assert(didError([key('trunks:1','00003')],r,'new-flow:1'));
 assert.equal(didError([key('trunks:1','00002')],r,'new-flow:1'),'');
});
test('trunk drafts overlay existing inventory without guessing unknown imported routes',()=>{
 const {catalogue}=fixture(),snap={host:'lab',complete:true,trunks:[{id:1,draft:true,name:'Aatrox',main:'01234567890',originalNumbers:['01234567890','00002','00003','00009'],dids:[{number:'01234567890'},{number:'00009'},{number:'00004'}]},{id:'new:1',draft:true,originalNumbers:[],name:'New',main:'00005',dids:[{number:'00006'}]}]};
 const r=makeDidInventory(catalogue,snap,'lab',new Map());
 assert(!r.some(x=>x.number==='00002'));
 assert.equal(r.find(x=>x.number==='00009').state,'review');
 assert.equal(r.find(x=>x.number==='00004').state,'available');
 assert.equal(r.find(x=>x.number==='00005').state,'available');
 assert(!makeDidInventory(catalogue,snap,'other',new Map()).some(x=>x.number==='00005'));
});
test('saved drafts reserve DIDs, discard releases reservation, missing trunk draft invalidates reference',()=>{
 const {catalogue}=fixture(),f={id:'new-flow:1',dids:[{key:key('trunks:1','00002')}]},saved=new Map([[f.id,f]]);
 const r=makeDidInventory(catalogue,null,'lab',saved);
 assert(didError([f.dids[0].key],r,'new-flow:2'));
 assert.equal(didError([f.dids[0].key],r,f.id),'');
 assert.equal(didError([f.dids[0].key],makeDidInventory(catalogue,null,'lab',new Map()),'new-flow:2'),'');
 assert(didError([key('new:1','00006')],r,f.id));
});
test('existing department reuses identity and imported first object',()=>{
 const {graph}=fixture(),f=createEntry({mode:'existing',kind:'departments',name:'Sales',existingId:'departments:5'},graph,'new-flow:1',new Map());
 assert.equal(f.id,'departments:5');assert(f.doc.nodes[0].imported);
 assert.throws(()=>createEntry({mode:'existing',kind:'departments',name:'Sales',existingId:'departments:5'},graph,'new-flow:2',new Map([[f.id,f]])));
});
test('new entries start with editable first component and validate extension collisions',()=>{
 const {graph}=fixture(),f=createEntry({mode:'new',kind:'ivrs',name:'Main',number:'800'},graph,'new-flow:1',new Map());
 assert.equal(f.doc.nodes[0].number,'800');assert(!f.doc.nodes[0].imported);
 assert.throws(()=>createEntry({mode:'new',kind:'queues',name:'Other',number:'800'},graph,'new-flow:2',new Map([[f.id,f]])));
 assert.throws(()=>createEntry({mode:'new',kind:'queues',name:'Other',number:'901'},graph,'new-flow:2',new Map()));
 assert.throws(()=>createEntry({mode:'new',kind:'external',name:'Outside',number:'+61812345678'},graph,'new-flow:3',new Map()));
});
test('new department uses provisional identity and no fabricated GRP number',()=>{
 const {graph}=fixture(),f=createEntry({mode:'new',kind:'departments',name:'New department',number:'GRP9999'},graph,'new-flow:1',new Map());
 assert.equal(f.number,'');assert.equal(f.entryId,'entry:new-flow:1');assert(f.department);
});
test('voicemail requires discovered voicemail-enabled user',()=>{
 const {graph}=fixture();
 assert.equal(createEntry({mode:'new',kind:'voicemail',name:'Mailbox',number:'901'},graph,'new-flow:1',new Map()).number,'901');
 assert.throws(()=>createEntry({mode:'new',kind:'voicemail',name:'Mailbox',number:'902'},graph,'new-flow:1',new Map()));
});
test('reopened draft cannot reuse a saved block ID',()=>{
 const h=createDraftHistory({nodes:[],edges:[],truncated:false});h.add('queues',0,0);
 const reopened=createDraftHistory(h.doc),id=reopened.add('ringGroups',20,20);
 assert.notEqual(id,h.doc.nodes[0].id);
 assert.equal(new Set(reopened.doc.nodes.map(n=>n.id)).size,2);
});
test('multiple DIDs, empty selection and conflicting reservations',()=>{
 const {catalogue}=fixture(),r=makeDidInventory(catalogue,{host:'lab',complete:true,trunks:[{id:'new:1',draft:true,originalNumbers:[],name:'New',main:'00005',dids:[{number:'00006'}]}]},'lab',new Map());
 assert.equal(didError([key('new:1','00005'),key('new:1','00006')],r,'new-flow:1'),'');
 assert(didError([],r,'new-flow:1'));assert(didError([key('new:1','00005'),key('new:1','00005')],r,'new-flow:1'));
});
