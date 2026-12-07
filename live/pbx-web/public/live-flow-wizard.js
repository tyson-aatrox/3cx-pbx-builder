import {objectTypes,newKinds,existingChoices,createEntry,didError} from './live-flow-wizard-model.js?v=0.29.1-preview9.3c4';
const $=id=>document.getElementById(id),esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
const option=(v,l)=>'<option value="'+esc(v)+'">'+esc(l)+'</option>';
export function createFlowWizard(context,onBuild){
 let step=0,entry=null,selected=new Set(),locked=new Set(),page=0,serial=0,newId=null;
 const dialog=$('flowCreateDialog'),mode=$('flowWizardMode'),kind=$('flowWizardKind');
 const error=m=>$('flowWizardError').textContent=m||'';
 function types(){
   const old=kind.value;
   kind.innerHTML=(mode.value==='new'?newKinds:['departments','ivrs','ringGroups','queues','users']).map(k=>option(k,objectTypes[k])).join('');
   if([...kind.options].some(o=>o.value===old))kind.value=old;
   fields();
 }
 function fields(){
   const c=context(),k=kind.value,existing=mode.value==='existing';
   $('flowWizardExistingLabel').hidden=!existing;
   $('flowWizardNumberLabel').hidden=existing||!['ivrs','ringGroups','queues','external'].includes(k);
   $('flowWizardMailboxLabel').hidden=existing||k!=='voicemail';
   $('flowWizardExisting').innerHTML=option('','Select object')+existingChoices(c.graph,k).map(n=>option(n.id,n.label+' · '+n.number+(c.saved.has(n.id)?' (draft exists)':''))).join('');
   $('flowWizardMailbox').innerHTML=option('','Select voicemail box')+[...c.graph.nodes.values()].filter(n=>n.kind==='users'&&n.row.VMEnabled===true).map(n=>option(n.number,n.label+' · '+n.number)).join('');
   $('flowWizardHint').textContent=existing?'Existing department flows are reused, not duplicated.':k==='departments'?'Department number will be allocated during native provisioning.':'Basic object properties only; detailed configuration follows in later milestones.';
 }
 function render(){
   $('flowWizardSteps').innerHTML=['Define flow','Assign DIDs','Review and build'].map((s,i)=>'<span class="'+(i===step?'active':i<step?'done':'')+'">'+(i+1)+'. '+s+'</span>').join('');
   ['Define','Dids','Review'].forEach((x,i)=>$('flowWizard'+x).hidden=i!==step);
   $('flowWizardBack').hidden=step===0;$('flowWizardNext').textContent=step===2?'Build flow':'Next';error('');
   if(step===1)renderDids();
   if(step===0)$('flowWizardName').focus();
   if(step===2)$('flowWizardReview').innerHTML='<h3>'+esc(entry.name)+'</h3><p>First object: '+esc(objectTypes[entry.kind]||entry.kind)+' · '+esc(entry.doc.nodes.find(n=>n.id===entry.entryId)?.label)+' '+esc(entry.number)+'</p><h4>Inbound DIDs ('+selected.size+')</h4><div class="flow-wizard-review-numbers">'+context().inventory.filter(d=>selected.has(d.key)).map(d=>'<div>'+esc(d.number)+' <small>'+esc(d.trunkName)+'</small></div>').join('')+'</div><p class="section-note">Build the remaining flow on the canvas, then select Save draft. No changes are written to 3CX.</p>';
 }
 function renderDids(){
   const {inventory}=context(),trunk=$('flowWizardTrunk'),old=trunk.value;
   trunk.innerHTML=option('','All trunks')+[...new Map(inventory.map(d=>[d.trunkId,d.trunkName])).entries()].map(([v,l])=>option(v,l)).join('');
   if([...trunk.options].some(o=>o.value===old))trunk.value=old;
   const q=$('flowWizardSearch').value.toLowerCase().trim();
   const rows=inventory.filter(d=>(!trunk.value||d.trunkId===trunk.value)&&[d.number,d.trunkName].some(v=>String(v).toLowerCase().includes(q)));
   const pages=Math.max(1,Math.ceil(rows.length/25));page=Math.max(0,Math.min(page,pages-1));
   $('flowWizardDidRows').innerHTML=rows.slice(page*25,(page+1)*25).map(d=>{
     const allowed=d.state==='available'||(d.owner===entry.id&&d.state==='assigned');
     const label=d.state==='review'?'Review required':d.owner===entry.id?'Current flow':d.state==='reserved'?'Reserved by draft':d.state==='assigned'?'Assigned to another flow':d.source==='Trunk draft'?'Trunk draft':'No explicit assignment';
     return '<tr><td><input type="checkbox" aria-label="Select '+esc(d.number)+'" data-wizard-did="'+esc(d.key)+'" '+(selected.has(d.key)?'checked ':'')+(!allowed||locked.has(d.key)?'disabled':'')+'></td><td>'+esc(d.number)+'</td><td>'+esc(d.trunkName)+'</td><td title="'+esc(d.reason||d.warning||'')+'">'+esc(label)+'</td></tr>';
   }).join('')||'<tr><td colspan="4">No matching numbers. Add DIDs in SIP Trunks first.</td></tr>';
   $('flowWizardSelected').textContent=selected.size+' selected';$('flowWizardPage').textContent=(page+1)+' / '+pages;$('flowWizardPrev').disabled=page===0;$('flowWizardNextPage').disabled=page===pages-1;
 }
 function open(){newId='new-flow:'+ ++serial;step=0;entry=null;selected.clear();locked.clear();page=0;$('flowWizardName').value='';$('flowWizardNumber').value='';$('flowWizardSearch').value='';$('flowWizardTrunk').value='';mode.value='new';types();render();dialog.showModal();}
 function close(){if(dialog.open)dialog.close();}
 mode.onchange=types;kind.onchange=fields;
 $('flowWizardExisting').onchange=()=>{const node=context().graph.nodes.get($('flowWizardExisting').value);if(node&&!$('flowWizardName').value.trim())$('flowWizardName').value=node.label;};
 $('flowWizardNext').onclick=()=>{
   try{
     const c=context();
     if(step===0){
       const next=createEntry({mode:mode.value,kind:kind.value,name:$('flowWizardName').value,number:kind.value==='voicemail'?$('flowWizardMailbox').value:$('flowWizardNumber').value,existingId:$('flowWizardExisting').value},c.graph,newId,c.saved);
       if(!entry||entry.id!==next.id||entry.kind!==next.kind||entry.number!==next.number){selected=new Set();locked=new Set();}
       entry=next;
       for(const d of c.inventory.filter(d=>d.owner===entry.id&&['assigned','review'].includes(d.state))){selected.add(d.key);locked.add(d.key);}
       step=1;render();
     }else{
       const message=didError([...selected],c.inventory,entry.id);
       if(message)throw Error(message);
       if(step===1){step=2;render();}
       else{onBuild({...entry,dids:c.inventory.filter(d=>selected.has(d.key)).map(d=>({...d}))});close();}
     }
   }catch(e){error(e.message);}
 };
 $('flowWizardBack').onclick=()=>{step--;render();};
 $('flowWizardDidRows').onchange=e=>{const key=e.target.dataset.wizardDid;if(!key)return;if(e.target.checked)selected.add(key);else selected.delete(key);renderDids();};
 $('flowWizardSearch').oninput=$('flowWizardTrunk').onchange=()=>{page=0;renderDids();};
 $('flowWizardPrev').onclick=()=>{page--;renderDids();};$('flowWizardNextPage').onclick=()=>{page++;renderDids();};
 $('flowWizardCancel').onclick=$('flowWizardX').onclick=close;
 return {open,close,isOpen:()=>dialog.open};
}
