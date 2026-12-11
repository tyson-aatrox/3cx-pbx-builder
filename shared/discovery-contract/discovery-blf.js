import {supportedHandsets} from './handset-model.js';

// Verified Yealink DSS layouts: total programmable positions and positions
// shown on one screen. Other supported models use an explicitly unverified
// logical layout until their model-specific documentation is confirmed.
export const layouts={
 'Yealink|T53W':{capacity:21,perPage:7,pages:3,verified:true},
 'Yealink|T54W':{capacity:27,perPage:9,pages:3,verified:true},
 'Yealink|T46U':{capacity:27,perPage:9,pages:3,verified:true},
 'Yealink|T73W':{capacity:40,perPage:8,pages:5,verified:true},
 'Yealink|T73U':{capacity:40,perPage:8,pages:5,verified:true}
};
export const keyTypes=['None','Line','BLF','Speed Dial','Custom Speed Dial','Shared Park','Agent Login/Logout','Change Status'];
export const blankBLF=()=>({templates:[],assignments:[]});
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const str=(v,n)=>typeof v==='string'&&v.length<=n;
export const emptyKey=()=>({type:'None'});
export function createKey(type){
 switch(type){
  case 'BLF':case 'Speed Dial':return {type,userId:''};
  case 'Custom Speed Dial':return {type,number:'',firstName:'',lastName:''};
  case 'Shared Park':return {type,slot:''};
  case 'Change Status':return {type,status:''};
  case 'None':case 'Line':case 'Agent Login/Logout':return {type};
  default:throw Error('Select a supported BLF key type.');
 }
}
export function blankTemplate(name,make,model,id=crypto.randomUUID()){
 const layout=layouts[make+'|'+model];
 return {id,name:name.trim(),make,model,keys:Array.from({length:layout?.capacity||12},emptyKey)};
}
function validateKey(k,users){
 if(!k||typeof k!=='object'||Array.isArray(k)||!keyTypes.includes(k.type))return false;
 switch(k.type){
  case 'None':case 'Line':case 'Agent Login/Logout':return exact(k,['type']);
  case 'BLF':case 'Speed Dial':return exact(k,['type','userId'])&&uuid(k.userId)&&users.has(k.userId);
  case 'Custom Speed Dial':return exact(k,['type','number','firstName','lastName'])&&str(k.number,100)&&/^[+*#0-9(). \-]{1,100}$/.test(k.number)&&k.number.trim().length>0&&str(k.firstName,100)&&str(k.lastName,100);
  case 'Shared Park':return exact(k,['type','slot'])&&str(k.slot,20)&&/^SP\d+$/i.test(k.slot);
  case 'Change Status':return exact(k,['type','status'])&&['Available','Away','Do Not Disturb','Lunch','Business Trip'].includes(k.status);
  default:return false;
 }
}
export function validateBLF(blf,records){
 if(!exact(blf,['templates','assignments'])||!Array.isArray(blf.templates)||!Array.isArray(blf.assignments)||blf.templates.length>200||blf.assignments.length>1000)return ['Invalid BLF collections'];
 const errors=[],ids=new Set(),names=new Set(),users=new Set(records.users.map(u=>u.id));
 for(const t of blf.templates){
  if(!exact(t,['id','name','make','model','keys'])||!uuid(t.id)||!str(t.name,200)||!t.name.trim()||!str(t.make,100)||!str(t.model,100)||!Array.isArray(t.keys)||!t.keys.length||t.keys.length>100){errors.push('Invalid BLF template');continue}
  if(ids.has(t.id)||names.has(t.name.trim().toLowerCase()))errors.push('Duplicate BLF template');ids.add(t.id);names.add(t.name.trim().toLowerCase());
  const layout=layouts[t.make+'|'+t.model],soft=t.make==='Softclient'&&t.model==='';if(!soft&&!supportedHandsets[t.make]?.includes(t.model))errors.push('Unsupported handset model');
  if(layout&&t.keys.length>layout.capacity)errors.push('Template exceeds model capacity');
  for(const k of t.keys)if(!validateKey(k,users))errors.push('Invalid '+(k?.type||'')+' BLF key configuration');
 }
 const assigned=new Set();for(const a of blf.assignments){if(!exact(a,['userId','templateId'])||!users.has(a.userId)||!ids.has(a.templateId)||assigned.has(a.userId))errors.push('Invalid or duplicate BLF assignment');else assigned.add(a.userId)}
 return errors;
}
export function validateLegacyBLF(blf,records){
 if(!exact(blf,['templates','assignments'])||!Array.isArray(blf.templates)||!Array.isArray(blf.assignments)||blf.templates.length>200||blf.assignments.length>1000)return ['Invalid BLF collections'];
 const errors=[],ids=new Set(),names=new Set(),users=new Set(records.users.map(u=>u.id));
 for(const t of blf.templates){
  if(!exact(t,['id','name','make','model','keys'])||!uuid(t.id)||!str(t.name,200)||!t.name.trim()||!str(t.make,100)||!str(t.model,100)||!Array.isArray(t.keys)||!t.keys.length||t.keys.length>100){errors.push('Invalid BLF template');continue}
  if(ids.has(t.id)||names.has(t.name.trim().toLowerCase()))errors.push('Duplicate BLF template');ids.add(t.id);names.add(t.name.trim().toLowerCase());
  if(!(t.make==='Softclient'&&t.model==='')&&!supportedHandsets[t.make]?.includes(t.model))errors.push('Unsupported handset model');
  const layout=layouts[t.make+'|'+t.model];if(layout&&t.keys.length>layout.capacity)errors.push('Legacy template exceeds model capacity');
  for(const k of t.keys){
   if(!exact(k,['type','label','target'])||!['None','Line','BLF','Speed Dial','Custom Speed Dial','Shared Parking','Queue Login','Queue Logout','Change Status'].includes(k.type)||!str(k.label,200)||!str(k.target,200)){errors.push('Invalid legacy BLF key');continue}
   if(k.type==='None'&&(k.label||k.target))errors.push('Invalid legacy empty key');
   if(['BLF','Speed Dial'].includes(k.type)&&!users.has(k.target))errors.push('Invalid legacy user destination');
   if(k.type==='Custom Speed Dial'&&!/^[+*#0-9]+$/.test(k.target))errors.push('Invalid legacy custom speed dial');
   if(k.type==='Shared Parking'&&!/^SP[0-9]+$/.test(k.target))errors.push('Invalid legacy shared park slot');
   if(k.type==='Change Status'&&!['Available','Away','Do Not Disturb','Lunch','Business Trip'].includes(k.target))errors.push('Invalid legacy presence status');
   if(['Line','Queue Login','Queue Logout'].includes(k.type)&&k.target)errors.push('Invalid legacy action key');
  }
 }
 const assigned=new Set();for(const a of blf.assignments){if(!exact(a,['userId','templateId'])||!users.has(a.userId)||!ids.has(a.templateId)||assigned.has(a.userId))errors.push('Invalid or duplicate BLF assignment');else assigned.add(a.userId)}
 return errors;
}
export function migrateBLF(blf){
 const convert=k=>{
  switch(k.type){
   case 'BLF':case 'Speed Dial':return {type:k.type,userId:k.target};
   case 'Custom Speed Dial':return {type:k.type,number:k.target,firstName:k.label,lastName:''};
   case 'Shared Parking':return {type:'Shared Park',slot:k.target};
   case 'Queue Login':case 'Queue Logout':return {type:'Agent Login/Logout'};
   case 'Change Status':return {type:k.type,status:k.target};
   case 'Line':return {type:'Line'};
   default:return emptyKey();
  }
 };
 return {...blf,templates:blf.templates.map(t=>{const keys=t.keys.map(convert),capacity=layouts[t.make+'|'+t.model]?.capacity||Math.max(keys.length,12);while(keys.length<capacity)keys.push(emptyKey());return {...t,keys}})};
}
export function assignBLF(blf,userId,templateId){
 return {...blf,assignments:[...blf.assignments.filter(a=>a.userId!==userId),...(templateId?[{userId,templateId}]:[])]};
}
// Remove a configured key and shift following assignments forward. Fixed
// handset layouts retain their physical capacity by leaving the final slot empty.
export function removeKey(template,index){
 if(!Number.isInteger(index)||index<0||index>=template.keys.length)throw Error('Select a valid key to remove.');
 const keys=[...template.keys];
 keys.splice(index,1);
 if(layouts[template.make+'|'+template.model]||!keys.length)keys.push(emptyKey());
 return {...template,keys};
}
export function keyDisplay(key,records){
 const user=records.users.find(u=>u.id===key.userId),name=user?[user.firstName,user.lastName].filter(Boolean).join(' ')||user.extension||'User': '';
 switch(key.type){
  case 'None':return 'Unassigned';
  case 'Line':return 'Line';
  case 'BLF':return name||'Select user';
  case 'Speed Dial':return name||'Select destination';
  case 'Custom Speed Dial':return [key.firstName,key.lastName].filter(Boolean).join(' ')||key.number||'Custom Speed Dial';
  case 'Shared Park':return 'Shared Park';
  case 'Agent Login/Logout':return 'Agent Login/Logout';
  case 'Change Status':return 'Change Status';
  default:return 'Unassigned';
 }
}
export function keyDestination(key,records){
 if(['BLF','Speed Dial'].includes(key.type)){const u=records.users.find(u=>u.id===key.userId);return u?.extension||''}
 if(key.type==='Custom Speed Dial')return key.number;
 if(key.type==='Shared Park')return key.slot;
 if(key.type==='Change Status')return key.status;
 return '';
}
function userName(u){return [u.firstName,u.lastName].filter(Boolean).join(' ')}
export function compatibility(template,handset){
 const layout=layouts[handset.make+'|'+handset.model];if(!layout)return 'Layout not yet verified';
 const excess=template.keys.slice(layout.capacity).filter(k=>k.type!=='None').length;
 return excess?excess+' configured keys exceed capacity':'';
}
