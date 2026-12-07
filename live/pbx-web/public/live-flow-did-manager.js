import {planDidChanges} from './live-flow-did-model.js?v=0.29.1-preview9.3c4';
const $=id=>document.getElementById(id);
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
const option=(v,l)=>'<option value="'+esc(v)+'">'+esc(l)+'</option>';
export function createDidManager(context,onConfirm){
 const dialog=$('flowDidDialog');let target=null,selected=new Set(),initial=new Set(),page=0,review=null,visible=[];
 const error=m=>$('flowDidError').textContent=m||'';
 const label=(id,c)=>id?(c.flows.find(f=>f.id===id)?.name||id):'No explicit assignment';
 function records(c){
   const map=new Map(c.inventory.map(d=>[d.key,d]));
   const flow=c.flows.find(f=>f.id===target);
   for(const d of flow?.dids||[])if(!map.has(d.key))map.set(d.key,{...d,owner:target,state:'missing',reason:'Referenced DID is no longer present in trunk inventory'});
   return [...map.values()];
 }
 const editable=d=>!d.conflict&&!['review'].includes(d.state)&&!(d.state==='missing'&&!selected.has(d.key));
 function describe(d,c){
   if(d.state==='missing')return 'Missing DID · remove reference';
   if(d.conflict)return 'Conflicting reservations';
   if(d.state==='review')return (d.owner?label(d.owner,c)+' · ':'')+'Review required';
   if(d.owner===target)return 'Current flow';
   if(d.owner)return label(d.owner,c)+(d.state==='reserved'?' · draft':'');
   return d.source==='Trunk draft'?'Available · trunk draft':'No explicit assignment';
 }
 function renderSelect(){
   const c=context(),all=records(c),trunk=$('flowDidTrunk'),old=trunk.value;
   trunk.innerHTML=option('','All SIP trunks')+[...new Map(all.map(d=>[d.trunkId,d.trunkName])).entries()].map(([v,l])=>option(v,l)).join('');
   if([...trunk.options].some(o=>o.value===old))trunk.value=old;
   const q=$('flowDidSearch').value.trim().toLowerCase();
   const rows=all.filter(d=>(!trunk.value||d.trunkId===trunk.value)&&[d.number,d.trunkName,describe(d,c)].some(v=>String(v??'').toLowerCase().includes(q)));
   const pages=Math.max(1,Math.ceil(rows.length/25));page=Math.max(0,Math.min(page,pages-1));visible=rows.slice(page*25,(page+1)*25);
   $('flowDidRows').innerHTML=visible.map(d=>'<tr><td><input type="checkbox" data-flow-did-key="'+esc(d.key)+'" aria-label="Select '+esc(d.number)+'" '+(selected.has(d.key)?'checked ':'')+(!editable(d)?'disabled':'')+'></td><td><strong>'+esc(d.number)+'</strong></td><td>'+esc(d.trunkName)+'</td><td title="'+esc(d.reason||d.warning||'')+'">'+esc(describe(d,c))+'</td></tr>').join('')||'<tr><td colspan="4">No matching DIDs.</td></tr>';
   const canSelect=visible.filter(d=>editable(d)&&d.state!=='missing'&&(!d.owner||d.owner===target)),check=$('flowDidSelectPage');
   check.disabled=!canSelect.length;check.checked=!!canSelect.length&&canSelect.every(d=>selected.has(d.key));check.indeterminate=canSelect.some(d=>selected.has(d.key))&&!check.checked;
   const count=[...selected].filter(k=>!initial.has(k)).length+[...initial].filter(k=>!selected.has(k)).length;
   $('flowDidSelected').textContent=selected.size+' selected · '+count+' proposed change(s)';
   $('flowDidPage').textContent=(page+1)+' / '+pages;$('flowDidPrev').disabled=page===0;$('flowDidNextPage').disabled=page===pages-1;$('flowDidNext').disabled=!count;
 }
 function render(){
   $('flowDidSteps').innerHTML=['Select DIDs','Review changes'].map((s,i)=>'<span class="'+(i===Number(!!review)?'active':i===0&&review?'done':'')+'">'+(i+1)+'. '+s+'</span>').join('');
   $('flowDidSelect').hidden=!!review;$('flowDidReview').hidden=!review;$('flowDidBack').hidden=!review;$('flowDidReset').hidden=!!review;
   $('flowDidNext').textContent=review?'Confirm draft changes':'Review changes';error('');
   if(!review){renderSelect();return;}
   const c=context();
   $('flowDidReviewRows').innerHTML=review.changes.map(x=>'<tr><td><strong>'+esc(x.number)+'</strong><small>'+esc(x.trunkName)+'</small></td><td>'+esc(label(x.originalOwner,c))+'</td><td>'+esc(label(x.from,c))+'</td><td>'+esc(label(x.to,c))+'</td><td>'+esc(x.kind)+'</td></tr>').join('');
   $('flowDidWarnings').hidden=!review.empty.length;
   $('flowDidWarnings').textContent=review.empty.length?'No inbound DIDs after this change: '+review.empty.map(f=>f.name).join(', ')+'. The flows remain available for editing.':'';
   $('flowDidApprove').checked=false;$('flowDidNext').disabled=true;
 }
 function open(id){
   const f=context().flows.find(f=>f.id===id);if(!f)return;
   target=id;initial=new Set(f.dids.map(d=>d.key));selected=new Set(initial);page=0;review=null;
   $('flowDidTarget').textContent=f.name+(f.number?' · '+f.number:'');$('flowDidSearch').value='';$('flowDidTrunk').value='';
   render();dialog.showModal();
 }
 function close(){if(dialog.open)dialog.close();review=null;target=null;}
 $('flowDidX').onclick=$('flowDidCancel').onclick=close;
 $('flowDidReset').onclick=()=>{selected=new Set(initial);renderSelect();error('');};
 $('flowDidBack').onclick=()=>{review=null;render();};
 $('flowDidApprove').onchange=e=>{$('flowDidNext').disabled=!e.target.checked;};
 $('flowDidRows').onchange=e=>{const key=e.target.dataset.flowDidKey;if(!key)return;const d=visible.find(x=>x.key===key);if(!d||!editable(d))return;if(e.target.checked)selected.add(key);else selected.delete(key);renderSelect();};
 $('flowDidSelectPage').onchange=e=>{for(const d of visible.filter(d=>editable(d)&&d.state!=='missing'&&(!d.owner||d.owner===target))){if(e.target.checked)selected.add(d.key);else selected.delete(d.key);}renderSelect();};
 $('flowDidSearch').oninput=$('flowDidTrunk').onchange=()=>{page=0;renderSelect();};
 $('flowDidPrev').onclick=()=>{page--;renderSelect();};$('flowDidNextPage').onclick=()=>{page++;renderSelect();};
 $('flowDidNext').onclick=()=>{
   try{
     const c=context(),next=planDidChanges(target,[...selected],c.inventory,c.catalogue,c.saved);
     if(!next.changes.length)throw Error('No DID changes selected.');
     if(!review){review=next;render();return;}
     if(!$('flowDidApprove').checked)return;
     if(next.signature!==review.signature){review=next;render();error('Assignments changed. Review the updated changes before confirming.');return;}
     onConfirm(next);close();
   }catch(e){error(e.message);}
 };
 return {open,close,isOpen:()=>dialog.open};
}
