import {importedDids,routeDescription,reservations,addDids,editDid,removeDids,expandRange,parseDidList} from './live-dids-model.js?v=0.29.1-preview9.3c1b';
import {standardTrunks,supportedTemplates,baseDraft,applyTemplate,validateDraft,defaultRules,routeTypes,routeParts,routeChoices,routeKey,scopeSelection,applyNativeDefaults,outsideDigits,validOutsideNumber} from './live-trunks-model.js?v=0.29.1-preview9.3b';
const $=id=>document.getElementById(id),str=v=>String(v??'');
const esc=v=>str(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const option=(v,l)=>'<option value="'+esc(v)+'">'+esc(l)+'</option>';
const countryLabel=c=>{try{return new Intl.DisplayNames(['en'],{type:'region'}).of(c)||c}catch{return c}};
export function createTrunkWorkspace(api,getState){
 let connection=null,snapshot=null,busy=false,epoch=0,drafts=new Map(),serial=0,page=0,editing=null,templateEpoch=0,templateBusy=false,scopePrevious=[],originalRoute=null;
 const form=$('trunkForm'),dialog=$('trunkEditor'),f=form.elements;
 let didPage=0,didSelected=new Set(),didMode=null,didOld=null,didImport='list',didFileEpoch=0;
 const fields=['name','country','template','main','calls','host','port','proxy','proxyPort','registration','transport','authId'];
 const status=(m,error=false)=>{$('trunkStatus').textContent=m;$('trunkStatus').className='inline-status '+(error?'live-error':'live-good')};
 const rows=()=>standardTrunks(snapshot?.trunks?.rows||[]);
 const templates=()=>supportedTemplates(snapshot?.templates?.rows||[]);
 function route(){
   const active=!!getState()?.connected&&location.hash==='#sip-trunks';
   $('sipTrunks').hidden=!active;document.body.classList.toggle('pbx-trunk-route',active);
   $('sipTrunksNav').classList.toggle('active',active);
   if(active){$('sipTrunksNav').setAttribute('aria-current','page');if(!snapshot&&!busy)load();}else $('sipTrunksNav').removeAttribute('aria-current');
 }
 function reset(){
   epoch++;busy=false;snapshot=null;drafts.clear();editing=null;page=0;
   if(dialog.open)dialog.close();form.reset();render();status('Waiting for PBX connection.');
 }
 function connectionChanged(s){if(s!==connection){reset();connection=s;}route()}
 async function load(){
   if(busy||!getState()?.connected)return;
   if(drafts.size&&!confirm('Discard all SIP trunk drafts and refresh from 3CX?'))return;
   drafts.clear();page=0;const ticket=++epoch,session=getState();busy=true;snapshot=null;render();status('Loading SIP trunk configuration and provider templates…');
   try{
     const data=await api('/api/live/sip-trunks');
     if(ticket!==epoch||session!==getState())return;
     if(data.host!==session.host||data.readOnly!==true||!['trunks','templates','departments','destinations','users'].every(k=>Array.isArray(data[k]?.rows)))throw Error('Invalid discovery response');
     snapshot=data;
     const issues=['trunks','templates','departments','destinations','users'].filter(k=>data[k].status!=='ok');
     status(issues.length?'Discovery incomplete: '+issues.join(', ')+'. Review coverage.':'Loaded SIP trunks and provider catalogue from '+data.host,issues.length>0);
   }catch(e){if(ticket===epoch)status(e.message+' — refresh or reconnect.',true);}
   finally{if(ticket===epoch){busy=false;render();}}
 }
 function render(){
   const live=rows(),newRows=[...drafts.entries()].filter(([id])=>typeof id==='string');
   const all=[...live.map(row=>({id:row.Id,row,draft:drafts.get(row.Id)})),...newRows.map(([id,draft])=>({id,row:null,draft}))];
   const q=$('trunkSearch').value.trim().toLowerCase();
   const filtered=all.filter(x=>[x.draft?.name,x.draft?.main,x.row?.Gateway?.Name,x.row?.Gateway?.TemplateFilename,x.row?.ExternalNumber].some(v=>str(v).toLowerCase().includes(q)));
   const max=Math.max(0,Math.ceil(filtered.length/25)-1);page=Math.max(0,Math.min(max,page));
   $('trunkCounts').innerHTML=[['Imported trunks',live.length],['Provider templates',templates().length],['Unsaved drafts',drafts.size],['Imported DIDs',live.some(r=>!Array.isArray(r.DidNumbers))?'Partial':live.reduce((n,r)=>n+r.DidNumbers.length,0)]].map(([label,n])=>'<div><strong>'+n+'</strong><span>'+label+'</span></div>').join('');
   $('trunkCoverageBody').innerHTML=snapshot?['trunks','templates','departments','destinations','users'].map(k=>'<div><strong>'+esc(k)+'</strong><span>'+esc(snapshot[k].status+' · '+snapshot[k].rows.length+' records '+snapshot[k].message)+'</span></div>').join('')+'<p>Bridges and non-provider gateways excluded. Credentials and advanced gateway settings are not imported. Provider defaults are read from the native InitTrunk function. Only supported fields are projected.</p>':'';
   $('trunkCreate').disabled=busy||!snapshot||!templates().length||snapshot.trunks.status!=='ok'||snapshot.templates.status!=='ok';
   $('trunkRefresh').disabled=busy;$('trunkDiscardAll').disabled=!drafts.size;
   $('trunkRows').innerHTML=filtered.slice(page*25,(page+1)*25).map(x=>{
     const r=x.row,d=x.draft,g=r?.Gateway||{},state=d?'Draft':r?.IsOnline===true?'Online':r?.IsOnline===false?'Offline':'Unknown';
     const dids=Array.isArray(d?.dids)?String(d.dids.length):Array.isArray(r?.DidNumbers)?String(r.DidNumbers.length):r?'Unknown':'0';
     return '<tr><td><strong>'+esc(d?.name||g.Name||r?.ExternalNumber||'Unnamed trunk')+'</strong><small>'+esc(d?.template||g.TemplateFilename||'')+'</small></td><td>'+esc(d?.main||r?.ExternalNumber||'')+'</td><td>'+esc(d?.host||g.Host||'')+'</td><td>'+esc(dids)+'</td><td>'+esc(state)+'</td><td><div class="head-actions"><button type="button" data-trunk-edit="'+esc(x.id)+'">'+(d?'Edit draft':'Edit')+'</button>'+'<button type="button" data-trunk-dids="'+esc(x.id)+'">DIDs</button>'+(d?'<button type="button" data-trunk-discard="'+esc(x.id)+'">Discard</button>':'')+'</div></td></tr>';
   }).join('')||'<tr><td colspan="6">'+esc(busy?'Loading…':!snapshot?'Not loaded':snapshot.trunks.status!=='ok'?'Inventory incomplete or unavailable.':'No matching provider trunks.')+'</td></tr>';
   $('trunkPage').textContent=(page+1)+' / '+(max+1);$('trunkPrev').disabled=page===0;$('trunkNext').disabled=page>=max;
 }
 function didNotice(message='',error=false){$('didNotice').textContent=message;$('didNotice').className=error?'live-error':'section-note';}
 function didWritable(){return !!editing&&snapshot?.trunks?.status==='ok'&&snapshot.trunks.rows.every(r=>Array.isArray(r.DidNumbers))&&editing.didKnown;}
 function didRows(){return editing?.dids||[];}
 function didProtected(d){return d.main||d.number===f.main.value.trim();}
 function didFiltered(){
   const q=$('didSearch').value.trim().toLowerCase(),label=read().defaultLabel;
   return didRows().filter(d=>[d.number,routeDescription(d,label,snapshot?.departments?.rows||[])].some(v=>str(v).toLowerCase().includes(q)));
 }
 function renderDids(){
   if(!editing)return;
   const list=didRows();for(const d of list)if(didProtected(d))didSelected.delete(d.number);const filtered=didFiltered(),max=Math.max(0,Math.ceil(filtered.length/25)-1);
   didPage=Math.max(0,Math.min(max,didPage));const visible=filtered.slice(didPage*25,(didPage+1)*25);
   const writable=didWritable(),label=read().defaultLabel;
   $('trunkDidTabCount').textContent=editing.didKnown?list.length:'?';
   $('didCoverage').textContent=!writable?'DID inventory incomplete; changes disabled.': 'Number format is preserved exactly.';
   $('didAdd').disabled=$('didBulk').disabled=!writable;
   $('didRows').innerHTML=visible.map(d=>{
     const locked=didProtected(d),changed=d.originalNumber==null?'New draft':d.originalNumber!==d.number?'Renamed draft':'Imported';
     return '<tr><td><input type="checkbox" data-did-select="'+esc(d.number)+'" aria-label="Select '+esc(d.number)+'" '+(didSelected.has(d.number)?'checked ':'')+(!writable||locked?'disabled':'')+'></td><td><strong>'+esc(d.number)+'</strong>'+(locked?'<small>Main trunk number</small>':'')+'</td><td>'+esc(routeDescription(d,label,snapshot?.departments?.rows||[]))+'</td><td>'+esc(changed)+'</td><td><div class="head-actions"><button type="button" data-did-edit="'+esc(d.number)+'" aria-label="Edit '+esc(d.number)+'" '+(!writable||locked?'disabled':'')+'>Edit</button><button type="button" data-did-remove="'+esc(d.number)+'" aria-label="Remove '+esc(d.number)+'" '+(!writable||locked?'disabled':'')+'>×</button></div></td></tr>';
   }).join('')||'<tr><td colspan="5">'+(editing.didKnown?'No matching DIDs.':'DID inventory unavailable.')+'</td></tr>';
   const selectable=visible.filter(d=>!didProtected(d));
   $('didSelectPage').disabled=!writable||!selectable.length;
   $('didSelectPage').checked=!!selectable.length&&selectable.every(d=>didSelected.has(d.number));
   $('didSelectPage').indeterminate=selectable.some(d=>didSelected.has(d.number))&&!$('didSelectPage').checked;
   $('didRemoveSelected').disabled=!writable||!didSelected.size;
   $('didRemoveSelected').textContent=didSelected.size?'Remove selected ('+didSelected.size+')':'Remove selected';
   $('didCount').textContent=filtered.length+' of '+list.length+' DIDs'+(editing.didKnown?'':' · incomplete');
   $('didPage').textContent=(didPage+1)+' / '+(max+1);$('didPrev').disabled=didPage===0;$('didNext').disabled=didPage>=max;
 }
 function switchTab(dids){
   $('trunkGeneralPane').hidden=dids;$('trunkDidsPane').hidden=!dids;
   $('trunkGeneralTab').setAttribute('aria-selected',String(!dids));$('trunkDidsTab').setAttribute('aria-selected',String(dids));
   dialog.querySelector('.trunk-editor-body').scrollTop=0;
   if(dids)renderDids();
 }
 function closeDidEntry(){didFileEpoch++;didMode=null;didOld=null;$('didEntry').hidden=true;$('didNumber').value='';$('didList').value='';$('didFile').value='';$('didRangeStart').value='';$('didRangeEnd').value='';}
 function importMode(range){didImport=range?'range':'list';$('didListFields').hidden=range;$('didRangeFields').hidden=!range;$('didListMode').classList.toggle('active',!range);$('didRangeMode').classList.toggle('active',range);}
 function openDidEntry(mode,number=null){
   if(!didWritable())return;
   closeDidEntry();didMode=mode;didOld=number;didNotice();
   $('didEntry').hidden=false;$('didSingleFields').hidden=mode==='bulk';$('didBulkFields').hidden=mode!=='bulk';
   $('didEntryTitle').textContent=mode==='bulk'?'Bulk add DIDs':mode==='edit'?'Edit DID':'Add DID';
   $('didEntryApply').textContent=mode==='edit'?'Update DID':'Add to draft';
   importMode(false);
   if(mode==='edit')$('didNumber').value=number;
   (mode==='bulk'?$('didList'):$('didNumber')).focus();
 }
 function didReserved(){return reservations(snapshot.trunks.rows,drafts,editing.id);}
 function applyDidEntry(){
   if(!didWritable()||!didMode)return;
   try{
     const current=didRows(),main=f.main.value.trim(),reserved=didReserved();
     if(didMode==='edit')editing.dids=editDid(current,didOld,$('didNumber').value.trim(),reserved,main);
     else{
       const numbers=didMode==='bulk'?(didImport==='range'?expandRange($('didRangeStart').value.trim(),$('didRangeEnd').value.trim()):parseDidList($('didList').value)):[$('didNumber').value.trim()];
       editing.dids=addDids(current,numbers,reserved);
     }
     didSelected.clear();closeDidEntry();didPage=0;didNotice('DID changes staged. Save the trunk draft to retain them.');renderDids();
   }catch(e){didNotice(e.message,true);}
 }
 function removeSelected(numbers){
   if(!didWritable()||!numbers.size)return;
   if(!confirm('Remove '+numbers.size+' DID(s) from this draft? No PBX changes will be made.'))return;
   try{editing.dids=removeDids(didRows(),numbers,f.main.value.trim());didSelected.clear();closeDidEntry();didNotice('DIDs removed from draft.');renderDids();}catch(e){didNotice(e.message,true);}
 }
 $('trunkGeneralTab').onclick=()=>switchTab(false);$('trunkDidsTab').onclick=()=>switchTab(true);
 $('didAdd').onclick=()=>openDidEntry('single');$('didBulk').onclick=()=>openDidEntry('bulk');
 $('didEntryCancel').onclick=()=>{closeDidEntry();didNotice();};
 $('didEntryApply').onclick=applyDidEntry;
 $('didNumber').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();applyDidEntry();}});
 $('didListMode').onclick=()=>importMode(false);$('didRangeMode').onclick=()=>importMode(true);
 $('didFile').addEventListener('change',async()=>{
   const file=$('didFile').files[0],ticket=++didFileEpoch;if(!file)return;
   if(file.size>150000){didNotice('CSV file too large.',true);return;}
   try{const text=await file.text();if(ticket===didFileEpoch&&didMode==='bulk'){$('didList').value=text;didNotice('CSV loaded. Select Add to draft to validate and import.');}}catch{didNotice('Unable to read CSV.',true);}
 });
 $('didSearch').oninput=()=>{didPage=0;renderDids();};
 $('didPrev').onclick=()=>{didPage--;renderDids();};$('didNext').onclick=()=>{didPage++;renderDids();};
 $('didRows').addEventListener('click',e=>{
   const edit=e.target.closest('[data-did-edit]'),remove=e.target.closest('[data-did-remove]');
   if(edit)openDidEntry('edit',edit.dataset.didEdit);if(remove)removeSelected(new Set([remove.dataset.didRemove]));
 });
 $('didRows').addEventListener('change',e=>{
   const el=e.target.closest('[data-did-select]');if(!el)return;
   if(el.checked)didSelected.add(el.dataset.didSelect);else didSelected.delete(el.dataset.didSelect);renderDids();
 });
 $('didSelectPage').onchange=e=>{for(const d of didFiltered().slice(didPage*25,(didPage+1)*25))if(!didProtected(d)){if(e.target.checked)didSelected.add(d.number);else didSelected.delete(d.number);}renderDids();};
 $('didRemoveSelected').onclick=()=>removeSelected(new Set(didSelected));
 function syncPorts(){
   for(const [port,auto] of [['port','portAuto'],['proxyPort','proxyAuto']]){
     f[port].disabled=f[auto].checked;
     if(f[auto].checked)f[port].value='0';else if(f[port].value==='0')f[port].value='';
   }
 }
 function setPorts(d){
   for(const [port,auto] of [['port','portAuto'],['proxyPort','proxyAuto']]){
     f[auto].checked=d[port]!==''&&d[port]!=null&&Number(d[port])===0;
     f[port].value=f[auto].checked?'0':d[port]??'';
   }
   syncPorts();
 }
 function renderRoute(type,target='',external=''){
   const outside=type==='External',none=!type||type==='None'||!Object.hasOwn(routeTypes,type);
   $('trunkRouteTarget').hidden=outside||none;$('trunkRouteExternal').hidden=!outside;
   f.routeTarget.disabled=outside||none;f.routeExternal.disabled=!outside;
   const choices=routeChoices(type,snapshot?.destinations.rows||[],snapshot?.users.rows||[]);
   f.routeTarget.innerHTML=option('','Select destination')+choices.map(c=>option(c.number,c.label)).join('');
   if(target&&!choices.some(c=>c.number===target))f.routeTarget.insertAdjacentHTML('beforeend',option(target,'Current destination ('+target+')'));
   f.routeTarget.value=target;f.routeExternal.value=external;
 }
 function read(){
   const d=Object.fromEntries(fields.map(k=>[k,f[k].value]));
   const type=f.routeType.value,parts=routeParts(originalRoute?.key||'');
   const unchangedUnsupported=type&&!Object.hasOwn(routeTypes,type)&&type===parts.type;
   const key=unchangedUnsupported?originalRoute.key:routeKey(type,f.routeTarget.value,f.routeExternal.value.trim());
   const label=unchangedUnsupported?originalRoute.label:type==='External'?f.routeExternal.value.trim():type==='None'?routeTypes.None:f.routeTarget.selectedOptions[0]?.textContent||'';
   return {...d,port:f.portAuto.checked?0:d.port,proxyPort:f.proxyAuto.checked?0:d.proxyPort,groups:[...f.groups.selectedOptions].map(o=>o.value).filter(v=>v!=='system'),inbound:f.inbound.checked,outbound:f.outbound.checked,existing:editing?.base.existing||false,defaultDestination:key,defaultLabel:label,separateAuth:editing?.separateAuth||false};
 }
 function renderTemplates(country,current,existing){
   const list=templates().filter(t=>!country||t.Countries?.includes(country));
   f.template.innerHTML=option('','Select provider')+list.map(t=>option(t.Id,t.Name||t.Id)).join('');
   if(current&&!list.some(t=>str(t.Id)===current))f.template.insertAdjacentHTML('beforeend',option(current,current+' (current template)'));
   f.template.value=current;f.template.disabled=existing;
 }
 function open(id,tab=false){
   if(!snapshot||busy)return;
   const row=rows().find(r=>r.Id===id),old=drafts.get(id);
   if(id!=null&&!row&&!old)return;
   const d=old||baseDraft(row);editing={id,base:baseDraft(row),separateAuth:d.separateAuth,dids:structuredClone(old?.dids??importedDids(row)),didKnown:!row||Array.isArray(row.DidNumbers)};templateEpoch++;templateBusy=false;originalRoute={key:d.defaultDestination,label:d.defaultLabel};$('trunkTemplateStatus').textContent='';
   $('trunkEditorTitle').textContent=row||old?'Edit SIP trunk draft':'Create SIP trunk draft';
   $('trunkEditorErrors').textContent='';
   const countries=[...new Set(templates().flatMap(t=>t.Countries||[]))].sort((a,b)=>countryLabel(a).localeCompare(countryLabel(b)));
   f.country.innerHTML=option('','All countries')+countries.map(c=>option(c,countryLabel(c))).join('');
   f.country.disabled=!!row;f.country.value=d.country;
   renderTemplates(d.country,d.template,!!row);
   const groups=snapshot.departments.rows.filter(g=>g.Id!=null);
   f.groups.innerHTML=option('system','System Wide')+groups.map(g=>option(g.Id,g.Name)).join('');
   for(const g of d.groups)if(!groups.some(x=>str(x.Id)===g))f.groups.insertAdjacentHTML('beforeend',option(g,'Current group '+g));
   for(const k of fields)f[k].value=d[k]??'';
   scopePrevious=d.groups.length?d.groups:['system'];
   for(const o of f.groups.options)o.selected=scopePrevious.includes(o.value);
   const route=routeParts(d.defaultDestination);
   f.routeType.innerHTML=option('','Select default route')+Object.entries(routeTypes).map(([k,label])=>option(k,label)).join('');
   if(route.type&&!Object.hasOwn(routeTypes,route.type))f.routeType.insertAdjacentHTML('beforeend',option(route.type,'Current route (outside scope)'));
   f.routeType.value=route.type||'';renderRoute(route.type,route.number,route.external);
   f.inbound.checked=d.inbound;f.outbound.checked=d.outbound;
   setPorts(d);
   form.querySelector('[type=submit]').disabled=false;
   $('trunkAuthNote').textContent=row?'Leave blank to preserve the existing authentication ID.':'Required for registration-based trunks. Password deferred.';
   $('trunkOptions').open=false;closeDidEntry();didPage=0;didSelected.clear();$('didSearch').value='';didNotice();dialog.showModal();renderDids();switchTab(tab);
 }
 f.groups.addEventListener('change',()=>{
   scopePrevious=scopeSelection([...f.groups.selectedOptions].map(o=>o.value),scopePrevious);
   for(const o of f.groups.options)o.selected=scopePrevious.includes(o.value);
 });
 f.routeType.addEventListener('change',()=>renderRoute(f.routeType.value));
 f.routeExternal.addEventListener('input',()=>{const v=outsideDigits(f.routeExternal.value);if(v!==f.routeExternal.value)f.routeExternal.value=v;});
 for(const k of ['portAuto','proxyAuto'])f[k].addEventListener('change',syncPorts);
 function clearTemplateFields(){
   for(const k of ['host','port','proxy','proxyPort','registration','transport','calls'])f[k].value='';
   f.portAuto.checked=false;f.proxyAuto.checked=false;syncPorts();
 }
 function setTemplateBusy(value){templateBusy=value;form.querySelector('[type=submit]').disabled=value;}
 f.country.addEventListener('change',()=>{templateEpoch++;setTemplateBusy(false);renderTemplates(f.country.value,'',false);clearTemplateFields();$('trunkTemplateStatus').textContent='';});
 f.template.addEventListener('change',async()=>{
   if(editing?.base.existing)return;
   const ticket=++templateEpoch,session=getState(),active=editing;
   const t=templates().find(t=>str(t.Id)===f.template.value);
   clearTemplateFields();
   if(!t){setTemplateBusy(false);$('trunkTemplateStatus').textContent='';return;}
   setTemplateBusy(true);$('trunkTemplateStatus').textContent='Loading native provider defaults…';
   try{
     const result=await api('/api/live/sip-trunk-template?template='+encodeURIComponent(t.Id));
     if(ticket!==templateEpoch||session!==getState()||active!==editing||!dialog.open)return;
     if(result.host!==session.host||result.readOnly!==true||result.template!==t.Id||!result.defaults?.Gateway)throw Error('Invalid template response');
     const d=applyNativeDefaults(read(),t,result.defaults);
     for(const k of ['name','host','proxy','registration','transport','calls'])f[k].value=d[k]??'';
     setPorts(d);f.inbound.checked=d.inbound;f.outbound.checked=d.outbound;editing.separateAuth=d.separateAuth;
     $('trunkTemplateStatus').textContent='Provider defaults loaded. Review customer-specific values before saving.';
   }catch(e){
     if(ticket!==templateEpoch||active!==editing)return;
     const d=applyTemplate(read(),t);setPorts(d);
     $('trunkTemplateStatus').textContent='Native defaults unavailable: '+e.message+'. Only catalogue ports loaded; enter remaining fields manually.';
   }finally{if(ticket===templateEpoch&&active===editing)setTemplateBusy(false);}
 });
 form.addEventListener('submit',e=>{
   e.preventDefault();if(!editing||!snapshot||templateBusy)return;
   if(didMode){switchTab(true);didNotice('Apply or cancel the current DID entry before saving.',true);return;}
   const d=read(),id=editing.id;
   const otherDrafts=[...drafts.entries()].filter(([k])=>k!==id);
   const errors=validateDraft(d,{templates:snapshot.templates.rows,trunks:rows(),id});
   const route=routeParts(d.defaultDestination);
   if(!route.type)errors.push('Select a default route.');
   if(route.type==='External'&&!validOutsideNumber(route.external))errors.push('Outside number must contain 2–32 digits only.');
   if(['Extension','VoiceMail','RingGroup','IVR','Queue'].includes(route.type)&&!route.number)errors.push('Select a destination.');
   if(editing.base.existing&&d.main!==editing.base.main&&editing.dids.some(x=>x.main))errors.push('Main number change requires review of the original main DID. Keep the original main number in this preview.');
   if(didReserved().has(d.main)&&d.main!==editing.base.main)errors.push('Main number belongs to another trunk or DID draft.');
   if(otherDrafts.some(([,x])=>x.main===d.main))errors.push('Main number is already used by another draft.');
   if(errors.length){switchTab(false);$('trunkEditorErrors').textContent=errors.join(' ');$('trunkOptions').open=true;dialog.querySelector('.trunk-editor-body').scrollTop=0;return;}
   const key=id??'new:'+ ++serial;
   drafts.set(key,{...d,dids:editing.didKnown?structuredClone(editing.dids):null});dialog.close();status('Trunk draft saved locally. Nothing written to 3CX.');render();
 });
 $('trunkCancel').onclick=$('trunkCancelTop').onclick=()=>dialog.close();
 form.addEventListener('invalid',e=>{if($('trunkGeneralPane').contains(e.target))switchTab(false);if($('trunkOptions').contains(e.target))$('trunkOptions').open=true;},true);
 dialog.addEventListener('close',()=>{templateEpoch++;templateBusy=false;closeDidEntry();didSelected.clear();editing=null;form.reset();$('trunkEditorErrors').textContent='';});
 $('trunkCreate').onclick=()=>open(null);
 $('trunkRefresh').onclick=load;
 $('trunkSearch').oninput=()=>{page=0;render()};
 $('trunkPrev').onclick=()=>{page--;render()};$('trunkNext').onclick=()=>{page++;render()};
 $('trunkRows').addEventListener('click',e=>{
   const edit=e.target.closest('[data-trunk-edit]'),dids=e.target.closest('[data-trunk-dids]'),discard=e.target.closest('[data-trunk-discard]');
   const key=v=>v.startsWith('new:')?v:Number(v);
   if(edit)open(key(edit.dataset.trunkEdit));if(dids)open(key(dids.dataset.trunkDids),true);
   if(discard&&confirm('Discard this trunk draft?')){drafts.delete(key(discard.dataset.trunkDiscard));render();}
 });
 $('trunkDiscardAll').onclick=()=>{if(confirm('Discard all SIP trunk drafts?')){drafts.clear();render();}};
 window.addEventListener('beforeunload',e=>{if(drafts.size||dialog.open){e.preventDefault();e.returnValue='';}});
 return {route,connectionChanged,reset,incomingInventory:()=>({host:snapshot?.host||null,complete:snapshot?.trunks?.status==='ok'&&snapshot.trunks.rows.every(r=>Array.isArray(r.DidNumbers)),trunks:[...rows().map(r=>({id:r.Id,draft:drafts.has(r.Id),originalNumbers:[...(r.DidNumbers||[]),r.ExternalNumber].filter(Boolean),name:drafts.get(r.Id)?.name||r.Gateway?.Name,main:drafts.get(r.Id)?.main||r.ExternalNumber,dids:structuredClone(drafts.get(r.Id)?.dids??importedDids(r))})),...[...drafts].filter(([id])=>typeof id==='string').map(([id,d])=>({id,draft:true,originalNumbers:[],name:d.name,main:d.main,dids:structuredClone(d.dids||[])}))]}),confirmDiscard:()=>!(drafts.size||dialog.open)||confirm('Discard unsaved SIP trunk configuration?')};
}
