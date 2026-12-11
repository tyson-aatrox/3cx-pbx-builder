export const REQUIREMENTS=['unknown','port','retain','new'];
export const PORT_TYPES=['unknown','cat-a','cat-c','special','virtual-mobile','wholesale-mobile'];
export const PORT_TYPE_LABELS={unknown:'Not specified','cat-a':'Cat A','cat-c':'Cat C',special:'Special','virtual-mobile':'Virtual Mobile','wholesale-mobile':'Wholesale Mobile'};
export const PORT_METHODS=['unknown','together','staged'];
export const MAX_BATCH=250;
export function blankTelephony(){return {dids:[],ports:[]}}
export function blankDid(id=crypto.randomUUID()){return {id,number:'',purpose:'',siteId:'',departmentId:'',requirement:'unknown',main:false,outboundCallerId:false,destination:''}}
export function blankPort(id=crypto.randomUUID()){return {id,name:'',type:'unknown',provider:'',accountNumber:'',accountHolder:'',serviceAddress:'',preferredDate:'',method:'unknown',dependencies:'',didIds:[]}}
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const str=(v,max=200)=>typeof v==='string'&&v.length<=max;
// Discovery canonical comparison, not carrier eligibility verification.
export function numberKey(value){
 if(typeof value!=='string'||value.length>40||!/^[+\d\s()-]+$/.test(value))throw Error('Enter a complete phone number');
 let n=value.replace(/[\s()-]/g,'');
 if(/^0061\d+$/.test(n))n='+'+n.slice(2);
 if(/^61(?:[23478]\d{8}|13\d{4}|1300\d{6}|1800\d{6})$/.test(n))n='+'+n;
 if(/^\+61[23478]\d{8}$/.test(n))return '0'+n.slice(3);
 if(/^\+61(?:13\d{4}|1300\d{6}|1800\d{6})$/.test(n))return n.slice(3);
 if(n.startsWith('+61'))throw Error('Use a complete Australian number without the national 0 after +61');
 if(/^(?:0[23478]\d{8}|13\d{4}|1300\d{6}|1800\d{6})$/.test(n)||/^\+[1-9]\d{5,14}$/.test(n))return n;
 throw Error('Use a complete Australian number or international +country-code format');
}
const validDate=v=>v===''||typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export function validateTelephony(t,records,version=5){
 const collection=version===4?'portingGroups':'ports';
 if(!exact(t,['dids',collection])||!Array.isArray(t.dids)||!Array.isArray(t[collection])||t.dids.length>2000||t[collection].length>250)return ['Invalid phone number or porting collections'];
 const errors=[],ids=new Set(Object.values(records).flat().map(r=>r.id.toLowerCase())),numbers=new Set(),assigned=new Set(),didMap=new Map();
 const checkId=(id,label)=>{if(!uuid(id)||ids.has(id.toLowerCase()))errors.push(label+': invalid or duplicate ID');else ids.add(id.toLowerCase())};
 const sites=new Map(records.sites.map(r=>[r.id,r])),depts=new Map(records.departments.map(r=>[r.id,r]));
 for(const [i,d] of t.dids.entries()){
  const label='DID '+(i+1);
  if(!exact(d,Object.keys(blankDid('')))){errors.push(label+': invalid fields');continue}
  checkId(d.id,label);
  if(!['number','purpose','siteId','departmentId','destination'].every(k=>str(d[k],k==='number'?40:200))||!REQUIREMENTS.includes(d.requirement)||typeof d.main!=='boolean'||typeof d.outboundCallerId!=='boolean'){errors.push(label+': invalid details');continue}
  if(!d.number){if(d.requirement!=='new')errors.push(label+': only new number requests may be unallocated')}
  else try{const key=numberKey(d.number);if(version>=5&&key!==d.number)errors.push(label+': number must be in canonical format');if(numbers.has(key))errors.push(label+': duplicate phone number '+d.number);numbers.add(key)}catch(e){errors.push(label+': '+e.message)}
  if(d.siteId&&!sites.has(d.siteId))errors.push(label+': site does not exist');
  if(d.departmentId&&!depts.has(d.departmentId))errors.push(label+': department does not exist');
  didMap.set(d.id,d);
 }
 for(const [i,g] of t[collection].entries()){
  const label='Port '+(i+1);
  if(!exact(g,Object.keys(blankPort('')).filter(k=>version!==4||k!=='type'))){errors.push(label+': invalid fields');continue}
  checkId(g.id,label);
  if(!['name','provider','accountNumber','accountHolder','serviceAddress','dependencies'].every(k=>str(g[k],k==='dependencies'?2000:k==='serviceAddress'?500:200))||!g.name.trim()||version>=5&&!PORT_TYPES.includes(g.type)||!PORT_METHODS.includes(g.method)||!validDate(g.preferredDate)||!Array.isArray(g.didIds)||g.didIds.length>2000){errors.push(label+': invalid details');continue}
  for(const id of g.didIds){
   if(!uuid(id)||didMap.get(id)?.requirement!=='port'||!didMap.get(id)?.number)errors.push(label+': select an existing number marked Port');
   if(assigned.has(id))errors.push(label+': number already assigned to a port');
   assigned.add(id);
  }
 }
 return errors;
}
function checked(t,records){const errors=validateTelephony(t,records);if(errors.length)throw Error(errors.slice(0,8).join('; '));return t}
export function putTelephony(t,records,type,row){
 if(!['dids','ports'].includes(type))throw Error('Unknown collection');
 const next=structuredClone(t),i=next[type].findIndex(r=>r.id===row.id);
 if(type==='dids'&&row.number)row={...row,number:numberKey(row.number)};
 if(i<0)next[type].push(structuredClone(row));else next[type][i]=structuredClone(row);
 return checked(next,records);
}
// Atomic multi-DID update. A selected Port requirement can optionally move the
// selected numbers into one existing port; a blank port selection leaves them unassigned.
export function bulkEditDids(t,records,ids,changes={}){
 if(!Array.isArray(ids)||!ids.length||ids.length>2000||new Set(ids).size!==ids.length||ids.some(id=>!t.dids.some(d=>d.id===id)))throw Error('Select one or more existing phone numbers.');
 if(!changes||typeof changes!=='object'||Array.isArray(changes))throw Error('Invalid bulk edit.');
 const allowed=new Set(['siteId','departmentId','requirement','portId']);
 if(changes.siteId!==undefined&&changes.siteId!==''&&!records.sites.some(s=>s.id===changes.siteId))throw Error('Select an existing site or Unassigned.');
 if(Object.keys(changes).some(k=>!allowed.has(k)))throw Error('Unsupported bulk edit field.');
 if(changes.departmentId!==undefined&&changes.departmentId!==''&&!records.departments.some(d=>d.id===changes.departmentId))throw Error('Select an existing department or Unassigned.');
 if(changes.requirement!==undefined&&!REQUIREMENTS.includes(changes.requirement))throw Error('Select a valid requirement.');
 if(changes.portId!==undefined&&changes.requirement!=='port')throw Error('A port can only be assigned when the requirement is Port.');
 const selected=new Set(ids),next=structuredClone(t);
 for(const did of next.dids.filter(d=>selected.has(d.id))){
  if(changes.siteId!==undefined)did.siteId=changes.siteId;
  if(changes.departmentId!==undefined){
   did.departmentId=changes.departmentId;
  }
  if(changes.requirement!==undefined)did.requirement=changes.requirement;
  if(changes.requirement==='port'&&!did.number)throw Error('Unallocated new numbers cannot be marked for Port. Add a number first.');
 }
 if(changes.requirement!==undefined&&(changes.requirement!=='port'||changes.portId!==undefined)){
  for(const port of next.ports)port.didIds=port.didIds.filter(id=>!selected.has(id));
  if(changes.requirement==='port'&&changes.portId){
   const port=next.ports.find(p=>p.id===changes.portId);
   if(!port)throw Error('Select an existing port or leave the port unassigned.');
   port.didIds.push(...ids);
  }
 }
 return checked(next,records);
}
export function removeTelephony(t,records,type,ids){
 if(!['dids','ports'].includes(type)||!Array.isArray(ids)||!ids.length||ids.some(id=>!t[type].some(r=>r.id===id)))throw Error('Select existing records');
 const next=structuredClone(t);next[type]=next[type].filter(r=>!ids.includes(r.id));return checked(next,records);
}
export function expandNumberRange(start,end){
 const a=numberKey(start),b=numberKey(end);
 if(a.length!==b.length||a.startsWith('+')!==b.startsWith('+'))throw Error('Range endpoints must use the same number format and length');
 const prefix=a.startsWith('+')?'+':'',x=BigInt(a.slice(prefix.length)),y=BigInt(b.slice(prefix.length));
 if(y<x||y-x>=BigInt(MAX_BATCH))throw Error('Range must be ascending with at most '+MAX_BATCH+' numbers');
 return Array.from({length:Number(y-x+1n)},(_,i)=>{const n=prefix+String(x+BigInt(i)).padStart(a.length-prefix.length,'0');numberKey(n);return n});
}
export function parseNumberList(raw){
 if(typeof raw!=='string'||raw.length>100000)throw Error('Import too large');
 raw=raw.replace(/^\uFEFF/,'');let rows=[],row=[],field='',quoted=false,ended=false;
 const push=()=>{row.push(field.trim());field='';ended=false};
 const line=()=>{push();if(row.some(Boolean))rows.push(row);row=[]};
 for(let i=0;i<raw.length;i++){const c=raw[i];if(quoted){if(c==='"'){if(raw[i+1]==='"'){field+='"';i++}else{quoted=false;ended=true}}else field+=c;continue}
  if(c===','){push();continue}
  if(c==='\r'||c==='\n'){if(c==='\r'&&raw[i+1]==='\n')i++;line();continue}
  if(ended)throw Error('Invalid CSV quote');
  if(c==='"'){if(field)throw Error('Invalid CSV quote');quoted=true}else field+=c;
 }
 if(quoted)throw Error('Unclosed CSV quote');if(field||row.length||ended)line();
 const matches=(rows[0]||[]).map((v,i)=>/^(did(?: number)?|number|phone number)$/i.test(v)?i:-1).filter(i=>i>=0);
 if(matches.length>1)throw Error('Use one phone number column');
 const col=matches[0]??0;if(matches.length)rows.shift();
 else if(rows.some(r=>r.length!==1))throw Error('CSV requires a DID or Phone number heading');
 if(rows.length<1||rows.length>MAX_BATCH)throw Error('Enter 1–'+MAX_BATCH+' numbers');
 return rows.map((r,i)=>{const v=r[col]||'';try{numberKey(v)}catch(e){throw Error('Row '+(i+1)+': '+e.message)}return v});
}
export function addNumbers(t,records,numbers,defaults={},idFactory=()=>crypto.randomUUID()){
 if(!Array.isArray(numbers)||!numbers.length||numbers.length>MAX_BATCH)throw Error('Enter 1–'+MAX_BATCH+' numbers');
 const next=structuredClone(t);
 for(const number of numbers)next.dids.push({...blankDid(idFactory()),...defaults,number:numberKey(number)});
 return checked(next,records);
}

// Inventory operations retain legacy port metadata while detaching obsolete DID references.
export function putInventoryDid(t,records,row){
 const next=structuredClone(t);
 if(row.requirement!=='port')for(const port of next.ports)port.didIds=port.didIds.filter(id=>id!==row.id);
 return putTelephony(next,records,'dids',row);
}
export function removeInventoryDids(t,records,ids){
 const next=structuredClone(t),selected=new Set(ids);
 for(const port of next.ports)port.didIds=port.didIds.filter(id=>!selected.has(id));
 return removeTelephony(next,records,'dids',ids);
}

// Preserve v4 records and assignments; no port type is inferred.
export function migrateTelephonyV4(t){
 return {dids:t.dids.map(d=>({...d,number:d.number?numberKey(d.number):''})),ports:t.portingGroups.map(g=>({...g,type:'unknown'}))};
}
