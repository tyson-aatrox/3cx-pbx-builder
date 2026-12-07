import {createTrunkWorkspace} from './live-trunks.js?v=0.29.1-preview9.3c4';
import {createLiveFlowWorkspace} from './live-flow.js?v=0.29.1-preview9.3c4';
/* Live extension workspace – same table and controls as offline PBX Builder.
 * Imported PBX users are EDITABLE EXISTING rows, never submitted as creates.
 * All edits are draft-only until server-side prepare/confirm/commit. */
const $=id=>document.getElementById(id);
const FIELDS=['FirstName','LastName','EmailAddress'];
const PHONE_FIELDS=['MobileNumber','OutboundCallerID'];
const INLINE_FIELDS=[...FIELDS,...PHONE_FIELDS];
const PAGE_SIZE=75;
const NEW_ROLES={users:'User',receptionists:'Receptionist',managers:'Manager',group_admins:'Department Administrator',group_owners:'Owner',system_admins:'System Administrator',system_owners:'System Owner'};
let addBusy=false,numberingUsers=[],configuredDigits=null,numberingVerified=false;
let users=[],groups=[],state=null,selected=new Set(),drafts=new Map(),newRows=[],prepared=null,nextKey=1,page=0;
let bulkIds=[],bulkEpoch=0,bulkBusy=false,commitBusy=false,otherPrepareBusy=false,otherEpoch=0;

