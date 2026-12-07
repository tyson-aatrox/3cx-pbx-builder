import {resolveDepartmentDestination} from './live-department-destination.js?v=0.29.1-preview9.3c1b';
const str=x=>String(x??'');
export const validDid=n=>typeof n==='string'&&/^\+?[0-9]{2,32}$/.test(n);
export const MAX_BATCH=1000,MAX_DRAFT=2000;
export function importedDids(row){
 return (row?.DidNumbers||[]).map(number=>{
  const rules=Array.isArray(row.RoutingRules)?row.RoutingRules.filter(r=>['BasedOnDID',6].includes(r.Condition)&&r.Data===number):null;
  return {number,originalNumber:number,rules:rules===null?null:structuredClone(rules),main:number===row.ExternalNumber};
 });
}
export function routeDescription(d,defaultLabel,departments=[]){
 if(d.originalNumber!=null&&d.number!==d.originalNumber)return 'Routing review required (renamed)';
 if(d.originalNumber==null)return 'Default route (draft)';
 if(d.rules===null)return 'Routing unavailable';
 if(d.rules.length>1)return 'Multiple exact rules — review';
 if(d.rules.length===1){
   const r=d.rules[0].OfficeHoursDestination;
   if(!r||r.To==null)return 'Assigned rule — destination unknown';
   const department=resolveDepartmentDestination(r,departments);
   if(department)return 'Department · '+str(department.Name||department.Number)+' ('+department.Number+')';
   const type=typeof r.To==='number'?['None','VoiceMail','Extension','Queue','RingGroup','IVR','External','Fax','Boomerang','Deflect','VoiceMailOfDestination','Callback','RoutePoint','ProceedWithNoExceptions'][r.To]:r.To;
   const names={None:'End Call',VoiceMail:'Voicemail',Extension:'User',Queue:'Queue',RingGroup:'Ring Group',IVR:'Digital Receptionist',External:'Outside number',ProceedWithNoExceptions:'Accept Anyway'};
   return (names[type]||str(type))+(r.Name||r.Number||r.External?' · '+str(r.Name||r.Number||r.External):'');
 }
 return defaultLabel?'No exact rule · default: '+defaultLabel:'No exact rule · check default';
}
export function reservations(trunks,drafts,currentId){
 const set=new Set();
 for(const row of trunks||[])if(row.Id!==currentId){
  for(const n of row.DidNumbers||[])set.add(n);
  if(row.ExternalNumber)set.add(row.ExternalNumber);
 }
 for(const [id,d] of drafts||[])if(id!==currentId){
  for(const n of d.dids||[])set.add(n.number);
  if(d.main)set.add(d.main);
 }
 return set;
}
export function validateAdd(numbers,existing,reserved,limit=MAX_DRAFT){
 const errors=[],seen=new Set(existing.map(d=>d.number));
 if(!numbers.length)errors.push('Enter at least one DID.');
 if(numbers.length>MAX_BATCH)errors.push('Maximum 1000 numbers per batch.');
 if(existing.length+numbers.length>limit)errors.push('Draft DID limit exceeded ('+limit+').');
 for(const n of numbers){
  if(!validDid(n))errors.push('Invalid DID: '+str(n));
  else if(seen.has(n))errors.push('Duplicate DID: '+n);
  else if(reserved.has(n))errors.push('Number reserved by another trunk: '+n);
  seen.add(n);
 }
 return errors;
}
export function addDids(existing,numbers,reserved,limit){
 const errors=validateAdd(numbers,existing,reserved,limit);if(errors.length)throw Error(errors.slice(0,8).join(' ')+(errors.length>8?' …':''));
 return [...existing,...numbers.map(number=>({number,originalNumber:null,rules:[],main:false}))];
}
export function editDid(existing,oldNumber,newNumber,reserved,main){
 const d=existing.find(x=>x.number===oldNumber);if(!d)throw Error('DID not found.');
 if(oldNumber===newNumber)return structuredClone(existing);
 if(d.main||oldNumber===main)throw Error('Edit the main trunk number in General instead.');
 const others=existing.filter(x=>x.number!==oldNumber);
 const errors=validateAdd([newNumber],others,reserved);if(errors.length)throw Error(errors.join(' '));
 return existing.map(x=>x.number===oldNumber?{...x,number:newNumber}:x);
}
export function removeDids(existing,selected,main){
 if(existing.some(d=>selected.has(d.number)&&(d.main||d.number===main)))throw Error('The main trunk number cannot be removed here.');
 return existing.filter(x=>!selected.has(x.number));
}
export function expandRange(start,end){
 if(!validDid(start)||!validDid(end)||start.length!==end.length||start.startsWith('+')!==end.startsWith('+'))throw Error('Range endpoints must have the same format and length.');
 const prefix=start.startsWith('+')?'+':'',width=start.length-prefix.length,a=BigInt(start.slice(prefix.length)),b=BigInt(end.slice(prefix.length));
 if(b<a||b-a>=BigInt(MAX_BATCH))throw Error('Range must be ascending and contain at most 1000 numbers.');
 return Array.from({length:Number(b-a+1n)},(_,i)=>prefix+String(a+BigInt(i)).padStart(width,'0'));
}
// One-column list or CSV with a DID/Number column; CSV quoted cells supported.
export function parseCsv(text){
 const records=[];let row=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
  else if(!quoted&&c===','){row.push(cell.trim());cell='';}
  else if(!quoted&&(c==='\n'||c==='\r')){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell.trim());if(row.some(Boolean))records.push(row);row=[];cell='';}
  else cell+=c;
 }
 if(quoted)throw Error('Unclosed CSV quote.');
 row.push(cell.trim());if(row.some(Boolean))records.push(row);
 return records;
}
export function parseDidList(text){
 text=str(text).replace(/^\uFEFF/,'').trim();if(!text)return [];
 if(text.length>150000)throw Error('Import is too large.');
 const rows=parseCsv(text);
 const header=rows[0]?.findIndex(c=>/^(did(?: number)?|number|phone number)$/i.test(c))??-1;
 const tokens=header>=0?rows.slice(1).map(r=>r[header]||''):rows.flatMap(r=>r.flatMap(c=>c.split(';').map(v=>v.trim()).filter(Boolean)));
 if(tokens.length>MAX_BATCH)throw Error('Maximum 1000 numbers per batch.');
 return tokens;
}
