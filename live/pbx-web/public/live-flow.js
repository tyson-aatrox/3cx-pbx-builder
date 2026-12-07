import {validateComponents} from './live-flow-component-model.js?v=0.29.1-preview9.3c4';
import {createDidManager} from './live-flow-did-manager.js?v=0.29.1-preview9.3c4';
import {applyDidPlan,discardGroup} from './live-flow-did-model.js?v=0.29.1-preview9.3c4';
import {createFlowWizard} from './live-flow-wizard.js?v=0.29.1-preview9.3c4';
import {makeDidInventory,didError,objectTypes} from './live-flow-wizard-model.js?v=0.29.1-preview9.3c4';
import {buildInboundCatalogue,componentGraph} from './live-inbound-model.js?v=0.29.1-preview9.3c4';
import {createFlowDraftEditor} from './live-flow-draft.js?v=0.29.1-preview9.3c4';
import {buildGraph,graphLayout,collectionNames,rootKinds,isFlowRoot,canvasFit,canvasZoom,canvasPan,inlineRouting,ACCEPT_ANYWAY_LABEL} from './live-flow-model.js?v=0.29.1-preview9.3c4';
const $=id=>document.getElementById(id);
const str=x=>String(x??'');
const esc=x=>str(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const labelFor={dids:'DID',trunks:'SIP trunk',rules:'Inbound rule',ivrs:'Digital receptionist',ringGroups:'Ring group',queues:'Queue',departments:'Department',users:'Extension',peers:'Other destination',terminal:'Destination'};
const palette={dids:'#c75225',trunks:'#c75225',rules:'#c75225',ivrs:'#7564bf',ringGroups:'#7564bf',queues:'#7564bf',departments:'#188471',users:'#3767a4',peers:'#64748b',terminal:'#64748b'};
export function createLiveFlowWorkspace(api,getState,getTrunkInventory=()=>null){
  let snapshot=null,graph=null,root=null,inspected=null,connection=null,epoch=0,busy=false,view={zoom:1,x:0,y:0},layout=null,pan=null,includeMembers=false,catalogue=null,flowPage=0;
  const saved=new Map();let activeDraft=null;
  const viewport=$('flowViewport'),surface=$('flowSurface'),draft=createFlowDraftEditor(saveActive,()=>{activeDraft=null;showOverview();},()=>saved);
  const inventory=()=>makeDidInventory(catalogue,getTrunkInventory(),getState()?.host,saved);
  const wizard=createFlowWizard(()=>({graph:componentGraph(graph),catalogue,saved,inventory:inventory()}),f=>openDraft(f,true));
  const flows=()=>[...(catalogue?.flows||[]).filter(f=>!saved.has(f.id)),...saved.values()].sort((a,b)=>Number(b.department)-Number(a.department)||a.name.localeCompare(b.name));
  const didManager=createDidManager(()=>({flows:flows(),inventory:inventory(),catalogue,saved}),plan=>{
    if(draft.isOpen())throw Error('Save or close the canvas before changing DID assignments.');
    const next=applyDidPlan(plan,catalogue,saved,componentGraph(graph));
    saved.clear();for(const [id,f] of next)saved.set(id,f);
    showOverview();
    status('DID assignment changes saved across affected flow drafts. No PBX changes made.');
  });
  function manageDids(id){if(graph&&catalogue&&!draft.isOpen()&&!wizard.isOpen())didManager.open(id);}
  function saveActive(doc){
    if(!activeDraft)throw Error('No active flow.');
    const f=activeDraft,node=doc.nodes.find(n=>n.id===f.entryId);
    if(!node)throw Error('The first routing object must remain in the flow.');
    validateComponents(doc,graph,saved,f.id);
    // Existing confirmed DIDs may remain unchanged; all newly assigned numbers must still be available.
    const current=inventory(),message=didError(f.dids.map(d=>d.key),current,f.id,false);
    if(message)throw Error(message);
    const keys=new Set(current.map(d=>d.key));
    if(f.dids.some(d=>!keys.has(d.key)))throw Error('A referenced DID is no longer in the trunk inventory.');
    if(!saved.has(f.id)&&!catalogue?.flows.some(x=>x.id===f.id)&&!f.dids.length)throw Error('Select at least one DID.');
    if(!node.imported&&['ivrs','ringGroups','queues'].includes(node.kind)){
      if(!/^[0-9]{1,16}$/.test(node.number))throw Error('Entry extension must contain digits only.');
      if([...graph.nodes.values()].some(n=>n.number===node.number)||[...saved.values()].some(x=>x.id!==f.id&&x.doc.nodes.some(n=>n.number===node.number&&n.id!==node.id)))throw Error('Entry extension already exists in another object.');
    }
    if(!node.imported&&node.kind==='departments'&&node.number)throw Error('New department numbers are allocated during provisioning; leave the number blank.');
    if(!node.imported&&node.kind==='external'&&!/^[0-9]{2,32}$/.test(node.number))throw Error('Outside number must contain digits only.');
    if(!node.imported&&node.kind==='voicemail'&&![...graph.nodes.values()].some(n=>n.kind==='users'&&n.number===node.number&&n.row.VMEnabled===true))throw Error('Select a valid voicemail box.');
    saved.set(f.id,{...f,number:node.number,doc:structuredClone(doc),draft:true});
    status('Call flow draft saved for this session. No PBX changes made.');
  }
  function openDraft(f,isNew=false){
    activeDraft=f;root=f.entryId;inspected=root;
    $('flowOverview').hidden=true;$('flowNewDraft').hidden=true;$('flowBack').hidden=false;$('flowEditDraft').hidden=true;
    inboundHeader(f);
    draft.open(componentGraph(graph),f.entryId,f.doc||null,isNew,f.id);
    const issue=didError(f.dids.map(d=>d.key),inventory(),f.id,false);if(issue)$('flowDraftNotice').textContent=issue+' Restore the referenced DID or discard this draft.';
  }
  $('flowNewDraft').onclick=()=>{if(graph&&catalogue&&!draft.isOpen())wizard.open();};
  $('flowEditDraft').onclick=()=>{const f=flows().find(x=>x.entryId===root);if(graph&&f)openDraft(f);};
  $('flowBack').onclick=()=>showOverview();
  function status(message,error=false){$('flowStatus').textContent=message;$('flowStatus').className='inline-status '+(error?'live-error':'live-good');}
  function reset(){
    didManager.close();wizard.close();draft.reset();saved.clear();activeDraft=null;catalogue=null;flowPage=0;epoch++;busy=false;snapshot=null;graph=null;root=null;inspected=null;layout=null;view={zoom:1,x:0,y:0};includeMembers=false;$('flowShowMembers').checked=false;
    for(const id of ['flowCounts','flowObjects','flowCoverageBody','flowSurface'])$(id).replaceChildren();
    showOverview();$('flowUnassignedRows').replaceChildren();$('flowTitle').textContent='Select a call flow';$('flowDetails').textContent='Select an object to inspect its configured destinations.';
    $('flowRefresh').disabled=false;status('Waiting for PBX discovery.');
  }
  function route(){
    const active=!!getState()?.connected&&location.hash==='#call-flows';
    $('callFlows').hidden=!active;$('callFlowsNav').classList.toggle('active',active);
    if(active)$('callFlowsNav').setAttribute('aria-current','page');else $('callFlowsNav').removeAttribute('aria-current');
    document.body.classList.toggle('pbx-flow-route',active);
    if(active&&!snapshot&&!busy)load();else if(active&&snapshot&&!draft.isOpen()&&!root)renderInventory();
  }
  function connectionChanged(state){
    if(state!==connection){reset();connection=state;}
    route();
  }
  async function load(){
    if(busy||draft.isOpen()||wizard.isOpen()||didManager.isOpen()||!getState()?.connected)return;
    if(saved.size&&!confirm('Discard all saved call flow drafts and refresh from 3CX?'))return;
    saved.clear();
    const ticket=++epoch,session=getState();busy=true;$('flowRefresh').disabled=true;
    // A failed refresh must not leave a stale graph presented as current.
    draft.setGraph(null,null);$('flowRefresh').disabled=true;
    snapshot=null;graph=null;catalogue=null;layout=null;showOverview();$('flowUnassignedRows').replaceChildren();surface.replaceChildren();$('flowObjects').replaceChildren();$('flowCounts').replaceChildren();$('flowCoverageBody').replaceChildren();
    $('flowDetails').textContent='Discovering configured destinations…';status('Discovering live call flows…');
    try{
      const data=await api('/api/live/call-flows');
      if(ticket!==epoch||session!==getState())return;
      if(!data.readOnly||data.host!==session.host||!data.collections)throw Error('Invalid discovery response');
      snapshot=data;graph=buildGraph(data.collections);
      const incomplete=Object.values(data.collections).filter(c=>c.status!=='ok').length;
      status('Imported from '+data.host+' · '+(incomplete?incomplete+' collection(s) partial or unavailable':'All requested collections loaded'),incomplete>0);
      $('flowCoverageBody').innerHTML=Object.entries(data.collections).map(([key,c])=>'<div><strong>'+esc(collectionNames[key]||key)+'</strong><span>'+esc(c.status==='ok'?'Loaded: '+c.rows.length:c.status+' · '+c.message)+'</span></div>').join('')+'<p>Configured routes only, not a simulation of runtime call handling. Only standard onboarding flows are listed. Extensions remain destinations and members, not independent workflows. Parking, echo tests, conferences, meeting bridges and advanced script routing are outside scope. Native DID RoutingRule associations are preferred. Unique exact rules are a fallback. Explicit native office-hours assignments with distinct time overrides are flagged. Default routes and patterns are not assumed to be explicit DID assignments. Department RoutePoints are resolved by exact department number. Department membership is not an inbound assignment. Dotted links are membership, not sequential call paths. Grey dashed routes are configured overrides marked off. Unresolved destinations and exact DID matches are labelled explicitly.</p>';
      catalogue=buildInboundCatalogue(graph,data.collections);
      $('flowCounts').innerHTML=[['Call flows',catalogue.flows.length],['Departments',catalogue.flows.filter(f=>f.department).length],['Confirmed DID entries',catalogue.flows.reduce((sum,f)=>sum+f.dids.length,0)],['No exact assignment',catalogue.unassigned.length],['Review required',catalogue.review.length+catalogue.flows.reduce((sum,f)=>sum+f.dids.filter(d=>d.warning).length,0)]].map(([name,count])=>'<div><strong>'+count+'</strong><span>'+esc(name)+'</span></div>').join('');
      showOverview();renderInventory();
    }catch(e){if(ticket===epoch&&session===getState()){status(e.message+' — refresh or reconnect.',true);$('flowDetails').textContent='Discovery unavailable.';}}
    finally{if(ticket===epoch){busy=false;$('flowRefresh').disabled=false;}}
  }
  $('flowType').innerHTML='<option value="all">All call flows</option><option value="department">Departments</option><option value="direct">Direct-entry flows</option>';
  function showOverview(){
    if(draft.isOpen())return;
    root=null;inspected=null;layout=null;draft.setGraph(graph,null);
    $('flowOverview').hidden=false;$('flowInboundHeader').hidden=true;$('flowDiscoveryLayout').hidden=true;
    $('flowBack').hidden=true;$('flowNewDraft').hidden=false;$('flowNewDraft').disabled=!graph||!catalogue;$('flowEditDraft').hidden=true;
    renderInventory();
  }
  function renderInventory(){
    const q=$('flowSearch').value.trim().toLowerCase(),kind=$('flowType').value;
    const rows=flows().filter(f=>(kind==='all'||(kind==='department'?f.department:!f.department))&&[f.name,f.number,...f.dids.map(d=>d.number)].some(v=>str(v).toLowerCase().includes(q)));
    if(catalogue){const all=flows();$('flowCounts').innerHTML=[['Call flows',all.length],['Departments',all.filter(f=>f.department).length],['Confirmed DID entries',catalogue.flows.reduce((sum,f)=>sum+f.dids.length,0)],['Saved drafts',saved.size],['Available DIDs',inventory().filter(d=>d.state==='available').length],['Review required',inventory().filter(d=>d.state==='review').length]].map(([n,c])=>'<div><strong>'+c+'</strong><span>'+esc(n)+'</span></div>').join('');}
    const available=new Set(inventory().map(d=>d.key));
    const pages=Math.max(1,Math.ceil(rows.length/25));flowPage=Math.max(0,Math.min(pages-1,flowPage));
    $('flowObjects').innerHTML=rows.slice(flowPage*25,(flowPage+1)*25).map(f=>'<tr><td><strong>'+esc(f.name)+'</strong><small>'+esc(f.number)+'</small></td><td>'+esc(objectTypes[f.kind]||labelFor[f.kind]||f.kind)+'</td><td>'+esc(f.dids.length?f.dids.slice(0,3).map(d=>d.number).join(', ')+(f.dids.length>3?' +'+(f.dids.length-3):''):'None confirmed')+'</td><td>'+esc(f.draft?(f.dids.some(d=>!available.has(d.key))?'Draft · DID missing':!f.dids.length?'Draft · no inbound DID':'Draft'):f.dids.some(d=>d.warning)?'Time routing review':f.dids.length?'DID linked':'No confirmed inbound DID')+'</td><td><button type="button" data-flow-id="'+esc(f.id)+'">'+(f.draft?'Edit draft':'View flow')+'</button><button type="button" data-flow-manage="'+esc(f.id)+'">Manage DIDs</button>'+(f.draft?'<button type="button" data-flow-discard="'+esc(f.id)+'">Discard</button>':'')+'</td></tr>').join('')||'<tr><td colspan="5">'+(catalogue?'No matching call flows.':'Waiting for discovery.')+'</td></tr>';
    $('flowListPage').textContent=(flowPage+1)+' / '+pages;$('flowListPrev').disabled=flowPage===0;$('flowListNext').disabled=flowPage>=pages-1;
    const pending=inventory().filter(d=>d.state==='review'||d.state==='available');
    $('flowUnassigned').hidden=!pending.length;
    $('flowUnassignedRows').innerHTML=pending.map(d=>'<div><strong>'+esc(d.number)+'</strong><span>'+esc(d.trunkName)+' · '+esc(d.reason||d.warning||'Available for assignment')+'</span></div>').join('');
  }
  function inboundHeader(flow){
    $('flowInboundHeader').hidden=false;
    $('flowInboundHeader').innerHTML='<div class="flow-inbound-meta"><strong>'+esc(flow.name)+'</strong><span>'+esc(flow.department?'Department · '+flow.number:'Direct-entry flow')+'</span></div><div class="flow-inbound-numbers"><strong>Inbound call</strong><div>'+ (flow.dids.length?flow.dids.map(d=>'<span class="flow-did-chip" title="'+esc([d.trunkName,d.source,d.warning].filter(Boolean).join(' · '))+'">'+esc(d.number)+'</span>').join(''):'<span>No confirmed DIDs assigned</span>')+'</div></div><div class="flow-entry-description">First routing object: <strong>'+esc(flow.doc?.nodes.find(n=>n.id===flow.entryId)?.label||flow.name)+'</strong><span>'+esc(flow.dids.some(d=>d.warning)?'Review: native office-hours assignment has time-based exceptions.':flow.draft||activeDraft?'Proposed assignment · draft only.':'Manage inbound assignments without changing routing objects.')+'</span>'+(activeDraft?'<small>Save or close the canvas to manage DIDs from the overview.</small>':'<button type="button" data-flow-manage="'+esc(flow.id)+'">Manage DIDs</button>')+'</div>';
  }
  function renderDetails(){
    const node=graph?.nodes.get(inspected);
    if(!node){$('flowDetails').textContent='Select a block to inspect its configuration.';return;}
    const visible=componentGraph(graph);const outgoing=visible.edges.filter(e=>e.from===inspected),incoming=visible.edges.filter(e=>e.to===inspected);
    const row=node.row;
    const attributes=[['Number',node.number],['Department membership',Array.isArray(row.Groups)?row.Groups.map(g=>g.Name).filter(Boolean).join(', '):null],['DIDs',Array.isArray(row.DidNumbers)?row.DidNumbers.join(', '):null],['Trunk',row.trunk],['Condition',row.Condition],['Rule data',row.Data],['Schedule type',row.Hours?.Type],['IVR type',row.IVRType],['Queue strategy',row.PollingStrategy],['Ring strategy',row.RingStrategy],['Ring time (s)',row.RingTime??row.RingTimeout],['Maximum wait (s)',row.MasterTimeout],['Maximum callers',row.MaxCallersInQueue],['Time zone',node.kind==='departments'?(row.TimeZoneId||'Global / inherited'):null],['Voicemail enabled',row.VMEnabled]].filter(([,v])=>v!==null&&v!==undefined&&v!=='');
    const inline=inlineRouting(node);
    const inlineHtml=inline.length?'<h4 class="flow-inline-heading">Routing settings</h4><div class="flow-inline-routes">'+inline.map(r=>'<div><span>'+esc(r.label)+'</span><strong>'+esc(ACCEPT_ANYWAY_LABEL)+'</strong></div>').join('')+'</div>':'';
    const renderLinks=(list,field)=>list.map(e=>{const n=graph.nodes.get(e[field]);return '<li><span>'+esc(e.label)+'</span><button type="button" data-flow-id="'+esc(n.id)+'">'+esc(n.label)+(n.number?' · '+esc(n.number):'')+'</button></li>'}).join('');
    $('flowDetails').innerHTML='<div class="flow-inspect-heading"><div><span class="section-note">Inspecting · '+esc(labelFor[node.kind]||node.kind)+'</span><h3>'+esc(node.label)+'</h3></div>'+(catalogue?.flows.some(f=>f.entryId===node.id)&&node.id!==root?'<button type="button" data-flow-open="'+esc(node.id)+'">Open as separate flow</button>':'')+'</div><div class="live-flow-attributes">'+attributes.map(([k,v])=>'<div><span>'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>').join('')+'</div>'+inlineHtml+'<div class="live-flow-relations"><div><h4>Configured destinations</h4>'+ (outgoing.length?'<ul>'+renderLinks(outgoing,'to')+'</ul>':'<p>No separate downstream destination.</p>')+'</div><div><h4>Referenced by</h4>'+(incoming.length?'<ul>'+renderLinks(incoming,'from')+'</ul>':'<p>No incoming reference discovered.</p>')+'</div></div>';
  }
  function updateZoom(){
    $('flowZoomLabel').textContent=Math.round(view.zoom*100)+'%';
    if(!layout)return;
    const canvas=surface.firstElementChild;
    if(canvas)canvas.style.transform='translate('+view.x+'px,'+view.y+'px) scale('+view.zoom+')';
  }
  function fit(){
    if(!layout)return;
    view=canvasFit(layout,viewport.clientWidth,viewport.clientHeight);
    updateZoom();
  }
  function zoomBy(factor,x=viewport.clientWidth/2,y=viewport.clientHeight/2){
    if(!layout)return;
    view=canvasZoom(view,view.zoom*factor,x,y);updateZoom();
  }
  function renderGraph(doFit=false){
    if(!graph||!root||!graph.nodes.has(root)){layout=null;surface.replaceChildren();$('flowTitle').textContent='No routing objects';renderDetails();return;}
    layout=graphLayout(componentGraph(graph),root,70,5,includeMembers);const positions=new Map(layout.nodes.map(n=>[n.id,n]));
    $('flowTitle').textContent=graph.nodes.get(root).label+(layout.truncated?' · bounded view':'');
    const edges=layout.edges.map((e,i)=>{
      const a=positions.get(e.from),b=positions.get(e.to);
      const x=a.x+a.w/2,y=a.y+a.h,tx=b.x+b.w/2,ty=b.y;
      let path, lx,ly;
      if(e.from===e.to){path='M '+(a.x+a.w)+' '+(a.y+40)+' C '+(a.x+a.w+42)+' '+(a.y+40)+' '+(a.x+a.w+42)+' '+(a.y-18)+' '+(a.x+a.w/2)+' '+a.y;lx=a.x+a.w+10;ly=a.y-5;}
      else if(ty<=y){const side=Math.max(a.x+a.w,b.x+b.w)+18+(i%4)*7;path='M '+(a.x+a.w)+' '+(a.y+a.h/2)+' H '+side+' V '+(b.y-12)+' H '+tx+' V '+ty;lx=side;ly=(a.y+b.y)/2;}
      else{const mid=(y+ty)/2+(i%5-2)*7;path='M '+x+' '+y+' V '+mid+' H '+tx+' V '+ty;lx=(x+tx)/2;ly=mid-5;}
      return '<g class="flow-edge '+esc(e.kind)+'"><path d="'+path+'" marker-end="url(#liveFlowArrow)"/><text x="'+lx+'" y="'+ly+'" text-anchor="middle">'+esc(e.label)+'</text></g>';
    }).join('');
    surface.innerHTML='<div class="live-flow-canvas" style="width:'+layout.width+'px;height:'+layout.height+'px"><svg class="live-flow-lines" width="'+layout.width+'" height="'+layout.height+'" aria-hidden="true"><defs><marker id="liveFlowArrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#8795a7"/></marker></defs>'+edges+'</svg>'+layout.nodes.map(n=>'<button type="button" class="live-flow-node'+(n.id===inspected?' selected':'')+'" data-flow-id="'+esc(n.id)+'" aria-pressed="'+(n.id===inspected)+'" style="left:'+n.x+'px;top:'+n.y+'px;width:'+n.w+'px;height:'+n.h+'px;--flow-accent:'+(palette[n.kind]||palette.terminal)+'"><small>'+esc(labelFor[n.kind]||n.kind)+(n.number?' · '+esc(n.number):'')+'</small><strong>'+esc(n.label)+'</strong></button>').join('')+'</div>';
    renderDetails();if(doFit)fit();else updateZoom();
  }
  function openRoot(id){
    if(draft.isOpen())return;
    const flow=flows().find(f=>f.id===id||f.entryId===id);
    if(!flow)return;
    if(flow.draft){openDraft(flow);return;}
    root=flow.entryId;inspected=id;$('flowOverview').hidden=true;$('flowNewDraft').hidden=true;$('flowBack').hidden=false;$('flowEditDraft').hidden=false;
    inboundHeader(flow);draft.setGraph(componentGraph(graph),root);renderGraph(true);
  }
  function inspect(id){
    if(!graph?.nodes.has(id))return;
    inspected=id;
    for(const button of surface.querySelectorAll('[data-flow-id]')){
      const active=button.dataset.flowId===id;
      button.classList.toggle('selected',active);button.setAttribute('aria-pressed',String(active));
    }
    renderDetails();
  }
  $('flowObjects').addEventListener('click',e=>{
    const manage=e.target.closest('[data-flow-manage]')?.dataset.flowManage;if(manage){manageDids(manage);return;}
    const remove=e.target.closest('[data-flow-discard]')?.dataset.flowDiscard;
    if(remove){
      const group=discardGroup(remove,saved,catalogue);
      const message=group.length>1?'Discard these linked drafts together to restore consistent DID assignments?\n'+group.map(id=>saved.get(id)?.name||id).join('\n'):'Discard this saved call flow draft?';
      if(confirm(message)){for(const id of group)saved.delete(id);renderInventory();}return;
    }
    const id=e.target.closest('[data-flow-id]')?.dataset.flowId;if(id)openRoot(id);
  });
  $('flowInboundHeader').addEventListener('click',e=>{const id=e.target.closest('[data-flow-manage]')?.dataset.flowManage;if(id)manageDids(id);});
  surface.addEventListener('click',e=>{
    const id=e.target.closest('[data-flow-id]')?.dataset.flowId;
    if(id)inspect(id);
  });
  $('flowDetails').addEventListener('click',e=>{
    const open=e.target.closest('[data-flow-open]')?.dataset.flowOpen;
    if(open){openRoot(open);return;}
    const id=e.target.closest('[data-flow-id]')?.dataset.flowId;if(id&&componentGraph(graph).nodes.has(id))inspect(id);
  });
  $('flowSearch').oninput=$('flowType').onchange=()=>{flowPage=0;renderInventory();};$('flowListPrev').onclick=()=>{flowPage--;renderInventory();};$('flowListNext').onclick=()=>{flowPage++;renderInventory();};$('flowRefresh').onclick=load;
  $('flowZoomIn').onclick=()=>zoomBy(1.2);
  $('flowZoomOut').onclick=()=>zoomBy(1/1.2);$('flowFit').onclick=fit;
  $('flowShowMembers').onchange=e=>{includeMembers=e.target.checked;renderGraph(true);};
  viewport.addEventListener('wheel',e=>{if(!layout)return;e.preventDefault();const r=viewport.getBoundingClientRect();zoomBy(Math.exp(-Math.max(-100,Math.min(100,e.deltaY))*.0025),e.clientX-r.left,e.clientY-r.top);},{passive:false});
  viewport.addEventListener('pointerdown',e=>{if(!layout||e.button!==0||e.target.closest('button'))return;pan={id:e.pointerId,x:e.clientX,y:e.clientY,start:{...view}};viewport.setPointerCapture(e.pointerId);viewport.classList.add('panning');});
  viewport.addEventListener('pointermove',e=>{if(!pan||e.pointerId!==pan.id)return;view=canvasPan(pan.start,e.clientX-pan.x,e.clientY-pan.y);updateZoom();});
  for(const event of ['pointerup','pointercancel','lostpointercapture'])viewport.addEventListener(event,()=>{pan=null;viewport.classList.remove('panning');});
  viewport.addEventListener('keydown',e=>{if(e.target!==viewport||!layout)return;const moves={ArrowLeft:[40,0],ArrowRight:[-40,0],ArrowUp:[0,40],ArrowDown:[0,-40]};if(moves[e.key]){e.preventDefault();view=canvasPan(view,...moves[e.key]);updateZoom();}else if(e.key==='+'||e.key==='='){e.preventDefault();zoomBy(1.2);}else if(e.key==='-'){e.preventDefault();zoomBy(1/1.2);}else if(e.key==='Home'){e.preventDefault();fit();}});
  window.addEventListener('beforeunload',e=>{if(saved.size||wizard.isOpen()||didManager.isOpen()){e.preventDefault();e.returnValue='';}});
  return {route,connectionChanged,confirmDiscard:()=>draft.confirmDiscard()&&(!saved.size||confirm('Discard all saved call flow drafts?'))&&!wizard.isOpen()&&!didManager.isOpen(),discardDraft:()=>{didManager.close();wizard.close();draft.close(true);saved.clear();}};
}
