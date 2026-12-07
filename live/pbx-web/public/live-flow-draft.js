import {componentLibrary,filterLibrary,componentTypes,newComponentKinds,importBranch,validateComponents,componentUsage} from './live-flow-component-model.js?v=0.29.1-preview9.3c4';
import {componentAllowed} from './live-inbound-model.js?v=0.29.1-preview9.3c4';
import {blockTypes,outputs,slot,canSource,canTarget,seedDraft,draftBounds,createDraftHistory,connectionOptions,freeOutputs,connectorGeometry,inlineRouteSettings} from './live-flow-draft-model.js?v=0.29.1-preview9.3c4';
import {canvasFit,canvasZoom,canvasPan,isFlowRoot,ACCEPT_ANYWAY_LABEL} from './live-flow-model.js?v=0.29.1-preview9.3c4';
const $=id=>document.getElementById(id);
const str=x=>String(x??'');
const esc=x=>str(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const typeLabel=n=>blockTypes[n.kind]||({users:'Extension destination',terminal:'Destination',peers:'Other destination'}[n.kind]||n.kind);
export function createFlowDraftEditor(onSave=()=>{},onClose=()=>{},getSaved=()=>new Map()){
  let history=null,graph=null,rootAvailable=false,entryId=null,provisional=false,selected=null,view={zoom:1,x:0,y:0},gesture=null,connecting=null,pendingDrop=null,suppressClick=false;
  let flowId='',libraryTab='existing',libraryPage=0,libraryEntries=[];
  const usage=()=>componentUsage(getSaved(),flowId);
  const shared=n=>usage().has(n.id);
  const viewport=$('flowDraftViewport'),surface=$('flowDraftSurface'),settings=$('flowDraftSettings'),linkDialog=$('flowDraftLinkDialog');
  function note(message,error=false){const n=$('flowDraftNotice');n.textContent=message;n.className='section-note '+(error?'live-error':'');}
  function sync(){
    $('flowDraftEditor').hidden=!history;$('flowDiscoveryLayout').hidden=!!history||!rootAvailable;
    $('flowEditDraft').disabled=!!history||!graph||!rootAvailable;$('flowNewDraft').disabled=true;$('flowBack').disabled=!!history;$('flowRefresh').disabled=!!history;
    $('flowCounts').hidden=!!history;$('flowCoverage').hidden=!!history;
  }
  function world(cx,cy){const r=viewport.getBoundingClientRect();return {x:(cx-r.left-view.x)/view.zoom,y:(cy-r.top-view.y)/view.zoom};}
  function center(){const r=viewport.getBoundingClientRect();return world(r.left+r.width/2,r.top+r.height/2);}
  function transform(){
    $('flowDraftZoomLabel').textContent=Math.round(view.zoom*100)+'%';
    const canvas=surface.firstElementChild;if(canvas)canvas.style.transform='translate('+view.x+'px,'+view.y+'px) scale('+view.zoom+')';
  }
  function fit(){if(!history)return;const b=draftBounds(history.doc);const v=canvasFit(b,viewport.clientWidth,viewport.clientHeight,24);view={zoom:v.zoom,x:v.x-b.minX*v.zoom,y:v.y-b.minY*v.zoom};transform();}
  function zoom(factor,x=viewport.clientWidth/2,y=viewport.clientHeight/2){if(history){view=canvasZoom(view,view.zoom*factor,x,y);transform();}}
  function stats(){
    const c=history.changes(),sum=Object.values(c).reduce((a,b)=>a+b,0);
    $('flowDraftChanges').textContent=history.dirty?sum+' unsaved change'+(sum===1?'':'s')+' · '+c.added+' added · '+(c.routesAdded+c.routesRemoved)+' route changes':'No unsaved changes';
    $('flowDraftUndo').disabled=!history.canUndo;$('flowDraftRedo').disabled=!history.canRedo;
  }
  function draw(doc=history.doc,previewMove=false){
    const pos=new Map(doc.nodes.map(n=>[n.id,n])),refs=usage();
    if(!pos.has(selected))selected=null;
    const geometry=doc.edges.map((e,i)=>{
      const a=pos.get(e.from),b=pos.get(e.to);
      const parallel=doc.edges.filter(other=>other.from===e.from&&other.to===e.to);
      const lane=parallel.indexOf(e)-(parallel.length-1)/2;
      return a&&b?{e,i,...connectorGeometry(a,b,i,lane)}:null;
    }).filter(Boolean);
    const edges=geometry.map(({e,path,labelX,labelY})=>'<g class="flow-edge '+esc(e.kind)+(e.imported?'':' draft-new-edge')+'"><path d="'+path+'" marker-end="url(#draftArrow)"/><text x="'+labelX+'" y="'+labelY+'" text-anchor="middle">'+esc(e.label)+'</text></g>').join('');
    const removers=geometry.filter(g=>g.e.kind!=='membership').map(g=>'<button type="button" class="draft-edge-remove" data-edge-remove="'+g.i+'" style="left:'+g.removeX+'px;top:'+g.removeY+'px" aria-label="Disconnect '+esc(g.e.label)+' from '+esc(pos.get(g.e.from).label)+' to '+esc(pos.get(g.e.to).label)+'" title="Disconnect '+esc(g.e.label)+'">×</button>').join('');
    if(previewMove&&surface.firstElementChild){
      const n=pos.get(gesture?.id),button=[...surface.querySelectorAll('[data-draft-box]')].find(b=>b.dataset.draftBox===n?.id);
      if(button&&n){button.style.left=n.x+'px';button.style.top=n.y+'px';}
      const svg=surface.querySelector('.flow-draft-lines');
      if(svg){for(const g of svg.querySelectorAll('g.flow-edge'))g.remove();svg.insertAdjacentHTML('beforeend',edges);}
      const layer=surface.querySelector('.draft-edge-actions');if(layer)layer.innerHTML=removers;
      return;
    }
    surface.innerHTML='<div class="flow-draft-canvas"><svg class="flow-draft-lines" width="1" height="1" aria-hidden="true"><defs><marker id="draftArrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#8795a7"/></marker></defs>'+edges+'</svg><div class="draft-edge-actions">'+removers+'</div>'+doc.nodes.map(n=>'<div class="flow-draft-box" data-draft-box="'+esc(n.id)+'" style="left:'+n.x+'px;top:'+n.y+'px;width:'+n.w+'px;height:'+n.h+'px"><button type="button" class="live-flow-node flow-draft-node'+(n.id===selected?' selected':'')+(n.imported?'':' draft-new-node')+'" data-draft-node="'+esc(n.id)+'" aria-pressed="'+(selected===n.id)+'" style="--flow-accent:'+(n.imported?'#7564bf':'#f46d35')+'"><small>'+esc(typeLabel(n))+(n.imported?' · Existing':' · Draft')+(refs.has(n.id)?' · Shared':'')+'</small><strong>'+esc(n.label)+(n.number?' · '+esc(n.number):'')+'</strong></button>'+(canTarget(n)?'<span class="flow-draft-input" title="Incoming connection" aria-hidden="true"></span>':'')+(canSource(n)?'<button type="button" class="flow-draft-port" data-draft-port="'+esc(n.id)+'" aria-label="Connect from '+esc(n.label)+'" title="'+(freeOutputs(doc,n.id).length?'Drag to a destination block':'All outputs are connected')+'" '+(freeOutputs(doc,n.id).length?'':'disabled')+'>+</button>':'')+'</div>').join('')+'</div>';
    transform();
  }
  function clearLinkPreview(){
    surface.querySelector('.draft-link-preview')?.remove();
    for(const box of surface.querySelectorAll('.draft-link-valid,.draft-link-invalid,.draft-link-source'))box.classList.remove('draft-link-valid','draft-link-invalid','draft-link-source');
  }
  function targetAt(x,y){
    const rect=viewport.getBoundingClientRect();
    if(x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)return null;
    return document.elementFromPoint(x,y)?.closest('[data-draft-box]')?.dataset.draftBox||null;
  }
  function previewLink(g,x,y){
    let p=world(x,y);const from=g.node,ax=from.x+from.w/2,ay=from.y+from.h;
    const target=targetAt(x,y),options=target?connectionOptions(history.doc,g.id,target):[];
    if(options.length){const n=history.doc.nodes.find(n=>n.id===target);if(n)p={x:n.x+n.w/2,y:n.y};}
    clearLinkPreview();
    const svg=surface.querySelector('.flow-draft-lines');
    if(svg){
      const path=document.createElementNS('http://www.w3.org/2000/svg','path');
      path.setAttribute('class','draft-link-preview');
      const bend=Math.max(30,Math.abs(p.y-ay)*.5);
      path.setAttribute('d','M '+ax+' '+ay+' C '+ax+' '+(ay+bend)+' '+p.x+' '+(p.y-bend)+' '+p.x+' '+p.y);
      svg.append(path);
    }
    for(const box of surface.querySelectorAll('[data-draft-box]')){
      const id=box.dataset.draftBox;
      if(id===g.id)box.classList.add('draft-link-source');
      else if(id===target)box.classList.add(options.length?'draft-link-valid':'draft-link-invalid');
    }
  }
  function completeDrop(from,to){
    const doc=history.doc,choices=connectionOptions(doc,from,to);
    if(!choices.length){note('No available compatible output for this destination. No change made.',true);return;}
    if(choices.length===1){run(()=>{history.connect(from,to,choices[0]);selected=from},'Draft connection added: '+choices[0]+'.');return;}
    pendingDrop={from,to};
    const source=doc.nodes.find(n=>n.id===from),target=doc.nodes.find(n=>n.id===to);
    $('flowDraftLinkSummary').textContent=source.label+' → '+target.label;
    $('flowDraftLinkOutput').replaceChildren(...choices.map(label=>{const o=document.createElement('option');o.value=label;o.textContent=label;return o;}));
    $('flowDraftLinkOutput').selectedIndex=-1;$('flowDraftLinkConfirm').disabled=true;linkDialog.showModal();
  }
  $('flowDraftLinkOutput').onchange=()=>{$('flowDraftLinkConfirm').disabled=!$('flowDraftLinkOutput').value;};
  $('flowDraftLinkCancel').onclick=()=>linkDialog.close();
  $('flowDraftLinkConfirm').onclick=()=>{
    if(!pendingDrop||!history)return;
    const {from,to}=pendingDrop,label=$('flowDraftLinkOutput').value;
    if(!label)return;
    pendingDrop=null;linkDialog.close();run(()=>{history.connect(from,to,label);selected=from;},'Draft connection added: '+label+'.');
  };
  linkDialog.addEventListener('close',()=>{pendingDrop=null;clearLinkPreview();});
  function renderExisting(){
    const present=new Set(history.doc.nodes.map(n=>n.id));
    const q=$('flowLibrarySearch').value.trim().toLowerCase(),isNew=libraryTab==='new';
    $('flowLibraryExisting').setAttribute('aria-pressed',String(!isNew));$('flowLibraryNew').setAttribute('aria-pressed',String(isNew));
    $('flowLibraryTypeLabel').hidden=isNew;$('flowLibrarySourceLabel').hidden=isNew;
    const palette=$('flowDraftPalette');
    if(isNew){
      libraryEntries=[];
      palette.innerHTML=newComponentKinds.filter(k=>componentTypes[k].toLowerCase().includes(q)).map(k=>'<button type="button" class="component-card" draggable="true" data-draft-kind="'+esc(k)+'"><span class="component-grip" aria-hidden="true">⋮⋮</span><span><strong>'+esc(componentTypes[k])+'</strong><small>New draft object</small></span><span class="component-add" aria-hidden="true">+</span></button>').join('')||'<p class="section-note">No matching component types.</p>';
      $('flowLibraryPagination').hidden=true;return;
    }
    libraryEntries=componentLibrary(graph,getSaved(),flowId);
    const rows=filterLibrary(libraryEntries,q,$('flowLibraryType').value,$('flowLibrarySource').value),pages=Math.max(1,Math.ceil(rows.length/30));
    libraryPage=Math.max(0,Math.min(libraryPage,pages-1));
    palette.innerHTML=rows.slice(libraryPage*30,(libraryPage+1)*30).map(e=>{
      const added=present.has(e.id),disabled=added||e.conflict;
      const detail=[e.type,e.node.number,e.source==='Draft'?'Saved draft':'Existing PBX',e.owners.length?'Shared · '+e.owners.join(', '):'',added?'On canvas':'',e.conflict?'Definition conflict':''].filter(Boolean).join(' · ');
      return '<button type="button" class="component-card" data-draft-existing="'+esc(e.id)+'" draggable="'+(!disabled)+'" '+(disabled?'disabled':'')+' title="'+esc(detail)+'"><span class="component-grip" aria-hidden="true">⋮⋮</span><span><strong>'+esc(e.node.label)+'</strong><small>'+esc(detail)+'</small></span><span class="component-add" aria-hidden="true">'+(added?'✓':'+')+'</span></button>';
    }).join('')||'<p class="section-note">No matching components.</p>';
    $('flowLibraryPagination').hidden=pages<=1;$('flowLibraryPage').textContent=(libraryPage+1)+' / '+pages;$('flowLibraryPrev').disabled=libraryPage===0;$('flowLibraryNext').disabled=libraryPage===pages-1;
  }
  function renderSettings(){
    const doc=history.doc,n=doc.nodes.find(n=>n.id===selected);
    settings.hidden=!n;$('flowDraftGrid').classList.toggle('has-selection',!!n);
    if(!n){settings.replaceChildren();return;}
    const links=doc.edges.map((e,i)=>({...e,i})).filter(e=>e.from===n.id||e.to===n.id);
    const targetOptions=doc.nodes.filter(x=>x.id!==n.id&&canTarget(x)).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.label+(x.number?' · '+x.number:''))+'</option>').join('');
    const inline=inlineRouteSettings(doc,n);
    const inlineHtml=inline.length?'<h4>Routing settings</h4><div class="flow-inline-routes">'+inline.map(r=>'<div><span>'+esc(r.label)+'</span><strong>'+esc(r.overridden?'Draft destination':ACCEPT_ANYWAY_LABEL)+'</strong>'+(r.overridden?'<small>Original: '+esc(ACCEPT_ANYWAY_LABEL)+'</small>':'')+'</div>').join('')+'</div><p class="section-note">A new connection overrides this setting in the draft only.</p>':'';
    const available=outputs(n).filter(o=>!doc.edges.some(e=>e.from===n.id&&slot(e.label)===o&&e.kind!=='membership'));
    settings.innerHTML='<div class="flow-draft-setting-heading"><strong>'+esc(typeLabel(n))+'</strong><button type="button" data-draft-action="deselect" aria-label="Deselect block">×</button></div><p class="section-note">'+(n.imported?'Existing PBX object · settings read-only':'New draft block · basic properties only')+(shared(n)?' · Shared with another saved flow':'')+'</p>'+
      (n.imported?'<p><strong>'+esc(n.label)+'</strong><br>'+esc(n.number)+'</p>':'<label>Name<input id="flowDraftName" maxlength="100" value="'+esc(n.label)+'"></label><label>Number / extension<input id="flowDraftNumber" maxlength="64" value="'+esc(n.number)+'"></label><button type="button" data-draft-action="properties">Update block</button>')+
      (shared(n)?'<p class="section-note">Referenced by another saved draft. Conflicting new-component definitions cannot be saved. Shared PBX route reconciliation follows in the next stage.</p>':'')+inlineHtml+
      (canSource(n)?'<h4>Connect destination</h4><label>Output<select id="flowDraftOutput"><option value="">Select output</option>'+available.map(o=>'<option>'+esc(o)+'</option>').join('')+'</select></label><label>Destination<select id="flowDraftTarget"><option value="">Select block</option>'+targetOptions+'</select></label><button type="button" data-draft-action="connect">Connect</button><button type="button" data-draft-action="pick">Pick destination on canvas</button>':'')+
      '<h4>Connections</h4>'+ (links.length?links.map(e=>{const other=doc.nodes.find(x=>x.id===(e.from===n.id?e.to:e.from));return '<div class="flow-draft-link"><span>'+esc((e.from===n.id?'To ':'From ')+(other?.label||'Unknown')+' · '+e.label)+'</span><button type="button" data-draft-disconnect="'+e.i+'" aria-label="Disconnect '+esc(e.label)+'">×</button></div>'}).join(''):'<p class="section-note">No connections.</p>')+
      (n.id===entryId?'<p class="section-note">Entry object · DID assignment is managed at flow level.</p>':'<button type="button" data-draft-action="remove">Remove from draft</button><p class="section-note">Removing a block does not delete it from 3CX.</p>');
  }
  function render(){if(!history)return;draw();renderSettings();renderExisting();stats();}
  function choose(id){
    if(connecting&&id){
      const {from,label}=connecting;connecting=null;
      try{history.connect(from,id,label);selected=from;note('Draft connection added.');}catch(e){note(e.message,true);}
      render();return;
    }
    selected=id;draw();renderSettings();
  }
  function run(fn,message){try{fn();connecting=null;note(message);render();}catch(e){note(e.message,true);}}
  function add(kind,x,y){run(()=>{selected=history.add(kind,Math.round(x),Math.round(y))},'Block added to draft.');}
  function addExisting(id,x,y){
    try{
      const entry=componentLibrary(graph,getSaved(),flowId).find(e=>e.id===id);
      if(!entry)throw Error('Component no longer available.');
      const result=importBranch(history.doc,entry,Math.round(x),Math.round(y));
      validateComponents(result.doc,graph,getSaved(),flowId);
      history.importDocument(result.doc);selected=id;connecting=null;
      note(result.added+' component(s) added'+(result.truncated?' · bounded import, some routes may be omitted.':'.'));
      render();
    }catch(e){note(e.message,true);}
  }
  function addCenter(kind){const p=center();add(kind,p.x-108,p.y-35);}
  function open(sourceGraph,root=null,initial=null,isNew=false,id=''){
    if(history)return;
    graph=sourceGraph;flowId=id||root||'flow';entryId=root;provisional=isNew;history=createDraftHistory(initial||seedDraft(graph,root),flowId);libraryTab='existing';libraryPage=0;$('flowLibrarySearch').value='';$('flowLibraryType').value='all';$('flowLibrarySource').value='all';selected=null;connecting=null;view={zoom:1,x:0,y:0};
    sync();render();fit();
    note(history.doc.truncated?'Imported view is bounded. Some routes may be omitted. Draft only; no PBX changes.':'Draft only. Nothing is written to 3CX.');
  }
  function close(force=false){
    if(history&&!force&&(history.dirty||provisional)&&!confirm('Discard unsaved call flow draft changes? Nothing has been written to 3CX.'))return false;
    pendingDrop=null;if(linkDialog.open)linkDialog.close();history=null;provisional=false;selected=null;connecting=null;gesture=null;surface.replaceChildren();settings.replaceChildren();sync();return true;
  }
  function reset(){close(true);graph=null;entryId=null;rootAvailable=false;sync();}
  function setGraph(g,root){graph=g;rootAvailable=!!root;if(!history)sync();}
  $('flowLibraryType').innerHTML='<option value="all">All types</option>'+Object.entries(componentTypes).map(([k,v])=>'<option value="'+esc(k)+'">'+esc(v)+'</option>').join('');
  function tab(v){if(!history)return;libraryTab=v;libraryPage=0;$('flowLibrarySearch').value='';renderExisting();}
  $('flowLibraryExisting').onclick=()=>tab('existing');$('flowLibraryNew').onclick=()=>tab('new');
  $('flowLibrarySearch').oninput=$('flowLibraryType').onchange=$('flowLibrarySource').onchange=()=>{if(history){libraryPage=0;renderExisting();}};
  $('flowLibraryPrev').onclick=()=>{if(history){libraryPage--;renderExisting();}};$('flowLibraryNext').onclick=()=>{if(history){libraryPage++;renderExisting();}};
  $('flowDraftPalette').addEventListener('click',e=>{
    if(!history)return;const b=e.target.closest('button');if(!b||b.disabled)return;
    if(b.dataset.draftKind)addCenter(b.dataset.draftKind);
    else if(b.dataset.draftExisting){const p=center();addExisting(b.dataset.draftExisting,p.x-108,p.y-35);}
  });
  $('flowDraftPalette').addEventListener('dragstart',e=>{
    if(!history||!e.dataTransfer)return;const b=e.target.closest('button');if(!b||b.disabled)return;
    if(b.dataset.draftKind)e.dataTransfer.setData('application/x-pbx-draft-block',b.dataset.draftKind);
    else if(b.dataset.draftExisting)e.dataTransfer.setData('application/x-pbx-existing-block',b.dataset.draftExisting);
    else return;e.dataTransfer.effectAllowed='copy';
  });
  viewport.addEventListener('dragover',e=>{if(history&&['application/x-pbx-draft-block','application/x-pbx-existing-block'].some(t=>e.dataTransfer?.types.includes(t))){e.preventDefault();e.dataTransfer.dropEffect='copy';}});
  viewport.addEventListener('drop',e=>{
    if(!history)return;const kind=e.dataTransfer?.getData('application/x-pbx-draft-block'),id=e.dataTransfer?.getData('application/x-pbx-existing-block');
    if(!newComponentKinds.includes(kind)&&!id)return;e.preventDefault();
    const p=world(e.clientX,e.clientY);
    if(id)addExisting(id,p.x-108,p.y-35);else add(kind,p.x-108,p.y-35);
  });
  $('flowDraftUndo').onclick=()=>run(()=>history.undo(),'Undo complete.');
  $('flowDraftRedo').onclick=()=>run(()=>history.redo(),'Redo complete.');
  $('flowDraftAuto').onclick=()=>run(()=>history.autoLayout(),'Automatic layout applied. Use Fit to centre if needed.');
  $('flowDraftClose').onclick=()=>{if(close())onClose();};
  $('flowDraftSave').onclick=()=>{if(!history)return;try{onSave(history.doc);close(true);onClose();}catch(e){note(e.message,true);}};
  $('flowDraftFit').onclick=fit;$('flowDraftZoomIn').onclick=()=>zoom(1.2);$('flowDraftZoomOut').onclick=()=>zoom(1/1.2);
  settings.addEventListener('click',e=>{
    if(!history)return;
    const btn=e.target.closest('button');if(!btn)return;
    if(btn.dataset.draftDisconnect!=null){const link=history.doc.edges[Number(btn.dataset.draftDisconnect)];if(link)run(()=>history.disconnect(link.from,link.to,link.label,link.kind),'Draft connection removed.');return;}
    const action=btn.dataset.draftAction;
    if(action==='deselect'){connecting=null;choose(null);}
    if(action==='properties')run(()=>{const doc=history.doc,n=doc.nodes.find(n=>n.id===selected),label=$('flowDraftName').value.trim(),number=$('flowDraftNumber').value.trim();if(n&&!n.imported){Object.assign(n,{label,number});validateComponents(doc,graph,getSaved(),flowId);}history.edit(selected,label,number);},'Draft properties updated.');
    if(action==='remove'&&selected!==entryId)run(()=>{history.remove(selected);selected=null;},'Block removed from draft only.');
    if(action==='connect')run(()=>history.connect(selected,$('flowDraftTarget').value,$('flowDraftOutput').value),'Draft connection added.');
    if(action==='pick'){
      const label=$('flowDraftOutput').value;if(!label){note('Select an output first.',true);return;}
      connecting={from:selected,label};note('Select the destination block on the canvas. Escape cancels.');
    }
  });
  viewport.addEventListener('wheel',e=>{if(!history)return;e.preventDefault();if(gesture)return;const r=viewport.getBoundingClientRect();zoom(Math.exp(-Math.max(-100,Math.min(100,e.deltaY))*.0025),e.clientX-r.left,e.clientY-r.top)},{passive:false});
  viewport.addEventListener('pointerdown',e=>{
    if(!history||e.button!==0||gesture||e.target.closest('[data-edge-remove]'))return;
    const port=e.target.closest('[data-draft-port]');
    if(port){
      if(port.disabled)return;
      e.preventDefault();connecting=null;
      const n=history.doc.nodes.find(x=>x.id===port.dataset.draftPort);
      if(!n)return;
      gesture={pointer:e.pointerId,id:n.id,node:n,link:true,x:e.clientX,y:e.clientY,moved:false};
      viewport.setPointerCapture(e.pointerId);note('Drag to a destination block. Release on the background to cancel.');
      previewLink(gesture,e.clientX,e.clientY);return;
    }
    const id=e.target.closest('[data-draft-box]')?.dataset.draftBox;
    if(connecting&&id)return;
    const n=history.doc.nodes.find(x=>x.id===id);
    gesture={pointer:e.pointerId,id:n?.id,x:e.clientX,y:e.clientY,start:{...view},node:n,moved:false};
    viewport.setPointerCapture(e.pointerId);
  });
  viewport.addEventListener('pointermove',e=>{
    if(!gesture||e.pointerId!==gesture.pointer)return;
    const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;if(!gesture.moved&&Math.hypot(dx,dy)<4)return;
    gesture.moved=true;
    if(gesture.link){previewLink(gesture,e.clientX,e.clientY);return;}
    if(gesture.node){
      const d=history.doc,n=d.nodes.find(x=>x.id===gesture.id);
      n.x=gesture.node.x+dx/gesture.start.zoom;n.y=gesture.node.y+dy/gesture.start.zoom;
      gesture.last={x:n.x,y:n.y};draw(d,true);
    }else{view=canvasPan(gesture.start,dx,dy);transform();}
  });
  function finish(e,cancel=false){
    if(!gesture||e.pointerId!==gesture.pointer)return;
    const g=gesture;gesture=null;
    if(g.link){
      const target=!cancel&&g.moved?targetAt(e.clientX,e.clientY):null;
      clearLinkPreview();
      suppressClick=true;setTimeout(()=>{suppressClick=false;},0);
      if(target)completeDrop(g.id,target);else note('Connection cancelled. No change made.');
      return;
    }
    if(cancel){draw();return;}
    if(g.moved){suppressClick=true;setTimeout(()=>{suppressClick=false;},0);if(g.node&&g.last){selected=g.id;run(()=>history.move(g.id,Math.round(g.last.x),Math.round(g.last.y)),'Block moved.');}}
    else choose(g.id||null);
  }
  viewport.addEventListener('pointerup',e=>finish(e));
  viewport.addEventListener('pointercancel',e=>finish(e,true));
  viewport.addEventListener('lostpointercapture',e=>finish(e,true));
  viewport.addEventListener('click',e=>{if(suppressClick||!history)return;
    const remove=e.target.closest('[data-edge-remove]');
    if(remove){const edge=history.doc.edges[Number(remove.dataset.edgeRemove)];if(edge){e.stopPropagation();run(()=>history.disconnect(edge.from,edge.to,edge.label,edge.kind),'Draft connection removed. Undo to restore.');}return;}
const port=e.target.closest('[data-draft-port]');if(port&&e.detail===0){choose(port.dataset.draftPort);note('Choose an output and destination in the settings panel.');return;}const id=e.target.closest('[data-draft-node]')?.dataset.draftNode;if(connecting&&id)choose(id);else if(e.detail===0&&id)choose(id);});
  viewport.addEventListener('keydown',e=>{
    if(!history)return;
    if(e.key==='Escape'){e.preventDefault();if(gesture?.link){const id=gesture.pointer;gesture=null;clearLinkPreview();if(viewport.hasPointerCapture(id))viewport.releasePointerCapture(id);note('Connection cancelled.');return;}connecting=null;choose(null);note('Selection cleared.');}
    else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();run(()=>e.shiftKey?history.redo():history.undo(),'Draft history updated.');}
    else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'){e.preventDefault();run(()=>history.redo(),'Redo complete.');}
    else if(e.target===viewport){const moves={ArrowLeft:[40,0],ArrowRight:[-40,0],ArrowUp:[0,40],ArrowDown:[0,-40]};if(moves[e.key]){e.preventDefault();view=canvasPan(view,...moves[e.key]);transform();}else if(e.key==='+'||e.key==='='){e.preventDefault();zoom(1.2);}else if(e.key==='-'){e.preventDefault();zoom(1/1.2);}else if(e.key==='Home'){e.preventDefault();fit();}}
  });
  window.addEventListener('beforeunload',e=>{if(history?.dirty||provisional){e.preventDefault();e.returnValue='';}});
  return {open,close,reset,setGraph,isOpen:()=>!!history,hasDrafts:()=>!!history?.dirty,confirmDiscard:()=>!(history?.dirty||provisional)||confirm('Discard unsaved call flow draft changes?')};
}