const str=x=>String(x??'');
const esc=x=>str(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const num=(a,b)=>str(a).localeCompare(str(b),undefined,{numeric:true,sensitivity:'base'});
function notice(message,error=false){$('notice').textContent=message;$('notice').className='inline-status '+(error?'live-error':'live-good')}
function bulkNotice(message,error=false){
  const node=$('bulkNotice');
  node.textContent=message;
  node.className='inline-status live-bulk-notice '+(error?'live-error':'live-good');
  node.setAttribute('role',error?'alert':'status');
  node.hidden=false;
  // Keep the usual top-level status for consistency, but report the outcome
  // at the control the operator just used so a rejection cannot seem silent.
  if(!$('bulkPanel').open)notice(message,error);
  if(error)node.scrollIntoView({behavior:'smooth',block:'nearest'});
}
function resetBulkNotice(){const el=$('bulkNotice');el.hidden=true;el.textContent=''}
async function api(path,method='GET',body,confirm=false){
  const res=await fetch(path,{method,credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json',...(confirm?{'X-PBX-Write-Intent':'confirmed'}:{})},body:method==='POST'?JSON.stringify(body):undefined});
  let data={};try{data=await res.json()}catch{}if(!res.ok)throw Error(data.error||'HTTP '+res.status);return data;
}
function dirtyCount(){return drafts.size}
function updateActionState(){
  const additions=newRows.length,edits=dirtyCount();
  $('prepareCreate').disabled=additions===0||otherPrepareBusy||commitBusy||addBusy;
  $('addUser').disabled=$('addFive').disabled=addBusy||otherPrepareBusy||commitBusy;
  $('extensionDigits').disabled=true;
  $('refresh').disabled=addBusy;
  $('createFieldStatus').hidden=newRows.length===0;
  $('prepareInline').disabled=edits===0||otherPrepareBusy||commitBusy;
  $('prepareCreate').textContent=additions?`Review ${additions} new user${additions===1?'':'s'}`:'Review new users';
  $('prepareInline').textContent=edits?`Review ${edits} extension edit${edits===1?'':'s'}`:'Review extension changes';
  $('openBulk').disabled=selected.size===0||otherPrepareBusy||commitBusy||addBusy;
  $('draftCount').textContent=`${edits} edited extension${edits===1?'':'s'} · ${additions} new user${additions===1?'':'s'} · ${selected.size} selected`;
  $('selectedCount').textContent=`${selected.size} existing user${selected.size===1?'':'s'} selected`;
  $('planUsers').textContent=users.length;
  $('planDirty').textContent=edits+additions;
  $('extensionCount').textContent=`${users.length} existing · ${additions} new`;
}
function groupName(user){
  if (!Array.isArray(user.Groups))return 'Not loaded';
  const membership=user.Groups.find(g=>g?.GroupId===0 || groups.some(x=>String(x.Id)===String(g?.GroupId)))||user.Groups[0];
  if (!membership)return 'Not assigned';
  return groups.find(x=>String(x.Id)===String(membership.GroupId))?.Name||membership.Name||'Unknown department';
}
function roleName(user){
  const memberships=(user.Groups||[]).filter(g=>!/^_+favou?rites_+/i.test(str(g?.Name).trim()));
  const roles=[...new Set(memberships.map(g=>g?.Rights?.RoleName).filter(Boolean))];
  if (!roles.length)return 'Not loaded';
  const names={users:'User',receptionists:'Reception',supervisors:'Supervisor',group_admins:'Department Administrator',managers:'Manager',group_owners:'Owner',system_admins:'System Admin',system_owners:'System Owner'};
  return roles.map(role=>names[role]||role).join(', ')+(memberships.some(g=>!g?.Rights?.RoleName)?' (partial)':'');
}
function currentValue(user,key){return drafts.get(user.Id)?.[key] ?? str(user[key])}
function changed(user,key){return str(currentValue(user,key)).trim()!==str(user[key]).trim()}
function filteredRows(){
  const q=$('search').value.toLowerCase().trim(),filter=$('viewFilter').value;
  const old=users.map(u=>({kind:'existing',user:u,number:str(u.Number),values:FIELDS.map(f=>currentValue(u,f))}));
  const fresh=newRows.map(row=>({kind:'new',row,number:row.Number,values:FIELDS.map(f=>row[f])}));
  return [...old,...fresh].filter(item=>{
    if(filter==='new'&&item.kind!=='new')return false;
    if(filter==='changed'&&(item.kind!=='existing'||!drafts.has(item.user.Id)))return false;
    return [item.number,...item.values].join(' ').toLowerCase().includes(q);
  }).sort((a,b)=>num(a.number,b.number)||(a.kind==='existing'?-1:1));
}
function inputHTML(kind,key,field,value,extra=''){
  const attrs=kind==='existing'?`data-existing-id="${key}"`:`data-new-id="${esc(key)}"`;
  const type=field==='EmailAddress'?'email':'text';
  const max=field==='EmailAddress'?254:80;
  return `<label>${esc(field)}<input type="${type}" data-input-field="${field}" ${attrs} value="${esc(value)}" maxlength="${max}" autocomplete="off" ${extra}></label>`;
}
function disabledCell(title='Not imported in this release',value='—'){
  return `<td class="live-not-available" title="${esc(title)}"><span>${esc(value)}</span></td>`;
}
function renderExisting(u){
  const id=Number(u.Id),edited=drafts.has(id),tag=edited?'<small class="live-tag live-changed-tag">Modified</small>':'';
  const number=`<label>Extension<input class="live-readonly" value="${esc(u.Number)}" readonly aria-label="Existing extension ${esc(u.Number)} (read only)"></label>`;
  const boxes=FIELDS.map(f=>`<td>${inputHTML('existing',id,f,currentValue(u,f))}</td>`).join('');
  return `<tr class="${edited?'live-dirty':''}" data-existing-row="${id}"><td><input type="checkbox" data-select-id="${id}" aria-label="Select extension ${esc(u.Number)}" ${selected.has(id)?'checked':''}></td><td>${number}${tag}</td>${boxes}`+
    PHONE_FIELDS.map(f=>Object.hasOwn(u,f)?`<td>${inputHTML('existing',id,f,currentValue(u,f),'title="Changes require review and server approval"'+(f==='MobileNumber'?' inputmode="tel"':''))}</td>`:disabledCell('Field was not returned by 3CX','Not loaded')).join('')+
    disabledCell('Existing department memberships are read-only in this build',groupName(u))+
    disabledCell('Role changes are not enabled',roleName(u))+
    '<td class="live-row-action"><span title="Imported extension; removing from 3CX is not available">—</span></td></tr>';
}
function renderNew(u){
  const opts=groups.filter(g=>!/^_+favou?rites_+/i.test(str(g.Name).trim())).map(g=>`<option value="${Number(g.Id)}" ${Number(g.Id)===Number(u.GroupId)?'selected':''}>${esc(g.Name)}</option>`).join('');
  const numField=`<label>Extension<input data-new-id="${esc(u.key)}" data-input-field="Number" type="text" inputmode="numeric" pattern="[0-9]{${u.digits}}" minlength="${u.digits}" maxlength="${u.digits}" value="${esc(u.Number)}" aria-label="New extension number"></label>`;
  const fields=FIELDS.map(f=>`<td>${inputHTML('new',u.key,f,u[f])}</td>`).join('');
  return `<tr class="live-new" data-new-row="${esc(u.key)}"><td></td><td>${numField}<small class="live-tag">New</small></td>${fields}`+
    `<td>${inputHTML('new',u.key,'MobileNumber',u.MobileNumber,'inputmode="tel" aria-label="Mobile number"')}</td>`+
    `<td>${inputHTML('new',u.key,'OutboundCallerID',u.OutboundCallerID,'aria-label="Outbound caller ID"')}</td>`+
    `<td><label>Department<select data-new-id="${esc(u.key)}" data-input-field="GroupId" aria-label="Department for new extension ${esc(u.Number)}">${opts}</select></label></td>`+
    `<td><label>Role<select data-new-id="${esc(u.key)}" data-input-field="RoleName" aria-label="Role for new extension ${esc(u.Number)}">${Object.entries(NEW_ROLES).map(([key,label])=>`<option value="${key}" ${u.RoleName===key?'selected':''}>${label}</option>`).join('')}</select></label></td>`+
    `<td><button type="button" class="danger icon-button" data-remove-new="${esc(u.key)}" aria-label="Remove draft extension ${esc(u.Number)}" title="Remove draft user">×</button></td></tr>`;
}
function resetUserView(){
  $('viewFilter').value='all';$('search').value='';page=0;
}
function restoreUnfilteredIfEmpty(){
  const filter=$('viewFilter').value;
  if((filter==='new'&&!newRows.length)||(filter==='changed'&&!drafts.size))resetUserView();
}
function renderRows(){
  const rows=filteredRows(),maxPage=Math.max(0,Math.ceil(rows.length/PAGE_SIZE)-1);
  page=Math.min(page,maxPage);
  const slice=rows.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE);
  $('extensionRows').innerHTML=slice.length?slice.map(item=>item.kind==='existing'?renderExisting(item.user):renderNew(item.row)).join(''):'<tr><td colspan="10" class="live-empty">No extensions match the current view.</td></tr>';
  const existingVisible=slice.filter(x=>x.kind==='existing').map(x=>x.user.Id);
  $('selectAll').checked=existingVisible.length>0&&existingVisible.every(id=>selected.has(id));
  $('selectAll').indeterminate=existingVisible.some(id=>selected.has(id))&&!$('selectAll').checked;
  $('visibleCount').textContent=`${rows.length} matching extension${rows.length===1?'':'s'}`;
  $('pageInfo').textContent=`Page ${page+1} of ${maxPage+1}`;
  $('prevPage').disabled=page===0;
  $('nextPage').disabled=page===maxPage;
  updateActionState();
}
function hasDrafts(){return drafts.size>0||newRows.length>0}
function confirmDiscard(){return !hasDrafts()||confirm('Discard unsaved extension changes and new draft users? They have not been written to 3CX.')}
async function refresh({force=false,preserveDrafts=false}={}){
  if(!force&&!confirmDiscard())return;
  otherEpoch++;const connection=state;
  const oldDrafts=new Map(drafts),oldNewRows=[...newRows];
  const [a,b,n]=await Promise.all([api('/api/live/users'),api('/api/live/groups'),readNumbering()]);
  if(state!==connection||!state?.connected)return;
  if(!Array.isArray(a.users)||!Array.isArray(b.groups))throw Error('3CX returned an invalid user or department list');
  users=a.users.map(u=>({...u,Id:Number(u.Id),Number:str(u.Number)})).filter(u=>Number.isSafeInteger(u.Id)&&u.Id>0);
  setNumbering(a.users,n);
  groups=b.groups.filter(g=>Number.isSafeInteger(Number(g.Id))&&Number(g.Id)>0);
  selected=new Set([...selected].filter(id=>users.some(u=>u.Id===id)));
  if(preserveDrafts){
    drafts=new Map([...oldDrafts].filter(([id])=>users.some(u=>u.Id===id)).map(([id,changes])=>{
      const source=users.find(u=>u.Id===id);
      return [id,Object.fromEntries(Object.entries(changes).filter(([field,value])=>INLINE_FIELDS.includes(field)&&Object.hasOwn(source,field)&&str(source[field]).trim()!==str(value).trim()))];
    }).filter(([,changes])=>Object.keys(changes).length));
    newRows=oldNewRows;
  }else{drafts.clear();newRows=[];resetUserView()}
  restoreUnfilteredIfEmpty();prepared=null;page=0;
  closeBulk();$('reviewPanel').hidden=true;$('resultsPanel').hidden=true;
  departmentSetSnapshot(groups,users);
  renderRows();notice(`${users.length} existing extensions imported from ${state.host}.`);
}
function renderState(){
  trunkWorkspace.connectionChanged(state);flowWorkspace.connectionChanged(state);
  const connected=!!state?.connected;
  $('connectPanel').hidden=connected;$('connectedPanel').hidden=!connected;$('workspace').hidden=!connected;
  $('connectionPill').hidden=!connected;$('connectionPill').textContent=connected?'Connected · '+state.host:'Not connected';
  $('liveModePill').hidden=!connected;$('liveModePill').textContent=state?.writeEnabled?'Test writes enabled':'Read-only';
  $('liveModePill').classList.toggle('pbx-mode-write',!!state?.writeEnabled);
  if(!connected){otherEpoch++;closeBulk();prepared=null;$('reviewPanel').hidden=true;users=[];groups=[];selected.clear();drafts.clear();newRows=[];numberingUsers=[];configuredDigits=null;numberingVerified=false;resetUserView();$('extensionDigits').value='auto';renderNumberingStatus();departmentReset();departmentRoute();return}
  departmentRoute();
  $('pbxHost').textContent=state.host;
  $('connectionDetails').textContent=`3CX ${state.version} · session expires in ${Math.floor(state.sessionSecondsRemaining/60)} minutes`;
  $('writeBanner').textContent=state.writeEnabled?'Writes enabled for the approved test PBX. All changes require review and confirmation.':'Read-only development mode. You can prepare changes, but cannot commit to 3CX.';
}
// Imported-user inference is for draft previews only; creation commits remain locked.
function inferDraftDigits(source){
  if(!Array.isArray(source)||!source.length)return null;
  const numbers=source.map(u=>str(u?.Number));
  if(numbers.some(n=>! /^[0-9]{2,5}$/.test(n)))return null;
  const lengths=new Set(numbers.map(n=>n.length));
  return lengths.size===1?numbers[0].length:null;
}
async function readNumbering(){
  // A failed optional endpoint must not discard an already imported user list.
  try{return await api('/api/live/numbering')}catch{return null}
}
function resolveDraftNumbering(source,n){
  const digits=n?.digits;
  if(n?.verified===true&&[2,3,4,5].includes(digits))return {digits,verified:true};
  return {digits:inferDraftDigits(source),verified:false};
}
function setNumbering(source,n){
  numberingUsers=source;
  const result=resolveDraftNumbering(source,n);
  configuredDigits=result.digits;numberingVerified=result.verified;
  $('extensionDigits').value=configuredDigits?String(configuredDigits):'auto';
  renderNumberingStatus();
}
function chosenDigits(){return configuredDigits;}
function renderNumberingStatus(){
  const choice=$('extensionDigits').value,len=chosenDigits(numberingUsers,choice);
  $('extensionDigitsStatus').textContent=configuredDigits?`${configuredDigits}-digit extensions · ${numberingVerified?'verified ENL':'inferred from imported users; draft only, ENL not verified'} · allocation starts at ${10**(configuredDigits-1)}`:'Extension length unavailable. Refresh or check PBX permissions; drafts require verified ENL or a consistent imported user length.';
}
function suggestNumbers(source,rows,len,count){
  const taken=new Set([...source.map(u=>str(u.Number)),...rows.map(r=>str(r.Number).trim())]);
  const result=[];
  for(let n=10**(len-1);n<10**len&&result.length<count;n++){
    if(!taken.has(String(n))){result.push(String(n));taken.add(String(n));}
  }
  if(result.length!==count)throw Error('Not enough unused user extension numbers in this range. No draft users were added.');
  return result;
}
function validateNewNumbers(rows,source,len){
  if(!len)throw Error('Select the configured extension digit length before reviewing.');
  const taken=new Set(source.map(u=>str(u.Number)));
  for(const row of rows){
    const number=str(row.Number).trim();
    if(row.digits!==len||!new RegExp(`^[1-9][0-9]{${len-1}}$`).test(number))throw Error(`Extension ${number||'(blank)'} must be ${len} digits and start at ${10**(len-1)} or above.`);
    if(taken.has(number))throw Error(`Extension ${number} is already in use or duplicated in this draft.`);
    taken.add(number);
  }
}
function invalidateReview(){
  otherEpoch++;
  if(prepared){prepared=null;$('reviewPanel').hidden=true;notice('Draft changed after review; review it again before applying.')}
}
async function addRows(count=1){
  if(addBusy||otherPrepareBusy||commitBusy||!state?.connected)return;
  if(newRows.length+count>25)return notice('A creation batch is limited to 25 new users',true);
  const connection=state,epoch=otherEpoch,choice=$('extensionDigits').value;
  addBusy=true;updateActionState();
  try{
    const [a,b,n]=await Promise.all([api('/api/live/users'),api('/api/live/groups'),readNumbering()]);
    if(state!==connection||!state?.connected||otherEpoch!==epoch)return;
    if(!Array.isArray(a.users)||!Array.isArray(b.groups))throw Error('Unable to verify current PBX users and departments.');
    setNumbering(a.users,n);
    const len=chosenDigits(a.users,choice);
    if(!configuredDigits||!len)throw Error('Extension length unavailable: ENL was not verified and imported user numbers are empty, mixed or invalid. Creation drafts are blocked.');
    if(newRows.some(r=>r.digits!==len))throw Error('Extension length changed. Discard existing new-user drafts before adding more.');
    const available=b.groups.filter(g=>Number.isSafeInteger(Number(g.Id))&&Number(g.Id)>0&&!/^_+favou?rites_+/i.test(str(g.Name).trim()));
    if(!available.length)throw Error('No eligible 3CX departments were loaded. Refresh before adding users.');
    const defaultGroup=available.find(g=>str(g.Number).toUpperCase()==='GRP0000'||str(g.Name).trim().toLowerCase()==='default')||available[0];
    const numbers=suggestNumbers(a.users,newRows,len,count);
    invalidateReview();groups=b.groups.filter(g=>Number.isSafeInteger(Number(g.Id))&&Number(g.Id)>0);
    const firstNewKey='draft-'+nextKey;
    for(const number of numbers)newRows.push({key:'draft-'+nextKey++,Number:number,digits:len,FirstName:'',LastName:'',EmailAddress:'',GroupId:Number(defaultGroup.Id),MobileNumber:'',OutboundCallerID:'',RoleName:'users'});
    // Keep imported and new rows in the same table. Navigate to the first new row.
    resetUserView();
    const firstNewIndex=filteredRows().findIndex(item=>item.kind==='new'&&item.row.key===firstNewKey);
    if(firstNewIndex>=0)page=Math.floor(firstNewIndex/PAGE_SIZE);
    renderRows();
    $('extensionRows').querySelector(`[data-new-id="${firstNewKey}"]`)?.focus();
    notice(`${count} new user draft${count===1?'':'s'} added. ${numberingVerified?'Configured ENL verified.':'Extension length inferred; draft only.'} User numbers checked; other system extensions are not included. Server review is still required.`);
  }catch(ex){if(state===connection)notice(ex.message,true);}
  finally{addBusy=false;updateActionState();}
}
function updateInput(input){
  const key=input.dataset.inputField;if(!key)return;
  invalidateReview();
  if(input.dataset.existingId){
    const id=Number(input.dataset.existingId),user=users.find(u=>u.Id===id);
    if(!user||!INLINE_FIELDS.includes(key)||(PHONE_FIELDS.includes(key)&&!Object.hasOwn(user,key)))return;
    const changes={...(drafts.get(id)||{})};
    if(input.value.trim()===str(user[key]).trim())delete changes[key];else changes[key]=input.value;
    if(Object.keys(changes).length)drafts.set(id,changes);else drafts.delete(id);
    const row=input.closest('tr');row?.classList.toggle('live-dirty',drafts.has(id));
    const tag=row?.querySelector('.live-changed-tag');if(tag)tag.hidden=!drafts.has(id);
  }else if(input.dataset.newId){
    const row=newRows.find(x=>x.key===input.dataset.newId);
    if(row)row[key]=key==='GroupId'?Number(input.value):input.value;
  }
  updateActionState();
}
function reviewRender(data,{bulk=false}={}){
  if(bulk){$('bulkEditPage').hidden=true;$('bulkReviewPage').hidden=false;$('bulkReviewPage').append($('reviewPanel'));$('bulkStep').textContent='2 / 2 · Review';$('bulkBack').hidden=false;$('cancelReview').textContent='Cancel';$('commitBtn').textContent='Confirm';}
  else{restoreReview();}
  prepared=data;$('reviewRows').replaceChildren();$('reviewPanel').hidden=false;$('resultsPanel').hidden=true;
  const mode=data.action==='create'?'new extension':data.action==='bulk-department'?'department move':data.action==='bulk-update'?'bulk edited user':'edited extension';
  $('reviewMeta').textContent=`${data.count} ${mode}${data.count===1?'':'s'} on ${data.host}. Approval expires in ${data.expiresSeconds} seconds.`;
  for(const item of data.preview){
    const before=item.before||null,after=item.after||item;
    const tr=document.createElement('tr');
    const cell=(v)=>{const td=document.createElement('td');td.textContent=v;tr.append(td)};
    cell(str(after.Number));
    if(!before){cell('New extension');cell([`${after.FirstName} ${after.LastName}`,`Email: ${after.EmailAddress||'(blank)'}`,`Mobile: ${after.MobileNumber||'(blank)'}`,`Caller ID: ${after.OutboundCallerID||'(blank)'}`,`Department: ${after.department||'(unknown)'}`,`Role: ${NEW_ROLES[after.RoleName]||after.RoleName||'(unknown)'}`].join('\n'))}
    else{
      const changed=[...INLINE_FIELDS,'Department'].filter(f=>str(before[f])!==str(after[f]));
      const labels={MobileNumber:'Mobile number',OutboundCallerID:'Outbound caller ID',FirstName:'First name',LastName:'Last name',EmailAddress:'Email',Department:'Department'};
      cell(changed.map(f=>`${labels[f]||f}: ${str(before[f])||'(blank)'}`).join('\n'));
      cell(changed.map(f=>`${labels[f]||f}: ${str(after[f])||'(blank)'}`).join('\n'));
    }
    $('reviewRows').append(tr);
  }
  $('approveCheck').checked=false;$('commitBtn').disabled=true;
  $('reviewHelp').textContent=data.action==='bulk-department'?('Changing a department may change inherited office hours, timezone and language. '+(data.writeEnabled?'Check each user and confirm the target PBX before applying.':'Preview only. Live writing is disabled.')):(data.writeEnabled?'Review every field and the target PBX, then confirm before applying.':'Preview only. This operation is not permitted by the current server write policy.');
  if(!data.writeEnabled&&data.action!=='create'&&data.preview.some(p=>PHONE_FIELDS.some(f=>str(p.before?.[f])!==str(p.after?.[f]))))$('reviewHelp').textContent='Preview only. This phone operation is not permitted by the current server write policy.';
  if(data.action==='create'&&data.numbering?.verified!==true)$('reviewHelp').textContent='Preview only. Extension length inferred from imported users; ENL and system-wide number availability are not verified. Creation writes remain locked.';
  if(bulk)$('bulkBack').focus();else $('reviewPanel').scrollIntoView({behavior:'smooth',block:'start'});
}
function pendingEdits(){return [...drafts.entries()].map(([id,changes])=>({Id:id,changes:Object.fromEntries(Object.entries(changes).map(([key,val])=>[key,str(val).trim()]))}))}
async function prepareCreate(){
  if(!newRows.length)return notice('Add a new extension first.',true);
  
  const connectionBefore=state,epochBefore=otherEpoch;
  const [latest,n]=await Promise.all([api('/api/live/users'),readNumbering()]);
  if(connectionBefore!==state||epochBefore!==otherEpoch||!state?.connected)return;
  if(!Array.isArray(latest.users))throw Error('Unable to verify current extension numbers.');
  setNumbering(latest.users,n);
  if(!configuredDigits)throw Error('Extension length unavailable: ENL was not verified and imported user numbers are empty, mixed or invalid. Creation drafts are blocked.');
  validateNewNumbers(newRows,latest.users,chosenDigits(latest.users,$('extensionDigits').value));
  const entries=newRows.map(({Number:extensionNumber,FirstName,LastName,EmailAddress,GroupId,MobileNumber,OutboundCallerID,RoleName})=>({Number:str(extensionNumber).trim(),FirstName:str(FirstName).trim(),LastName:str(LastName).trim(),EmailAddress:str(EmailAddress).trim(),GroupId:Number(GroupId),MobileNumber:str(MobileNumber).trim(),OutboundCallerID:str(OutboundCallerID).trim(),RoleName}));
  const epoch=otherEpoch,connection=state,data=await api('/api/live/prepare','POST',{action:'create',users:entries});
  if(epoch!==otherEpoch||connection!==state||$('bulkPanel').open)return;
  reviewRender(data);
  notice('New extension plan prepared. No changes have been made to 3CX.');
}
async function prepareInline(){
  const edits=pendingEdits();
  if(!edits.length)return notice('Edit at least one imported extension first.',true);
  if(edits.length>25)return notice('Review a maximum of 25 edited extensions at once. Discard or commit some changes before continuing.',true);
  const epoch=otherEpoch,connection=state,data=await api('/api/live/prepare','POST',{action:'edit-extensions',edits});
  if(epoch!==otherEpoch||connection!==state||$('bulkPanel').open)return;
  reviewRender(data);
  notice('Inline extension edits prepared. No changes have been made to 3CX.');
}
function restoreReview(){
  $('reviewHome').after($('reviewPanel'));$('bulkBack').hidden=true;
  $('cancelReview').textContent='Cancel review';$('commitBtn').textContent='Apply reviewed changes to 3CX';
}
function clearBulkApproval(){
  bulkEpoch++;prepared=null;$('reviewPanel').hidden=true;$('approveCheck').checked=false;$('commitBtn').disabled=true;
  $('bulkReviewNotice').hidden=true;$('bulkReviewNotice').textContent='';restoreReview();
}
function closeBulk(){
  const dialog=$('bulkPanel');
  if(!dialog.open)return;
  clearBulkApproval();bulkIds=[];bulkBusy=false;dialog.close();
}
function bulkBack(){
  if(commitBusy)return;
  clearBulkApproval();$('bulkEditPage').hidden=false;$('bulkReviewPage').hidden=true;$('bulkStep').textContent='1 / 2 · Edit';resetBulkNotice();$('prepareBulk').focus();
}
function openBulk(){
  if(!state?.connected||!selected.size||commitBusy||otherPrepareBusy||addBusy)return;
  if(selected.size>25)return notice('Bulk editing is limited to 25 existing users at a time.',true);
  if([...selected].some(id=>drafts.has(id)))return notice('Selected users have unsaved inline edits. Review or discard those edits before using Edit.',true);
  clearBulkApproval();bulkIds=[...selected];bulkBusy=false;
  $('selectedCount').textContent=`${bulkIds.length} existing user${bulkIds.length===1?'':'s'} selected`;
  for(const field of INLINE_FIELDS){$('bulk'+field).value='';document.querySelector(`[data-edit-field="${field}"]`).checked=false;}
  $('bulkEditPage').hidden=false;$('bulkReviewPage').hidden=true;$('bulkStep').textContent='1 / 2 · Edit';resetBulkNotice();
  $('bulkDepartmentEnabled').checked=false;
  $('bulkDepartment').replaceChildren(new Option('Select department',''));
  for(const g of groups.filter(g=>!/^_+favou?rites_+/i.test(str(g.Name).trim()))) $('bulkDepartment').add(new Option(g.Name,String(g.Id)));
  syncBulkDepartment();
  $('prepareBulk').disabled=false;$('prepareBulk').textContent='Review';$('bulkPanel').showModal();
}
function syncBulkDepartment(){
  const enabled=$('bulkDepartmentEnabled').checked;
  $('bulkDepartment').disabled=!enabled;
  for(const field of INLINE_FIELDS){
    const check=document.querySelector(`[data-edit-field="${field}"]`);
    check.disabled=enabled;$('bulk'+field).disabled=enabled;
    if(enabled)check.checked=false;
  }
}
$('bulkDepartmentEnabled').addEventListener('change',syncBulkDepartment);
async function prepareBulk(){
  const changes={};document.querySelectorAll('[data-edit-field]').forEach(el=>{
    if(el.checked && INLINE_FIELDS.includes(el.dataset.editField)) changes[el.dataset.editField]=$('bulk'+el.dataset.editField).value.trim();
  });
  if(bulkIds.length>25)return bulkNotice('Bulk editing is limited to 25 existing users at a time.',true);
  if(!bulkIds.length)return bulkNotice('Select existing users first.',true);
  const department=$('bulkDepartmentEnabled').checked;
  const gid=Number($('bulkDepartment').value);
  if(department && (!Number.isSafeInteger(gid)||gid<=0))return bulkNotice('Select a destination department.',true);
  if(!department&&!Object.keys(changes).length)return bulkNotice('Check at least one field to change.',true);
  const proposal=department?{action:'bulk-department',ids:[...bulkIds],GroupId:gid}:{action:'bulk-update',ids:[...bulkIds],changes};
  const epoch=++bulkEpoch,connection=state;
  bulkNotice('Checking the current 3CX user settings and preparing your review…');
  let data;
  try{data=await api('/api/live/prepare','POST',proposal)}catch(ex){if(epoch===bulkEpoch&&$('bulkPanel').open)throw ex;return;}
  if(epoch!==bulkEpoch||connection!==state||!state?.connected||!$('bulkPanel').open)return;
  if(data.action!==proposal.action||!Array.isArray(data.preview))throw Error('Unexpected review response; no changes have been applied.');
  reviewRender(data,{bulk:true});
  notice('Review prepared. No changes have been made to 3CX.');
}
// Departments v0.29.0: read-only projection of the existing import endpoints.
// Independent refresh never modifies user drafts, selected users or approval plans.
const DEPARTMENT_PAGE_SIZE=25;
let departmentTab="hours";
let departmentSnapshot=null,departmentId=null,departmentPage=0,departmentMemberPage=0,departmentEpoch=0;
function departmentRole(membership){
  const role=membership?.Rights?.RoleName;
  if(typeof role!=='string'||!role.trim())return 'Not loaded';
  const labels={users:'User',receptionists:'Reception',supervisors:'Supervisor',group_admins:'Department Administrator',managers:'Manager',group_owners:'Owner',system_admins:'System Admin',system_owners:'System Owner'};
  return Object.hasOwn(labels,role)?labels[role]:role;
}
function departmentStatus(message='',error=false){
  const node=$('departmentStatus');node.textContent=message;node.hidden=!message;
  node.className='inline-status '+(error?'live-error':'live-good');
  node.setAttribute('role',error?'alert':'status');
}
function departmentRefreshDisabled(disabled){
  $('departmentRefresh').disabled=disabled;$('departmentDetailRefresh').disabled=disabled;
}
function departmentReset(){
  departmentEpoch++;departmentConfig=null;departmentConfigEpoch=-1;if($('departmentEditor').open)$('departmentEditor').close();departmentSnapshot=null;departmentId=null;departmentPage=0;departmentMemberPage=0;
  $('departmentSearch').value='';$('departmentMemberSearch').value='';departmentRefreshDisabled(false);
  departmentStatus('Waiting for PBX import.');departmentRender();
}
function departmentSetSnapshot(sourceGroups,sourceUsers){
  departmentEpoch++;departmentConfig=null;departmentConfigEpoch=-1;if($('departmentEditor').open)$('departmentEditor').close();departmentRefreshDisabled(false);
  const groupMap=new Map(),hiddenGroups=new Set();
  for(const group of sourceGroups){
    const id=Number(group?.Id);
    if(!Number.isSafeInteger(id)||id<=0)continue;
    // 3CX internal personal favourites groups are not organisational departments.
    if(/^_+favou?rites_+/i.test(str(group.Name).trim())){hiddenGroups.add(id);continue;}
    if(!groupMap.has(id))groupMap.set(id,{id,name:str(group.Name)||'Unnamed department',members:[]});
  }
  let incomplete=0;
  const seen=new Set();
  for(const user of sourceUsers){
    const id=Number(user?.Id);
    if(!Number.isSafeInteger(id)||id<=0||seen.has(id))continue;
    seen.add(id);
    if(!Array.isArray(user.Groups)||!user.Groups.length){incomplete++;continue;}
    const byGroup=new Map();let invalid=false;
    for(const m of user.Groups){
      const groupId=Number(m?.GroupId);
      if(hiddenGroups.has(groupId))continue;
      if(m?.GroupId==null||m.GroupId===''||!Number.isSafeInteger(groupId)||!groupMap.has(groupId)){invalid=true;continue;}
      const role=departmentRole(m);
      if(!byGroup.has(groupId))byGroup.set(groupId,new Set());
      byGroup.get(groupId).add(role);
    }
    if(invalid||byGroup.size===0)incomplete++;
    for(const [groupId,roles] of byGroup){
      const known=[...roles].filter(role=>role!=='Not loaded');
      groupMap.get(groupId).members.push({number:str(user.Number),name:[str(user.FirstName),str(user.LastName)].filter(Boolean).join(' ')||'—',role:known.length>1?'Multiple roles reported':known[0]||'Not loaded'});
    }
  }
  departmentSnapshot={groups:[...groupMap.values()].sort((a,b)=>num(a.name,b.name)||a.id-b.id),incomplete};
  departmentStatus(incomplete?`No or incomplete membership data for ${incomplete} imported user${incomplete===1?'':'s'}. Counts show known memberships only.`:'');
  $('departmentStatus').classList.toggle('pbx-dept-warning',incomplete>0);
  departmentRender();
  if(location.hash.startsWith('#departments'))departmentLoadConfigurations();
}
function departmentPaginate(rows,current,prev,next,label){
  const last=Math.max(0,Math.ceil(rows.length/DEPARTMENT_PAGE_SIZE)-1);
  const index=Math.max(0,Math.min(current,last));
  $(prev).disabled=index===0;$(next).disabled=index===last;$(label).textContent=`Page ${index+1} of ${last+1}`;
  return [index,rows.slice(index*DEPARTMENT_PAGE_SIZE,(index+1)*DEPARTMENT_PAGE_SIZE)];
}
function departmentRender(){
  const q=$('departmentSearch').value.trim().toLowerCase();
  const all=departmentSnapshot?.groups||[];
  const filtered=all.filter(group=>group.name.toLowerCase().includes(q));
  const [index,visible]=departmentPaginate(filtered,departmentPage,'departmentPrev','departmentNext','departmentPage');departmentPage=index;
  $('departmentCount').textContent=departmentSnapshot?`${filtered.length} of ${all.length} department${all.length===1?'':'s'}`:'';
  $('departmentRows').innerHTML=visible.length?visible.map(group=>{
    const config=departmentConfig?.groups.find(g=>Number(g.Id)===group.id);
    return '<tr><td>'+esc(group.name)+'</td><td>'+esc(config?departmentZoneLabel(config.TimeZoneId):'Not loaded')+'</td><td>'+esc(config?departmentHoursSummary(config.Hours):'Not loaded')+'</td><td>'+group.members.length+(departmentSnapshot.incomplete?' known':'')+'</td><td><div class="dept-actions"><button type="button" class="pbx-dept-view" data-department-id="'+group.id+'">View</button><button type="button" class="dept-icon" data-department-edit="'+group.id+'" aria-label="Edit '+esc(group.name)+'" title="Edit department">'+departmentPencil+'</button></div></td></tr>';
  }).join(''):'<tr><td colspan="5" class="live-empty">'+(departmentSnapshot?(q?'No matching departments.':'No departments returned by 3CX.'):'No department data loaded.')+'</td></tr>';
  departmentRenderMembers();
}

function departmentRenderMembers(){
  const group=departmentSnapshot?.groups.find(g=>g.id===departmentId);
  const detail=departmentId!==null;
  $('departmentList').hidden=detail;$('departmentDetails').hidden=!detail;
  $('departmentMemberContent').hidden=!group;$('departmentMissing').hidden=!!group||!detail;
  if(!group){
    $('departmentName').textContent='Department';$('departmentMemberRows').replaceChildren();$('departmentMemberCount').textContent='';
    $('departmentMissing').textContent=departmentSnapshot?'Department not found. Return to the Departments list.':'Department data is not loaded. Return to Departments and refresh.';
    return;
  }
  $('departmentName').textContent=group.name;
  departmentShowSchedule(group.id);
  departmentSelectTab(departmentTab);
  const q=$('departmentMemberSearch').value.trim().toLowerCase();
  const matches=group.members.filter(m=>`${m.number} ${m.name}`.toLowerCase().includes(q)).sort((a,b)=>num(a.number,b.number)||num(a.name,b.name));
  const [index,visible]=departmentPaginate(matches,departmentMemberPage,'departmentMemberPrev','departmentMemberNext','departmentMemberPage');departmentMemberPage=index;
  $('departmentMemberCount').textContent=`${matches.length} of ${group.members.length} imported member${group.members.length===1?'':'s'}`;
  $('departmentMemberRows').innerHTML=visible.length?visible.map(m=>`<tr><td>${esc(m.number)}</td><td>${esc(m.name)}</td><td>${esc(m.role)}</td></tr>`).join(''):'<tr><td colspan="3" class="live-empty">No matching imported members.</td></tr>';
}
function departmentRoute(){
  if($('bulkPanel').open&&location.hash&&location.hash!=='#users'&&!commitBusy)closeBulk();
  const match=location.hash.match(/^#departments(?:\/([1-9]\d*))?$/);
  const active=!!state?.connected&&!!match;
  const nextId=active&&match[1]?Number(match[1]):null;
  if(nextId!==departmentId){departmentId=nextId;departmentTab="hours";departmentMemberPage=0;$('departmentMemberSearch').value='';}
  $('departments').hidden=!active;
  $('departmentsNav').classList.toggle('active',active);
  if(active)$('departmentsNav').setAttribute('aria-current','page');else $('departmentsNav').removeAttribute('aria-current');
  document.body.classList.toggle('pbx-department-route',active);
  if(active){departmentRender();departmentLoadConfigurations();}
}
async function departmentRefresh(){
  if(!state?.connected)return;
  const epoch=++departmentEpoch,connection=state;
  departmentRefreshDisabled(true);departmentStatus('Refreshing departments…');
  try{
    const [a,b]=await Promise.all([api('/api/live/users'),api('/api/live/groups')]);
    if(epoch!==departmentEpoch||state!==connection||!state?.connected)return;
    if(!Array.isArray(a.users)||!Array.isArray(b.groups))throw Error('3CX returned an invalid user or department list');
    departmentSetSnapshot(b.groups,a.users);
  }catch(ex){
    if(epoch!==departmentEpoch||state!==connection)return;
    departmentSnapshot=null;departmentRender();departmentStatus(ex.message+' — reconnect or refresh to load departments.',true);
  }finally{if(epoch===departmentEpoch)departmentRefreshDisabled(false);}
}
window.addEventListener('hashchange',()=>{
  departmentRoute();flowWorkspace.route();trunkWorkspace.route();
  if(!state?.connected)return;
  if(departmentId!==null){$('departmentName').focus({preventScroll:true});window.scrollTo(0,0);}
  else if(location.hash==='#departments'){window.scrollTo(0,0);}
});
$('departmentRefresh').addEventListener('click',departmentRefresh);
$('departmentDetailRefresh').addEventListener('click',departmentRefresh);
$('departmentSearch').addEventListener('input',()=>{departmentPage=0;departmentRender()});
$('departmentPrev').addEventListener('click',()=>{departmentPage--;departmentRender()});
$('departmentNext').addEventListener('click',()=>{departmentPage++;departmentRender()});
$('departmentRows').addEventListener('click',event=>{
  const edit=event.target.closest('[data-department-edit]');if(edit){departmentOpenEditor(Number(edit.dataset.departmentEdit));return;}
  const button=event.target.closest('[data-department-id]');if(!button)return;
  location.hash='departments/'+button.dataset.departmentId;
});
$('departmentClose').addEventListener('click',()=>{location.hash='departments'});
$('departmentMemberSearch').addEventListener('input',()=>{departmentMemberPage=0;departmentRenderMembers()});
$('departmentMemberPrev').addEventListener('click',()=>{departmentMemberPage--;departmentRenderMembers()});
$('departmentMemberNext').addEventListener('click',()=>{departmentMemberPage++;departmentRenderMembers()});

$('connectForm').addEventListener('submit',async e=>{
  e.preventDefault();const form=e.currentTarget,button=$('connectBtn');button.disabled=true;
  try{const v=new FormData(form);v.set('url',str(v.get('url')).trim());state=await api('/api/live/connect','POST',Object.fromEntries(v));form.elements.password.value='';form.elements.securityCode.value='';renderState();location.hash='users';await refresh({force:true})}
  catch(ex){notice(ex.message,true)}finally{button.disabled=false}
});
$('disconnect').addEventListener('click',async()=>{
  if(!confirmDiscard()||!flowWorkspace.confirmDiscard()||!trunkWorkspace.confirmDiscard())return;
  try{await api('/api/live/disconnect','POST',{});state={connected:false};renderState();$('reviewPanel').hidden=true;notice('Disconnected from 3CX.')}
  catch(ex){notice(ex.message,true)}
});
$('logout').addEventListener('click',async()=>{if(!flowWorkspace.confirmDiscard()||!trunkWorkspace.confirmDiscard())return;try{await api('/auth/logout','POST',{})}finally{flowWorkspace.discardDraft();trunkWorkspace.reset();location.replace('/login')}});
$('refresh').addEventListener('click',()=>refresh().catch(ex=>notice(ex.message,true)));
$('search').addEventListener('input',()=>{page=0;renderRows()});
$('viewFilter').addEventListener('change',()=>{page=0;renderRows()});
$('prevPage').addEventListener('click',()=>{if(page>0){page--;renderRows()}});
$('nextPage').addEventListener('click',()=>{page++;renderRows()});
$('selectAll').addEventListener('change',e=>{
  for(const item of filteredRows().slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE)){
    if(item.kind!=='existing')continue;
    if(e.target.checked)selected.add(item.user.Id);else selected.delete(item.user.Id);
  }
  renderRows();
});
$('extensionRows').addEventListener('input',e=>updateInput(e.target));
$('extensionRows').addEventListener('change',e=>{
  if(e.target.dataset.selectId){const id=Number(e.target.dataset.selectId);if(e.target.checked)selected.add(id);else selected.delete(id);updateActionState();return}
  updateInput(e.target);
});
$('extensionRows').addEventListener('click',e=>{
  const remove=e.target.closest('[data-remove-new]');if(!remove)return;
  invalidateReview();
  newRows=newRows.filter(row=>row.key!==remove.dataset.removeNew);
  restoreUnfilteredIfEmpty();renderRows();
});
$('extensionDigits').addEventListener('change',renderNumberingStatus);
$('addUser').addEventListener('click',()=>addRows(1));
$('addFive').addEventListener('click',()=>addRows(5));
$('discardDrafts').addEventListener('click',()=>{
  if(!hasDrafts())return notice('No pending draft changes.');
  if(!confirmDiscard())return;
  otherEpoch++;drafts.clear();newRows=[];resetUserView();$('reviewPanel').hidden=true;prepared=null;renderRows();notice('Unsaved extension changes discarded.');
});
$('openBulk').addEventListener('click',openBulk);
$('closeBulk').addEventListener('click',()=>{if(!commitBusy)closeBulk()});
$('bulkPanel').addEventListener('cancel',event=>{event.preventDefault();if(!commitBusy)closeBulk()});
$('bulkBack').addEventListener('click',bulkBack);
$('bulkEditPage').addEventListener('input',()=>{if(!bulkBusy)resetBulkNotice()});
async function prepareOther(fn){
  if(otherPrepareBusy||commitBusy||addBusy||$('bulkPanel').open)return;
  otherPrepareBusy=true;prepared=null;$('reviewPanel').hidden=true;updateActionState();
  try{await fn()}catch(ex){notice(ex.message,true)}finally{otherPrepareBusy=false;updateActionState();}
}
$('prepareInline').addEventListener('click',()=>prepareOther(prepareInline));
$('prepareCreate').addEventListener('click',()=>prepareOther(prepareCreate));
$('prepareBulk').addEventListener('click',async()=>{
  if(bulkBusy||!$('bulkPanel').open)return;
  bulkBusy=true;const button=$('prepareBulk'),started=bulkEpoch;
  button.disabled=true;button.textContent='Checking changes…';
  try{await prepareBulk()}
  catch(ex){if($('bulkPanel').open)bulkNotice(ex?.message||'Review failed. Check the PBX connection and retry.',true)}
  finally{if(bulkEpoch===started||bulkEpoch===started+1){bulkBusy=false;button.disabled=false;button.textContent='Review'}}
});
$('cancelReview').addEventListener('click',()=>{if(commitBusy)return;if($('bulkPanel').open)closeBulk();else{prepared=null;$('reviewPanel').hidden=true}});
$('approveCheck').addEventListener('change',e=>{$('commitBtn').disabled=!e.target.checked||!prepared?.writeEnabled||!state?.writeEnabled||commitBusy});
$('commitBtn').addEventListener('click',async()=>{
  if(commitBusy||!prepared?.writeEnabled||!$('approveCheck').checked||!state?.writeEnabled)return;
  const planned=prepared,isBulk=$('bulkPanel').open;prepared=null;commitBusy=true;updateActionState();$('commitBtn').disabled=true;
  $('bulkBack').disabled=true;$('cancelReview').disabled=true;$('approveCheck').disabled=true;
  try{
    const result=await api('/api/live/commit','POST',{approval:planned.approval},true);
    if(isBulk)closeBulk();$('reviewPanel').hidden=true;$('resultsPanel').hidden=false;$('results').replaceChildren();
    for(const item of result.results){const p=document.createElement('p');p.className=item.ok?'live-result-ok':'live-result-bad';p.textContent=(item.ok?'Verified ':'Needs checking ')+str(item.number)+' — '+str(item.detail);$('results').append(p)}
    notice(result.complete?'Changes verified in 3CX.':'Some changes require manual verification. Do not retry blindly.',!result.complete);
    if(result.complete){
      if(planned.action==='create')newRows=[];
      else if(planned.action==='edit-extensions')for(const item of planned.preview||[])drafts.delete(item.before?.Id);
      await refresh({force:true,preserveDrafts:true});$('resultsPanel').hidden=false;
    }else{
      drafts.clear();newRows=[];resetUserView();renderRows();
      notice('Changes may have been partially applied. Compare with 3CX before attempting further updates.',true);
    }
  }catch(ex){const message=ex.message+' — verify the PBX before retrying.';notice(message,true);if(isBulk&&$('bulkPanel').open){$('bulkReviewNotice').textContent=message;$('bulkReviewNotice').hidden=false;}}
  finally{commitBusy=false;updateActionState();$('bulkBack').disabled=false;$('cancelReview').disabled=false;$('approveCheck').disabled=false;}
});
const trunkWorkspace=createTrunkWorkspace(api,()=>state);
const flowWorkspace=createLiveFlowWorkspace(api,()=>state,()=>trunkWorkspace.incomingInventory());
(async()=>{
  try{const a=await api('/auth/me');$('account').textContent=a.user.username;
    if(a.user.role!=='admin'){notice('An application administrator is required for live PBX management.',true);return}
    state=await api('/api/live/status');renderState();if(state.connected)await refresh({force:true});else notice('Connect to a test PBX to import its extensions into the editor.');
  }catch(ex){location.replace('/login')}
})();



const departmentDays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const departmentPencil='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7l-4-4L4 15z"/></svg>';
let deptApproval=null,deptBusy=false,deptReviewGeneration=0;
let departmentConfig=null,departmentConfigEpoch=-1,departmentConfigPromise=null,departmentConfigError='',deptDraft=null;
function departmentZoneLabel(id){
  const label=x=>departmentConfig?.timeZones?.find(z=>[z.Id,z.IanaName,z.WindowsName].includes(x))?.Name||x;
  return typeof id==='string'&&id.trim()?label(id):'Global'+(departmentConfig?.globalTimeZoneId?' · '+label(departmentConfig.globalTimeZoneId):' (not loaded)');
}
function deptTime(value){return /^\d{2}:\d{2}/.test(str(value))?str(value).slice(0,5):str(value)||'Unknown'}
function deptPeriods(schedule,day){return Array.isArray(schedule?.Periods)?schedule.Periods.filter(p=>p.DayOfWeek===day):null}
function deptPeriodLabel(schedule,day){const rows=deptPeriods(schedule,day);return rows===null?'Not loaded':rows.length?rows.map(p=>deptTime(p.Start)+' – '+deptTime(p.Stop)).join(', '):'—'}
function departmentHoursSummary(schedule){if(!Array.isArray(schedule?.Periods))return 'Not loaded';const days=departmentDays.filter(d=>deptPeriods(schedule,d).length);if(!days.length)return 'No periods';const labels=days.map(d=>deptPeriodLabel(schedule,d));return days.length+' days'+(labels.every(x=>x===labels[0])?' · '+labels[0]:' · Varies')}
async function departmentLoadConfigurations(){
  if(!state?.connected||!departmentSnapshot)return null;
  const epoch=departmentEpoch;
  if(departmentConfigEpoch===epoch)return departmentConfig;
  if(departmentConfigPromise?.epoch===epoch)return departmentConfigPromise.promise;
  const connection=state;
  const promise=(async()=>{try{
    const data=await api('/api/live/department-configurations');
    if(!Array.isArray(data.groups))throw Error('Invalid department response');
    if(epoch!==departmentEpoch||state!==connection)return null;
    departmentConfig=data;departmentConfigError='';return data;
  }catch(e){if(epoch===departmentEpoch){departmentConfigError=e.message;}return null}
  finally{if(epoch===departmentEpoch){departmentConfigEpoch=epoch;departmentRender();}}})();
  departmentConfigPromise={epoch,promise};return promise;
}
function deptWeekHTML(g){return '<div class="table-wrap"><table class="user-table dept-week"><thead><tr><th>Day</th><th>Office hours</th><th>Break times</th></tr></thead><tbody>'+departmentDays.map(day=>'<tr><td>'+day+'</td><td>'+esc(deptPeriodLabel(g.Hours,day))+'</td><td>'+esc(deptPeriodLabel(g.BreakTime,day))+'</td></tr>').join('')+'</tbody></table></div>'}
function departmentShowSchedule(id){
  const node=$('departmentSchedule'),g=departmentConfig?.groups.find(x=>Number(x.Id)===id);
  if(!g){node.textContent=departmentConfigEpoch===departmentEpoch?'Configuration unavailable'+(departmentConfigError?': '+departmentConfigError:''):'Loading department configuration…';return;}
  node.innerHTML='<div class="dept-schedule-heading"><div><h3>Office hours</h3><p class="section-note">Time zone: '+esc(departmentZoneLabel(g.TimeZoneId))+'</p></div><button type="button" class="dept-icon" id="deptDetailEdit" aria-label="Edit department" title="Edit department">'+departmentPencil+'</button></div>'+deptWeekHTML(g);
  $('deptDetailEdit').onclick=()=>departmentOpenEditor(id);
}
function departmentSelectTab(tab,focus=false){
  departmentTab=tab;
  for(const [key,id,panel] of [['hours','deptHoursTab','departmentSchedule'],['members','deptMembersTab','departmentMembersPanel']]){
    const active=tab===key,button=$(id);
    button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;$(panel).hidden=!active;
    if(active&&focus)button.focus();
  }
}
for(const [key,id] of [['hours','deptHoursTab'],['members','deptMembersTab']]){
  $(id).onclick=()=>departmentSelectTab(key);
  $(id).onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();departmentSelectTab(e.key==='Home'?'hours':e.key==='End'?'members':key==='hours'?'members':'hours',true);}};
}
function deptZoneOffset(zone){
  const match=str(zone.Name).match(/^(?:\(?\s*(?:UTC|GMT)?\s*)([+−-])(\d{1,2}):(\d{2})/i);
  if(match)return (match[1]==='+'?1:-1)*(Number(match[2])*60+Number(match[3]));
  if(/^\(?\s*(?:UTC|GMT)\s*\)?$/i.test(str(zone.Name)))return 0;
  return Number.POSITIVE_INFINITY;
}
function deptSortedZones(zones){return [...zones].sort((a,b)=>(deptZoneOffset(a)-deptZoneOffset(b))||str(a.Name).localeCompare(str(b.Name)));}
function deptError(message){$('deptEditorError').textContent=message||'';$('deptEditorError').hidden=!message;}
function deptZoneLabel(id){
  if(!id)return 'Global time zone';
  return departmentConfig?.timeZones?.find(z=>z.Id===id)?.Name||id;
}
function deptZoneOptions(){
  const query=$('deptZoneSearch').value.trim().toLowerCase(),selected=deptDraft.zone;
  const zones=deptSortedZones(departmentConfig?.timeZones||[]);
  const options=[{Id:'',Name:'Global time zone'},...zones].filter(z=>[z.Name,z.Id,z.IanaName,z.WindowsName].some(v=>str(v).toLowerCase().includes(query)));
  if(selected&&!zones.some(z=>z.Id===selected)&&selected.toLowerCase().includes(query))options.push({Id:selected,Name:selected});
  const list=$('deptZoneOptions');list.replaceChildren();
  for(const z of options){
    const button=document.createElement('button');button.type='button';button.className='dept-zone-option';button.dataset.zoneId=z.Id;button.setAttribute('role','option');button.setAttribute('aria-selected',String(z.Id===selected));button.textContent=z.Name||z.Id;list.append(button);
  }
  if(!options.length){const empty=document.createElement('div');empty.className='dept-zone-empty';empty.textContent='No matching time zones';list.append(empty);}
}
function deptZoneClose(restore=false){
  $('deptZonePopup').hidden=true;$('deptZoneTrigger').setAttribute('aria-expanded','false');
  if(restore)$('deptZoneTrigger').focus();
}
function deptZoneOpen(){
  $('deptZoneSearch').value='';deptZoneOptions();$('deptZonePopup').hidden=false;
  $('deptZoneTrigger').setAttribute('aria-expanded','true');$('deptZoneSearch').focus();
}
function deptZoneChoose(id){
  deptDraft.zone=id;$('deptZoneValue').textContent=deptZoneLabel(id);deptZoneClose(true);
}
function deptRows(){
  $('deptEditRows').innerHTML=departmentDays.map(day=>'<tr><td>'+day+'</td>'+['Hours','BreakTime'].map(key=>'<td>'+deptDraft.rows[key][day].map((p,i)=>'<div class="dept-period"><input type="text" inputmode="numeric" maxlength="5" placeholder="HH:MM" aria-label="'+day+' '+key+' start" value="'+esc(p.start)+'" data-key="'+key+'" data-day="'+day+'" data-index="'+i+'" data-field="start"><span>–</span><input type="text" inputmode="numeric" maxlength="5" placeholder="HH:MM" aria-label="'+day+' '+key+' end" value="'+esc(p.stop)+'" data-key="'+key+'" data-day="'+day+'" data-index="'+i+'" data-field="stop"><button type="button" data-remove-period="'+key+'" data-day="'+day+'" data-index="'+i+'" aria-label="Remove time period">×</button></div>').join('')+'<button class="dept-add-period" type="button" data-add-period="'+key+'" data-day="'+day+'">+ Add</button></td>').join('')+'</tr>').join('');
}
async function departmentOpenEditor(id=null){
  const epoch=departmentEpoch;
  const data=await departmentLoadConfigurations();
  if(epoch!==departmentEpoch||!state?.connected)return;
  if(!data?.catalogueLoaded){departmentStatus('Time zone catalogue unavailable. Refresh departments first.',true);return;}
  const original=id===null?null:data.groups.find(g=>Number(g.Id)===id);
  if(id!==null&&!original)return departmentStatus('Department configuration unavailable.',true);
  if(original&&['Hours','BreakTime'].some(k=>!Array.isArray(original[k]?.Periods)||original[k].Periods.some(p=>!departmentDays.includes(p.DayOfWeek)||!/^\d{2}:\d{2}:00(?:\.0+)?$/.test(str(p.Start))||!/^\d{2}:\d{2}:00(?:\.0+)?$/.test(str(p.Stop)))))return departmentStatus('Schedule contains unsupported or unavailable periods; editing is blocked to preserve data.',true);
  const zone=str(original?.TimeZoneId),match=data.timeZones.find(z=>[z.Id,z.IanaName,z.WindowsName].includes(zone));
  deptDraft={original,zone:match?.Id||zone,initialZone:match?.Id||zone,rows:{}};
  for(const key of ['Hours','BreakTime'])deptDraft.rows[key]=Object.fromEntries(departmentDays.map(day=>[day,(deptPeriods(original?.[key],day)||[]).map(p=>({start:deptTime(p.Start),stop:deptTime(p.Stop),original:p}))]));
  deptApproval=null;deptReviewGeneration++;
  $('departmentEditorTitle').textContent=original?'Edit department':'Create department';
  $('deptEditName').value=original?.Name||'';$('deptEditName').readOnly=!!original?.IsDefault||original?.Name==='DEFAULT';
  deptZoneClose();$('deptZoneValue').textContent=deptZoneLabel(deptDraft.zone);$('deptZoneSearch').value='';deptZoneOptions();deptRows();
  $('deptCopySource').innerHTML=departmentDays.map(d=>'<option>'+d+'</option>').join('');
  $('deptCopyDays').innerHTML=departmentDays.map(d=>'<label class="dept-copy-day"><input type="checkbox" value="'+d+'" aria-label="'+d+'"><span>'+d.slice(0,3)+'</span></label>').join('');
  deptCopyUpdate();
  $('deptEditPage').hidden=false;$('deptReviewPage').hidden=true;$('deptEditorStep').textContent='1 / 2 · Edit';deptError('');
  if(!$('departmentEditor').open)$('departmentEditor').showModal();
}
$('departmentCreate').onclick=()=>departmentOpenEditor();
$('deptZoneSearch').oninput=deptZoneOptions;
$('deptZoneTrigger').onclick=()=>{$('deptZonePopup').hidden?deptZoneOpen():deptZoneClose(true);};
$('deptZoneOptions').onclick=e=>{const option=e.target.closest('[data-zone-id]');if(option)deptZoneChoose(option.dataset.zoneId);};
$('deptZonePicker').addEventListener('keydown',e=>{
  if($('deptZonePopup').hidden)return;
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();deptZoneClose(true);return;}
  if(!['ArrowDown','ArrowUp','Home','End','Enter'].includes(e.key))return;
  const options=[...$('deptZoneOptions').querySelectorAll('[data-zone-id]')];if(!options.length)return;
  const current=options.indexOf(document.activeElement);
  if(e.key==='Enter'&&current<0){e.preventDefault();deptZoneChoose(options[0].dataset.zoneId);return;}
  if(e.key==='Enter')return;
  if(['Home','End'].includes(e.key)&&current<0)return;
  e.preventDefault();options[e.key==='Home'?0:e.key==='End'?options.length-1:e.key==='ArrowUp'?(current<=0?options.length-1:current-1):(current+1)%options.length].focus();
});
$('departmentEditor').addEventListener('pointerdown',e=>{if(!$('deptZonePicker').contains(e.target))deptZoneClose();});
$('deptZonePicker').addEventListener('focusout',e=>{if(e.relatedTarget&&!$('deptZonePicker').contains(e.relatedTarget))deptZoneClose();});
$('departmentEditor').addEventListener('close',()=>deptZoneClose());
$('deptEditRows').oninput=e=>{const d=e.target.dataset;if(d.field){const p=deptDraft.rows[d.key][d.day][Number(d.index)];p[d.field]=e.target.value;}};
$('deptEditRows').onclick=e=>{
  const d=e.target.dataset;if(d.addPeriod){deptDraft.rows[d.addPeriod][d.day].push({start:d.addPeriod==='Hours'?'09:00':'12:00',stop:d.addPeriod==='Hours'?'17:00':'13:00'});deptRows();}
  if(d.removePeriod){deptDraft.rows[d.removePeriod][d.day].splice(Number(d.index),1);deptRows();}
};
function deptCopyInputs(){return [...$('deptCopyDays').querySelectorAll('input[type=checkbox]')];}
function deptCopyUpdate(message=''){
  const source=$('deptCopySource').value,inputs=deptCopyInputs();
  for(const input of inputs){
    input.disabled=input.value===source;
    if(input.disabled)input.checked=false;
    input.closest('label').title=input.disabled?'Source day':input.value;
  }
  const selected=inputs.filter(input=>input.checked&&!input.disabled).length;
  $('deptCopy').disabled=selected===0;
  $('deptCopy').textContent=selected?'Copy to '+selected+' day'+(selected===1?'':'s'):'Copy to days';
  $('deptCopyStatus').textContent=message||(selected?'Replaces office hours and breaks on '+selected+' selected day'+(selected===1?'':'s')+'. Review before applying.':'Select destination days. Changes stay in this draft.');
}
$('deptCopySource').onchange=()=>deptCopyUpdate();
$('deptCopyDays').onchange=()=>deptCopyUpdate();
document.querySelector('.dept-copy-shortcuts').onclick=e=>{
  const preset=e.target.closest('[data-dept-copy-preset]')?.dataset.deptCopyPreset;
  if(!preset)return;
  const days=preset==='weekdays'?departmentDays.slice(0,5):preset==='weekend'?departmentDays.slice(5):preset==='all'?departmentDays:[];
  const source=$('deptCopySource').value;
  for(const input of deptCopyInputs())input.checked=input.value!==source&&days.includes(input.value);
  deptCopyUpdate();
};
$('deptCopy').onclick=()=>{
  const src=$('deptCopySource').value,targets=deptCopyInputs().filter(input=>input.checked&&!input.disabled&&input.value!==src);
  if(!targets.length)return;
  for(const input of targets)for(const key of ['Hours','BreakTime']){
    const day=input.value,existing=deptDraft.rows[key][day];
    deptDraft.rows[key][day]=deptDraft.rows[key][src].map(p=>{
      const match=existing.find(q=>q.start===p.start&&q.stop===p.stop&&q.original);
      return match?{...match}:{start:p.start,stop:p.stop};
    });
  }
  deptRows();
  for(const input of targets)input.checked=false;
  deptCopyUpdate('Copied '+src+' to '+targets.map(input=>input.value.slice(0,3)).join(', ')+'. Review before applying.');
};
function deptBuildDraft(){
  const original=deptDraft.original,name=$('deptEditName').value.trim();
  if(!name)throw Error('Enter a department name.');
  if(departmentConfig.groups.some(g=>g.Id!==original?.Id&&str(g.Name).trim().toLowerCase()===name.toLowerCase()))throw Error('A department with that name already exists.');
  const result={Name:name,TimeZoneId:deptDraft.zone===deptDraft.initialZone?str(original?.TimeZoneId):deptDraft.zone};
  for(const key of ['Hours','BreakTime']){
    const periods=[];
    for(const day of departmentDays){
      const rows=deptDraft.rows[key][day],intervals=[];
      for(const p of rows){
        if(! /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.start)||! /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.stop))throw Error(day+': enter valid 24-hour times (HH:MM).');
        const unchanged=p.original&&deptTime(p.original.Start)===p.start&&deptTime(p.original.Stop)===p.stop;
        if(p.start>=p.stop&&!unchanged)throw Error(day+': new periods must end after they start.');
        if(p.start<p.stop){if(intervals.some(i=>p.start<i.stop&&i.start<p.stop))throw Error(day+': overlapping periods.');intervals.push(p);}
        periods.push(unchanged?p.original:{DayOfWeek:day,Start:p.start+':00',Stop:p.stop+':00'});
      }
    }
    result[key]={...(original?.[key]||{Type:'SpecificHoursExcludingHolidays',IgnoreHolidays:false}),Periods:periods};
  }
  return result;
}
function deptReviewControls(enabled,message){
  $('deptReviewStatus').textContent=message;
  $('deptConfirmLabel').hidden=!enabled;$('deptConfirm').checked=false;
  $('deptApply').hidden=!enabled;$('deptApply').disabled=true;
}
$('deptReview').onclick=async()=>{
  if(deptBusy)return;
  deptZoneClose();deptApproval=null;
  try{
    const proposed=deptBuildDraft(),original=deptDraft.original;
    const writable=departmentConfig?.departmentConfigWritesEnabled&&(!original||(!original.IsDefault&&original.Name.startsWith('Lab ')));
    let before=original,after=proposed;
    if(writable){
      deptBusy=true;$('deptReview').disabled=true;$('deptReview').textContent='Validating…';
      const generation=++deptReviewGeneration;
      const result=await api('/api/live/department/prepare','POST',{id:original?.Id??null,expected:original,proposed});
      if(generation!==deptReviewGeneration||!$('departmentEditor').open)return;
      if(!state?.host||result.host!==state.host||!result.writeEnabled||!result.approval)throw Error('Invalid server review response');
      deptApproval=result.approval;before=result.before;after=result.proposed;
    }
    $('deptReviewContent').innerHTML='<h3>'+esc(original?'Review department changes':'Review new department')+'</h3><div class="table-wrap"><table class="user-table dept-week"><thead><tr><th>Setting</th><th>Current</th><th>Proposed</th></tr></thead><tbody><tr><td>Name</td><td>'+esc(before?.Name||'—')+'</td><td>'+esc(after.Name)+'</td></tr><tr><td>Time zone</td><td>'+esc(before?departmentZoneLabel(before.TimeZoneId):'—')+'</td><td>'+esc(departmentZoneLabel(after.TimeZoneId))+'</td></tr>'+departmentDays.map(day=>'<tr><td>'+day+'</td><td>'+esc(before?deptPeriodLabel(before.Hours,day)+' / '+deptPeriodLabel(before.BreakTime,day):'—')+'</td><td>'+esc(deptPeriodLabel(after.Hours,day)+' / '+deptPeriodLabel(after.BreakTime,day))+'</td></tr>').join('')+'</tbody></table></div><p class="section-note">Daily values: office hours / break times.</p>';
    deptReviewControls(!!deptApproval,deptApproval?'Target: '+esc(state.host)+'. Review expires after 120 seconds.':'Draft only. Writes are disabled or the selected department is protected.');
    $('deptEditPage').hidden=true;$('deptReviewPage').hidden=false;$('deptEditorStep').textContent='2 / 2 · Review';deptError('');
  }catch(e){deptError(e.message)}
  finally{deptBusy=false;$('deptReview').disabled=false;$('deptReview').textContent='Review';}
};
$('deptConfirm').onchange=()=>{$('deptApply').disabled=!deptApproval||!$('deptConfirm').checked||deptBusy;};
$('deptApply').onclick=async()=>{
  if(deptBusy||!deptApproval||!$('deptConfirm').checked)return;
  const approval=deptApproval;deptApproval=null;deptBusy=true;
  $('deptApply').disabled=true;$('deptBack').disabled=true;$('deptDone').disabled=true;
  try{
    const result=await api('/api/live/department/commit','POST',{approval},true);
    deptReviewControls(false,result.complete?'Verified in 3CX: '+result.name:'Readback differs. Inspect 3CX before retrying.');
    if(result.complete){$('departmentEditor').close();await departmentRefresh();departmentStatus('Department changes verified in 3CX.');}
    else deptError('Verification failed or incomplete. Inspect 3CX before retrying.');
  }catch(e){deptReviewControls(false,'Commit not verified. Inspect 3CX before retrying.');deptError(e.message);}
  finally{deptBusy=false;$('deptBack').disabled=false;$('deptDone').disabled=false;}
};
$('deptBack').onclick=()=>{if(deptBusy)return;deptApproval=null;deptReviewGeneration++;$('deptEditPage').hidden=false;$('deptReviewPage').hidden=true;$('deptEditorStep').textContent='1 / 2 · Edit';};
$('deptCancel').onclick=$('deptDone').onclick=()=>{if(!deptBusy)$('departmentEditor').close();};
$('departmentEditor').addEventListener('cancel',e=>{if(deptBusy)e.preventDefault();});
$('departmentEditor').addEventListener('close',()=>{deptApproval=null;deptReviewGeneration++;});
