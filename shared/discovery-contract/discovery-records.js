import {defaultHours,validateHours} from './discovery-hours.js?v=2.3.0';
export const RECORD_TYPES=['sites','departments','users','handsets'];
export const RECORD_FIELDS={
 sites:['name','address','contact','notes'],
 departments:['name','siteId','notes','officeHours'],
 users:['firstName','lastName','email','mobile','extension','siteId','departmentId','notes'],
 handsets:['make','model','quantity','siteId','userId','notes']
};
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const exact=(v,keys)=>plain(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const text=(v,max)=>typeof v==='string'&&v.length<=max;
export function emptyRecords(){return Object.fromEntries(RECORD_TYPES.map(k=>[k,[]]))}
export function blankRecord(type,id=crypto.randomUUID()){
 if(!RECORD_TYPES.includes(type))throw Error('Unknown record type');
 return {id,...Object.fromEntries(RECORD_FIELDS[type].map(k=>[k,k==='quantity'?1:k==='officeHours'?defaultHours():'']))};
}
export function userName(u){return [u.firstName,u.lastName].filter(Boolean).join(' ')||u.extension||'Unnamed user'}
export function effectiveSite(records,user){return user.siteId||records.departments.find(d=>d.id===user.departmentId)?.siteId||''}
export function validateRecords(records,version=17){
 if(!exact(records,RECORD_TYPES)||!RECORD_TYPES.every(k=>Array.isArray(records[k])&&records[k].length<=1000))return ['Invalid record collections (maximum 1000 per section)'];
 const errors=[],ids=new Set(),extensions=new Set();
 for(const type of RECORD_TYPES)for(const [i,r] of records[type].entries()){
  const label=type+' '+(i+1);
  const record=version<17&&type==='users'&&r?.mobile===''?Object.fromEntries(Object.entries(r).filter(([key])=>key!=='mobile')):r;
  const fields=version===2&&type==='departments'?RECORD_FIELDS[type].filter(k=>k!=='officeHours'):version<17&&type==='users'?RECORD_FIELDS[type].filter(k=>k!=='mobile'):RECORD_FIELDS[type];
  if(!exact(record,['id',...fields])||!uuid(record.id)){errors.push(label+': invalid record');continue}
  if(ids.has(record.id.toLowerCase()))errors.push(label+': duplicate record ID');ids.add(record.id.toLowerCase());
  for(const k of fields){
   if(k==='officeHours'){errors.push(...validateHours(record[k]).map(e=>label+': '+e))}
   else if(k==='quantity'){if(!Number.isSafeInteger(record[k])||record[k]<1||record[k]>1000)errors.push(label+': quantity must be 1–1000')}
   else if(!text(record[k],k==='notes'?2000:200))errors.push(label+': invalid '+k);
  }
 }
 if(errors.length)return errors;
 const maps=Object.fromEntries(RECORD_TYPES.map(k=>[k,new Map(records[k].map(r=>[r.id,r]))]));
 const validRef=(r,k,target,label)=>{if(r[k]&&!maps[target].has(r[k]))errors.push(label+': selected '+target+' record does not exist')};
 for(const [i,r] of records.sites.entries())if(!r.name.trim())errors.push('Site '+(i+1)+': name is required');
 for(const [i,r] of records.departments.entries()){
  const label='Department '+(i+1);if(!r.name.trim())errors.push(label+': name is required');validRef(r,'siteId','sites',label);
 }
 for(const [i,r] of records.users.entries()){
  const label='User '+(i+1);
  if(!r.firstName.trim()&&!r.lastName.trim())errors.push(label+': first or last name is required');
  if(r.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email))errors.push(label+': invalid email address');
  if(r.extension){if(!/^\d{2,5}$/.test(r.extension))errors.push(label+': extension must contain 2–5 digits');if(extensions.has(r.extension))errors.push(label+': duplicate extension '+r.extension);extensions.add(r.extension)}
  validRef(r,'siteId','sites',label);validRef(r,'departmentId','departments',label);
  const dept=maps.departments.get(r.departmentId);if(r.siteId&&dept?.siteId&&r.siteId!==dept.siteId)errors.push(label+': user site conflicts with department site');
 }
 for(const [i,r] of records.handsets.entries()){
  const label='Handset '+(i+1);if(!r.make.trim()||!r.model.trim())errors.push(label+': make and model are required (use TBD if unknown)');
  validRef(r,'userId','users',label);
  if(r.userId&&r.quantity!==1)errors.push(label+': assigned handset quantity must be 1');
 }
 return errors;
}
function checked(records){const errors=validateRecords(records);if(errors.length)throw Error(errors.join('; '));return records}
export function upsertRecord(records,type,row){
 if(!RECORD_TYPES.includes(type))throw Error('Unknown record type');
 if(type==='handsets'&&!row.userId)throw Error('An assigned user is required for every handset.');
 const copy=structuredClone(records),i=copy[type].findIndex(r=>r.id===row.id);
 if(i<0)copy[type].push(structuredClone(row));else copy[type][i]=structuredClone(row);return checked(copy);
}
export function deleteRecord(records,type,id){
 if(!RECORD_TYPES.includes(type)||!records[type].some(r=>r.id===id))throw Error('Record not found');
 const copy=structuredClone(records);copy[type]=copy[type].filter(r=>r.id!==id);return checked(copy);
}
export function bulkUsers(records,raw,defaults={},idFactory=()=>crypto.randomUUID()){
 if(typeof raw!=='string'||raw.length>100000)throw Error('Bulk input too large');
 const lines=raw.split(/\r?\n/).filter(line=>line.trim());if(!lines.length||lines.length>250)throw Error('Enter 1–250 user rows');
 const copy=structuredClone(records);
 for(const [i,line] of lines.entries()){
  const values=line.split('\t').map(v=>v.trim());if(values.length<2||values.length>4)throw Error('Row '+(i+1)+': expected 2–4 tab-separated columns');
  const [firstName,lastName,email='',extension='']=values;
  copy.users.push({...blankRecord('users',idFactory()),firstName,lastName,email,extension,siteId:defaults.siteId||'',departmentId:defaults.departmentId||''});
 }
 return checked(copy);
}

