import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGraph,graphLayout} from '../public/live-flow-model.js';
const wrap=rows=>({status:'ok',rows});
const fixture=()=>({
 trunks:wrap([{Id:1,Number:'10000',DidNumbers:['1234','5678'],Gateway:{Name:'Lab trunk'}}]),
 rules:wrap([{Id:2,Condition:'BasedOnDID',Data:'1234',TrunkDN:{Id:1},OfficeHoursDestination:{To:'IVR',Number:'800'},OutOfOfficeHoursDestination:{To:'VoiceMail',Number:'901'},AlterDestinationDuringOutOfOfficeHours:false}]),
 ivrs:wrap([{Id:3,Number:'800',Name:'Main IVR',Forwards:[{Input:'1',ForwardType:'Queue',ForwardDN:'801'},{Input:'2',ForwardType:'Extension',ForwardDN:'999'}],TimeoutForwardType:'EndCall',Timeout:15}]),
 queues:wrap([{Id:4,Number:'801',Name:'Sales',Agents:[{Number:'901'}],ForwardNoAnswer:{To:'IVR',Number:'800'}}]),
 users:wrap([{Id:5,Number:'901',FirstName:'Test'}]),
 departments:wrap([{Id:6,Number:'GRP0006',Name:'Lab Sales',OfficeRoute:{Route:{To:'Queue',Number:'801'}}}])
});
test('exact DID, inbound rule and IVR route resolve',()=>{const g=buildGraph(fixture());assert(g.edges.some(e=>e.from==='did:trunks:1:1234'&&e.to==='rules:2'));assert(!g.edges.some(e=>e.from==='did:trunks:1:5678'));assert(g.edges.some(e=>e.from==='rules:2'&&e.to==='ivrs:3'));assert(g.edges.some(e=>e.from==='ivrs:3'&&e.to==='queues:4'));});
test('membership and inactive override distinct from active routes',()=>{const g=buildGraph(fixture());assert(g.edges.some(e=>e.from==='queues:4'&&e.to==='users:5'&&e.kind==='membership'));assert(g.edges.some(e=>e.from==='rules:2'&&e.kind==='inactive'));});
test('missing destinations not guessed',()=>{const g=buildGraph(fixture());assert([...g.nodes.values()].some(n=>n.label==='Unresolved Extension'&&n.number==='999'));});
test('loop-safe graph preserves cycle',()=>{const g=buildGraph(fixture()),l=graphLayout(g,'ivrs:3');assert(l.edges.some(e=>e.from==='queues:4'&&e.to==='ivrs:3'));assert.equal(new Set(l.nodes.map(n=>n.id)).size,l.nodes.length);});
test('bounded graph flags truncation',()=>{const g=buildGraph(fixture());assert(graphLayout(g,'ivrs:3',1,1).truncated);});
test('empty PBX',()=>{const g=buildGraph({});assert.equal(g.nodes.size,0);assert.equal(g.edges.length,0);});
test('department route does not imply user membership routing',()=>{const g=buildGraph(fixture());assert(g.edges.some(e=>e.from==='departments:6'&&e.to==='queues:4'));assert(!g.edges.some(e=>e.from==='departments:6'&&e.to==='users:5'));});
import {isFlowRoot,canvasFit,canvasZoom,canvasPan} from '../public/live-flow-model.js';
test('inventory excludes individual extensions and system peers',()=>{
  const data=fixture();data.peers=wrap([{Id:9,Number:'700',Name:'Conference',Type:'Conference'},{Id:10,Number:'701',Name:'Parking',Type:'Parking'}]);
  const g=buildGraph(data);
  assert(!isFlowRoot(g.nodes.get('users:5')));
  assert(!isFlowRoot(g.nodes.get('peers:9')));
  assert(!isFlowRoot(g.nodes.get('peers:10')));
  assert(isFlowRoot(g.nodes.get('ivrs:3')));
});
test('unsupported destinations remain visible as terminal nodes',()=>{
  const data=fixture();data.departments.rows[0].OfficeRoute={Route:{To:'Extension',Type:'Conference',Number:'700',Name:'Conference'}};
  data.peers=wrap([{Id:9,Number:'700',Name:'Conference',Type:'Conference'}]);
  const g=buildGraph(data);
  assert(g.edges.some(e=>e.from==='departments:6'&&g.nodes.get(e.to).label==='Outside onboarding scope: Conference'));
});
test('advanced IVR shown only as outside scope destination',()=>{
  const data=fixture();data.ivrs.rows[0].IVRType='ScriptBased';const g=buildGraph(data);
  assert(!isFlowRoot(g.nodes.get('ivrs:3')));
  assert(g.edges.some(e=>e.from==='rules:2'&&g.nodes.get(e.to).label==='Outside onboarding scope: Main IVR'));
  assert(!g.edges.some(e=>e.from==='ivrs:3'));
});
test('members optional in diagram, preserved in graph',()=>{
  const g=buildGraph(fixture());assert(!graphLayout(g,'queues:4').edges.some(e=>e.kind==='membership'));
  assert(graphLayout(g,'queues:4',70,5,true).edges.some(e=>e.kind==='membership'));
});
test('fit centers and contains diagram even below previous zoom floor',()=>{
  const v=canvasFit({width:5000,height:2000},600,400);
  assert(v.zoom<.55);assert(v.x>=0&&v.y>=0);
  assert(v.x+5000*v.zoom<=600&&v.y+2000*v.zoom<=400);
});
test('zoom keeps pointer anchored and pan works on a fitted graph',()=>{
  const v={zoom:.5,x:40,y:20};const next=canvasZoom(v,1,100,120);
  assert.equal((100-v.x)/v.zoom,(100-next.x)/next.zoom);
  assert.equal((120-v.y)/v.zoom,(120-next.y)/next.zoom);
  assert.deepEqual(canvasPan(next,60,-20),{zoom:1,x:40,y:-100});
});
