import {outputs,canSource,canTarget,slot,connectionError,draftLayout,defaultDigitalReceptionistSettings,defaultRingGroupSettings,defaultCallQueueSettings,defaultPromptSettings} from './live-flow-draft-model.js?v=discovery4.8.0';
import {validateComponents,newComponentKinds} from './live-flow-component-model.js?v=discovery4.8.0';
export {defaultCallQueueSettings};
export const blankFlows=()=>[];
export const PALETTE_KINDS=Object.freeze(['departments','ivrs','ringGroups','pagingGroups','queues','users','prompts','hangup']);
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const text=(v,max)=>typeof v==='string'&&v.length<=max;
export function discoveryGraph(records){
 const nodes=new Map();
 for(const d of records.departments)nodes.set('department:'+d.id,{id:'department:'+d.id,kind:'departments',label:d.name.slice(0,100),number:'',row:{}});
 for(const u of records.users)nodes.set('user:'+u.id,{id:'user:'+u.id,kind:'users',label:([u.firstName,u.lastName].filter(Boolean).join(' ')||u.extension||'User').slice(0,100),number:u.extension,row:{}});
 return {nodes,edges:[],departmentRecords:records.departments,siteRecords:records.sites,userRecords:records.users};
}
export function departmentReference(n){
 return n?.kind==='departments'?(n.imported?n.id.slice('department:'.length):n.row?.departmentId||''):'';
}
export function linkedDepartment(n,graph){
 const id=departmentReference(n);
 return id?graph.departmentRecords?.find(d=>d.id===id):undefined;
}
export function userReference(n){
 return n?.kind==='users'?(n.imported?(typeof n.id==='string'?n.id.slice('user:'.length):''):typeof n.row?.userId==='string'?n.row.userId:''):'';
}
export function linkedUser(n,graph){
 const id=userReference(n);
 return id?graph.userRecords?.find(u=>u.id===id):undefined;
}
export function configureUser(doc,id,userId,name,number,graph){
 const next=structuredClone(doc),n=next.nodes.find(n=>n.id===id);
 if(!n||n.kind!=='users'||n.imported)throw Error('Select an editable User block.');
 const existing=userId?graph.nodes.get('user:'+userId):null;
 if(userId&&(!uuid(userId)||!existing||existing.kind!=='users'))throw Error('Select a user from the project.');
 if(userId&&next.nodes.some(x=>x.id!==id&&userReference(x)===userId))throw Error('This user is already linked to a block in this call flow.');
 const label=existing?existing.label:String(name??'').trim(),extension=existing?existing.number:String(number??'').trim();
 if(!label||label.length>100)throw Error('Enter a User name (up to 100 characters).');
 if(extension&&!/^[0-9]{1,16}$/.test(extension))throw Error('Extension number must contain digits only (up to 16 digits).');
 n.label=label;n.number=extension;n.row=userId?{userId}:{};
 return next;
}
export function refreshReferences(doc,graph){
 return {...structuredClone(doc),nodes:doc.nodes.map(n=>{
  if(n.imported&&graph.nodes.has(n.id))return {...n,...graph.nodes.get(n.id)};
  const user=userReference(n)&&graph.nodes.get('user:'+userReference(n));
  if(user)return {...structuredClone(n),label:user.label,number:user.number};
  const dept=linkedDepartment(n,graph);
  return dept?{...structuredClone(n),label:dept.name.slice(0,100)}:structuredClone(n);
 })};
}
export function flowMap(flows,graph){return new Map(flows.map(f=>[f.id,{...f,doc:graph?refreshReferences(f.doc,graph):f.doc}]))}
export function configureDepartment(doc,id,departmentId,name,graph){
 const next=structuredClone(doc),n=next.nodes.find(n=>n.id===id);
 if(!n||n.kind!=='departments'||n.imported)throw Error('Select an editable Department block.');
 const dept=departmentId?graph.departmentRecords?.find(d=>d.id===departmentId):null;
 if(departmentId&&!dept)throw Error('Select a department from the project.');
 if(departmentId&&next.nodes.some(x=>x.id!==id&&departmentReference(x)===departmentId))throw Error('This department is already linked to a block in this call flow.');
 const label=dept?dept.name.slice(0,100):String(name||'').trim();
 if(!label||label.length>100)throw Error('Enter a department name (up to 100 characters).');
 n.label=label;n.number='';n.row=departmentId?{departmentId}:{};
 return next;
}
export function validDigitalReceptionistSettings(row){
 if(!exact(row,['description','welcomePrompt','repeatOnInvalid','timeoutSeconds','menuOptions']))return false;
 if(!text(row.description,500)||!text(row.welcomePrompt,2000)||typeof row.repeatOnInvalid!=='boolean'||!Number.isInteger(row.timeoutSeconds)||row.timeoutSeconds<1||row.timeoutSeconds>60)return false;
 if(!Array.isArray(row.menuOptions)||row.menuOptions.length>10)return false;
 const digits=new Set();
 for(const option of row.menuOptions){
  if(!exact(option,['digit','label'])||!/^[0-9]$/.test(option.digit)||!text(option.label,80)||!option.label.trim()||digits.has(option.digit))return false;
  digits.add(option.digit);
 }
 return true;
}
export function configureDigitalReceptionist(doc,id,settings){
 const next=structuredClone(doc),n=next.nodes.find(n=>n.id===id);
 if(!n||n.kind!=='ivrs'||n.imported)throw Error('Select an editable Digital Receptionist block.');
 const name=String(settings.name??'').trim(),number=String(settings.number??'').trim();
 if(!name||name.length>100)throw Error('Enter a Digital Receptionist name (up to 100 characters).');
 if(number&&!/^[0-9]{1,16}$/.test(number))throw Error('Extension number must contain digits only (up to 16 digits).');
 const row={
  description:String(settings.description??'').trim(),
  welcomePrompt:String(settings.welcomePrompt??'').trim(),
  repeatOnInvalid:settings.repeatOnInvalid,
  timeoutSeconds:Number(settings.timeoutSeconds),
  menuOptions:Array.isArray(settings.menuOptions)?settings.menuOptions.map(o=>({digit:String(o?.digit??''),label:String(o?.label??'').trim()})):[]
 };
 if(!validDigitalReceptionistSettings(row))throw Error('Check the menu options, timeout and prompt details. Menu digits must be unique from 0 to 9; timeout must be 1–60 seconds.');
 n.label=name;n.number=number;n.row=row;
 const available=new Set(outputs(n).map(slot));
 next.edges=next.edges.filter(e=>e.from!==id||available.has(slot(e.label)));
 return next;
}
export function validRingGroupSettings(row,kind='ringGroups'){
 if(!exact(row,['departmentId','strategy','ringSeconds','memberIds']))return false;
 if(row.departmentId!==''&&!uuid(row.departmentId))return false;
 if(!(kind==='pagingGroups'?['paging']:['ring-all','prioritised-hunt']).includes(row.strategy)||!Number.isInteger(row.ringSeconds)||row.ringSeconds<1||row.ringSeconds>600)return false;
 return Array.isArray(row.memberIds)&&row.memberIds.length<=1000&&row.memberIds.every(uuid)&&new Set(row.memberIds).size===row.memberIds.length;
}
export function configureRingGroup(doc,id,settings,graph){
 const next=structuredClone(doc),n=next.nodes.find(n=>n.id===id);
 if(!n||!['ringGroups','pagingGroups'].includes(n.kind)||n.imported)throw Error('Select an editable Ring Group or Paging Group block.');
 const type=n.kind==='pagingGroups'?'Paging Group':'Ring Group';
 const label=String(settings.name??'').trim(),number=String(settings.number??'').trim();
 if(!label||label.length>100)throw Error('Enter a '+type+' name (up to 100 characters).');
 if(number&&!/^[0-9]{1,16}$/.test(number))throw Error('Extension number must contain digits only (up to 16 digits).');
 const row={departmentId:settings.departmentId,strategy:settings.strategy,ringSeconds:Number(settings.ringSeconds),memberIds:structuredClone(settings.memberIds)};
 if(!validRingGroupSettings(row,n.kind))throw Error(n.kind==='pagingGroups'?'Paging strategy is fixed. Select unique members and a ring duration of 1–600 seconds.':'Select a ring strategy, unique members and a ring duration of 1–600 seconds.');
 if(row.departmentId&&!graph.departmentRecords.some(d=>d.id===row.departmentId))throw Error('Select an existing department.');
 if(row.memberIds.some(id=>!graph.userRecords.some(u=>u.id===id)))throw Error('Select members from the existing Users records.');
 n.label=label;n.number=number;n.row=row;return next;
}
export const QUEUE_STRATEGIES=Object.freeze([
 {value:'ring-all',label:'Ring All'},
 {value:'prioritised-hunt',label:'Prioritised Hunt'},
 {value:'hunt-random-start',label:'Hunt Random Start'},
 {value:'round-robin',label:'Round Robin'},
 {value:'longest-waiting',label:'Longest Waiting'},
 {value:'least-talk-time',label:'Least Talk Time'},
 {value:'fewest-answered',label:'Fewest Answered'},
 {value:'hunt-threes-random',label:'Hunt by Threes Random'},
 {value:'hunt-threes-prioritised',label:'Hunt by Threes Prioritised'}
]);
export function queueMemberOrderApplies(strategy){
 return ['prioritised-hunt','hunt-threes-prioritised'].includes(strategy);
}
export function validCallQueueSettings(row){
 if(!exact(row,['description','departmentId','strategy','ringSeconds','maxWaitSeconds','agentAvailabilityNotes','maxCallers','memberIds','introPrompt','playIntroInFull','musicOnHold','comfortPromptsEnabled','comfortPromptIntervalSeconds','announcementMode','announcementIntervalSeconds','wrapUpSeconds','slaSeconds']))return false;
 const optionalInt=(v,min,max)=>v===null||Number.isInteger(v)&&v>=min&&v<=max;
 if(!text(row.description,500)||!text(row.agentAvailabilityNotes,1000)||row.departmentId!==''&&!uuid(row.departmentId))return false;
 if(!QUEUE_STRATEGIES.some(s=>s.value===row.strategy))return false;
 if(!Number.isInteger(row.ringSeconds)||row.ringSeconds<1||row.ringSeconds>600||!Number.isInteger(row.maxWaitSeconds)||row.maxWaitSeconds<1||row.maxWaitSeconds>86400)return false;
 if(!optionalInt(row.maxCallers,1,1000)||!optionalInt(row.wrapUpSeconds,0,600)||!optionalInt(row.slaSeconds,1,3600))return false;
 if(!Array.isArray(row.memberIds)||row.memberIds.length>1000||!row.memberIds.every(uuid)||new Set(row.memberIds).size!==row.memberIds.length)return false;
 if(!text(row.introPrompt,2000)||typeof row.playIntroInFull!=='boolean'||!text(row.musicOnHold,2000))return false;
 if(typeof row.comfortPromptsEnabled!=='boolean'||!optionalInt(row.comfortPromptIntervalSeconds,10,3600))return false;
 if(row.comfortPromptsEnabled&&(!Number.isInteger(row.comfortPromptIntervalSeconds)||row.comfortPromptIntervalSeconds<10))return false;
 if(!['none','queue-position','estimated-wait-time'].includes(row.announcementMode)||!Number.isInteger(row.announcementIntervalSeconds)||row.announcementIntervalSeconds<5||row.announcementIntervalSeconds>3600)return false;
 return true;
}
export function configureCallQueue(doc,id,settings,graph){
 const next=structuredClone(doc),n=next.nodes.find(n=>n.id===id);
 if(!n||n.kind!=='queues'||n.imported)throw Error('Select an editable Call Queue block.');
 const name=String(settings.name??'').trim(),number=String(settings.number??'').trim();
 if(!name||name.length>100)throw Error('Enter a Call Queue name (up to 100 characters).');
 if(number&&!/^[0-9]{1,16}$/.test(number))throw Error('Extension number must contain digits only (up to 16 digits).');
 if(typeof settings.playIntroInFull!=='boolean'||typeof settings.comfortPromptsEnabled!=='boolean')throw Error('Invalid caller-experience option.');
 const row={
  description:String(settings.description??'').trim(),departmentId:settings.departmentId,agentAvailabilityNotes:String(settings.agentAvailabilityNotes??'').trim(),
  strategy:settings.strategy,ringSeconds:Number(settings.ringSeconds),maxWaitSeconds:Number(settings.maxWaitSeconds),
  maxCallers:settings.maxCallers===''||settings.maxCallers==null?null:Number(settings.maxCallers),
  memberIds:Array.isArray(settings.memberIds)?structuredClone(settings.memberIds):[],
  introPrompt:String(settings.introPrompt??'').trim(),playIntroInFull:settings.playIntroInFull===true,
  musicOnHold:String(settings.musicOnHold??'').trim(),comfortPromptsEnabled:settings.comfortPromptsEnabled===true,
  comfortPromptIntervalSeconds:settings.comfortPromptIntervalSeconds===''||settings.comfortPromptIntervalSeconds==null?null:Number(settings.comfortPromptIntervalSeconds),
  announcementMode:settings.announcementMode,announcementIntervalSeconds:Number(settings.announcementIntervalSeconds),
  wrapUpSeconds:settings.wrapUpSeconds===''||settings.wrapUpSeconds==null?null:Number(settings.wrapUpSeconds),
  slaSeconds:settings.slaSeconds===''||settings.slaSeconds==null?null:Number(settings.slaSeconds)
 };
 if(!validCallQueueSettings(row))throw Error('Check the queue strategy, member selection, timing values and caller-experience settings.');
 if(row.departmentId&&!graph.departmentRecords.some(d=>d.id===row.departmentId))throw Error('Select an existing department.');
 if(row.memberIds.some(id=>!graph.userRecords.some(u=>u.id===id)))throw Error('Select queue members from the existing Users records.');
 n.label=name;n.number=number;n.row=row;return next;
}
// End Call already has a terminal kind in the project contract; no new row data is needed.
export function configureEndCall(doc,id,name){
 const next=structuredClone(doc),n=next.nodes.find(n=>n.id===id);
 if(!n||n.kind!=='hangup'||n.imported)throw Error('Select an editable End Call block.');
 if(typeof name!=='string'||name.trim().length>100)throw Error('Enter a display name (up to 100 characters).');
 n.label=name.trim()||'End Call';
 // Retain legacy number data on old imports; it is not used as an extension.
 return next;
}
export function validPromptSettings(row){
 return exact(row,['script','audioReference'])&&text(row.script,2000)&&text(row.audioReference,500);
}
export function configurePrompt(doc,id,settings){
 const next=structuredClone(doc),n=next.nodes.find(n=>n.id===id);
 if(!n||n.kind!=='prompts'||n.imported)throw Error('Select an editable Prompt block.');
 const name=typeof settings.name==='string'?settings.name.trim():'';
 if(!name||name.length>100)throw Error('Enter a prompt name (up to 100 characters).');
 const row={script:settings.script,audioReference:settings.audioReference};
 if(!validPromptSettings(row))throw Error('Enter announcement wording up to 2,000 characters and an audio reference up to 500 characters.');
 n.label=name;n.number='';n.row=row;return next;
}
export function validateFlows(flows,records,telephony,version=16){
 if(!Array.isArray(flows)||flows.length>100)return ['Invalid call flow collection (maximum 100)'];
 const errors=[],ids=new Set(),dids=new Set(telephony.dids.map(d=>d.id)),used=new Set(),entries=new Set(),graph=discoveryGraph(records);
 for(const [i,f] of flows.entries()){
  const label='Call flow '+(i+1);
  if(!exact(f,['id','name','entryId','didIds','doc'])||!uuid(f.id)||ids.has(f.id)||!text(f.name,100)||!f.name.trim()||!text(f.entryId,180)||!Array.isArray(f.didIds)||f.didIds.length>2000){errors.push(label+': invalid identity or DID selection');continue}
  ids.add(f.id);
  if(f.entryId){
   const entry=version>=14&&Array.isArray(f.doc?.nodes)?f.doc.nodes.find(n=>n?.id===f.entryId):null;
   const entryKey=version>=14&&userReference(entry)?'user:'+userReference(entry):f.entryId;
   if(entries.has(entryKey))errors.push(label+': entry object already used by another flow');entries.add(entryKey)
  }
  for(const id of f.didIds){if(!dids.has(id))errors.push(label+': referenced DID no longer exists');if(used.has(id))errors.push(label+': DID already assigned to a call flow');used.add(id)}
  const d=f.doc;
  if(!exact(d,['nodes','edges','truncated'])||!Array.isArray(d.nodes)||!Array.isArray(d.edges)||version<7&&d.nodes.length<1||d.nodes.length>100||d.edges.length>1800||d.truncated!==false){errors.push(label+': invalid canvas document');continue}
  const nodeIds=new Set(),departmentIds=new Set(),userIds=new Set();let malformed=false;
  for(const n of d.nodes){
   if(!exact(n,['id','kind','label','number','row','imported','x','y','w','h'])||!text(n.id,180)||!n.id||nodeIds.has(n.id)||!text(n.label,100)||!n.label.trim()||!text(n.number,64)||typeof n.imported!=='boolean'||!(exact(n.row,[])||version>=8&&n.kind==='departments'&&!n.imported&&exact(n.row,['departmentId'])&&uuid(n.row.departmentId)||version>=9&&n.kind==='ivrs'&&!n.imported&&validDigitalReceptionistSettings(n.row)||version>=10&&n.kind==='ringGroups'&&!n.imported&&validRingGroupSettings(n.row)||version>=11&&n.kind==='queues'&&!n.imported&&validCallQueueSettings(n.row)||version>=12&&n.kind==='pagingGroups'&&!n.imported&&validRingGroupSettings(n.row,n.kind)||version>=14&&n.kind==='users'&&!n.imported&&exact(n.row,['userId'])&&uuid(n.row.userId)||version>=15&&n.kind==='prompts'&&!n.imported&&validPromptSettings(n.row))||![n.x,n.y,n.w,n.h].every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1000000)||n.w!==216||n.h!==70){malformed=true;break}
   nodeIds.add(n.id);
   if(n.imported){if(graph.nodes.get(n.id)?.kind!==n.kind){errors.push(label+': referenced discovery component no longer exists');malformed=true;break}}
   else if(!newComponentKinds.includes(n.kind)||!/^draft:[\w:-]+$/.test(n.id)){malformed=true;break}
   if(version>=11&&n.kind==='queues'&&!n.imported&&validCallQueueSettings(n.row)){
    if(n.row.departmentId&&!graph.departmentRecords.some(d=>d.id===n.row.departmentId)){errors.push(label+': Call Queue department no longer exists');malformed=true;break}
    if(n.row.memberIds.some(id=>!graph.userRecords.some(u=>u.id===id))){errors.push(label+': Call Queue member no longer exists');malformed=true;break}
   }
   if((version>=10&&n.kind==='ringGroups'||version>=12&&n.kind==='pagingGroups')&&!n.imported&&validRingGroupSettings(n.row,n.kind)){
    const groupType=n.kind==='pagingGroups'?'Paging Group':'Ring Group';
    if(n.row.departmentId&&!graph.departmentRecords.some(d=>d.id===n.row.departmentId)){errors.push(label+': '+groupType+' department no longer exists');malformed=true;break}
    if(n.row.memberIds.some(id=>!graph.userRecords.some(u=>u.id===id))){errors.push(label+': '+groupType+' member no longer exists');malformed=true;break}
   }
   const userId=userReference(n);
   if(version>=14&&userId){
    if(!graph.userRecords.some(u=>u.id===userId)){errors.push(label+': linked user no longer exists');malformed=true;break}
    if(userIds.has(userId)){errors.push(label+': user already linked to another block');malformed=true;break}
    userIds.add(userId);
   }
   const deptId=departmentReference(n);
   if(version>=8&&deptId){
    if(!graph.departmentRecords.some(d=>d.id===deptId)){errors.push(label+': linked department no longer exists');malformed=true;break}
    if(departmentIds.has(deptId)){errors.push(label+': department already linked to another block');malformed=true;break}
    departmentIds.add(deptId);
   }
  }
  if(malformed||((version<7||f.entryId)&&!nodeIds.has(f.entryId))){errors.push(label+': invalid blocks or missing entry object');continue}
  const accepted={nodes:d.nodes,edges:[]};
  for(const e of d.edges){
   if(!exact(e,['from','to','label','kind','imported'])||e.kind!=='route'||typeof e.imported!=='boolean'||!nodeIds.has(e.from)||!nodeIds.has(e.to)||!text(e.label,100)||version<12&&d.nodes.find(n=>n.id===e.from)?.kind==='pagingGroups'||connectionError(accepted,e.from,e.to,e.label)){errors.push(label+': invalid or conflicting connection');break}
   accepted.edges.push(e);
  }
 }
 if(errors.length)return errors;
 const saved=flowMap(flows,graph);
 for(const f of flows)try{validateComponents(refreshReferences(f.doc,graph),graph,saved,f.id)}catch(e){errors.push(f.name+': '+e.message)}
 return errors;
}
export function makeFlow(records,{name,kind,existingId='',didIds=[]},id=crypto.randomUUID()){
 if(!kind&&!existingId)return {id,name:name.trim(),entryId:'',didIds:[...didIds],doc:{nodes:[],edges:[],truncated:false}};
 const graph=discoveryGraph(records);
 let node;
 if(existingId){const existing=graph.nodes.get(existingId);if(!existing)throw Error('Select an existing department or user');node={...existing,imported:true}}
 else{if(!newComponentKinds.includes(kind))throw Error('Select a valid entry type');const labels={departments:'Department',ivrs:'Digital receptionist',ringGroups:'Ring group',queues:'Call Queue',pagingGroups:'Paging Group',users:'User',prompts:'Prompt',voicemail:'Voicemail',external:'External number',hangup:'End call'};node={id:'draft:'+id+':entry',kind,label:name.trim()||labels[kind],number:'',row:kind==='ivrs'?defaultDigitalReceptionistSettings():['ringGroups','pagingGroups'].includes(kind)?defaultRingGroupSettings(kind):kind==='queues'?defaultCallQueueSettings():kind==='prompts'?defaultPromptSettings():{},imported:false}}
 return {id,name:name.trim(),entryId:node.id,didIds:[...didIds],doc:{nodes:[{...node,x:40,y:40,w:216,h:70}],edges:[],truncated:false}};
}
export function putFlow(flows,records,telephony,flow){
 const next=structuredClone(flows),i=next.findIndex(f=>f.id===flow.id);
 if(i<0)next.push(structuredClone(flow));else next[i]=structuredClone(flow);
 const errors=validateFlows(next,records,telephony);if(errors.length)throw Error(errors.slice(0,6).join('; '));return next;
}

