import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph} from '../public/live-flow-model.js';
import {seedDraft,createDraftHistory,draftBounds,canTarget,slot} from '../public/live-flow-draft-model.js';
const wrap=rows=>({status:'ok',rows});
const g=()=>buildGraph({ivrs:wrap([{Id:1,Name:'Reception',Number:'800',IVRType:'Default',Forwards:[{Input:'1',ForwardType:'Queue',ForwardDN:'801'}]}]),queues:wrap([{Id:2,Name:'Sales',Number:'801',Agents:[{Number:'901'}]}]),users:wrap([{Id:3,Number:'901',FirstName:'Test'}])});
const fresh=()=>createDraftHistory(seedDraft(g(),null));
test('seed clones graph and excludes membership by default',()=>{const graph=g(),seed=seedDraft(graph,'ivrs:1'),h=createDraftHistory(seed);assert.equal(seed.nodes.length,2);h.move('ivrs:1',10,20);h.disconnect('ivrs:1','queues:2','Key 1','route');assert.equal(graph.edges.length,2);assert.equal(seed.edges.length,1);assert(h.dirty);});
test('add and position new block, undo and redo',()=>{const h=fresh(),id=h.add('ivrs',20,30);assert.equal(h.doc.nodes[0].id,id);assert(h.dirty);h.undo();assert(!h.dirty);h.redo();assert.equal(h.doc.nodes[0].x,20);});
test('move one history step, undo to initial location',()=>{const h=fresh(),id=h.add('ivrs',20,30);h.move(id,-120,200);assert.equal(h.doc.nodes[0].x,-120);h.undo();assert.equal(h.doc.nodes[0].x,20);});
test('connect and disconnect named output',()=>{const h=fresh(),a=h.add('ivrs',0,0),b=h.add('queues',100,200);h.connect(a,b,'Key 1');assert.equal(h.doc.edges.length,1);h.disconnect(a,b,'Key 1','route');assert.equal(h.doc.edges.length,0);h.undo();assert.equal(h.doc.edges.length,1);});
test('duplicate output rejected and original imported timeout normalized',()=>{const h=createDraftHistory(seedDraft(g(),'ivrs:1'));const a=h.add('hangup',200,300);assert.throws(()=>h.connect('ivrs:1',a,'Key 1'));assert.equal(slot('No input (15s)'),'No input');assert.equal(slot('Out of office (override off)'),'Out of office');});
test('extensions are destination only',()=>{const h=fresh(),n=g().nodes.get('users:3'),a=h.add('users',0,0,n),b=h.add('ivrs',0,100);assert.throws(()=>h.connect(a,b,'Key 1'));h.connect(b,a,'Key 1');assert.equal(h.doc.edges.length,1);assert.throws(()=>h.edit(a,'Other','123'));});
test('unsupported destinations not addable',()=>{assert(!canTarget({kind:'terminal',row:{type:'Outside scope Parking'}}));const h=fresh();assert.throws(()=>h.add('parking',0,0));assert.throws(()=>h.add('peers',0,0,{id:'p',kind:'peers',label:'Conference',row:{unsupported:true}}));});
test('duplicate imported object rejected',()=>{const h=fresh(),n=g().nodes.get('ivrs:1');h.add(n.kind,0,0,n);assert.throws(()=>h.add(n.kind,0,0,n));});
test('new basic properties and redo invalidation',()=>{const h=fresh(),a=h.add('queues',0,0);h.edit(a,'Service','801');h.undo();assert(h.canRedo);h.edit(a,'Sales','802');assert(!h.canRedo);assert.equal(h.doc.nodes[0].label,'Sales');});
test('remove draft block removes associated edges and undo restores',()=>{const h=fresh(),a=h.add('ivrs',0,0),b=h.add('hangup',0,100);h.connect(a,b,'Key 1');h.remove(b);assert.equal(h.doc.edges.length,0);h.undo();assert.equal(h.doc.edges.length,1);});
test('bounds allow negative coordinates and auto layout handles cycles',()=>{const h=fresh(),a=h.add('ivrs',-300,-200),b=h.add('ivrs',0,0);h.connect(a,b,'Key 1');h.connect(b,a,'Key 1');assert(draftBounds(h.doc).minX<0);h.autoLayout();assert(h.doc.nodes.every(n=>Number.isFinite(n.x)&&Number.isFinite(n.y)));assert.equal(h.doc.edges.length,2);});
test('trunk cannot connect to arbitrary destination',()=>{const h=fresh(),a=h.add('trunks',0,0),b=h.add('queues',0,100);assert.throws(()=>h.connect(a,b,'Inbound rule'));const c=h.add('rules',0,200);h.connect(a,c,'Inbound rule');assert.equal(h.doc.edges.length,1);});
test('draft change tracking returns clean after undo all',()=>{const h=fresh(),a=h.add('ivrs',0,0),b=h.add('hangup',0,100);h.connect(a,b,'Key 1');assert.equal(h.changes().routesAdded,1);h.undo();h.undo();h.undo();assert(!h.dirty);assert.equal(h.doc.nodes.length,0);});
import {connectionOptions,connectionError,freeOutputs} from '../public/live-flow-draft-model.js';
test('drag options distinguish source and destination types',()=>{
 const h=fresh(),a=h.add('trunks',0,0),b=h.add('rules',0,100),c=h.add('queues',0,200);
 assert.deepEqual(connectionOptions(h.doc,a,b),['Inbound rule']);
 assert.deepEqual(connectionOptions(h.doc,a,c),[]);
 assert.deepEqual(connectionOptions(h.doc,b,c),['Office hours','Out of office','Holidays']);
 assert.deepEqual(connectionOptions(h.doc,c,c),[]);
});
test('occupied outputs excluded from connector choices; no mutation before commit',()=>{
 const h=fresh(),a=h.add('ivrs',0,0),b=h.add('queues',0,100),c=h.add('hangup',0,200);
 h.connect(a,b,'Key 1');const before=h.doc;
 assert(!connectionOptions(h.doc,a,c).includes('Key 1'));
 assert(freeOutputs(h.doc,a).includes('Key 2'));
 assert.deepEqual(h.doc,before);
 assert.match(connectionError(h.doc,a,c,'Key 1'),/already/);
 h.connect(a,c,'Key 2');h.undo();assert.deepEqual(h.doc,before);
});
test('one available output connects without chooser; all occupied disables port',()=>{
 const h=fresh(),a=h.add('dids',0,0),b=h.add('departments',0,100);
 assert.deepEqual(connectionOptions(h.doc,a,b),['DID route']);
 h.connect(a,b,'DID route');assert.deepEqual(freeOutputs(h.doc,a),[]);
});
import {connectorGeometry} from '../public/live-flow-draft-model.js';
test('connector leaves bottom and enters top in normal and reverse arrangements',()=>{
 const a={x:10,y:30,w:216,h:70};
 for(const b of [{x:320,y:300,w:216,h:70},{x:320,y:-100,w:216,h:70},{x:320,y:30,w:216,h:70}]){
   const g=connectorGeometry(a,b);assert(g.path.startsWith('M 118 100 V '));assert(g.path.endsWith('V '+b.y));assert(Number.isFinite(g.removeX)&&Number.isFinite(g.removeY));
 }
});
test('removing exact connector preserves other branches and undo restores',()=>{
 const h=fresh(),a=h.add('departments',0,0),b=h.add('ivrs',0,160);
 h.connect(a,b,'Office hours');h.connect(a,b,'Break time');
 h.disconnect(a,b,'Office hours','route');assert.equal(h.doc.edges.length,1);assert.equal(h.doc.edges[0].label,'Break time');
 h.undo();assert.equal(h.doc.edges.length,2);
});
test('parallel routes have separately positioned removal controls',()=>{
 const a={x:10,y:30,w:216,h:70},b={x:10,y:300,w:216,h:70};
 const left=connectorGeometry(a,b,0,-.5),right=connectorGeometry(a,b,1,.5);
 assert.notEqual(left.removeX,right.removeX);assert.notEqual(left.path,right.path);
});
import {inlineRouting,ACCEPT_ANYWAY_LABEL} from '../public/live-flow-model.js';
import {inlineRouteSettings} from '../public/live-flow-draft-model.js';
test('Accept Anyway remains in source settings, not graph nodes or edges',()=>{
 const graph=buildGraph({ivrs:wrap([{Id:21,Number:'820',Name:'Test IVR',IVRType:'Default',OutOfOfficeRoute:{Route:{To:'ProceedWithNoExceptions'}},BreakRoute:{Route:{To:'ProceedWithNoExceptions'}},HolidaysRoute:{Route:{To:'ProceedWithNoExceptions'}}}])});
 const n=graph.nodes.get('ivrs:21');
 assert.equal(graph.nodes.size,1);assert.equal(graph.edges.length,0);
 assert.equal(inlineRouting(n).length,3);
 assert.equal(n.row.OutOfOfficeRoute.Route.To,'ProceedWithNoExceptions');
 assert.equal(ACCEPT_ANYWAY_LABEL,'Accept Anyway');
 const h=createDraftHistory(seedDraft(graph,n.id)),b=h.add('queues',0,200);
 // IVR time-based output selection is added below.
 h.connect(n.id,b,'Out of office');
 assert.equal(inlineRouteSettings(h.doc,h.doc.nodes.find(x=>x.id===n.id)).find(x=>x.label==='Out of office').overridden,true);
 h.disconnect(n.id,b,'Out of office','route');
 assert.equal(inlineRouteSettings(h.doc,h.doc.nodes.find(x=>x.id===n.id)).find(x=>x.label==='Out of office').overridden,false);
 assert.equal(n.row.OutOfOfficeRoute.Route.To,'ProceedWithNoExceptions');
});