export function addHandsets(records,template,count,idFactory=()=>crypto.randomUUID(),userIds=[]){
 if(![1,5].includes(count))throw Error('Choose 1 or 5 handsets');
 const assignments=count===1?[template.userId]:userIds;
 if(!Array.isArray(assignments)||assignments.length!==count||assignments.some(id=>typeof id!=='string'||!id))throw Error(count===1?'An assigned user is required for every handset.':'Select an assigned user for each of the five handsets.');
 const copy=structuredClone(records);
 for(let i=0;i<count;i++)copy.handsets.push({...structuredClone(template),id:idFactory(),quantity:1,userId:assignments[i]});
 return checked(copy);
}
export function bulkDeleteUsers(records,ids){
 const selected=[...new Set(ids||[])];
 if(!selected.length||selected.length!==(ids?.length??0)||selected.some(id=>!records.users.some(u=>u.id===id)))throw Error('Select one or more existing users.');
 const copy=structuredClone(records),remove=new Set(selected);
 copy.users=copy.users.filter(u=>!remove.has(u.id));
 return checked(copy);
}
export function copySitesToDepartments(records,idFactory=()=>crypto.randomUUID()){
 const copy=structuredClone(records),mapped=new Set(copy.departments.map(d=>d.siteId+'|'+d.name));
 let created=0;
 for(const site of copy.sites){
  const key=site.id+'|'+site.name;if(mapped.has(key))continue;
  copy.departments.push({...blankRecord('departments',idFactory()),name:site.name,siteId:site.id});
  mapped.add(key);created++;
 }
 return {records:checked(copy),created};
}
export function updateUsers(records,updates){
 const copy=structuredClone(records);
 for(const row of updates){
  const i=copy.users.findIndex(u=>u.id===row.id);
  if(i<0)throw Error('User not found');copy.users[i]=structuredClone(row);
 }
 return checked(copy);
}
export function parseCsv(raw){
 if(typeof raw!=='string'||raw.length>100000)throw Error('CSV too large');
 raw=raw.replace(/^﻿/,'');const rows=[];let row=[],field='',quoted=false,ended=false;
 const pushField=()=>{row.push(field);field='';ended=false};
 const pushRow=()=>{pushField();if(row.some(v=>v.trim()))rows.push(row);row=[]};
 for(let i=0;i<raw.length;i++){const c=raw[i];
  if(quoted){if(c==='"'){if(raw[i+1]==='"'){field+='"';i++}else{quoted=false;ended=true}}else field+=c;continue}
  if(c===','){pushField();continue}
  if(c==='\r'||c==='\n'){if(c==='\r'&&raw[i+1]==='\n')i++;pushRow();continue}
  if(ended)throw Error('Invalid characters after quoted CSV field');
  if(c==='"'){if(field!=='')throw Error('Invalid CSV quote');quoted=true}else field+=c;
 }
 if(quoted)throw Error('Unclosed CSV quote');if(field||row.length||ended)pushRow();
 if(rows.length<2||rows.length>251)throw Error('CSV requires a heading row and 1–250 users');
 const norm=s=>s.trim().toLowerCase().replace(/[ _-]/g,'');
 const aliases={firstname:'firstName',lastname:'lastName',email:'email',emailaddress:'email',mobile:'mobile',mobilenumber:'mobile',mobilephone:'mobile',extension:'extension',preferredextension:'extension'};
 const keys=rows.shift().map(h=>aliases[norm(h)]);
 if(keys.some(k=>!k)||new Set(keys).size!==keys.length||!keys.includes('firstName')||!keys.includes('lastName'))throw Error('CSV headings must be First name, Last name, Email and Extension (last two optional)');
 return rows.map((values,i)=>{if(values.length!==keys.length)throw Error('CSV row '+(i+2)+': incorrect column count');return Object.fromEntries(keys.map((k,j)=>[k,values[j].trim()]))});
}
export function importUsersCsv(records,raw,defaults={},idFactory=()=>crypto.randomUUID()){
 const copy=structuredClone(records);
 for(const fields of parseCsv(raw))copy.users.push({...blankRecord('users',idFactory()),...fields,siteId:defaults.siteId||'',departmentId:defaults.departmentId||''});
 return checked(copy);
}
