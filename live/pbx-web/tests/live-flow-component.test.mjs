import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph} from '../public/live-flow-model.js';
import {componentGraph} from '../public/live-inbound-model.js';
import {createDraftHistory,seedDraft} from '../public/live-flow-draft-model.js';
import {componentLibrary,filterLibrary,importBranch,validateComponents,componentUsage} from '../public/live-flow-component-model.js';
const wrap=rows=>({status:'ok',rows});
function graph(){return componentGraph(buildGraph({departments:wrap([{Id:1,Number:'GRP0001',Name:'Sales',OfficeRoute:{Route:{To:'IVR',Number:'800'}}},{Id:2,Number:'GRP0002',Name:'Support'}]),ivrs:wrap([{Id:80,Number:'800',Name:'Reception',IVRType:'Default',Forwards:[{Input:'1',ForwardType:'Queue',ForwardDN:'801'},{Input:'2',ForwardType:'Extension',ForwardDN:'901'}]}]),queues:wrap([{Id:81,Number:'801',Name:'Sales Queue',Agents:[{Number:'901'}],ForwardNoAnswer:{To:'IVR',Number:'800'}}]),users:wrap([{Id:91,Number:'901',FirstName:'Test',VMEnabled:true}]),ringGroups:wrap([]),peers:wrap([{Id:90,Number:'700',Name:'Parking',Type:'Parking'}])}));}
const empty=()=>({nodes:[],edges:[],truncated:false});
const entry=(g,id,saved=new Map(),flow='b')=>componentLibrary(g,saved,flow).find(e=>e.id===id);
function newDraft(){
 const h=createDraftHistory(empty(),'a'),id=h.add('queues',0,0);h.edit(id,'Draft queue','802');
 const term=h.add('hangup',0,160);h.connect(id,term,'No answer / overflow');
 return {id,term,doc:h.doc};
}
test('library searches name, number, type and source; unsupported peers excluded',()=>{
 const g=graph(),lib=componentLibrary(g,new Map(),'b');
 assert.equal(filterLibrary(lib,'800')[0].id,'ivrs:80');assert.equal(filterLibrary(lib,'sales','queues').length,1);
 assert.equal(filterLibrary(lib,'','all','Draft').length,0);
 assert(!lib.some(e=>e.id==='peers:90'));
});
test('existing import includes downstream routes, cycles and destination users but not agents',()=>{
 const g=graph(),r=importBranch(empty(),entry(g,'departments:1'),-50,100);
 assert.equal(r.added,4);assert.equal(r.doc.nodes.find(n=>n.id==='departments:1').x,-50);
 assert(r.doc.edges.some(e=>e.from==='queues:81'&&e.to==='ivrs:80'));
 assert(!r.doc.edges.some(e=>e.kind==='membership'));assert.equal(new Set(r.doc.nodes.map(n=>n.id)).size,4);
 assert(r.doc.nodes.every(n=>n.imported));
});
test('join point retains original position and edited outgoing routes',()=>{
 const g=graph(),h=createDraftHistory(seedDraft(g,'queues:81'));
 h.disconnect('queues:81','ivrs:80','No answer / overflow','route');h.move('ivrs:80',700,400);
 const before=h.doc,r=importBranch(before,entry(g,'departments:1'),0,0);
 assert.equal(r.added,1);assert.equal(r.doc.nodes.find(n=>n.id==='ivrs:80').x,700);
 assert(!r.doc.edges.some(e=>e.from==='queues:81'&&e.to==='ivrs:80'));
 assert(r.doc.edges.some(e=>e.from==='departments:1'&&e.to==='ivrs:80'));
 assert.deepEqual(before,h.doc);
});
test('branch import is a single undo/redo operation; duplicate root rejected',()=>{
 const g=graph(),h=createDraftHistory(empty()),e=entry(g,'ivrs:80'),r=importBranch(h.doc,e,20,30);
 h.importDocument(r.doc);assert.throws(()=>importBranch(h.doc,e,0,0),/already/);
 h.undo();assert.equal(h.doc.nodes.length,0);h.redo();assert.deepEqual(h.doc,r.doc);
});
test('draft component reuse retains identity, non-imported status and downstream routing',()=>{
 const g=graph(),d=newDraft(),saved=new Map([['a',{name:'Flow A',doc:d.doc}]]);
 const e=entry(g,d.id,saved),r=importBranch(empty(),e,40,50);
 assert.equal(e.source,'Draft');assert.deepEqual(e.owners,['Flow A']);assert.equal(r.added,2);
 assert(r.doc.nodes.some(n=>n.id===d.term&&!n.imported));assert(r.doc.edges.some(e=>e.from===d.id&&e.to===d.term));
 assert(validateComponents(r.doc,g,saved,'b'));
 assert.deepEqual(filterLibrary(componentLibrary(g,saved,'b'),'Flow A','queues','Draft').map(e=>e.id),[d.id]);
});
test('component IDs unique across flows and reopen after original block removed',()=>{
 const a=createDraftHistory(empty(),'a'),b=createDraftHistory(empty(),'b'),x=a.add('queues',0,0),y=b.add('queues',0,0);
 a.remove(x);const reopened=createDraftHistory(a.doc,'a'),z=reopened.add('queues',0,0);
 assert.equal(new Set([x,y,z]).size,3);
});
test('new components cannot duplicate imported or other draft extension numbers',()=>{
 const g=graph(),d=newDraft(),saved=new Map([['a',{name:'A',doc:d.doc}]]),h=createDraftHistory(empty(),'b'),id=h.add('ivrs',0,0);
 h.edit(id,'Duplicate','800');assert.throws(()=>validateComponents(h.doc,g,saved,'b'),/already belongs/);
 h.edit(id,'Duplicate','802');assert.throws(()=>validateComponents(h.doc,g,saved,'b'),/already belongs/);
 h.edit(id,'Unique','803');assert(validateComponents(h.doc,g,saved,'b'));
 const q=h.add('queues',0,100);h.edit(q,'Duplicate in canvas','803');assert.throws(()=>validateComponents(h.doc,g,saved,'b'),/already belongs/);
});
test('shared new component cannot diverge in properties or routes',()=>{
 const g=graph(),d=newDraft(),saved=new Map([['a',{name:'A',doc:d.doc}]]);
 const r=importBranch(empty(),entry(g,d.id,saved),0,0).doc;
 r.nodes.find(n=>n.id===d.id).label='Changed';assert.throws(()=>validateComponents(r,g,saved,'b'),/Shared component/);
 r.nodes.find(n=>n.id===d.id).label='Draft queue';r.edges=[];assert.throws(()=>validateComponents(r,g,saved,'b'),/Shared component/);
});
test('shared conflicts in stored definitions block reuse',()=>{
 const g=graph(),d=newDraft(),other=structuredClone(d.doc);other.nodes[0].label='Conflict';
 const saved=new Map([['a',{name:'A',doc:d.doc}],['b',{name:'B',doc:other}]]);
 const e=entry(g,d.id,saved,'c');assert(e.conflict);assert.throws(()=>importBranch(empty(),e,0,0),/conflicting/);
});
test('shared usage excludes active flow and surviving reference remains reusable',()=>{
 const g=graph(),d=newDraft(),saved=new Map([['a',{name:'A',doc:d.doc}],['b',{name:'B',doc:structuredClone(d.doc)}]]);
 assert.equal(componentUsage(saved,'a').get(d.id).length,1);
 saved.delete('a');assert(entry(g,d.id,saved,'c'));
});
test('branch size cap rejects atomically and bounded saved branches cannot be reused',()=>{
 const g=graph(),doc={nodes:Array.from({length:98},(_,i)=>({id:'n'+i,kind:'hangup',label:'End',number:'',row:{},x:i,y:0,w:216,h:70})),edges:[],truncated:false};
 assert.throws(()=>importBranch(doc,entry(g,'ivrs:80'),0,0),/100-block/);
 assert.equal(doc.nodes.length,98);
 const d=newDraft();d.doc.truncated=true;const saved=new Map([['a',{name:'A',doc:d.doc}]]);
 assert.throws(()=>importBranch(empty(),entry(g,d.id,saved),0,0),/bounded/);
});
test('unallocated downstream objects accepted, invalid number and voicemail rejected',()=>{
 const g=graph(),h=createDraftHistory(empty(),'b'),id=h.add('queues',0,0);
 assert(validateComponents(h.doc,g,new Map(),'b'));h.edit(id,'Queue','8x');assert.throws(()=>validateComponents(h.doc,g,new Map(),'b'),/digits/);
 const v=createDraftHistory(empty(),'b'),mail=v.add('voicemail',0,0);v.edit(mail,'Mailbox','999');assert.throws(()=>validateComponents(v.doc,g,new Map(),'b'),/voicemail-enabled/);
 v.edit(mail,'Mailbox','901');assert(validateComponents(v.doc,g,new Map(),'b'));
});