export function flowHandoffIssues(flows){
 const issues=[];
 for(const f of flows){
  if(!f.entryId)issues.push(f.name+': entry point not assigned');
  for(const n of f.doc.nodes){
   if(n.kind==='departments'&&!departmentReference(n))issues.push(f.name+': '+n.label+' department not linked');
   if(n.kind==='users'&&!userReference(n))issues.push(f.name+': '+n.label+' user not linked to a Users record');
   if(n.kind==='prompts'&&!n.imported){
    const row=validPromptSettings(n.row)?n.row:defaultPromptSettings();
    if(!row.script.trim()&&!row.audioReference.trim())issues.push(f.name+': '+n.label+' announcement wording or audio reference not documented');
    if(!f.doc.edges.some(e=>e.from===n.id&&slot(e.label)==='After prompt'))issues.push(f.name+': '+n.label+' after-prompt destination not assigned');
   }
   if(n.kind==='queues'&&!n.imported){
    const row=validCallQueueSettings(n.row)?n.row:defaultCallQueueSettings();
    if(!row.departmentId)issues.push(f.name+': '+n.label+' Call Queue department not assigned');
    if(!row.memberIds.length)issues.push(f.name+': '+n.label+' Call Queue has no members');
    if(!f.doc.edges.some(e=>e.from===n.id&&slot(e.label)==='No answer / overflow'))issues.push(f.name+': '+n.label+' no-answer / overflow destination not assigned');
   }
   if(['ringGroups','pagingGroups'].includes(n.kind)&&!n.imported){
    const groupType=n.kind==='pagingGroups'?'Paging Group':'Ring Group';
    const row=validRingGroupSettings(n.row,n.kind)?n.row:defaultRingGroupSettings(n.kind);
    if(!row.departmentId)issues.push(f.name+': '+n.label+' '+groupType+' department not assigned');
    if(!row.memberIds.length)issues.push(f.name+': '+n.label+' '+groupType+' has no members');
    if(n.kind==='ringGroups'&&!f.doc.edges.some(e=>e.from===n.id&&slot(e.label)==='No answer'))issues.push(f.name+': '+n.label+' no-answer destination not assigned');
   }
   if(n.kind==='ivrs'&&!n.imported){
    const row=Array.isArray(n.row?.menuOptions)?n.row:defaultDigitalReceptionistSettings();
    if(!row.welcomePrompt?.trim())issues.push(f.name+': '+n.label+' welcome prompt not documented');
    if(!row.menuOptions.length)issues.push(f.name+': '+n.label+' has no menu options');
    for(const option of row.menuOptions)if(!f.doc.edges.some(e=>e.from===n.id&&slot(e.label)==='Key '+option.digit))issues.push(f.name+': '+n.label+' option '+option.digit+' has no destination');
    if(!f.doc.edges.some(e=>e.from===n.id&&slot(e.label)==='No input'))issues.push(f.name+': '+n.label+' no-input destination not assigned');
    if(!f.doc.edges.some(e=>e.from===n.id&&slot(e.label)==='Invalid input'))issues.push(f.name+': '+n.label+' invalid-input destination not assigned');
   }
  }
 }
 return issues;
}
