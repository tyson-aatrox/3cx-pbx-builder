const str=v=>String(v??'');
const int=v=>v===''||v==null?null:Number(v);
const enumValue=(v,names)=>typeof v==='number'?names[v]:v;
export const registrationModes=['Nothing','IncomingCalls','OutgoingCalls','InOutCalls'];
export const registrationLabels={Nothing:'No registration (provider dependent)',IncomingCalls:'Incoming calls',OutgoingCalls:'Outgoing calls',InOutCalls:'Incoming and outgoing'};
export function standardTrunks(rows){return rows.filter(r=>['Provider',2].includes(r.Gateway?.Type));}
export function supportedTemplates(rows){return rows.filter(t=>t.AddAllowed===true&&Array.isArray(t.Editors)&&t.Editors.some(e=>e==='Voip'||e===1));}
export function defaultRules(row){return (row.RoutingRules||[]).filter(r=>r.Condition==='ForwardAll'||r.Condition===4);}
export function baseDraft(row=null){
 const g=row?.Gateway||{},rules=row?defaultRules(row):[];
 const route=rules.length===1?rules[0].OfficeHoursDestination:null;
 return {name:str(g.Name),template:str(g.TemplateFilename),country:'',main:str(row?.ExternalNumber),host:str(g.Host),port:g.Port??'',proxy:str(g.ProxyHost),proxyPort:g.ProxyPort??'',registration:enumValue(g.RequireRegistrationFor,registrationModes)||'',calls:row?.SimultaneousCalls??'',authId:'',separateAuth:row?.UseSeparateAuthId??false,transport:enumValue(row?.TransportRestriction,['Any','UDP','TCP','TLS'])||'',inbound:row?.EnableInboundCalls??true,outbound:row?.EnableOutboundCalls??true,groups:(row?.Groups||[]).map(g=>str(g.GroupId)),defaultDestination:route?JSON.stringify([route.To,route.Number,route.External]):'',defaultLabel:route?str(route.Name||route.Number||route.To):'',existing:!!row};
}
export function applyTemplate(draft,t){return {...draft,template:str(t.Id),port:t.DefaultRegistrarPort??'',proxyPort:t.DefaultProxyPort??''};}
const hostOk=v=>!v||v.length<=253&&/^[a-zA-Z0-9:.\-\[\]]+$/.test(v)&&!v.includes('..');
const portOk=v=>v===''||Number.isInteger(int(v))&&int(v)>=0&&int(v)<=65535;
export function validateDraft(d,{templates=[],trunks=[],id=null}={}){
 const errors=[];
 if(!d.name.trim()||d.name.length>100)errors.push('Enter a trunk name (maximum 100 characters).');
 if(!d.existing&&!supportedTemplates(templates).some(t=>str(t.Id)===d.template))errors.push('Select an available VoIP provider template.');
 if(!d.main||!/^[+0-9][0-9]{1,31}$/.test(d.main))errors.push('Enter the main number in provider format (digits, optional leading +).');
 if(!d.host||!hostOk(d.host)||!hostOk(d.proxy))errors.push('Enter a valid registrar host and optional proxy host (no URL or spaces).');
 if(!portOk(d.port)||!portOk(d.proxyPort))errors.push('Ports must be between 0 (automatic) and 65535.');
 if(!registrationModes.includes(d.registration))errors.push('Select the registration requirement.');
 if(!Number.isInteger(int(d.calls))||int(d.calls)<1||int(d.calls)>10000)errors.push('Enter a positive simultaneous call limit (1–10000).');
 if(!d.existing&&d.registration!=='Nothing'&&!d.authId.trim())errors.push('Enter an authentication ID for registration.');
 if(d.authId.length>128)errors.push('Authentication ID is too long.');
 if(trunks.some(r=>r.Id!==id&&str(r.ExternalNumber)===d.main))errors.push('Main number already belongs to another imported trunk.');
 return errors;
}
export const destinationKey=p=>JSON.stringify([({1:'Extension',2:'Queue',3:'RingGroup',4:'IVR'}[p.Type]||p.Type),str(p.Number),null]);

export const routeTypes={None:'End Call',Extension:'User',VoiceMail:'Voicemail Box',RingGroup:'Ring Group',IVR:'Digital Receptionist',Queue:'Queue',External:'Forward to Outside Number'};
export function routeParts(key){
 try{const [type,number,external]=JSON.parse(key);return {type:enumValue(type,['None','VoiceMail','Extension','Queue','RingGroup','IVR','External','Fax','Boomerang','Deflect','VoiceMailOfDestination','Callback','RoutePoint','ProceedWithNoExceptions']),number:str(number),external:str(external)}}catch{return {type:'',number:'',external:''}}
}
export function routeChoices(type,peers,users){
 if(type==='VoiceMail')return users.filter(u=>u.VMEnabled===true&&u.Number).map(u=>({number:str(u.Number),label:[u.FirstName,u.LastName].filter(Boolean).join(' ')+' ('+u.Number+')'}));
 return peers.filter(p=>enumValue(p.Type,['None','Extension','Queue','RingGroup','IVR','Fax','Conference','SpecialMenu','Parking','ExternalLine','Group','RoutePoint'])===type&&p.Number).map(p=>({number:str(p.Number),label:(p.Name||p.Number)+' ('+p.Number+')'}));
}
export function routeKey(type,number='',external=''){
 if(!type)return '';
 return JSON.stringify([type,type==='None'||type==='External'?null:number||null,type==='External'?external||null:null]);
}
export function scopeSelection(values,previous=[]){
 if(values.includes('system')){
   if(previous.includes('system')&&values.length>1)return values.filter(x=>x!=='system');
   return ['system'];
 }
 return values.length?values:['system'];
}
export function applyNativeDefaults(d,t,row){
 const g=row.Gateway||{},native=baseDraft(row);
 return {...d,template:str(t.Id),name:g.Name||t.Name||d.name,host:str(g.Host),port:g.Port??t.DefaultRegistrarPort??'',proxy:str(g.ProxyHost),proxyPort:g.ProxyPort??t.DefaultProxyPort??'',registration:native.registration,calls:native.calls,transport:native.transport,inbound:native.inbound,outbound:native.outbound,separateAuth:native.separateAuth};
}

// Dial strings are kept as strings to preserve leading zeroes.
export function outsideDigits(value){return str(value).replace(/[^0-9]/g,'').slice(0,32);}
export function validOutsideNumber(value){return /^[0-9]{2,32}$/.test(str(value));}
